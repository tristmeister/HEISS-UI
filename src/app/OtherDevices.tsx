import { formatList, fromServer, locale, msg, t, tn } from '../i18n/core.js';
import { rich, useLanguage } from '../i18n/react';
import React from 'react';
import { KeyRound, LogOut, QrCode as QrIcon } from 'lucide-react';
import { apiJson } from './api';
import { CopyIcon, useCopyFeedback } from './CopyFeedback';
import { useAtComputer } from './device';
import { cn } from './format';
import { SettingsDrawer } from './SettingsDrawer';
import { passwordStrength } from './HiddenSetup';
import { QrCode } from './QrCode';
import { Skeleton } from './components';
import type { ConfirmAction } from './useConfirmation';
import type { ShowToast } from './toast';

type NetworkInfo = {
  listening: boolean;
  port: number;
  interfaces: Array<{ name: string; address: string; likelyVirtual: boolean }>;
  lan?: { saved: boolean; source: 'flag' | 'shell' | 'setting'; supervised: boolean; hiddenReady: boolean };
  /** HTTPS as it runs now (server/tls.js), and `next`: what .env says for the next start. */
  tls?: TlsInfo & { next: TlsInfo; fromShell: boolean; problem?: string };
};

type TlsInfo = { configured: boolean; ok: boolean; error: string; certPath: string; keyPath: string; names: string[]; validTo: string; expired: boolean; port: number; active: boolean };

function day(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(locale(), { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * HTTPS for other devices, with a certificate the person already has (for
 * example from `tailscale cert`). Two paths, checked by the server before
 * they are kept; used from the next start.
 */
function HttpsRows({ tls, supervised, restartHeiss, showToast, onSaved, Row, Status }: { tls: NonNullable<NetworkInfo['tls']>; supervised: boolean; restartHeiss: () => Promise<boolean>; showToast: ShowToast; onSaved: () => void } & Pick<Pieces, 'Row' | 'Status'>) {
  useLanguage();
  const atComputer = useAtComputer();
  const [editing, setEditing] = React.useState(false);
  const [cert, setCert] = React.useState(tls.next.certPath || '');
  const [key, setKey] = React.useState(tls.next.keyPath || '');
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState('');
  const next = tls.next;
  // What .env says differs from what runs: it takes effect after a restart.
  const pending = next.configured !== tls.configured || next.certPath !== tls.certPath || next.keyPath !== tls.keyPath;
  const save = async (off = false) => {
    setBusy(true);
    setProblem('');
    try {
      await apiJson('/api/network/tls', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(off ? {} : { cert, key }) });
      setEditing(false);
      onSaved();
      showToast(off ? t('HTTPS turns off when HEISS UI restarts') : t('Saved. HTTPS starts when HEISS UI restarts.'), 'success');
    } catch (error) {
      setProblem(error instanceof Error ? fromServer(error.message) : t('Those files can’t be used'));
    } finally {
      setBusy(false);
    }
  };
  const names = tls.names.filter((name) => !name.startsWith('*.'));
  const label = tls.active ? <Status tone="ok">{t("HTTPS on")}</Status>
    : tls.configured && (!tls.ok || tls.problem) ? <Status tone="bad">{t("HTTPS can’t start")}</Status>
    : tls.configured ? <Status tone="warn">{t("HTTPS set up")}</Status>
    : <Status>{t("HTTPS off")}</Status>;
  const description = tls.active ? names.length
      ? t('Other devices connect securely on port {port} as {names}. Certificate valid until {date}.', { port: String(tls.port), names: formatList(names), date: day(tls.validTo) })
      : t('Other devices connect securely on port {port}. Certificate valid until {date}.', { port: String(tls.port), date: day(tls.validTo) })
    : tls.configured && (!tls.ok || tls.problem) ? t('{problem} Other devices can’t connect until it’s fixed. This computer still can.', { problem: fromServer(tls.problem || tls.error) })
    : tls.configured ? t('Starts when Open on other devices is on.')
    : t('Traffic from other devices, including the studio password, isn’t encrypted. Fine at home; add a certificate for other networks.');
  return (
    <>
      <Row label={label} description={description} stacked={editing}>
        {editing ? (
          <form className="set-inline-form is-password" onSubmit={(event) => { event.preventDefault(); if (cert.trim() && key.trim() && !busy) save(); }}>
            <input className="modal-input set-path-input" aria-label={t("Certificate file")} placeholder={t("Certificate file (.crt or .pem)")} value={cert} onChange={(event) => setCert(event.target.value)} spellCheck={false} autoComplete="off" autoFocus />
            <input className="modal-input set-path-input" aria-label={t("Key file")} placeholder={t("Key file (.key)")} value={key} onChange={(event) => setKey(event.target.value)} spellCheck={false} autoComplete="off" />
            <p className="set-inline-hint" aria-live="polite">{problem || t("Paths on this computer. With Tailscale, run tailscale cert with this computer’s name and paste the two files it creates.")}</p>
            <button type="button" className="btn is-ghost" onClick={() => { setEditing(false); setProblem(''); }}>{t("Cancel")}</button>
            <button type="submit" className="btn is-primary" disabled={!cert.trim() || !key.trim() || busy}>{busy ? t("Checking…") : t("Save")}</button>
          </form>
        ) : atComputer && !tls.fromShell ? (
          <>
            {next.configured ? <button className="btn is-ghost" disabled={busy} onClick={() => save(true)}>{t("Turn off")}</button> : null}
            <button className="btn" onClick={() => setEditing(true)}>{next.configured ? t("Change") : t("Add certificate")}</button>
          </>
        ) : null}
      </Row>
      {pending ? (
        <Row label={t("Waiting for a restart")} description={!next.configured ? t("HTTPS turns off when HEISS UI restarts.") : next.ok ? t("HTTPS for {names} starts when HEISS UI restarts.", { names: formatList(next.names) }) : t("HTTPS starts when HEISS UI restarts.")}>
          {supervised && atComputer ? <button className="btn" onClick={() => { restartHeiss(); }}>{t("Restart now")}</button> : null}
        </Row>
      ) : null}
    </>
  );
}

type DeviceSession = { id: string; label: string; createdAt: string; lastSeenAt: string; expiresAt: string; current: boolean };
type AccessSettings = { adminFromDevices: boolean; studioPassword: { set: boolean; hidden: boolean }; devices: DeviceSession[] };

type Pieces = {
  Group: React.ComponentType<React.PropsWithChildren<{ title?: string; note?: React.ReactNode; tone?: 'danger' }>>;
  Row: React.ComponentType<React.PropsWithChildren<{ label: React.ReactNode; description?: React.ReactNode; stacked?: boolean; disabled?: boolean }>>;
  Status: React.ComponentType<React.PropsWithChildren<{ tone?: 'ok' | 'bad' | 'warn' }>>;
  Switch: React.ComponentType<{ checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; label: string }>;
};

/** The server names a device "Windows PC · Chrome"; these halves are words, the rest are names. */
const deviceWords: string[] = [msg('Android phone'), msg('Android tablet'), msg('Windows PC'), msg('Linux computer'), msg('Device')];
const deviceName = (label: string) => label.split(' · ').map((part) => deviceWords.includes(part) ? t(part) : part).join(' · ');

function ago(value: string) {
  const time = Date.parse(value || '');
  if (!Number.isFinite(time)) return '';
  const minutes = Math.round((Date.now() - time) / 60000);
  if (minutes < 2) return t('just now');
  if (minutes < 60) return tn(minutes, '{n} min ago', '{n} min ago');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return tn(hours, '{n} hour ago', '{n} hours ago');
  const days = Math.round(hours / 24);
  return tn(days, '{n} day ago', '{n} days ago');
}

/** The studio password: set or changed here, typed twice like Hidden's, since devices can't reset it. */
function StudioPasswordRow({ access, onSaved, showToast, Row, Status }: { access: AccessSettings | null; onSaved: () => void; showToast: ShowToast } & Pick<Pieces, 'Row' | 'Status'>) {
  useLanguage();
  const atComputer = useAtComputer();
  const [editing, setEditing] = React.useState(false);
  const [password, setPassword] = React.useState('');
  const [again, setAgain] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const state = access?.studioPassword;
  const close = () => { setEditing(false); setPassword(''); setAgain(''); };
  const save = async () => {
    setBusy(true);
    try {
      await apiJson('/api/access/studio-password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
      close();
      onSaved();
      showToast(state?.set ? t('Studio password changed. Other devices need to sign in again.') : t('Studio password set'), 'success');
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t save the studio password'), 'error');
    } finally {
      setBusy(false);
    }
  };
  const canSave = password.length >= 8 && password === again && !busy;
  const hint = !password ? t('At least 8 characters. Separate from the Hidden password; it only lets devices in.')
    : password.length < 8 ? tn(8 - password.length, '{n} more character.', '{n} more characters.')
    : again && again !== password ? t('The two don’t match yet.')
    : !again ? t('Type it again.')
    : passwordStrength(password) > 0.6 ? t('Strong enough.') : t('It works, but a longer one is safer.');
  const label = !state ? <Skeleton className="skeleton-text short" />
    : state.set ? <Status tone="ok">{t("Studio password set")}</Status>
    : state.hidden ? <Status tone="warn">{t("Using the Hidden password")}</Status>
    : <Status tone="warn">{t("No studio password")}</Status>;
  const description = !state ? undefined
    : !atComputer ? t('Other devices sign in with it. Set it on the computer running HEISS UI.')
    : state.set ? t('Other devices sign in with it. Changing it signs every device out.')
    : state.hidden ? t('Other devices sign in with the Hidden password for now. Set a studio password to keep them separate.')
    : t('Other devices need it to sign in.');
  return (
    <Row label={label} description={description} stacked={editing}>
      {editing ? (
        <form className="set-inline-form is-password" onSubmit={(event) => { event.preventDefault(); if (canSave) save(); }}>
          <input className="modal-input" type="password" autoComplete="new-password" aria-label={t("Studio password")} placeholder={t("Studio password")} value={password} onChange={(event) => setPassword(event.target.value)} autoFocus />
          <input className="modal-input" type="password" autoComplete="new-password" aria-label={t("Studio password again")} placeholder={t("Again")} value={again} onChange={(event) => setAgain(event.target.value)} />
          <p className="set-inline-hint" aria-live="polite">{hint}</p>
          <button type="button" className="btn is-ghost" onClick={close}>{t("Cancel")}</button>
          <button type="submit" className="btn is-primary" disabled={!canSave}>{busy ? t("Saving…") : t("Save")}</button>
        </form>
      ) : atComputer && state ? (
        <button className={cn('btn', !state.set && 'is-primary')} onClick={() => setEditing(true)}><KeyRound size={14} /> {state.set ? t("Change") : t("Set")}</button>
      ) : null}
    </Row>
  );
}

/** One address to open on a phone: copy it, or show it as a code to scan. */
function AddressRow({ url, detail, open, onToggle, copyToClipboard, Row }: { url: string; detail: string; open: boolean; onToggle: () => void; copyToClipboard: (text: string) => Promise<boolean> } & Pick<Pieces, 'Row'>) {
  useLanguage();
  const copy = useCopyFeedback();
  return (
    <>
      <Row label={<span className="set-model-name">{url}</span>} description={detail}>
        <button className={cn('btn is-ghost', open && 'is-active')} aria-expanded={open} aria-label={open ? t("Hide QR code for {url}", { url }) : t("Show QR code for {url}", { url })} onClick={onToggle}><QrIcon size={14} /></button>
        <button className="btn" onClick={() => copy.copyWith(() => copyToClipboard(url), url)}><CopyIcon copied={copy.copied === url} /> {copy.copied === url ? t("Copied") : t("Copy")}</button>
      </Row>
      {open ? (
        <div className="set-qr">
          <QrCode value={url} label={t("QR code for {url}", { url })} />
          <p>{t("Scan with your phone’s camera, then sign in with the studio password.")}</p>
        </div>
      ) : null}
    </>
  );
}

/**
 * Settings › Connection › Other devices. One switch restarts HEISS UI into
 * (or out of) LAN mode; then the addresses to open, the studio password other
 * devices sign in with, whether they may look after the computer, and who is
 * signed in. Passwords, the admin switch and signing everyone out only change
 * on the computer itself; the server refuses them from anywhere else.
 */
export function OtherDevicesGroup({ canChange, confirmAction, restartHeiss, restarting, copyToClipboard, showToast, Group, Row, Status, Switch }: {
  canChange: boolean;
  confirmAction: ConfirmAction;
  restartHeiss: (options?: { lan?: boolean }) => Promise<boolean>;
  restarting: boolean;
  copyToClipboard: (text: string) => Promise<boolean>;
  showToast: ShowToast;
} & Pieces) {
  useLanguage();
  const atComputer = useAtComputer();
  const [network, setNetwork] = React.useState<NetworkInfo | null>(null);
  const [access, setAccess] = React.useState<AccessSettings | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [openCode, setOpenCode] = React.useState('');
  const load = React.useCallback(() => apiJson<NetworkInfo>('/api/network').then(setNetwork).catch(() => null), []);
  const loadAccess = React.useCallback(() => apiJson<AccessSettings>('/api/access/devices').then(setAccess).catch(() => null), []);
  React.useEffect(() => { load(); loadAccess(); }, [load, loadAccess]);
  // The page's own port: Vite's in development, HEISS UI's otherwise.
  const lanUrl = (address: string) => `${window.location.protocol}//${address}:${window.location.port || network?.port || 8787}`;

  const lan = network?.lan;
  const on = Boolean(network?.listening);
  const forced = lan?.source === 'flag' || lan?.source === 'shell';
  // Saved one way, running the other: waiting for a restart.
  const pending = Boolean(lan && !forced && lan.saved !== on);
  const tls = network?.tls;
  // With HTTPS the certificate's names are the way in; without it, this computer's addresses.
  // Set up but not running (a bad certificate, a busy port): the network stays closed, and the HTTPS row says why.
  const entries = tls?.configured && !tls.active ? [] : tls?.active
    ? tls.names.filter((name) => !name.startsWith('*.')).map((name) => ({ key: name, url: `https://${name.includes(':') ? `[${name}]` : name}:${tls.port}`, detail: t("HTTPS, from the certificate"), virtual: false }))
    : (network?.interfaces || []).map((item) => ({ key: `${item.name}-${item.address}`, url: lanUrl(item.address), detail: item.likelyVirtual ? t('{name} · probably a VPN or virtual adapter', { name: item.name }) : item.name, virtual: item.likelyVirtual }));
  // One real address: show its code straight away, it's what people came for.
  const real = entries.filter((item) => !item.virtual);
  const shownCode = openCode || (real.length === 1 ? real[0].key : '');

  const restartNow = () => { restartHeiss({ lan: lan?.saved }); };
  const toggle = async (next: boolean) => {
    if (!lan) return;
    if (lan.supervised && !await confirmAction({
      title: next ? t('Open on other devices?') : t('Close to other devices?'),
      description: next
        ? t('Running generations stop and this page reloads.')
        : t('Running generations stop and other devices disconnect.'),
      action: t("Restart HEISS UI")
    })) return;
    setBusy(true);
    try {
      const result = await apiJson<{ restartNeeded: boolean }>('/api/network/lan', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled: next }) });
      await load();
      if (result.restartNeeded && lan.supervised) restartHeiss({ lan: next });
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t change the setting'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const setAdmin = async (enabled: boolean) => {
    if (enabled && !await confirmAction({
      title: t("Trust other devices with admin?"),
      description: t("Signed-in devices can then update HEISS UI, install nodes and models, change the output folder and clear the gallery."),
      action: t("Allow admin")
    })) return;
    try {
      const result = await apiJson<{ adminFromDevices: boolean }>('/api/access/admin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
      setAccess((current) => current ? { ...current, adminFromDevices: result.adminFromDevices } : current);
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t change the setting'), 'error');
    }
  };

  const signOutAll = async () => {
    if (!await confirmAction({
      title: t("Sign out all devices?"),
      description: t("They need the studio password to sign in again. This computer isn’t affected."),
      action: t("Sign out all"),
      destructive: true
    })) return;
    try {
      await apiJson('/api/access/sign-out-all', { method: 'POST' });
      await loadAccess();
      showToast(t("All devices signed out"), 'success');
    } catch (error) {
      showToast(error instanceof Error ? fromServer(error.message) : t('Couldn’t sign the devices out'), 'error');
    }
  };

  const description = !lan ? undefined
    : lan.source === 'flag' ? t('On because HEISS UI was started with --lan.')
    : lan.source === 'shell' ? t('Set by HOST when HEISS UI was started, so it can’t be changed here.')
    : restarting ? t('Restarting…')
    : pending ? (lan.supervised
      ? lan.saved ? t('Turns on when HEISS UI restarts.') : t('Turns off when HEISS UI restarts.')
      : lan.saved ? t('Turns on the next time you start HEISS UI.') : t('Turns off the next time you start HEISS UI.'))
    : on ? t('Phones and other computers on this network can open the studio after signing in.')
    : t('Lets phones and other computers on this network open the studio. Switching restarts HEISS UI.');
  const noPassword = Boolean(access && !access.studioPassword.set && !access.studioPassword.hidden);
  const devices = access?.devices || [];

  return (
    <>
      <Group title={t("Other devices")} note={t("Only on a network you trust.")}>
        {lan ? (
          <Row label={t("Open on other devices")} description={description} disabled={busy || restarting}>
            {pending && lan.supervised && !restarting ? <button className="btn" onClick={restartNow}>{t("Restart now")}</button> : null}
            <Switch label={t("Open on other devices")} checked={forced ? on : lan.saved} disabled={!canChange || forced || busy || restarting} onChange={toggle} />
          </Row>
        ) : !network ? <Row label={<Skeleton className="skeleton-text short" />} /> : null}
        {(on || lan?.saved) && noPassword ? (
          <Row label={<Status tone="warn">{t("Needs a studio password")}</Status>} description={t("Other devices need it to sign in. Set it below.")} />
        ) : null}
        {on ? entries.map((item) => (
          <AddressRow
            key={item.key}
            url={item.url}
            detail={item.detail}
            open={shownCode === item.key}
            onToggle={() => setOpenCode(shownCode === item.key ? '-' : item.key)}
            copyToClipboard={copyToClipboard}
            Row={Row}
          />
        )) : null}
        {on && network && !entries.length && !(tls?.configured && !tls.ok) ? <Row label={t("No network address")} description={t("This computer isn’t on a local network right now.")} /> : null}
        {/* HTTPS only matters for other devices, so it lives with them, folded away. */}
        {tls && (on || lan?.saved || tls.configured) ? (
          <SettingsDrawer
            id="set-https"
            title="HTTPS"
            description={tls.active ? rich('On · uses a certificate you already have, such as one from <code>tailscale cert</code>')
              : tls.configured && (!tls.ok || tls.problem) ? rich('Set up, but it can’t start · uses a certificate you already have, such as one from <code>tailscale cert</code>')
              : tls.configured ? rich('Set up · uses a certificate you already have, such as one from <code>tailscale cert</code>')
              : rich('Off · uses a certificate you already have, such as one from <code>tailscale cert</code>')}
            defaultOpen={Boolean(tls.configured && (!tls.ok || tls.problem))}
          >
            <HttpsRows tls={tls} supervised={Boolean(lan?.supervised)} restartHeiss={restartHeiss} showToast={showToast} onSaved={load} Row={Row} Status={Status} />
          </SettingsDrawer>
        ) : null}
      </Group>

      <Group title={t("Signing in")}>
        <StudioPasswordRow access={access} onSaved={loadAccess} showToast={showToast} Row={Row} Status={Status} />
        <Row
          label={t("Trust other devices with admin")}
          description={atComputer
            ? t("Lets signed-in devices update HEISS UI, install nodes and models, change the output folder and clear the gallery.")
            : t("Lets signed-in devices update HEISS UI, install nodes and models, change the output folder and clear the gallery. Only the computer running HEISS UI can change this.")}
          disabled={!atComputer || !access}
        >
          <Switch label={t("Trust other devices with admin")} checked={Boolean(access?.adminFromDevices)} disabled={!atComputer || !access} onChange={setAdmin} />
        </Row>
        {!atComputer ? (
          <Row label={t("Sign out this device")} description={t("The studio password is needed again next time.")}>
            <button className="btn" onClick={() => apiJson('/api/access/sign-out', { method: 'POST' }).catch(() => null).then(() => window.location.reload())}><LogOut size={14} />{t("Sign out")}</button>
          </Row>
        ) : null}
      </Group>

      {canChange && (devices.length || (atComputer && on)) ? (
        <Group title={t("Signed-in devices")} note={devices.length ? t("Devices stay signed in for a week.") : undefined}>
          {devices.map((device) => (
            <Row key={device.id} label={device.current ? t("{device} · this device", { device: deviceName(device.label) }) : deviceName(device.label)} description={t("Signed in {since} · last seen {seen}", { since: ago(device.createdAt), seen: ago(device.lastSeenAt) })} />
          ))}
          {!devices.length ? <Row label={t("No devices signed in")} description={t("Devices appear here after they sign in.")} /> : null}
          {atComputer && devices.length ? (
            <Row label={t("Sign out all devices")} description={t("They need the studio password to sign in again.")}>
              <button className="btn is-danger-soft" onClick={signOutAll}><LogOut size={14} />{t("Sign out all")}</button>
            </Row>
          ) : null}
        </Group>
      ) : null}

    </>
  );
}
