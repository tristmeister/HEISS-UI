import { fromServer, locale, t, tn } from '../i18n/core.js';
import { rich, useLanguage } from '../i18n/react';
import React from 'react';
import { Download, Fingerprint, KeyRound, LockKeyhole, Trash2 } from 'lucide-react';
import { BetaTag } from './components';
import { useAtComputer } from './device';
import { cn } from './format';
import { passkeyCancelled, PasskeyWithoutSecretError } from './passkeys';
import { autoLockChoices, type HiddenState } from './useHidden';
import type { ConfirmAction } from './useConfirmation';
import { passwordStrength } from './HiddenSetup';
import type { ShowToast } from './toast';


function when(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString(locale(), { month: "short", day: "numeric", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

/** What a passkey is tied to and when it was added and last used, as far as that's known. */
function passkeyLine(passkey: { kind?: string; createdAt?: string; lastUsedAt?: string }) {
  const added = when(passkey.createdAt);
  const used = when(passkey.lastUsedAt);
  if (passkey.kind === "device") {
    if (added && used) return t("Tied to this browser, added {added}, last used {used}", { added, used });
    if (added) return t("Tied to this browser, added {added}", { added });
    return used ? t("Tied to this browser, last used {used}", { used }) : t("Tied to this browser");
  }
  if (added && used) return t("Added {added}, last used {used}", { added, used });
  if (added) return t("Added {added}", { added });
  return used ? t("Last used {used}", { used }) : "";
}

/**
 * Settings › Hidden. Built from the same Group / Row pieces as every other
 * section; passed in so this file does not re-implement them.
 */
export function HiddenSettings({ hidden, prefs, setPrefs, showToast, confirmAction, Group, Row, Status, Switch }: {
  hidden: HiddenState;
  prefs: { hiddenAutoLockMinutes?: number; hiddenShareWithoutSettings?: boolean };
  setPrefs: (next: { hiddenAutoLockMinutes?: number; hiddenShareWithoutSettings?: boolean }) => void;
  showToast: ShowToast;
  confirmAction: ConfirmAction;
  Group: React.ComponentType<React.PropsWithChildren<{ title?: string; note?: React.ReactNode; tone?: 'danger' }>>;
  Row: React.ComponentType<React.PropsWithChildren<{ label: React.ReactNode; description?: React.ReactNode; stacked?: boolean; disabled?: boolean }>>;
  Status: React.ComponentType<React.PropsWithChildren<{ tone?: 'ok' | 'bad' | 'warn' }>>;
  Switch: React.ComponentType<{ checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }>;
}) {
  useLanguage();
  const { status, support, enabled, unlocked } = hidden;
  const label = support?.label || "Touch ID";
  const [changing, setChanging] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [busy, setBusy] = React.useState("");
  const autoLock = prefs.hiddenAutoLockMinutes ?? 15;
  // The password is only ever changed at the computer Hidden lives on.
  const atComputer = useAtComputer();

  if (!enabled) {
    return (
      <Group>
        <Row label={<Status>{t("Not set up")}</Status>} description={atComputer ? t("Images you keep to yourself, encrypted on this computer. Unlock with a password, Touch ID or Windows Hello.") : t("Images you keep to yourself. Set up Hidden on the computer running HEISS UI.")}>
          {atComputer ? <button className="btn is-primary" onClick={() => { hidden.takeIntent(); hidden.setSetupOpen(true); }}><LockKeyhole size={14} />{t("Set up Hidden")}</button> : null}
        </Row>
      </Group>
    );
  }

  const addBiometric = async () => {
    setBusy("passkey");
    try {
      await hidden.addBiometric();
    } catch (error) {
      if (!passkeyCancelled(error)) showToast(error instanceof PasskeyWithoutSecretError ? t("This browser can’t unlock Hidden with {method}.", { method: label }) : error instanceof Error ? fromServer(error.message) : t("Couldn’t add {method}", { method: label }), "error");
    } finally {
      setBusy("");
    }
  };

  const removeBiometric = async (id: string, name?: string) => {
    if (!await confirmAction({ title: name ? t("Remove {name}?", { name }) : t("Remove this passkey?"), description: t("It can’t unlock Hidden after this. The passkey stays in your password manager until you delete it there."), action: t("Remove"), destructive: true })) return;
    await hidden.removeBiometric(id).catch((error) => showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t remove the passkey"), "error"));
  };

  const savePassword = async () => {
    setBusy("password");
    try {
      await hidden.changePassword(password);
      setPassword("");
      setConfirmPassword("");
      setChanging(false);
      showToast(t("Password changed"), "success");
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t change the password"), "error");
    } finally {
      setBusy("");
    }
  };

  const erase = async () => {
    if (!await confirmAction({ title: t("Erase Hidden?"), description: t("All Hidden images with their prompts and upscales, the password and all passkeys are erased from this computer. This can’t be undone."), action: t("Erase Hidden"), destructive: true, irreversible: true })) return;
    try {
      await hidden.erase();
      showToast(t("Hidden erased"), "removed");
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t("Couldn’t erase Hidden"), "error");
    }
  };

  const passkeys = status?.passkeys || [];
  const canSavePassword = password.length >= 8 && password === confirmPassword && busy !== "password";
  const passwordHint = !password ? t("At least 8 characters. A forgotten password can’t be recovered.")
    : password.length < 8 ? tn(8 - password.length, "{n} more character.", "{n} more characters.")
    : confirmPassword && confirmPassword !== password ? t("The two don’t match yet.")
    : !confirmPassword ? t("Type it again.")
    : passwordStrength(password) > 0.6 ? t("Strong enough.") : t("It works, but a longer one is safer.");

  return (
    <>
      <Group>
        <Row
          label={<Status tone={unlocked ? 'ok' : 'warn'}>{unlocked ? t("Unlocked") : t("Locked")}</Status>}
          description={unlocked ? t("Locks when idle.") : t("Unlock to change the password or passkeys, or to export.")}
        >
          {unlocked
            ? <button className="btn" onClick={() => hidden.lock()}><LockKeyhole size={14} />{t("Lock")}</button>
            : <button className="btn is-primary" onClick={() => hidden.requestUnlock(null)}>{t("Unlock")}</button>}
        </Row>
      </Group>

      <Group title={t("Unlock methods")} note={support && !support.available ? support.localhostUrl
        ? rich("{reason} Open <a>{address}</a> to add it.", { reason: fromServer(support.reason), address: support.localhostUrl.replace(/^https?:\/\//, ""), a: (text) => <a href={support.localhostUrl}>{text}</a> })
        : fromServer(support.reason) : undefined}>
        <Row label={<span className="hidden-way"><KeyRound size={14} />{t("Password")}</span>} description={atComputer ? t("Works on any signed-in device.") : t("Works on any signed-in device. Change it on the computer running HEISS UI.")} stacked={changing}>
          {changing ? (
            <form className="set-inline-form is-password" onSubmit={(event) => { event.preventDefault(); if (canSavePassword) savePassword(); }}>
              {/* Typed twice, as at setup: there is no reset, so a typo would lock you out. */}
              <input className="modal-input" type="password" autoComplete="new-password" aria-label={t("New password")} placeholder={t("New password")} value={password} onChange={(event) => setPassword(event.target.value)} autoFocus />
              <input className="modal-input" type="password" autoComplete="new-password" aria-label={t("New password again")} placeholder={t("Again")} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
              <p className="set-inline-hint" aria-live="polite">{passwordHint}</p>
              <button type="button" className="btn is-ghost" onClick={() => { setChanging(false); setPassword(""); setConfirmPassword(""); }}>{t("Cancel")}</button>
              <button type="submit" className="btn is-primary" disabled={!canSavePassword}>{busy === "password" ? t("Saving…") : passwordStrength(password) > 0.6 ? t("Save") : t("Save anyway")}</button>
            </form>
          ) : <button className="btn" disabled={!unlocked || !atComputer} onClick={() => setChanging(true)}>{t("Change")}</button>}
        </Row>
        {passkeys.map((passkey) => (
          <Row key={passkey.id} label={<span className="hidden-way"><Fingerprint size={14} /> {t(passkey.name || "Passkey")}<BetaTag /></span>} description={unlocked ? passkeyLine(passkey) : undefined}>
            <button className="btn is-ghost" aria-label={passkey.name ? t("Remove {name}", { name: t(passkey.name) }) : t("Remove passkey")} disabled={!unlocked} onClick={() => removeBiometric(passkey.id, passkey.name && t(passkey.name))}><Trash2 size={14} /></button>
          </Row>
        ))}
        {support?.available ? (
          <Row label={<span className="hidden-way"><Fingerprint size={14} /> {passkeys.length ? t("Add another") : label}<BetaTag /></span>} description={passkeys.length ? t("Another device, or your phone.") : t("Unlock without typing.")}>
            <button className="btn" disabled={!unlocked || busy === "passkey"} onClick={addBiometric}>{busy === "passkey" ? t("Waiting…") : passkeys.length ? t("Add passkey") : t("Add {method}", { method: label })}</button>
          </Row>
        ) : null}
      </Group>

      <Group title={t("Auto-lock")} note={t("Locks after this long without activity, on each device separately.")}>
        <Row label={t("Lock Hidden after")} description={t("Without activity on this device.")}>
          <div className="segmented" role="radiogroup" aria-label={t("Lock Hidden after")}>
            {autoLockChoices.map((choice) => (
              <button key={choice.value} type="button" role="radio" aria-checked={autoLock === choice.value} className={cn(autoLock === choice.value && 'active')} onClick={() => setPrefs({ hiddenAutoLockMinutes: choice.value })}>{t(choice.label)}</button>
            ))}
          </div>
        </Row>
      </Group>

      <Group title={t("Sharing")}>
        <Row label={t("Share without settings")} description={t("Leaves the prompt, seed and workflow out of files downloaded or shared from Hidden.")}>
          <Switch label={t("Share without settings")} checked={prefs.hiddenShareWithoutSettings !== false} onChange={(next) => setPrefs({ hiddenShareWithoutSettings: next })} />
        </Row>
      </Group>

      <Group title={t("Export")}>
        <Row label={t("Export Hidden")} description={t("Every image, unencrypted, in one ZIP file.")} disabled={!unlocked}>
          <a className={cn("btn", !unlocked && "is-disabled")} href={unlocked ? "/api/hidden/export" : undefined} aria-disabled={!unlocked} download><Download size={14} />{t("Export")}</a>
        </Row>
        <Row label={t("Encrypted backup")} description={t("Every image in one file, encrypted with the Hidden password. Restoring from it isn’t supported yet, so keep a ZIP export too.")} disabled={!unlocked}>
          <a className={cn("btn", !unlocked && "is-disabled")} href={unlocked ? "/api/vault/export" : undefined} aria-disabled={!unlocked} download><Download size={14} />{t("Back up")}</a>
        </Row>
      </Group>

      {atComputer ? (
        <Group title={t("Start over")} tone="danger" note={t("Without the password or a passkey, erasing is the only way to start over.")}>
          <Row label={t("Erase Hidden")} description={t("Erases every Hidden image, the password and all passkeys from this computer.")}>
            <button className="btn is-danger-soft" onClick={erase}><Trash2 size={14} />{t("Erase")}</button>
          </Row>
        </Group>
      ) : null}
    </>
  );
}
