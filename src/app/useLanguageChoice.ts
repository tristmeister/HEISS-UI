import { browserLanguage, languages, setLanguage, t } from '../i18n/core.js';
import { useLanguage, useLanguagePreference } from '../i18n/react';
import type { ShowToast } from './toast';

/** The language menu, the same in Settings and on the phone. Automatic follows the browser; each language is named in itself. */
export function useLanguageChoice(showToast: ShowToast) {
  useLanguage();
  const value = useLanguagePreference();
  const automatic = languages.find((item) => item.value === browserLanguage())?.label || 'English';
  return {
    value,
    options: [{ value: 'auto', label: t('Automatic ({language})', { language: automatic }) }, ...languages],
    choose: (next: string) => {
      setLanguage(next).catch(() => showToast(t('Couldn’t load that language'), 'error', { description: t('Make sure HEISS UI is running, then reload this page.') }));
    }
  };
}
