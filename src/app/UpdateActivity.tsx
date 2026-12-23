import { fromServer, t, tn } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import React, { useEffect, useRef, useState } from 'react';
import { AnimatedNumber } from './AnimatedNumber';
import { ARROW } from './UpscaleHero';
import { MiniArrow } from './UpscaleDownloadActivity';
import { cn } from './format';
import { formatBytes } from './useUpscale';
import type { Activity } from './Activities';
import type { UpdateStatus } from './types';
import { useCellGap } from './cells';

/**
 * A new release, offered once, as an activity: the upscale arrow in cells,
 * with a warm pulse rising through it. "Update" downloads in the background
 * while the arrow fills with heat, then "Restart" swaps it in and the page
 * comes back to a note with the arrow lit white.
 *
 * It never speaks about checking: offline, switched off or a failed ask
 * simply means nothing shows. "Later" puts that version away on every device.
 */

const UPDATED_HOLD_MS = 6500;
const ROWS = ARROW.length;
const CELLS = ARROW.flatMap((row, y) => [...row].map((bit, x) => (bit === 'X' ? { x, y } : null)).filter(Boolean)) as Array<{ x: number; y: number }>;
const isEdge = (x: number, y: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => ARROW[y + dy]?.[x + dx] !== 'X');
const releaseNotesUrl = (version: string) => `https://github.com/tristmeister/HEISS-UI/releases/tag/v${version}`;

/** The arrow at rest (a pulse of heat rising through it) or just updated (lit bottom to top). */
function RisingArrow({ mode }: { mode: 'available' | 'updated' }) {
  const gap = useCellGap(0.1);
  return (
    <svg className={cn('udw-arrow', 'uup-arrow', `is-${mode}`)} viewBox="-1 -5 17 21" aria-hidden="true">
      {CELLS.map(({ x, y }) => (
        <rect
          key={`${x}-${y}`}
          x={x + gap}
          y={y + gap}
          width={1 - gap * 2}
          height={1 - gap * 2}
          className={isEdge(x, y) ? 'is-edge' : undefined}
          style={{ animationDelay: `${(ROWS - 1 - y) * (mode === 'updated' ? 38 : 70)}ms` }}
        />
      ))}
    </svg>
  );
}

type UpdateMode = 'available' | 'downloading' | 'verifying' | 'ready' | 'waiting' | 'restarting' | 'updated' | 'error';

/** The update as an activity, or null while there is nothing to say. Hidden while settings (which shows the same) is open. */
export function useUpdateActivity({ status, thisComputer, restarting, justUpdated, running, hiddenSpace, settingsOpen, onUpdate, onRestart, onLater, onDoneUpdated }: {
  status: UpdateStatus | null;
  thisComputer: boolean;
  restarting: boolean;
  justUpdated: string;
  running: number;
  hiddenSpace: boolean;
  settingsOpen: boolean;
  onUpdate: () => void;
  onRestart: () => void;
  onLater: (version: string) => void;
  onDoneUpdated: () => void;
}): Activity | null {
  useLanguage();
  // "Restart" while something renders: wait for it, then restart.
  const [armed, setArmed] = useState(false);
  const [putAway, setPutAway] = useState('');
  const download = status?.download;
  const latest = status?.latest || download?.version || '';

  const restart = useRef(onRestart);
  restart.current = onRestart;
  useEffect(() => {
    if (!armed || running > 0 || download?.status !== 'ready') return;
    setArmed(false);
    restart.current();
  }, [armed, running, download?.status]);

  const errorKey = download?.status === 'error' ? `error:${download.error}` : '';
  let mode: UpdateMode | null = null;
  if (restarting) mode = settingsOpen ? null : 'restarting';
  else if (justUpdated) mode = 'updated';
  else if (!thisComputer || !status?.release || settingsOpen) mode = null;
  else if (download?.status === 'downloading') mode = 'downloading';
  else if (download?.status === 'verifying' || download?.status === 'unpacking') mode = 'verifying';
  else if (download?.status === 'ready') mode = armed ? 'waiting' : putAway === `ready:${latest}` ? null : 'ready';
  else if (download?.status === 'error') mode = putAway === errorKey ? null : 'error';
  else if (status.available && status.canInstall && status.prefs?.autoCheck !== false && status.prefs?.dismissed !== latest && !hiddenSpace && running === 0) mode = 'available';
  if (!mode) return null;

  const received = download?.receivedBytes || 0;
  const total = download?.totalBytes || status?.size || 0;
  const progress = total ? Math.min(1, received / total) : 0;

  const base = { id: 'update', phase: mode, state: 'live' as Activity['state'] };
  const glyph = mode === 'available' || mode === 'updated'
    ? <RisingArrow mode={mode} />
    : mode === 'downloading' ? <MiniArrow mode="downloading" progress={progress} />
    : mode === 'verifying' || mode === 'restarting' ? <MiniArrow mode="verifying" progress={1} />
    : mode === 'error' ? <MiniArrow mode="error" progress={0} />
    : <MiniArrow mode="ready" progress={1} />;

  switch (mode) {
    case 'available':
      return {
        ...base,
        glyph,
        wide: true,
        title: t("HEISS UI {version} is here", { version: latest }),
        meta: status?.highlight
          ? <>{status.highlight}{status.more ? <span className="uup-more"> · {tn(status.more, "{n} more", "{n} more")}</span> : null}</>
          : status?.size ? t('{size}, downloads in the background', { size: formatBytes(status.size) }) : t('Downloads in the background'),
        metaTitle: status?.highlight,
        metaLines: 2,
        action: { label: t("Update"), run: onUpdate },
        dismiss: { label: t("Later"), title: t("Later"), run: () => onLater(latest) }
      };
    case 'downloading':
      return {
        ...base,
        glyph,
        title: t("Updating to {version}", { version: latest }),
        figure: total ? <><AnimatedNumber value={Math.floor(progress * 100)} />%</> : undefined,
        progress,
        meta: total ? t('{received} of {total}', { received: formatBytes(received), total: formatBytes(total) }) : t('Starting the download')
      };
    case 'verifying':
      return { ...base, glyph, title: t("Getting {version} ready", { version: latest }), meta: t("Checking the download") };
    case 'ready':
      return {
        ...base,
        glyph,
        title: t("HEISS UI {version} is ready", { version: latest }),
        meta: running ? tn(running, 'Restarting stops {n} generation', 'Restarting stops {n} generations') : t('Takes a few seconds'),
        action: running ? { label: t("When done"), run: () => setArmed(true) } : { label: t("Restart"), run: onRestart },
        dismiss: { label: t("Dismiss"), run: () => setPutAway(`ready:${latest}`) }
      };
    case 'waiting':
      return {
        ...base,
        glyph,
        title: t("Restarting when done"),
        meta: tn(running, 'After {n} generation finishes', 'After {n} generations finish'),
        action: { label: t("Now"), run: onRestart },
        dismiss: { label: t("Don’t restart"), run: () => setArmed(false) }
      };
    case 'restarting':
      return { ...base, glyph, title: t("Restarting"), meta: t("Back in a few seconds") };
    case 'updated':
      return {
        ...base,
        state: 'done',
        glyph,
        title: t("You’re on HEISS UI {version}", { version: justUpdated }),
        meta: <a className="uup-link" href={releaseNotesUrl(justUpdated)} target="_blank" rel="noreferrer">{t("See what’s new")}</a>,
        dismiss: { label: t("Dismiss"), run: onDoneUpdated },
        expire: { after: UPDATED_HOLD_MS, run: onDoneUpdated }
      };
    case 'error':
      return {
        ...base,
        state: 'error',
        glyph,
        title: t("The update stopped"),
        meta: fromServer(download?.error) || t('The download didn’t finish'),
        metaTitle: fromServer(download?.error),
        action: { label: t("Try again"), run: onUpdate },
        dismiss: { label: t("Dismiss"), run: () => setPutAway(errorKey) }
      };
  }
}
