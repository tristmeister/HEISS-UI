/**
 * The interface language. English is the source: every message is written in
 * English where it is used, and a catalog (locales/*.json) maps it to another
 * language. Only the catalog in use is downloaded; English needs none.
 *
 *   t('Delete {name}?', { name })             text
 *   tn(count, '{n} image', '{n} images')      text with a count
 *   rich('Stored in <code>{path}</code>.')    text with markup (react.ts)
 *   msg('General')                            marks a constant, shown later with t()
 *   fromServer(error)                         text the server wrote, in English
 *
 * `##` splits off a note that tells two uses of one English word apart:
 * t('Open##status') shows "Open" and is translated on its own.
 */
export const languages = Object.freeze([
  { value: 'en', label: 'English' },
  { value: 'de', label: 'Deutsch' },
  { value: 'es', label: 'Español' },
  { value: 'pt-BR', label: 'Português (Brasil)' },
  { value: 'ru', label: 'Русский' },
  { value: 'zh-CN', label: '简体中文' },
  { value: 'ja', label: '日本語' }
]);
export const languageStorageKey = 'heiss-ui-language';

const catalogs = new Map([['en', {}]]);
const listeners = new Set();
const NO_CATALOG = catalogs.get('en');

/** The studio language for a browser's language tag, or null. Traditional Chinese readers aren't handed Simplified. */
export function supportedLanguage(value) {
  const tag = String(value || '').toLowerCase().replace(/_/g, '-');
  if (/^zh-(hant|tw|hk|mo)\b/.test(tag)) return null;
  const base = tag.split('-')[0];
  return languages.find((item) => item.value.toLowerCase().split('-')[0] === base)?.value || null;
}

function browserTags() {
  if (typeof navigator === 'undefined') return [];
  return navigator.languages?.length ? [...navigator.languages] : [navigator.language].filter(Boolean);
}

/** What "Automatic" means here: the first of the browser's languages the studio speaks. */
export function browserLanguage() {
  for (const tag of browserTags()) {
    const found = supportedLanguage(tag);
    if (found) return found;
  }
  return 'en';
}

function savedLanguage() {
  try { return supportedLanguage(localStorage.getItem(languageStorageKey)); } catch { return null; }
}

let preference = savedLanguage() || 'auto';
let language = 'en';
let catalog = NO_CATALOG;
let request = 0;

let loadCatalog = async (value) => {
  switch (value) {
    case 'de': return (await import('./locales/de.json')).default;
    case 'es': return (await import('./locales/es.json')).default;
    case 'pt-BR': return (await import('./locales/pt-BR.json')).default;
    case 'ru': return (await import('./locales/ru.json')).default;
    case 'zh-CN': return (await import('./locales/zh-CN.json')).default;
    case 'ja': return (await import('./locales/ja.json')).default;
    default: return NO_CATALOG;
  }
};

/** Tests read catalogs from disk instead of through the bundler. */
export function setCatalogLoader(loader) { loadCatalog = loader; }

/** Shows a language once its catalog is here, so the page never mixes two. False when a later choice overtook it. */
async function show(value) {
  const turn = ++request;
  if (!catalogs.has(value)) catalogs.set(value, await loadCatalog(value));
  if (turn !== request) return false;
  if (typeof document !== 'undefined') document.documentElement.lang = value;
  if (value === language) return true;
  language = value;
  catalog = catalogs.get(value);
  localeTag = null;
  serverPatterns = null;
  serverCache.clear();
  for (const listener of listeners) listener();
  return true;
}

/** The language on screen. */
export function getLanguage() { return language; }
/** What was picked in Settings: a language, or 'auto' to follow the browser. */
export function getLanguagePreference() { return preference; }
export function subscribeLanguage(listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Picks a language, or 'auto'. Rejects, changing nothing, when its catalog can't be loaded. */
export async function setLanguage(value) {
  const next = value === 'auto' ? 'auto' : supportedLanguage(value);
  if (!next) return;
  if (!await show(next === 'auto' ? browserLanguage() : next)) return;
  preference = next;
  try {
    if (next === 'auto') localStorage.removeItem(languageStorageKey);
    else localStorage.setItem(languageStorageKey, next);
  } catch { /* storage off: this session only */ }
  for (const listener of listeners) listener();
}

/** Loads the first language before the first paint. A slow or missing catalog never keeps the studio from opening. */
export function startLanguage(patienceMs = 2500) {
  return new Promise((resolve) => {
    const giveUp = setTimeout(resolve, patienceMs);
    show(preference === 'auto' ? browserLanguage() : preference).catch(() => { /* stays English */ }).then(() => { clearTimeout(giveUp); resolve(); });
  });
}

/* ------------------------------------------------------------ Text */

const pluralRules = new Map();
function pluralForm(count, locale) {
  if (!pluralRules.has(locale)) pluralRules.set(locale, new Intl.PluralRules(locale));
  return pluralRules.get(locale).select(count);
}

/** Numbers in a sentence follow the language: 1,200 or 1.200. */
export function interpolate(text, values) {
  return text.replace(/\{(\w+)\}/g, (token, key) => {
    if (!values || !Object.hasOwn(values, key)) return token;
    const value = values[key];
    return typeof value === 'number' ? formatNumber(value) : String(value ?? '');
  });
}

const withoutNote = (message) => {
  const at = message.indexOf('##');
  return at < 0 ? message : message.slice(0, at);
};

/** The message in the current language, placeholders still in it. A plural entry picks its form by `n`, else the first number. */
export function lookup(message, values) {
  const entry = Object.hasOwn(catalog, message) ? catalog[message] : undefined;
  if (typeof entry === 'string') return entry;
  if (!entry) return withoutNote(message);
  const count = Number(values?.n ?? Object.values(values || {}).find((value) => value !== '' && Number.isFinite(Number(value))));
  return (Number.isFinite(count) && entry[pluralForm(count, language)]) || entry.other || withoutNote(message);
}

/** Interface text only. Values are inserted as they are: never translated, never read as markup. */
export function t(message, values) {
  return interpolate(lookup(message, values), values);
}

/** Text with a count. `n` is the count; the catalog entry sits under the plural. */
export function tn(count, one, other, values) {
  const all = { n: count, ...values };
  if (Object.hasOwn(catalog, other)) return interpolate(lookup(other, { n: count }), all);
  return interpolate(withoutNote(Number(count) === 1 ? one : other), all);
}

/** Marks an English constant for the catalogs. Show it with t(), so it follows a language change. */
export function msg(message) { return message; }

/* ------------------------------------------------------------ Text from the server */

/*
 * The server answers in English: its errors are also logged, stored with a
 * failed run and read by other devices, each in its own language. Here a
 * finished sentence finds its template again ("Couldn’t write {0} ({1}).").
 */
let serverPatterns = null;
const serverCache = new Map();

function patterns() {
  if (serverPatterns) return serverPatterns;
  serverPatterns = [];
  for (const message of Object.keys(catalog)) {
    // The server's placeholders are numbers, the interface's are names: "Downloading {name}" is not a server sentence.
    if (!/\{\d+\}/.test(message) || /\{[a-z]|<\w+>|##/i.test(message)) continue;
    const literal = message.replace(/\{\w+\}/g, '');
    // "{0} · {1}" would match nearly anything.
    if ((literal.match(/\p{L}/gu) || []).length < 5) continue;
    serverPatterns.push({ message, weight: literal.length, names: [...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]), start: message.slice(0, message.indexOf('{')), regex: null });
  }
  // The template with the most words of its own is the closest one.
  serverPatterns.sort((a, b) => b.weight - a.weight);
  return serverPatterns;
}

/** "text encoder" inside a sentence: known as it is, or as a label ("Text encoder"). German keeps the capital. */
function knownWords(text) {
  if (Object.hasOwn(catalog, text)) return t(text);
  const label = text.charAt(0).toUpperCase() + text.slice(1);
  if (!Object.hasOwn(catalog, label)) return text;
  const shown = t(label);
  return language === 'de' ? shown : shown.charAt(0).toLocaleLowerCase(language) + shown.slice(1);
}

function translateServer(text, depth) {
  if (Object.hasOwn(catalog, text)) return t(text);
  // "The update failed: <what git said>", or a known line with a full stop added.
  const colon = text.indexOf(': ');
  if (colon > 0 && Object.hasOwn(catalog, text.slice(0, colon))) return `${t(text.slice(0, colon))}: ${text.slice(colon + 2)}`;
  if (text.endsWith('.') && Object.hasOwn(catalog, text.slice(0, -1))) return `${t(text.slice(0, -1))}${/^(zh|ja)/.test(language) ? '。' : '.'}`;
  for (const pattern of patterns()) {
    if (!text.startsWith(pattern.start)) continue;
    pattern.regex ??= new RegExp(`^${pattern.message.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([^]+?)')}$`);
    const match = pattern.regex.exec(text);
    if (!match) continue;
    const values = {};
    pattern.names.forEach((name, index) => {
      const part = match[index + 1];
      // A whole sentence, a wait ("30 seconds") or plain words ("text encoder") are the server's too; a name or a path is someone's data.
      values[name] = depth < 2 && /\s.*[.!?]$|^\d+ (second|minute|hour)s?$/.test(part) ? translateServer(part, depth + 1)
        : /^[a-z]+( [a-z]+)+$|^(image|video)$/.test(part) ? knownWords(part) : part;
    });
    return t(pattern.message, values);
  }
  // Two sentences the server put together.
  const split = depth < 2 ? text.match(/^([^]+?[.!?])\s+(\p{Lu}[^]*)$/u) : null;
  if (split) {
    const first = translateServer(split[1], depth + 1);
    const rest = translateServer(split[2], depth + 1);
    if (first !== split[1] || rest !== split[2]) return `${first}${/[。！？]$/.test(first) ? '' : ' '}${rest}`;
  }
  return text;
}

/** Server text in the interface language. What no catalog knows (ComfyUI's own errors, say) stays as it came. */
export function fromServer(text) {
  if (typeof text !== 'string' || !text || catalog === NO_CATALOG) return text;
  if (text.length > 600) return text;
  const known = serverCache.get(text);
  if (known !== undefined) return known;
  const translated = translateServer(text, 0);
  if (serverCache.size > 500) serverCache.clear();
  serverCache.set(text, translated);
  return translated;
}

/* ------------------------------------------------------------ Numbers, dates, lists */

let localeTag = null;
/** For Intl: the interface language, with this browser's region and clock where it has one for it. */
export function locale() {
  if (localeTag) return localeTag;
  const base = language.split('-')[0];
  localeTag = browserTags().find((tag) => supportedLanguage(tag) === language && String(tag).toLowerCase().startsWith(base)) || language;
  try {
    const cycle = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hourCycle;
    if (cycle) localeTag = new Intl.Locale(localeTag, { hourCycle: cycle }).toString();
  } catch { /* the language alone will do */ }
  return localeTag;
}

export function formatNumber(value, options) { return new Intl.NumberFormat(locale(), options).format(value); }
/** "a, b and c" */
export function formatList(items) { return new Intl.ListFormat(locale(), { type: 'conjunction' }).format(items.map(String)); }

if (typeof window !== 'undefined') {
  const follow = () => { show(preference === 'auto' ? browserLanguage() : preference).then(() => { for (const listener of listeners) listener(); }, () => { /* keeps the current one */ }); };
  // Another tab picked a language.
  window.addEventListener('storage', (event) => {
    if (event.key !== languageStorageKey && event.key !== null) return;
    preference = savedLanguage() || 'auto';
    follow();
  });
  window.addEventListener('languagechange', () => { localeTag = null; if (preference === 'auto') follow(); });
}
