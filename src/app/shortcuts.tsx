import { msg, t } from '../i18n/core.js';
import { useLanguage } from '../i18n/react';
import { Modal } from './Modal';

/** Every keyboard shortcut, for Settings › General and the "?" overlay. Show both halves with t(). */
export const shortcuts: ReadonlyArray<readonly [string, string]> = [
  ['Enter', msg('Generate (when “Enter to generate” is on)')],
  ['⌘/Ctrl + Enter', msg('Generate, always')],
  ['Shift + Enter', msg('New line in the prompt')],
  ['↑', msg('Recent prompts (in an empty prompt)')],
  [msg('Any letter'), msg('Start typing in the prompt')],
  [msg('/  or  ⌘/Ctrl + F'), msg('Search the gallery')],
  ['F', msg('Star the open image (viewer)')],
  ['← →', msg('Previous or next image (viewer and zen)')],
  [msg('Arrow keys'), msg('Move between gallery tiles')],
  ['+  −  0', msg('Zoom in, out, reset (viewer)')],
  [msg('Delete##key'), msg('Delete the open image (undo for a few seconds)')],
  ['Esc', msg('Close the menu, viewer or dialog on top')],
  ['?', msg('Show these shortcuts')]
];

/** The key that sends the prompt, for the Generate button's tooltip. */
export function generateShortcut(enterToGenerate: boolean) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  return enterToGenerate ? 'Enter' : mac ? '⌘ Enter' : 'Ctrl + Enter';
}

export function ShortcutsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  useLanguage();
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t("Keyboard shortcuts")} description={t("They pause while you type in a field, except the ones that send the prompt.")} className="shortcuts-sheet">
      <dl className="shortcuts-list">
        {shortcuts.map(([keys, what]) => (
          <div key={keys} className="shortcuts-row">
            <dt><kbd className="set-kbd">{t(keys)}</kbd></dt>
            <dd>{t(what)}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
