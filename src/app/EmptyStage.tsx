import { formatList, t } from '../i18n/core.js';
import { rich, useLanguage } from '../i18n/react';
import React, { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, FolderSearch, Plug, RefreshCw } from 'lucide-react';
import { githubUrl } from './constants';
import { EmptyMark } from './EmptyMark';
import { CONNECT_MS, OfflineMark } from './OfflineMark';
import { cn } from './format';
import { useThisComputer } from './device';
import { RestartEtaText } from './ComfyRestart';

/**
 * What an empty gallery shows, and how it moves between states:
 *
 *   waiting     nothing yet: the first ComfyUI check has not answered
 *               (past a moment, "Looking for ComfyUI…")
 *   offline     the plug that keeps trying
 *   connecting  ComfyUI answered: the plug snaps in and the socket warms up
 *   morph       the offline scene dissolves while the empty canvas develops
 *   empty       the blank canvas that keeps developing a picture
 *
 * The phases run on timers here, not on anything the canvases report, so a
 * scene that cannot draw (no WebGL, a lost context) never holds the app up.
 * Going offline again at any point returns straight to the offline scene.
 */
type Phase = 'waiting' | 'offline' | 'connecting' | 'morph' | 'empty';

/** When the empty canvas starts developing under the dissolving plug. */
const MORPH_AT = 420;
/** "Connected" stays readable a little longer than the scene takes. */
const CONNECTED_COPY_MS = 1500;

export function EmptyStage({ known, offline, restarting = false, device, retrying, onRetry, onOpenConnection, comfyUrl, nearby = [], onNoComfy, noModels = false, onFindModels, starter }: {
  known: boolean;
  offline: boolean;
  /** ComfyUI is down because it was asked to restart: the same scene, calmer words. */
  restarting?: boolean;
  device?: string;
  retrying: boolean;
  onRetry: () => void;
  onOpenConnection: () => void;
  /** Shown when offline, so it is clear where HEISS UI is looking. */
  comfyUrl?: string;
  /** Other addresses on this computer HEISS UI tries by itself (ComfyUI Desktop's port). */
  nearby?: string[];
  /** Opens the "No ComfyUI yet?" sheet. */
  onNoComfy?: () => void;
  /** Connected, but nothing HEISS UI can run: the next step is a model, not a prompt. */
  noModels?: boolean;
  onFindModels?: () => void;
  /** The "pick a first model" cards, shown when ComfyUI has no model HEISS UI can run. */
  starter?: React.ReactNode;
}) {
  useLanguage();
  const thisComputer = useThisComputer();
  const [phase, setPhase] = useState<Phase>(!known ? 'waiting' : offline ? 'offline' : 'empty');
  const [connectedAt, setConnectedAt] = useState<number | null>(null);
  const [offlineRun, setOfflineRun] = useState(0);
  const [sayConnected, setSayConnected] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  useEffect(() => {
    if (!known) return;
    const timers: number[] = [];
    const current = phaseRef.current;
    if (offline) {
      if (current !== 'offline') {
        // A fresh plug each time it goes offline, trying from the start.
        setOfflineRun((run) => run + 1);
        setConnectedAt(null);
        setSayConnected(false);
        setPhase('offline');
      }
    } else if (current === 'offline') {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduce) {
        setPhase('empty');
      } else {
        setConnectedAt(performance.now());
        setSayConnected(true);
        setPhase('connecting');
        timers.push(window.setTimeout(() => setSayConnected(false), CONNECTED_COPY_MS));
        timers.push(window.setTimeout(() => setPhase('morph'), MORPH_AT));
        timers.push(window.setTimeout(() => setPhase('empty'), CONNECT_MS + 60));
      }
    } else if (current === 'waiting') {
      setPhase('empty');
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [known, offline]);

  const showPlug = phase === 'offline' || phase === 'connecting' || phase === 'morph';
  const showCanvas = phase === 'morph' || phase === 'empty';
  // The first check usually answers at once; only a slow one says it is looking.
  const [slowFirstCheck, setSlowFirstCheck] = useState(false);
  useEffect(() => {
    if (phase !== 'waiting') return;
    const timer = window.setTimeout(() => setSlowFirstCheck(true), 700);
    return () => window.clearTimeout(timer);
  }, [phase]);
  const copy = phase === 'offline' ? 'offline' : sayConnected ? 'connected' : phase === 'empty' ? 'empty' : phase === 'waiting' && slowFirstCheck ? 'looking' : '';
  const where = comfyUrl ? comfyUrl.replace(/^https?:\/\//, '') : '';
  // The other usual ports HEISS UI tries on its own, as ":8000".
  const ports = nearby.map((address) => /:(\d+)$/.exec(address)?.[1]).filter((port): port is string => Boolean(port));
  const code = (text: React.ReactNode) => <code className="stage-code">{text}</code>;
  const checking = !where ? null : ports.length
    ? rich('Checking <code>{address}</code> and port {ports}.', { code, address: where, ports: formatList(ports) })
    : rich('Checking <code>{address}</code>.', { code, address: where });

  return (
    <section className="gallery">
      <div className={cn('empty stage-empty', `is-${phase}`)} aria-live="polite">
        <div className="stage-mark">
          {showPlug ? <OfflineMark key={`plug-${offlineRun}`} className="stage-layer" connectedAt={connectedAt} /> : null}
          {showCanvas ? <EmptyMark className="stage-layer" /> : null}
        </div>
        <div className="stage-copy" key={`${copy}${restarting ? "-restarting" : ""}`}>
          {copy === 'offline' && restarting ? (
            <>
              <h2>{t("Restarting ComfyUI")}</h2>
              <p>{t("It picks up new nodes and model folders, then reconnects.")}{" "}<RestartEtaText fallback={t("Usually a few seconds.")} /></p>
            </>
          ) : copy === 'looking' ? (
            <>
              <h2>{t("Looking for ComfyUI…")}</h2>
              {where ? <p>{checking}</p> : null}
            </>
          ) : copy === 'offline' ? (
            <>
              <h2>{retrying ? t("Looking for ComfyUI…") : t("ComfyUI is offline")}</h2>
              <p>{t("Start ComfyUI and it connects.")}{checking ? <> {checking}</> : null}</p>{/* i18n-ignore: two whole sentences */}
              <div className="empty-actions">
                <button className="reconnect-btn primary" onClick={onRetry} disabled={retrying} aria-busy={retrying || undefined}><RefreshCw size={13} className={cn(retrying && 'spin')} /> {retrying ? t("Checking…") : t("Check again")}</button>
                {thisComputer ? <button className="reconnect-btn" onClick={onOpenConnection}><Plug size={13} /> {t("Change address")}</button> : null}
              </div>
              {onNoComfy
                ? <button type="button" className="stage-link" onClick={onNoComfy}>{t("No ComfyUI yet?")}</button>
                : <a className="stage-link" href="https://www.comfy.org/download" target="_blank" rel="noreferrer">{t("No ComfyUI yet?")}{" "}<ExternalLink size={11} /></a>}
            </>
          ) : copy === 'connected' ? (
            <>
              <h2 className="stage-connected"><span><Check size={12} strokeWidth={3} /></span> {t("Connected")}</h2>{/* i18n-ignore: a check mark and its word */}
              <p>{device ? t('ComfyUI on {device}', { device }) : t("ComfyUI is ready.")}</p>
            </>
          ) : copy === 'empty' && noModels && starter && thisComputer ? (
            <>
              <h2>{t("Choose a first model")}</h2>
              <p>{t("It downloads with everything it needs.")}{onFindModels ? <> {rich('Already have models on this computer? <a>Find them</a>.', { a: (text) => <button type="button" className="stage-inline-link" onClick={onFindModels}>{text}</button> })}</> : null}</p>
              {starter}
            </>
          ) : copy === 'empty' && noModels ? (
            <>
              <h2>{t("No models yet")}</h2>
              <p>{thisComputer ? t("Put a checkpoint or diffusion model in ComfyUI’s models folder, or find models elsewhere on this computer.") : t("Add a checkpoint or diffusion model to ComfyUI on the computer running HEISS UI, and it shows up here.")}</p>
              <div className="empty-actions">
                {onFindModels && thisComputer ? <button className="reconnect-btn primary" onClick={onFindModels}><FolderSearch size={13} /> {t("Find models")}</button> : null}
                <a className="reconnect-btn" href={`${githubUrl}#supported-models`} target="_blank" rel="noreferrer"><ExternalLink size={13} /> {t("Which models work")}</a>
              </div>
            </>
          ) : copy === 'empty' ? (
            <>
              <h2>{t("No outputs yet")}</h2>
              <p>{t("Write a prompt below to start.")}</p>
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}
