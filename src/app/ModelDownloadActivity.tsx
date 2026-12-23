import { fromServer, t, tn } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import React from 'react';
import { Pause, Play, X } from 'lucide-react';
import { AnimatedNumber } from './AnimatedNumber';
import { MiniArrow, formatEta } from './UpscaleDownloadActivity';
import { formatBytes } from './useUpscale';
import { downloadFor, downloadOrigin, islandActions, revealDownload, useModelDownloads, type DownloadOrigin } from './useModelDownloads';
import { isStarterFile, starterHas } from './StarterModels';
import { cn } from './format';
import type { Activity, ActivityControl } from './Activities';
import type { ModelDownload } from './types';

const READY_HOLD_MS = 4200;

/** Where a download lives: where it was started this session, else a starter model's card if it is one, else its workflow's setup panel. */
function placeOf(item: ModelDownload): DownloadOrigin['kind'] | null {
  const origin = downloadOrigin(item.id);
  if (origin) return origin.kind;
  const starter = starterHas(item.file);
  return starter === null ? null : starter ? 'starter' : 'setup';
}

function moreBadge(count: number, spoken: string) {
  return count ? <><span aria-hidden="true">+{count}</span><span className="sr-only">, {spoken}</span></> : undefined;
}

/**
 * The upscale download's sibling for model files, text encoders and VAEs: an
 * activity while a file downloads, a "ready" note when the last one lands,
 * and a failure that stays until dismissed (it is the only place that says
 * so; no toast repeats it).
 *
 * Hovered, focused or tapped, it grows Pause (or Resume) and Cancel for the
 * whole line of downloads; a cancel holds the partial file for a few seconds
 * behind Undo instead of asking first. Clicking it opens the place that
 * download lives, the starter card or the workflow's setup panel, with that
 * row lit, and while that is open it steps aside. `onDone` rescans models,
 * so the app catches up wherever it is.
 */
export function useModelDownloadActivity({ onDone, hidden, onOpen }: { onDone: (item: ModelDownload) => void; hidden: boolean; onOpen: (where: DownloadOrigin['kind']) => void }): Activity | null {
  useLanguage();
  const [flash, setFlash] = React.useState<ModelDownload | null>(null);
  const [failed, setFailed] = React.useState<ModelDownload | null>(null);
  const downloads = useModelDownloads({
    onDone: (item) => { onDone(item); if (!item.already) setFlash(item); },
    onError: (item) => setFailed(item)
  });
  // The gallery shows the same landing itself; a note waiting behind it would be old news.
  React.useEffect(() => { if (hidden) setFlash(null); }, [hidden]);

  const { state, held, canceled } = downloads;
  const active = state?.active || null;
  const queued = state?.queued.length || 0;
  const mode = canceled.length ? 'canceled' as const
    : active ? 'downloading' as const
    : held.length ? 'paused' as const
    : failed ? 'error' as const
    : flash && !queued ? 'ready' as const
    : null;
  if (!mode || hidden) return null;

  // A paused file's bytes come from the server's view of the part on disk.
  const shown: ModelDownload | null = mode === 'canceled' ? canceled[0]
    : mode === 'downloading' ? active
    : mode === 'paused' ? { ...held[0], ...downloadFor(state, held[0].file), id: held[0].id }
    : mode === 'error' ? failed
    : flash;
  const label = fromServer(shown?.label) || t('model file');
  const received = shown?.receivedBytes || 0;
  const total = shown?.totalBytes || 0;
  const progress = total ? Math.min(1, received / total) : 0;
  const speed = active?.bytesPerSecond || 0;
  const title = mode === 'downloading' ? t('Downloading {name}', { name: label })
    : mode === 'paused' ? t('{name} paused', { name: label })
    : mode === 'canceled' ? (canceled.length > 1 ? tn(canceled.length, '{n} download canceled', '{n} downloads canceled') : t('{name} canceled', { name: label }))
    : mode === 'ready' ? (flash?.label ? t('{name} downloaded', { name: label }) : t('File downloaded'))
    : failed?.label ? t('{name} stopped', { name: label }) : t('Download stopped');
  const sizes = received ? t('{received} of {total}', { received: formatBytes(received), total: formatBytes(total) }) : total ? formatBytes(total) : '';
  const meta = mode === 'downloading'
    ? [sizes, active?.verifying ? t('checking the file') : speed > 0 ? `${formatBytes(speed)}/s` : active?.reconnecting ? t('connection dropped, reconnecting') : t('connecting'), speed > 0 ? formatEta((total - received) / speed) : ''].filter(Boolean).join(' · ')
    : mode === 'paused' ? [sizes, t('resumes where it stopped')].filter(Boolean).join(' · ')
    : mode === 'canceled' ? (received ? t('Undo keeps the {size} already here', { size: formatBytes(received) }) : t('Undo puts it back in line'))
    : mode === 'ready' ? t('Ready to use')
    : failed?.needsBrowser ? t('Open model setup to download it in the browser')
    : failed?.retryable === false ? (fromServer(failed.error) || t('Open model setup for details'))
    : failed?.error ? `${fromServer(failed.error).replace(/[.。]$/, '')} · ${t('Click to resume')}`
    : t('Click to resume');

  // A failed request leaves the island as it was; the next poll says how things stand.
  const guard = (action: () => Promise<unknown>) => () => action().catch(() => downloads.refresh());
  // One key for Pause and Resume: the same button changes, so keyboard focus stays on it.
  const controls: ActivityControl[] | undefined = mode === 'downloading' ? [
    ...(active?.verifying ? [] : [{ key: 'toggle', icon: <Pause size={14} fill="currentColor" strokeWidth={0} />, tip: queued ? t('Pause all') : t('Pause'), label: queued ? tn(queued + 1, 'Pause all {n} downloads', 'Pause all {n} downloads') : t('Pause {name}', { name: label }), run: guard(islandActions.pauseAll) }]),
    { key: 'cancel', icon: <X size={15} />, tone: 'danger', tip: t('Cancel'), label: t('Cancel {name}', { name: label }), run: guard(() => islandActions.cancel([active!])) }
  ] : mode === 'paused' ? [
    { key: 'toggle', icon: <Play size={14} fill="currentColor" strokeWidth={0} />, tip: held.length > 1 ? t('Resume all') : t('Resume'), label: held.length > 1 ? tn(held.length, 'Resume all {n} downloads', 'Resume all {n} downloads') : t('Resume {name}', { name: label }), run: guard(islandActions.resumeAll) },
    { key: 'cancel', icon: <X size={15} />, tone: 'danger', tip: held.length > 1 ? t('Cancel all') : t('Cancel'), label: held.length > 1 ? tn(held.length, 'Cancel all {n} downloads', 'Cancel all {n} downloads') : t('Cancel {name}', { name: label }), run: guard(() => islandActions.cancel(held)) }
  ] : undefined;

  const place = shown ? placeOf(shown) : null;
  const open = async () => {
    if (!shown) return;
    const origin = downloadOrigin(shown.id);
    const where = place || (await isStarterFile(shown.file) ? 'starter' : 'setup');
    revealDownload(shown, where, origin?.kind === 'setup' ? origin.subject : undefined);
    onOpen(where);
  };
  const dismiss = () => { setFailed(null); setFlash(null); };
  return {
    id: 'model-download',
    phase: mode,
    state: mode === 'error' ? 'error' : mode === 'ready' || mode === 'canceled' ? 'done' : 'live',
    glyph: (
      <span className={cn('model-dl-glyph', `is-${mode}`)}>
        <MiniArrow mode={mode === 'paused' || mode === 'canceled' ? 'downloading' : mode} progress={progress} />
      </span>
    ),
    title,
    badge: mode === 'downloading' ? moreBadge(queued, tn(queued, '{n} more waiting', '{n} more waiting')) : mode === 'paused' ? moreBadge(held.length - 1, tn(held.length - 1, '{n} more paused', '{n} more paused')) : undefined,
    figure: mode === 'downloading' || mode === 'paused' ? <><AnimatedNumber value={Math.floor(progress * 100)} />%</> : undefined,
    progress: mode === 'downloading' || mode === 'paused' ? progress : undefined,
    meta,
    metaTitle: mode === 'error' ? meta : undefined,
    open: { label: place === 'starter' ? t('{title}. Show it in Get a model', { title }) : place === 'setup' ? t('{title}. Show it in Workflows', { title }) : t('{title}. Show it in model setup', { title }), run: () => { open(); } },
    openHint: place === 'starter' ? t('Show in Get a model') : place === 'setup' ? t('Show in Workflows') : t('Show'),
    controls,
    action: mode === 'canceled' ? { label: t("Undo"), run: () => { islandActions.undoCancel().catch(() => downloads.refresh()); } } : undefined,
    dismiss: mode === 'canceled' ? { label: t("Discard now"), title: t("Discard now"), run: islandActions.commitCancel }
      : mode === 'paused' ? { label: t("Hide. It stays paused"), title: t("Hide. It stays paused"), run: islandActions.forgetHeld }
      : mode !== 'downloading' ? { label: t("Dismiss"), run: dismiss } : undefined,
    expire: mode === 'ready' ? { after: READY_HOLD_MS, run: () => setFlash(null) } : undefined
  };
}
