import { fromServer, t } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import React from 'react';
import { apiJson } from './api';
import { Group, Row } from './SettingsDialog';
import type { ShowToast } from './toast';

type TokenStatus = { set: boolean; source: '' | 'settings' | 'environment'; editable: boolean; key?: string; hint?: string; mirror?: string };

/**
 * A Hugging Face token for gated downloads (some model makers ask you to
 * accept their licence first). It stays on this computer, in HEISS UI's .env,
 * goes only to huggingface.co, and is never shown again once saved.
 */
export function HuggingFaceTokenSettings({ showToast }: { showToast: ShowToast }) {
  useLanguage();
  const [status, setStatus] = React.useState<TokenStatus | null>(null);
  const [value, setValue] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState('');
  React.useEffect(() => {
    apiJson<TokenStatus>('/api/settings/hf-token').then(setStatus).catch(() => setStatus(null));
  }, []);

  const save = async (token: string) => {
    setBusy(true);
    setNote('');
    try {
      const next = await apiJson<TokenStatus>('/api/settings/hf-token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) });
      setStatus(next);
      setValue('');
      // Removed from HEISS UI, but one set in the shell still applies: say so rather than claim it is gone.
      if (!token && next.source === 'environment') {
        const name = next.key || 'HF_TOKEN';
        showToast(t("Removed from Settings. {name} in your environment still applies.", { name }), 'warning');
      }
      else showToast(token ? t('Hugging Face token saved') : t('Hugging Face token removed'), token ? 'success' : 'removed');
    } catch (error) {
      setNote(error instanceof Error ? fromServer(error.message) : t('Couldn’t save the token.'));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return null;
  const name = status.key || 'HF_TOKEN';
  const hint = status.hint;
  const description = note || (status.source === 'environment'
    ? t('Set by {name} in your environment ({hint}). Gated models download after you accept their license on Hugging Face.', { name, hint })
    : status.set
      ? t('Saved on this computer ({hint}). Only sent to huggingface.co.', { hint })
      : t('For gated models on Hugging Face. Create a read token there under Settings › Access Tokens; it’s only sent to huggingface.co.'));
  return (
    <Group title={t("Downloads")} note={status.mirror ? t("Downloads come from {address} (HF_ENDPOINT).", { address: status.mirror }) : undefined}>
      <Row label={t("Hugging Face token")} description={description}>
        {status.editable ? (
          <form className="set-address" onSubmit={(event) => { event.preventDefault(); if (value.trim()) save(value.trim()); }}>
            <input
              className="set-path-input"
              type="password"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              // i18n-ignore
              placeholder={status.set ? t("New token") : 'hf_…'}
              aria-label={t("Hugging Face token")}
              spellCheck={false}
              autoComplete="off"
            />
            {status.set && !value ? <button type="button" className="btn" disabled={busy} onClick={() => save('')}>{t("Remove")}</button> : null}
            <button type="submit" className="btn is-primary" disabled={busy || !value.trim()}>{busy ? t("Saving…") : t("Save")}</button>
          </form>
        ) : null}
      </Row>
    </Group>
  );
}
