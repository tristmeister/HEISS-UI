import { t } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Pencil, Trash2 } from 'lucide-react';
import { Modal } from './Modal';

/** `irreversible` confirms even when the "Confirm before removing things" setting is off. */
export type ConfirmationOptions = { title: string; description: string; action: string; destructive?: boolean; irreversible?: boolean };
export type ConfirmAction = (options: ConfirmationOptions) => Promise<boolean>;
export type PromptOptions = { title: string; description?: string; label?: string; initialValue?: string; action?: string; placeholder?: string };
export type PromptText = (options: PromptOptions) => Promise<string | null>;

/** Confirm and prompt dialogs as promises, rendered through the shared Modal. */
export function useConfirmation(enabled: boolean) {
  useLanguage();
  const [pending, setPending] = useState<ConfirmationOptions | null>(null);
  const [prompt, setPrompt] = useState<PromptOptions | null>(null);
  const [draft, setDraft] = useState('');
  const resolveRef = useRef<((value: boolean) => void) | null>(null);
  const promptResolveRef = useRef<((value: string | null) => void) | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // A second request while one is open waits its turn instead of being refused.
  const queueRef = useRef<Array<{ options: ConfirmationOptions; resolve: (value: boolean) => void }>>([]);
  const settle = useCallback((accepted: boolean) => {
    const resolve = resolveRef.current;
    resolveRef.current = null;
    const next = queueRef.current.shift();
    if (next) {
      resolveRef.current = next.resolve;
      setPending(next.options);
    } else {
      setPending(null);
    }
    resolve?.(accepted);
  }, []);
  const settlePrompt = useCallback((value: string | null) => {
    const resolve = promptResolveRef.current;
    promptResolveRef.current = null;
    setPrompt(null);
    resolve?.(value);
  }, []);
  useEffect(() => () => {
    resolveRef.current?.(false);
    queueRef.current.forEach((entry) => entry.resolve(false));
    promptResolveRef.current?.(null);
  }, []);

  const confirmAction: ConfirmAction = useCallback((options) => {
    if (!enabled && !options.irreversible) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => {
      if (resolveRef.current) {
        queueRef.current.push({ options, resolve });
        return;
      }
      resolveRef.current = resolve;
      setPending(options);
    });
  }, [enabled]);

  const promptText: PromptText = useCallback((options) => {
    if (promptResolveRef.current) return Promise.resolve(null);
    setDraft(options.initialValue || '');
    return new Promise<string | null>((resolve) => {
      promptResolveRef.current = resolve;
      setPrompt(options);
    });
  }, []);

  const submitPrompt = () => { const value = draft.trim(); if (value) settlePrompt(value); };

  const confirmationDialog = (
    <>
      <Modal
        open={!!pending}
        onOpenChange={(open) => { if (!open) settle(false); }}
        size="alert"
        tone={pending?.destructive ? 'danger' : 'default'}
        icon={pending?.destructive ? <Trash2 size={18} /> : <AlertCircle size={18} />}
        title={pending?.title}
        description={pending?.description}
        hideClose
        initialFocus={cancelRef}
        footer={
          <>
            <button ref={cancelRef} className="btn" onClick={() => settle(false)}>{t("Cancel")}</button>
            <button className={pending?.destructive ? 'btn is-danger' : 'btn is-primary'} onClick={() => settle(true)}>{pending?.action}</button>
          </>
        }
      />
      <Modal
        open={!!prompt}
        onOpenChange={(open) => { if (!open) settlePrompt(null); }}
        size="alert"
        icon={<Pencil size={17} />}
        title={prompt?.title}
        description={prompt?.description}
        hideClose
        dismissOnOutside
        initialFocus={inputRef}
        footer={
          <>
            <button className="btn" onClick={() => settlePrompt(null)}>{t("Cancel")}</button>
            <button className="btn is-primary" disabled={!draft.trim()} onClick={submitPrompt}>{prompt?.action || t("Save")}</button>
          </>
        }
      >
        <input
          ref={inputRef}
          className="modal-input"
          aria-label={prompt?.label || prompt?.title}
          value={draft}
          placeholder={prompt?.placeholder}
          onChange={(event) => setDraft(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); submitPrompt(); } }}
        />
      </Modal>
    </>
  );
  return { confirmAction, promptText, confirmationDialog };
}
