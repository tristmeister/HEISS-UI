import { fromServer, t, tn } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import React from 'react';
import { FolderPlus, RefreshCw } from 'lucide-react';
import { apiJson } from './api';
import { BetaTag } from './components';
import { clearPrompts, setPromptHistoryEnabled, usePromptHistory } from './recentPrompts';
import type { ConfirmAction } from './useConfirmation';
import type { ShowToast } from './toast';

/* ---------------------------------------------------------------------------
   Settings › Library additions: earlier images, Civitai-ready files (beta),
   and forgetting recent prompts. The row pieces come from SettingsDialog, as
   HiddenSettings takes them, so every row reads the same.
--------------------------------------------------------------------------- */

type GroupProps = React.PropsWithChildren<{ title?: string; note?: React.ReactNode; tone?: 'danger' }>;
type RowProps = React.PropsWithChildren<{ label: React.ReactNode; description?: React.ReactNode; stacked?: boolean; disabled?: boolean }>;
type Parts = {
  Group: React.ComponentType<GroupProps>;
  Row: React.ComponentType<RowProps>;
  Switch: React.ComponentType<{ checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }>;
  showToast: ShowToast;
};

type LibraryFolder = { id: string; path: string; name: string; count: number; scannedAt: string; available: boolean };
type ImportResult = { ok?: boolean; canceled?: boolean; output?: boolean; added?: number; found?: number; capped?: boolean; folders?: LibraryFolder[]; error?: string };

/** Where a scan looked: a listed folder by name, the output folder, or the one just picked. */
type ScanSource = { folder: string } | 'output' | 'picked';

function resultLine(result: ImportResult, source: ScanSource) {
  const added = result.added || 0;
  const line = source === 'output'
    ? added ? tn(added, 'Added {n} image from the output folder.', 'Added {n} images from the output folder.') : t('Nothing new from the output folder.')
    : source === 'picked'
      ? added ? tn(added, 'Added {n} image from that folder.', 'Added {n} images from that folder.') : t('Nothing new from that folder.')
      : added ? tn(added, 'Added {n} image from {folder}.', 'Added {n} images from {folder}.', source) : t('Nothing new from {folder}.', source);
  return result.capped ? t('{result} Only the first 20,000 files were checked. Add a subfolder for the rest.', { result: line }) : line;
}

/** Earlier images: other folders shown in place, and the output folder's unknown files. */
export function EarlierImagesGroup({ Group, Row, showToast, confirmAction, outputDir }: Omit<Parts, 'Switch'> & {
  confirmAction: ConfirmAction;
  outputDir?: string;
}) {
  useLanguage();
  const [folders, setFolders] = React.useState<LibraryFolder[] | null>(null);
  const [busy, setBusy] = React.useState('');
  React.useEffect(() => {
    let live = true;
    apiJson<{ folders: LibraryFolder[] }>('/api/library/folders').then((data) => { if (live) setFolders(data.folders || []); }).catch(() => { if (live) setFolders([]); });
    return () => { live = false; };
  }, []);

  const run = async (key: string, request: () => Promise<ImportResult>, source: ScanSource) => {
    setBusy(key);
    try {
      const result = await request();
      if (result.folders) setFolders(result.folders);
      if (result.canceled) return;
      showToast(resultLine(result, result.output ? 'output' : source), result.added ? 'success' : 'default');

    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t read that folder'), 'error');
    } finally {
      setBusy('');
    }
  };
  const post = (url: string, body?: unknown) => apiJson<ImportResult>(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });

  return (
    <Group title={t("Earlier images")} note={t("Images stay where they are and aren’t copied. Prompts saved in the files by ComfyUI or AUTOMATIC1111 can be searched.")}>
      {(folders || []).map((folder) => (
        <Row
          key={folder.id}
          label={folder.name}
          description={<><code className="set-path">{folder.path}</code><br />{folder.available ? tn(folder.count, '{n} image', '{n} images') : t("Not reachable right now. Is the drive connected?")}</>}
        >
          <button className="btn is-ghost" disabled={Boolean(busy)} onClick={() => run(folder.id, () => post(`/api/library/folders/${encodeURIComponent(folder.id)}/scan`), { folder: folder.name })} aria-label={t("Rescan {folder}", { folder: folder.name })}>
            <RefreshCw size={14} className={busy === folder.id ? 'spin' : undefined} />{t("Rescan")}</button>
          <button className="btn is-ghost" disabled={Boolean(busy)} onClick={async () => {
            if (!await confirmAction({ title: t("Stop showing {folder}?", { folder: folder.name }), description: t("Its images are removed from the gallery. The files stay where they are."), action: t("Remove folder") })) return;
            try {
              const result = await apiJson<ImportResult>(`/api/library/folders/${encodeURIComponent(folder.id)}`, { method: 'DELETE' });
              if (result.folders) setFolders(result.folders);

            } catch (error) {
              showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t remove that folder'), 'error');
            }
          }}>{t("Remove")}</button>
        </Row>
      ))}
      <Row label={t("Add a folder")} description={t("Older ComfyUI outputs, or an AUTOMATIC1111 or Forge folder. Subfolders are included.")}>
        <button className="btn" disabled={Boolean(busy)} onClick={() => run('add', () => post('/api/library/folders', { start: outputDir || '' }), 'picked')}>
          <FolderPlus size={14} /> {busy === 'add' ? t("Looking…") : t("Choose…")}
        </button>
      </Row>
      {outputDir ? (
        <Row label={t("Everything in the output folder")} description={t("Adds images ComfyUI saved that aren’t in the gallery, such as runs made in ComfyUI or older than its history.")}>
          <button className="btn" disabled={Boolean(busy)} onClick={() => run('output', () => post('/api/library/output'), 'output')}>
            <RefreshCw size={14} className={busy === 'output' ? 'spin' : undefined} /> {busy === 'output' ? t("Scanning…") : t("Scan")}
          </button>
        </Row>
      ) : null}
    </Group>
  );
}

/** Civitai-ready PNGs: off unless switched on, and never for Hidden. A row of Library › Sharing. */
export function CivitaiRow({ Row, Switch, showToast, canChange }: Omit<Parts, 'Group'> & { canChange: boolean }) {
  useLanguage();
  const [enabled, setEnabled] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    let live = true;
    apiJson<{ enabled: boolean }>('/api/civitai').then((data) => { if (live) setEnabled(Boolean(data.enabled)); }).catch(() => { if (live) setEnabled(false); });
    return () => { live = false; };
  }, []);
  const change = async (next: boolean) => {
    const before = enabled;
    setEnabled(next);
    try {
      const data = await apiJson<{ enabled: boolean }>('/api/civitai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: next }) });
      setEnabled(Boolean(data.enabled));
    } catch (error) {
      setEnabled(before);
      showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t save the setting'), 'error');
    }
  };
  return (
    <Row
      label={<>{t("Civitai-ready images")}<BetaTag /></>}
      description={t("Saves the prompt, LoRAs, steps, sampler, seed and model in each new PNG the way AUTOMATIC1111 does, so Civitai fills them in on upload. ComfyUI’s workflow stays in the file; Hidden images are left alone.")}
      disabled={enabled === null || !canChange}
    >
      <Switch label={t("Civitai-ready images")} checked={Boolean(enabled)} onChange={change} disabled={enabled === null || !canChange} />
    </Row>
  );
}

/** Recent prompts: whether to keep them, what the list holds, and the way to empty it. */
export function PromptHistoryRow({ Row, Switch, showToast, confirmAction }: Pick<Parts, 'Row' | 'Switch' | 'showToast'> & { confirmAction: ConfirmAction }) {
  useLanguage();
  const { prompts, enabled } = usePromptHistory(true);
  const starred = prompts.filter((entry) => entry.pinned).length;
  const recent = prompts.length - starred;
  const fail = (error: unknown) => showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t change recent prompts'), 'error');
  const toggle = async (next: boolean) => {
    if (!next && recent && !await confirmAction({ title: t("Turn off recent prompts?"), description: starred
      ? tn(recent, '{n} recent prompt is forgotten. Starred prompts stay.', '{n} recent prompts are forgotten. Starred prompts stay.')
      : tn(recent, '{n} recent prompt is forgotten.', '{n} recent prompts are forgotten.'), action: t("Turn off") })) return;
    setPromptHistoryEnabled(next).catch(fail);
  };
  return (
    <>
      <Row
        label={t("Keep recent prompts")}
        description={!enabled || !prompts.length
          ? t("Press ↑ in an empty prompt, or the clock beside Negative, to reuse one. Shared with other devices; prompts from Hidden aren’t saved.")
          : starred
            ? tn(recent, 'Press ↑ in an empty prompt, or the clock beside Negative, to reuse one. Shared with other devices; prompts from Hidden aren’t saved. {n} recent prompt, {starred} starred.', 'Press ↑ in an empty prompt, or the clock beside Negative, to reuse one. Shared with other devices; prompts from Hidden aren’t saved. {n} recent prompts, {starred} starred.', { starred })
            : tn(recent, 'Press ↑ in an empty prompt, or the clock beside Negative, to reuse one. Shared with other devices; prompts from Hidden aren’t saved. {n} recent prompt.', 'Press ↑ in an empty prompt, or the clock beside Negative, to reuse one. Shared with other devices; prompts from Hidden aren’t saved. {n} recent prompts.')}
      >
        <Switch label={t("Keep recent prompts")} checked={enabled} onChange={toggle} />
      </Row>
      {enabled && recent ? (
        <Row label={t("Forget recent prompts")} description={starred ? t("Starred prompts stay.") : t("The list starts over with your next prompt.")}>
          <button className="btn" onClick={async () => {
            if (!await confirmAction({ title: t("Forget recent prompts?"), description: starred ? t('Starred prompts stay.') : t('The list starts over with your next prompt.'), action: t("Forget") })) return;
            clearPrompts().catch(fail);
          }}>{t("Forget")}</button>
        </Row>
      ) : null}
    </>
  );
}
