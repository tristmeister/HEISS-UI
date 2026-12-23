import { fromServer, t, tn } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Fingerprint, KeyRound } from 'lucide-react';
import { Modal } from './Modal';
import { VaultHero, type VaultHeroStage } from './VaultHero';
import { LockMark, type LockMarkStage } from './LockMark';
import { useAtComputer } from './device';
import { cn } from './format';
import type { HiddenState } from './useHidden';

function heroStageFor(hidden: HiddenState): VaultHeroStage {
  if (hidden.unlockStage === "opening" || hidden.unlocked) return "unlocking";
  if (hidden.unlockStage === "failed") return "error";
  if (hidden.unlockStage === "asking") return "scanning";
  return "locked";
}

/**
 * The ways in, in order of ease: the device's own biometrics when a passkey is
 * set up here, the password always. Enter on the password, or one click.
 */
function UnlockControls({ hidden, autoFocus = false, compact = false }: { hidden: HiddenState; autoFocus?: boolean; compact?: boolean }) {
  useLanguage();
  const { support, usablePasskey, unlockStage, unlockError } = hidden;
  const method = support?.label ? t(support.label) : "";
  const biometric = Boolean(usablePasskey && support?.available);
  const [usePassword, setUsePassword] = useState(!biometric);
  const [password, setPassword] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const working = unlockStage === "asking" || unlockStage === "checking" || unlockStage === "opening";

  useEffect(() => { if (!biometric) setUsePassword(true); }, [biometric]);
  useEffect(() => {
    if (usePassword && autoFocus) window.setTimeout(() => inputRef.current?.focus(), 80);
  }, [autoFocus, usePassword]);
  // A wrong password is cleared and selected, ready for the next try.
  useEffect(() => {
    if (unlockStage !== "failed") return;
    setPassword("");
    inputRef.current?.focus();
  }, [unlockStage]);

  const submit = async () => {
    if (!password || working) return;
    await hidden.unlockPassword(password);
  };

  return (
    <div className={cn("hidden-unlock", compact && "is-compact")}>
      {biometric && !usePassword ? (
        <button type="button" className="hidden-unlock-primary" onClick={() => hidden.unlockBiometric()} disabled={working}>
          <Fingerprint size={17} />
          <span>{unlockStage === "asking" ? t("Waiting for {method}…", { method }) : unlockStage === "checking" ? t("Opening…") : t("Unlock with {method}", { method })}</span>
        </button>
      ) : (
        <form className={cn("hidden-unlock-field", unlockStage === "failed" && "is-wrong")} onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <KeyRound size={14} aria-hidden="true" />
          <input
            ref={inputRef}
            className="is-framed"
            type="password"
            autoComplete="current-password"
            aria-label={t("Hidden password")}
            placeholder={t("Password")}
            value={password}
            disabled={working}
            onChange={(event) => { setPassword(event.target.value); if (unlockStage === "failed") hidden.setUnlockStage("idle"); }}
          />
          <button type="submit" disabled={!password || working} aria-label={t("Unlock")}>{unlockStage === "checking" ? "…" : t("Unlock")}</button>
        </form>
      )}
      <div className="hidden-unlock-meta" aria-live="polite">
        {unlockStage === "failed" && unlockError ? <span className="is-error">{fromServer(unlockError)}</span> : null}
        {biometric ? (
          <button type="button" className="hidden-unlock-switch" onClick={() => { setUsePassword((value) => !value); hidden.setUnlockStage("idle"); }}>
            {usePassword ? t("Use {method}", { method }) : t("Use password")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function lockStageFor(hidden: HiddenState): LockMarkStage {
  if (hidden.unlockStage === "opening" || hidden.unlocked) return "opening";
  if (hidden.unlockStage === "failed") return "failed";
  if (hidden.unlockStage === "asking") return "asking";
  return "locked";
}

/**
 * Hidden, locked: the gallery gives way to the lock, set like the empty and
 * offline states. Nothing about what is inside shows, not a count, not a
 * blurred thumbnail. Unlocking springs the shackle and the gallery fades in.
 */
export function HiddenLockScreen({ hidden, onLeave, onSetup }: { hidden: HiddenState; onLeave: () => void; onSetup: () => void }) {
  useLanguage();
  const stage = lockStageFor(hidden);
  const notSetUp = !hidden.enabled;
  // Hidden is made on the computer it lives on; other devices can only say where.
  const atComputer = useAtComputer();
  return (
    <motion.section
      className={cn("hidden-lockscreen", `is-${stage}`)}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
    >
      <div className="empty stage-empty hidden-lock-stage">
        <div className="stage-mark"><LockMark className="stage-layer" stage={notSetUp ? "locked" : stage} /></div>
        <div className="stage-copy">
          <h2>{notSetUp ? t("Hidden") : stage === "opening" ? t("Unlocked") : t("Hidden is locked")}</h2>
          <p>{notSetUp
            ? atComputer ? t("Images you keep to yourself, encrypted on this computer.") : t("Images you keep to yourself. Set up Hidden on the computer running HEISS UI.")
            : hidden.usablePasskey && hidden.support?.available ? t("Unlock with {method} or your password.", { method: t(hidden.support.label) }) : t("Enter your password to unlock.")}</p>
          <div className="empty-actions">
            {notSetUp && !atComputer ? <div className="hidden-unlock-spacer" /> : notSetUp ? (
              <div className="hidden-unlock">
                <button type="button" className="hidden-unlock-primary" onClick={onSetup}><span>{t("Set up Hidden")}</span></button>
              </div>
            ) : stage !== "opening" ? <UnlockControls hidden={hidden} autoFocus /> : <div className="hidden-unlock-spacer" />}
          </div>
        </div>
      </div>
      <button type="button" className="hidden-lockscreen-back" onClick={onLeave}><ArrowLeft size={14} />{t("Gallery")}</button>
    </motion.section>
  );
}

/** Unlocking from anywhere else, such as hiding an image while Hidden is locked. */
export function HiddenUnlockSheet({ hidden }: { hidden: HiddenState }) {
  useLanguage();
  const stage = heroStageFor(hidden);
  const busy = hidden.unlockStage === "asking" || hidden.unlockStage === "checking" || hidden.unlockStage === "opening";
  const what = hidden.intent?.kind === "hide" ? tn(hidden.intent.items.length, "Unlock to hide this image.", "Unlock to hide these {n} images.") : hidden.intent?.kind === "generate" ? t("Unlock to generate into it.") : t("Hidden is locked.");
  return (
    <Modal
      open={hidden.unlockOpen}
      onOpenChange={(open) => { if (!open) { hidden.setUnlockOpen(false); hidden.takeIntent(); } }}
      size="form"
      busy={busy}
      className="upscale-modal hidden-modal hidden-unlock-modal"
      hero={<div className="upscale-hero-wrap hidden-hero-wrap is-short"><VaultHero className="upscale-hero hidden-hero" stage={stage} /></div>}
      title={stage === "unlocking" ? t("Unlocked") : t("Unlock Hidden")}
      description={stage === "unlocking" ? t("Opening…") : what}
    >
      {stage !== "unlocking" ? <UnlockControls hidden={hidden} autoFocus compact /> : <div className="hidden-unlock-spacer" />}
    </Modal>
  );
}
