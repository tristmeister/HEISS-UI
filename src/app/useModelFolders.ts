import { fromServer, msg, t } from '../i18n/core.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiJson } from './api';
import { announceComfyRestart, fetchManager } from './ComfyRestart';
import type { ModelFolderReport, StrayModelFolder } from './types';
import { useThisComputer } from './device';
import type { ShowToast } from './toast';

/**
 * Model folders ComfyUI is not reading, and the walk from "found" to "ready":
 *
 *   scanning -> found | none | remote | offline
 *   found -> adding -> restarting (Manager restarts ComfyUI) | waiting (you do)
 *         -> done
 *
 * The scan runs once when the studio connects; the sidebar notice and the
 * empty model menu read its result, the dialog walks the rest.
 */
export type ModelFolderStage = 'scanning' | 'found' | 'none' | 'remote' | 'offline' | 'adding' | 'restarting' | 'waiting' | 'done' | 'error';

const dismissKey = 'heiss-ui:model-folders-dismissed';
const signature = (folders: StrayModelFolder[]) => folders.map((folder) => `${folder.path}:${folder.count}`).sort().join('|');
const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

function readDismissed() {
  try { return localStorage.getItem(dismissKey) || ''; } catch { return ''; }
}

export function useModelFolders({ connected, emptyModels, onModelsChanged, showToast, hints = true, onStopHints }: {
  /** ComfyUI answers; the scan waits for it. */
  connected: boolean;
  /** ComfyUI lists no model HEISS can run: found folders then open the dialog by themselves, once. */
  emptyModels: boolean;
  onModelsChanged: () => void;
  showToast: ShowToast;
  /**
   * Whether to point found folders out at all. The search can mistake a folder
   * for one ComfyUI should read, so people can switch the hints off; searching
   * by hand (Settings, the model menu) still works.
   */
  hints?: boolean;
  onStopHints?: () => void;
}) {
  // Model folders belong to the computer running HEISS UI; other devices never scan or ask.
  const thisComputer = useThisComputer();
  const [report, setReport] = useState<ModelFolderReport | null>(null);
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<ModelFolderStage>('scanning');
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');
  // True once ComfyUI's settings were written: a later failure is only the restart.
  const [saved, setSaved] = useState(false);
  const [added, setAdded] = useState<{ folders: StrayModelFolder[]; count: number }>({ folders: [], count: 0 });
  const [dismissed, setDismissed] = useState(readDismissed);
  const alive = useRef(true);
  const busy = useRef(false);
  const autoOpened = useRef(false);
  useEffect(() => () => { alive.current = false; }, []);

  const settle = useCallback((next: ModelFolderReport) => {
    setReport(next);
    setSelected(next.folders.map((folder) => folder.path));
    return next.offline ? 'offline' : next.local === false ? 'remote' : next.folders.length ? 'found' : 'none';
  }, []);

  const scan = useCallback(async ({ quiet = false } = {}) => {
    if (busy.current) return null;
    if (!quiet) setStage('scanning');
    // Long enough for the search to read as a search, even on a fast disk.
    const [next] = await Promise.all([
      apiJson<ModelFolderReport>('/api/model-folders').catch((reason) => ({ ok: false, folders: [], linked: [], error: reason instanceof Error ? reason.message : msg('Couldn’t scan for models') } as ModelFolderReport)),
      quiet ? Promise.resolve() : sleep(1100)
    ]);
    if (!alive.current || busy.current) return next;
    const nextStage = next.ok || next.offline ? settle(next) : 'error';
    if (!next.ok && !next.offline) setError(next.error ? fromServer(next.error) : t('The scan didn’t finish.'));
    setStage(nextStage);
    return next;
  }, [settle]);

  // One quiet look as soon as ComfyUI answers.
  const scanned = useRef(false);
  useEffect(() => {
    if (!connected || scanned.current) return;
    scanned.current = true;
    scan({ quiet: true });
  }, [connected, scan]);

  // No runnable model at all, and there are models right there: that is the moment to say so.
  useEffect(() => {
    if (autoOpened.current || !hints || !thisComputer || !emptyModels || !report?.folders.length) return;
    autoOpened.current = true;
    setOpen(true);
  }, [emptyModels, hints, report]);

  const openDialog = useCallback(() => {
    setOpen(true);
    if (!busy.current && stage !== 'done') scan();
  }, [scan, stage]);

  const close = useCallback(() => {
    setOpen(false);
    if (stage === 'done') setStage(report?.folders.length ? 'found' : 'none');
  }, [report, stage]);

  const dismissNotice = useCallback(() => {
    const value = signature(report?.folders || []);
    try { localStorage.setItem(dismissKey, value); } catch { /* the notice just comes back */ }
    setDismissed(value);
    if (onStopHints) showToast(t('Hidden until new models are found##this notice'), 'default', { action: { label: t('Don’t show again'), onClick: onStopHints } });
  }, [onStopHints, report, showToast]);

  /** Waits until ComfyUI reads every added folder, which it does from its next start; true once it does. */
  const waitUntilRead = useCallback(async (paths: string[], deadline: number) => {
    while (alive.current && Date.now() < deadline) {
      await sleep(1800);
      const next = await apiJson<ModelFolderReport>('/api/model-folders').catch(() => null);
      if (next?.ok && paths.every((dir) => next.linked.some((item) => item.path === dir && item.read))) {
        setReport(next);
        return true;
      }
    }
    return false;
  }, []);

  const add = useCallback(async ({ picked = '' } = {}) => {
    const folders = (report?.folders || []).filter((folder) => selected.includes(folder.path));
    if (!folders.length && !picked) return;
    busy.current = true;
    setError('');
    setSaved(false);
    setStage('adding');
    try {
      const [result] = await Promise.all([
        apiJson<{ added: string[] }>('/api/model-folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paths: folders.map((folder) => folder.path), picked })
        }),
        sleep(700)
      ]);
      // Nothing new written means these were added before but ComfyUI never restarted: wait for the same thing.
      setSaved(true);
      const paths = result.added.length ? result.added : folders.map((folder) => folder.path);
      setAdded({ folders, count: folders.reduce((sum, folder) => sum + folder.count, 0) });
      // ComfyUI reads its model folders when it starts, so it has to restart once.
      setStage('restarting');
      const manager = await fetchManager(true);
      let restarted = false;
      if (manager.available) {
        restarted = await apiJson('/api/comfy/restart', { method: 'POST' }).then(() => true, () => false);
        if (restarted) announceComfyRestart();
      }
      if (!restarted) setStage('waiting');
      const read = await waitUntilRead(paths, Date.now() + (restarted ? 150_000 : 30 * 60_000));
      if (!alive.current) return;
      if (!read) {
        setStage('error');
        setError(restarted ? t('ComfyUI hasn’t come back with the new folders yet. Check its window for errors.') : t('ComfyUI hasn’t restarted yet.'));
        return;
      }
      onModelsChanged();
      setStage('done');
      setDismissed('');
    } catch (reason) {
      if (!alive.current) return;
      setStage('error');
      setError(reason instanceof Error ? fromServer(reason.message) : t('Couldn’t set up ComfyUI.'));
    } finally {
      busy.current = false;
    }
  }, [onModelsChanged, report, selected, waitUntilRead]);

  const pick = useCallback(async () => {
    try {
      const result = await apiJson<{ path?: string; canceled?: boolean }>('/api/model-folders/pick', { method: 'POST' });
      if (result.path) await add({ picked: result.path });
    } catch (reason) {
      showToast(reason instanceof Error ? fromServer(reason.message) : t('Couldn’t open the folder picker'), 'error');
    }
  }, [add, showToast]);

  const remove = useCallback(async (path: string) => {
    try {
      await apiJson('/api/model-folders', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) });
      showToast(t('Removed. Takes effect when ComfyUI restarts.'), 'removed');
      scan({ quiet: true });
    } catch (reason) {
      showToast(reason instanceof Error ? fromServer(reason.message) : t('Couldn’t remove that folder'), 'error');
    }
  }, [scan, showToast]);

  const folders = report?.folders || [];
  const noticeVisible = hints && thisComputer && folders.length > 0 && dismissed !== signature(folders) && stage !== 'done';
  // What the studio points out; Settings still lists every folder it found.
  const strayCount = hints ? folders.reduce((sum, folder) => sum + folder.count, 0) : 0;
  return {
    report, stage, open, error, saved, selected, added, noticeVisible, strayCount, hints,
    setSelected, openDialog, close, scan, add, pick, remove, dismissNotice
  };
}

export type ModelFolders = ReturnType<typeof useModelFolders>;
