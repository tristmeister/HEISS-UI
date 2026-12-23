import { formatList, fromServer, msg, t } from '../i18n/core.js';
import { rich, useLanguage } from '../i18n/react';
import React, { useEffect, useState } from 'react';
import { Check, ExternalLink, FolderOpen, RefreshCw } from 'lucide-react';
import { Modal } from './Modal';
import { NodeInstall } from './NodeInstall';
import { UpscaleHero } from './UpscaleHero';
import { useThisComputer } from './device';
import { cn } from './format';
import { formatBytes, upscaleEfforts, upscaleQualityLabel } from './useUpscale';
import type { UpscaleSetup, UpscaleSetupStage } from './useUpscale';
import type { UpscaleInstall, UpscaleInstallFile, UpscaleQuality, UpscaleStatus } from './types';
import { SafeImg } from './SafeImg';
import { mediaUrl } from './mediaUrl';
import type { ShowToast } from './toast';

// Until the server reports the pack, the same entry as server/node-packs.js.
const seedvr2Pack = { id: "seedvr2", name: "SeedVR2", repository: "https://github.com/numz/ComfyUI-SeedVR2_VideoUpscaler.git", search: "SeedVR2" };

const STEPS = [
  { label: msg("Nodes"), stages: ["checking", "offline", "nodes"] },
  { label: msg("Model"), stages: ["models", "downloading", "error"] },
  { label: msg("Check##step"), stages: ["verifying"] }
] as const;

/** Three steps joined by a dotted run of cells; the active one smoulders. */
function SetupSteps({ stage }: { stage: UpscaleSetupStage }) {
  useLanguage();
  const current = stage === "ready" ? STEPS.length : STEPS.findIndex((step) => (step.stages as readonly string[]).includes(stage));
  return (
    <ol className="upscale-stepper" aria-label={t("Setup steps")}>
      {STEPS.map((step, index) => {
        const state = index < current ? "done" : index === current ? "active" : "todo";
        return (
          <li key={step.label} className={`is-${state}`} aria-current={state === "active" ? "step" : undefined}>
            <i aria-hidden="true">{state === "done" ? <Check size={10} strokeWidth={3} /> : null}</i>
            <span>{t(step.label)}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** A progress bar cut into cells, so it reads as the same material as the hero. */
export function CellBar({ value, tone = "ember" }: { value: number; tone?: "ember" | "done" }) {
  return (
    <div className={cn("cell-bar", tone === "done" && "is-done")} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}>
      <div style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  );
}

/** "Checked 3s ago" that keeps counting while setup waits on ComfyUI. */
export function Watcher({ children, lastChecked }: React.PropsWithChildren<{ lastChecked?: number }>) {
  useLanguage();
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const ago = lastChecked ? Math.max(0, Math.round((Date.now() - lastChecked) / 1000)) : null;
  return (
    <div className="upscale-watcher" role="status">
      <i aria-hidden="true" />
      <span>{children}</span>
      {ago !== null ? <em>{ago < 2 ? t("just now") : t("{seconds}s ago", { seconds: ago })}</em> : null}
    </div>
  );
}

function speedLine(bytesPerSecond: number, seconds: number) {
  const speed = formatBytes(bytesPerSecond);
  if (!Number.isFinite(seconds) || seconds <= 0) return t("{speed}/s", { speed });
  if (seconds < 60) return t("{speed}/s · under a minute left", { speed });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("{speed}/s · about {minutes} min left", { speed, minutes });
  const hours = Math.floor(minutes / 60);
  return t("{speed}/s · about {hours} h {minutes} min left", { speed, hours, minutes: minutes % 60 });
}

function fileLine(file: UpscaleInstallFile) {
  switch (file.phase) {
    case "queued": return t("Waiting");
    case "resuming": return t("Checking the partial download");
    case "retrying": return t("Connection dropped, retrying");
    case "verifying": return t("Checking the file");
    case "verified": return t("Verified");
    default: return t("{done} of {total}", { done: formatBytes(file.bytes), total: formatBytes(file.totalBytes) });
  }
}

const copyFor = (stage: UpscaleSetupStage, quality: string, pending: boolean, fallback: string): { title: string; description: string } => {
  switch (stage) {
    case "checking": return { title: t("Setting up smart upscale"), description: t("Checking ComfyUI…") };
    case "offline": return { title: t("Waiting for ComfyUI"), description: t("Start ComfyUI to continue.") };
    case "nodes": return { title: t("Add SeedVR2 to ComfyUI"), description: t("Smart upscale runs on the SeedVR2 nodes. Install them through ComfyUI-Manager or a terminal.") };
    case "models": return { title: t("Download the upscale model"), description: fallback
      ? t("{quality} upscaling needs its SeedVR2 weights, a one-time download from Hugging Face. Until then it uses {fallback}.", { quality: upscaleQualityLabel(quality), fallback })
      : t("{quality} upscaling needs its SeedVR2 weights, a one-time download from Hugging Face.", { quality: upscaleQualityLabel(quality) }) };
    case "downloading": return { title: t("Downloading SeedVR2"), description: pending ? t("The image upscales when this finishes. The download continues if you close this.") : t("The download continues if you close this.") };
    case "verifying": return { title: t("Checking the download"), description: t("Making sure the files are complete.") };
    case "ready": return fallback && !pending
      ? { title: t("Ready with a fallback model"), description: t("{quality} works, but not with its own model.", { quality: upscaleQualityLabel(quality) }) }
      : { title: t("Smart upscale is ready"), description: pending ? t("Starting the upscale.") : t("Every finished image has an upscale arrow in its corner.") };
    case "error": return { title: t("The download stopped"), description: t("Try again to resume.") };
  }
};

export function UpscaleSetupDialog({
  setup,
  status,
  install,
  reason,
  quality,
  comfyUrl,
  onQualityChange,
  onOpenLibrary,
  showToast
}: {
  setup: UpscaleSetup;
  status: UpscaleStatus | null;
  install: UpscaleInstall;
  reason: string;
  quality: UpscaleQuality;
  comfyUrl?: string;
  onQualityChange: (quality: UpscaleQuality) => void;
  onOpenLibrary: () => void;
  showToast: ShowToast;
}) {
  useLanguage();
  const { stage, pending } = setup;
  // Downloads land on the computer HEISS UI runs on, so only it (or a device trusted with admin) starts them.
  const admin = useThisComputer();
  const progress = install?.totalBytes ? (install.receivedBytes || 0) / install.totalBytes : 0;
  const fallback = status?.substituting ? status.fallbackFile || t("another installed SeedVR2 weight") : "";
  const { title, description } = copyFor(stage, quality, Boolean(pending), fallback);
  const close = setup.closeSetup;
  const later = <button className="btn is-ghost" onClick={close}>{stage === "downloading" ? t("Continue in background") : t("Not now")}</button>;
  const recheck = <button className="btn" onClick={() => setup.recheck()}><RefreshCw size={13} />{t("Check again")}</button>;

  const missingModels = (status?.models || []).filter((model) => !model.present);
  const remaining = missingModels.reduce((sum, model) => sum + model.bytes - (model.partialBytes || 0), 0);
  const resumable = missingModels.some((model) => model.partialBytes > 0);
  const freeBytes = status?.freeBytes ?? null;
  const tooBig = freeBytes !== null && freeBytes < remaining + 512 * 1024 ** 2;

  let body: React.ReactNode = null;
  let footer: React.ReactNode = later;

  if (stage === "checking") {
    body = <Watcher>{t("Checking ComfyUI…")}</Watcher>;
  } else if (stage === "offline") {
    body = (
      <>
        <Watcher lastChecked={setup.lastChecked}>{comfyUrl ? rich("Waiting for ComfyUI at <code>{address}</code>", { address: comfyUrl.replace(/^https?:\/\//, "") }) : t("Waiting for ComfyUI")}</Watcher>
        {reason && !/offline/i.test(reason) ? <p className="upscale-fine">{fromServer(reason)}</p> : null}
      </>
    );
    footer = <>{later}{recheck}</>;
  } else if (stage === "nodes") {
    body = (
      <>
        <NodeInstall
          pack={status?.nodeSetup?.pack || seedvr2Pack}
          plan={status?.nodeSetup}
          managerHint={status?.nodeSetup?.manager}
          autoInstall={status?.nodeSetup?.autoInstall}
          showToast={showToast}
          onRestarted={() => setup.recheck()}
        />
        <Watcher lastChecked={setup.lastChecked}>{t("Waiting for the SeedVR2 nodes…")}</Watcher>
        {status?.detectedNodes?.length ? (
          <p className="upscale-fine">{t("A different or older SeedVR2 pack is installed ({nodes}). Smart upscale needs the one above.", { nodes: formatList(status.detectedNodes) })}</p>
        ) : null}
      </>
    );
    footer = (
      <>
        {later}
        {recheck}
        {comfyUrl ? <a className="btn is-primary" href={comfyUrl} target="_blank" rel="noreferrer">{t("Open ComfyUI")} <ExternalLink size={13} /></a> : null}
      </>
    );
  } else if (stage === "models") {
    body = !admin ? (
      <div className="upscale-callout">
        <strong>{t("The upscale model downloads on the computer running HEISS UI.")}</strong>
        <span>{t("Set up smart upscale there, and it works here too.")}</span>
      </div>
    ) : !status?.canDownload ? (
      <div className="upscale-callout">
        <strong>{t("The models folder isn’t set yet.")}</strong>
        <span>{t("Set ComfyUI’s output folder in Settings › Library, and the models folder next to it is found automatically.")}</span>
      </div>
    ) : (
      <>
        <div className="upscale-efforts" role="radiogroup" aria-label={t("Upscale effort")}>
          {upscaleEfforts.map((effort) => {
            const label = t(effort.label);
            return <button
              key={effort.value}
              type="button"
              role="radio"
              aria-checked={quality === effort.value}
              className={cn(quality === effort.value && "is-active")}
              onClick={() => onQualityChange(effort.value)}
            >
              <strong>{label}<em>{effort.scale}</em></strong>
              <span>{effort.model}</span>
              <small>{formatBytes(effort.downloadBytes)}</small>
            </button>;
          })}
        </div>
        <ul className="upscale-files">
          {missingModels.map((model) => (
            <li key={model.file}>
              <div>
                <strong>{model.label}{model.detail ? <em>{model.detail}</em> : null}</strong>
                <code>{model.file}</code>
              </div>
              <span>{model.partialBytes ? t("{size} left", { size: formatBytes(model.bytes - model.partialBytes) }) : formatBytes(model.bytes)}</span>
            </li>
          ))}
        </ul>
        <div className={cn("upscale-dest", tooBig && "is-short")}>
          <FolderOpen size={14} aria-hidden="true" />
          <code title={status.modelDir}>{status.modelDir}</code>
          {freeBytes !== null ? <span>{t("{size} free", { size: formatBytes(freeBytes) })}</span> : null}
        </div>
        {tooBig ? <p className="upscale-fine is-warn">{t("Free up {size} on that drive, or pick a lighter effort.", { size: formatBytes(remaining + 512 * 1024 ** 2 - freeBytes!) })}</p> : null}
        {setup.startError ? <p className="upscale-fine is-warn">{fromServer(setup.startError)}</p> : null}
      </>
    );
    footer = !admin ? later : status?.canDownload ? (
      <>
        {later}
        <button className="btn is-primary" onClick={setup.startDownload} disabled={tooBig || !missingModels.length}>
          {resumable ? t("Resume · {size} left", { size: formatBytes(remaining) }) : t("Download {size}", { size: formatBytes(remaining) })}
        </button>
      </>
    ) : (
      <>{later}<button className="btn is-primary" onClick={onOpenLibrary}>{t("Open Library settings")}</button></>
    );
  } else if (stage === "downloading" || stage === "verifying") {
    const files = install?.files || [];
    const speed = install?.bytesPerSecond || 0;
    const eta = speed > 0 ? ((install?.totalBytes || 0) - (install?.receivedBytes || 0)) / speed : 0;
    body = (
      <>
        {stage === "downloading" ? (
          <div className="upscale-meter">
            <strong>{Math.floor(progress * 100)}<small>%</small></strong>
            <div>
              <span>{t("{done} of {total}", { done: formatBytes(install?.receivedBytes), total: formatBytes(install?.totalBytes) })}</span>
              <span>{speed > 0 ? speedLine(speed, eta) : t("Connecting to Hugging Face")}</span>
            </div>
          </div>
        ) : (
          <Watcher>{t("Checking that ComfyUI can load the new weights")}</Watcher>
        )}
        <ul className="upscale-files is-live">
          {files.map((file) => {
            const done = stage === "verifying" || file.phase === "verified";
            return (
              <li key={file.file} className={cn(done && "is-done")}>
                <div>
                  <strong>{file.label}{file.detail ? <em>{file.detail}</em> : null}</strong>
                  <CellBar value={done ? 1 : file.totalBytes ? file.bytes / file.totalBytes : 0} tone={done ? "done" : "ember"} />
                </div>
                <span>{done ? <><Check size={12} strokeWidth={3} />{t("Verified")}</> : fileLine(file)}</span>
              </li>
            );
          })}
        </ul>
      </>
    );
    footer = stage === "downloading" ? (
      <>
        {admin ? <button className="btn is-ghost" onClick={setup.cancelInstall}>{t("Cancel")}</button> : null}
        <button className="btn is-primary" onClick={close}>{t("Continue in background")}</button>
      </>
    ) : null;
  } else if (stage === "ready") {
    body = pending ? (
      <div className="upscale-pending">
        <SafeImg src={mediaUrl(pending.thumbnailUrl || pending.url, pending)} draggable={false} />
        <div>
          <strong>{t("Upscaling with {quality}", { quality: upscaleQualityLabel(quality) })}</strong>
          <span>{t("It appears on the tile when it’s done.")}</span>
        </div>
      </div>
    ) : fallback ? (
      <div className="upscale-callout is-warn">
        <strong>{t("{quality} is using {fallback}", { quality: upscaleQualityLabel(quality), fallback })}</strong>
        <span>{t("Its own weights aren’t downloaded, so it uses one you already have. Results can look different.")}</span>
      </div>
    ) : null;
    footer = pending ? null : fallback && admin ? (
      <>
        <button className="btn is-ghost" onClick={close}>{t("Keep the fallback")}</button>
        <button className="btn is-primary" onClick={setup.downloadOwnModel}>{t("Download {quality} · {size}", { quality: upscaleQualityLabel(quality), size: formatBytes(status?.downloadBytes) })}</button>
      </>
    ) : <button className="btn is-primary" onClick={close}>{t("Done")}</button>;
  } else if (stage === "error") {
    body = <div className="upscale-callout is-danger"><strong>{fromServer(install?.error) || t("The download failed.")}</strong></div>;
    footer = admin ? <>{later}<button className="btn is-primary" onClick={setup.startDownload}>{t("Try again")}</button></> : later;
  }

  return (
    <Modal
      open={setup.open}
      onOpenChange={(next) => { if (!next) close(); }}
      size="form"
      className="upscale-modal"
      hero={
        <div className="upscale-hero-wrap">
          <UpscaleHero className="upscale-hero" stage={stage} progress={progress} />
          <SetupSteps stage={stage} />
        </div>
      }
      title={title}
      description={description}
      footer={footer}
    >
      <div className="upscale-body" key={stage}>{body}</div>
    </Modal>
  );
}
