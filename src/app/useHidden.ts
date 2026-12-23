import { fromServer, msg, t, tn } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, apiJson } from './api';
import { useAtComputer } from './device';
import { forgetDeviceSecret, hasDeviceSecret, keepDeviceSecret, passkeyCancelled, passkeySupport, platformLabel, registerPasskey, unlockWithPasskey, type PasskeyOption, type PasskeySupport } from './passkeys';
import type { GalleryItem, PrivacyStatus } from './types';
import type { GallerySpace } from './useGalleryStore';
import type { ShowToast } from './toast';


/** How long Hidden stays open without anyone touching the page. 0: until the browser forgets. Labels are shown with t(). */
export const autoLockChoices = [
  { value: 5, label: msg("5 min") },
  { value: 15, label: msg("15 min") },
  { value: 60, label: msg("1 hour") },
  { value: 0, label: msg("Never##auto-lock") }
] as const;

/** What was asked for before Hidden could do it: done the moment it can. */
export type HiddenIntent = { kind: "enter" } | { kind: "hide"; items: GalleryItem[] } | { kind: "generate" };

export type HiddenUnlockStage = "idle" | "asking" | "checking" | "opening" | "failed";

const activityKey = "heiss-ui:hidden-activity";
const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export function useHidden({ autoLockMinutes, showToast }: { autoLockMinutes: number; showToast: ShowToast }) {
  const language = useLanguage();
  const [status, setStatus] = useState<PrivacyStatus | null>(null);
  const [space, setSpaceState] = useState<GallerySpace>("gallery");
  const [support, setSupport] = useState<PasskeySupport | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [unlockStage, setUnlockStage] = useState<HiddenUnlockStage>("idle");
  const [unlockError, setUnlockError] = useState("");
  const [intent, setIntent] = useState<HiddenIntent | null>(null);
  const [busy, setBusy] = useState(false);

  const enabled = Boolean(status?.enabled);
  // Only the computer HEISS UI runs on can create Hidden.
  const atComputer = useAtComputer();
  const unlocked = Boolean(status?.unlocked);
  const hasPasskey = (status?.passkeys?.length || 0) > 0;
  // A device passkey only works in the browser that kept its secret, so "Unlock
  // with Touch ID" is only offered where at least one passkey can actually answer.
  const [usablePasskey, setUsablePasskey] = useState(false);
  useEffect(() => {
    let live = true;
    const passkeys = status?.passkeys || [];
    Promise.all(passkeys.map((passkey) => passkey.kind === "device" ? hasDeviceSecret(passkey.id).catch(() => false) : Promise.resolve(true)))
      .then((answers) => { if (live) setUsablePasskey(answers.some(Boolean)); });
    return () => { live = false; };
  }, [status?.passkeys]);
  // Never ask the server for more than the idle window, so a forgotten tab locks itself even if this page is gone.
  const sessionSeconds = autoLockMinutes > 0 ? Math.max(60 * 60, autoLockMinutes * 60 * 4) : 60 * 60 * 24 * 30;

  const refresh = useCallback(async () => {
    try {
      const next = await apiJson<PrivacyStatus>("/api/privacy/status");
      setStatus(next);
      return next;
    } catch {
      setStatus(null);
      return null;
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  // Its name and reason are in the interface language, so asked again when that changes.
  useEffect(() => { passkeySupport().then(setSupport).catch(() => null); }, [language]);

  const setSpace = useCallback((next: GallerySpace) => setSpaceState(next), []);

  /** The lock screen shows in Hidden itself; elsewhere a sheet asks. */
  const requestUnlock = useCallback((next: HiddenIntent | null) => {
    setIntent(next);
    setUnlockError("");
    setUnlockStage("idle");
    if (next?.kind !== "enter") setUnlockOpen(true);
  }, []);

  const opened = useCallback((next: PrivacyStatus) => {
    setUnlockStage("opening");
    setStatus(next);
    // The lock gets its moment before the pictures come in.
    window.setTimeout(() => {
      setUnlockOpen(false);
      setUnlockStage("idle");
    }, 600);
  }, []);

  const failed = useCallback((message: string) => {
    setUnlockStage("failed");
    setUnlockError(message);
  }, []);

  const unlockPassword = useCallback(async (password: string) => {
    if (!password) return false;
    setUnlockStage("checking");
    setUnlockError("");
    try {
      opened(await apiJson<PrivacyStatus>("/api/privacy/unlock", json({ password, sessionSeconds })));
      return true;
    } catch (error) {
      failed(error instanceof Error ? fromServer(error.message) : t("That password is incorrect."));
      return false;
    }
  }, [failed, opened, sessionSeconds]);

  // Fetched ahead of time: Safari only shows its Touch ID sheet straight from a
  // click, and a network round trip first would spend that click.
  type Options = { passkeys: PasskeyOption[]; challenge: string };
  const passkeyOptions = useRef<Options | null>(null);
  const passkeyCount = status?.passkeys?.length || 0;
  const fetchOptions = useCallback(() => apiJson<Options>("/api/privacy/passkeys/options"), []);
  useEffect(() => {
    passkeyOptions.current = null;
    if (!enabled || !passkeyCount || unlocked) return;
    fetchOptions().then((data) => { passkeyOptions.current = data; }).catch(() => null);
  }, [enabled, fetchOptions, passkeyCount, unlocked]);

  const unlockBiometric = useCallback(async () => {
    setUnlockStage("asking");
    setUnlockError("");
    try {
      // Each challenge works once; the next try gets a fresh one.
      const options = passkeyOptions.current || await fetchOptions();
      passkeyOptions.current = null;
      fetchOptions().then((data) => { passkeyOptions.current = data; }).catch(() => null);
      const answer = await unlockWithPasskey(options.passkeys, options.challenge);
      setUnlockStage("checking");
      opened(await apiJson<PrivacyStatus>("/api/privacy/passkeys/unlock", json({ ...answer, sessionSeconds })));
      return true;
    } catch (error) {
      if (passkeyCancelled(error)) {
        setUnlockStage("idle");
        return false;
      }
      failed(error instanceof Error ? fromServer(error.message) : t("Couldn’t unlock Hidden. Try again, or use the password."));
      return false;
    }
  }, [failed, fetchOptions, opened, sessionSeconds]);

  const lock = useCallback(async (quiet = false) => {
    try {
      const next = await apiJson<PrivacyStatus>("/api/privacy/lock", { method: "POST" });
      setStatus((current) => ({ ...(current || next), ...next, unlocked: false }));
    } catch (error) {
      if (!quiet) showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t lock Hidden"), "error");
    }
  }, [showToast]);

  // Idle auto-lock: any touch of any open HEISS tab resets the clock, so a
  // forgotten tab never locks Hidden out from under the one in use.
  const lastActive = useRef(Date.now());
  useEffect(() => {
    if (!unlocked || autoLockMinutes <= 0) return;
    let stamped = 0;
    const touch = () => {
      lastActive.current = Date.now();
      if (lastActive.current - stamped < 5000) return;
      stamped = lastActive.current;
      try { localStorage.setItem(activityKey, String(stamped)); } catch { /* this tab's clock still works */ }
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((name) => window.addEventListener(name, touch, { passive: true }));
    lastActive.current = Date.now();
    const timer = window.setInterval(() => {
      let shared = 0;
      try { shared = Number(localStorage.getItem(activityKey) || 0); } catch { /* none */ }
      if (Date.now() - Math.max(lastActive.current, shared) > autoLockMinutes * 60 * 1000) lock(true);
    }, 15_000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, touch));
      window.clearInterval(timer);
    };
  }, [autoLockMinutes, lock, unlocked]);

  /* ---------------------------------------------------------- Setup */

  const createHidden = useCallback(async (password: string) => {
    const next = await apiJson<PrivacyStatus>("/api/privacy/setup", json({ password, sessionSeconds }));
    setStatus(next);
    return next;
  }, [sessionSeconds]);

  /** Adds this device's Touch ID or Windows Hello as a way into Hidden. */
  const addBiometric = useCallback(async (name?: string) => {
    const made = await registerPasskey();
    // Kept by the server under its English name.
    const next = await apiJson<PrivacyStatus & { secret?: string }>("/api/privacy/passkeys", json({ ...made, name: name || platformLabel() }));
    // A device passkey's secret lives only in this browser, sealed under a key it cannot export.
    if (made.mode === "device" && next.secret) await keepDeviceSecret(made.id, next.secret);
    const { secret, ...rest } = next;
    setStatus(rest);
    return rest;
  }, []);

  const removeBiometric = useCallback(async (id: string) => {
    const next = await apiJson<PrivacyStatus>(`/api/privacy/passkeys/${encodeURIComponent(id)}`, { method: "DELETE" });
    await forgetDeviceSecret(id);
    setStatus(next);
  }, []);

  const changePassword = useCallback(async (password: string) => {
    setStatus(await apiJson<PrivacyStatus>("/api/privacy/password", json({ password })));
  }, []);

  const erase = useCallback(async () => {
    const next = await apiJson<PrivacyStatus>("/api/privacy/erase", json({ confirm: "erase" /* i18n-ignore */ }));
    setStatus(next);
    setSpaceState("gallery");
  }, []);

  /* ---------------------------------------------------------- Moving items */

  const hide = useCallback(async (items: GalleryItem[]) => {
    const ids = items.map((item) => item.id);
    setBusy(true);
    try {
      const result = await apiJson<{ moved: number; ids: string[]; hiddenIds?: string[]; failed: Array<{ id: string; error: string }>; leftBehind: number }>("/api/hidden/hide", json({ ids }));
      if (result.failed?.length && !result.moved) showToast(fromServer(result.failed[0].error) || t("Couldn’t hide the image"), "error");
      else if (result.leftBehind) showToast(tn(result.leftBehind, "Hidden, but ComfyUI’s copy couldn’t be removed.", "Hidden, but {n} ComfyUI copies couldn’t be removed."), "warning");
      return result;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        await refresh();
        requestUnlock({ kind: "hide", items });
        return null;
      }
      showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t hide the image"), "error");
      return null;
    } finally {
      setBusy(false);
    }
  }, [refresh, requestUnlock, showToast]);

  const unhide = useCallback(async (items: GalleryItem[]) => {
    setBusy(true);
    try {
      return await apiJson<{ restored: number }>("/api/hidden/unhide", json({ ids: items.map((item) => item.id) }));
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t move it to the gallery"), "error");
      return null;
    } finally {
      setBusy(false);
    }
  }, [showToast]);

  /**
   * The one way into anything Hidden: set it up first, unlock it first, or
   * just do it. Returns true when it can happen right now.
   */
  const ensureReady = useCallback((next: HiddenIntent) => {
    if (!enabled) {
      if (!atComputer) {
        showToast(t("Hidden isn’t set up. Set it up on the computer running HEISS UI."), "warning");
        return false;
      }
      setIntent(next);
      setSetupOpen(true);
      return false;
    }
    if (!unlocked) {
      requestUnlock(next);
      return false;
    }
    return true;
  }, [atComputer, enabled, requestUnlock, showToast, unlocked]);

  const takeIntent = useCallback(() => {
    const current = intent;
    setIntent(null);
    return current;
  }, [intent]);

  return useMemo(() => ({
    status, enabled, unlocked, hasPasskey, usablePasskey, support, busy,
    space, setSpace,
    setupOpen, setSetupOpen,
    unlockOpen, setUnlockOpen, unlockStage, unlockError, setUnlockError, setUnlockStage,
    intent, takeIntent, ensureReady, requestUnlock,
    refresh, unlockPassword, unlockBiometric, lock,
    createHidden, addBiometric, removeBiometric, changePassword, erase,
    hide, unhide
  }), [status, enabled, unlocked, hasPasskey, usablePasskey, support, busy, space, setSpace, setupOpen, unlockOpen, unlockStage, unlockError, intent, takeIntent, ensureReady, requestUnlock, refresh, unlockPassword, unlockBiometric, lock, createHidden, addBiometric, removeBiometric, changePassword, erase, hide, unhide]);
}

export type HiddenState = ReturnType<typeof useHidden>;
