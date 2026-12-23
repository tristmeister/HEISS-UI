import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { formatList, fromServer, getLanguage, languages, supportedLanguage, t, tn } from '../src/i18n/core.js';
import { allMessages, catalogLanguages, checkCatalog, readCatalog, serverMessages, sourceProblems, translationProblems } from './i18n.mjs';

const messages = allMessages();
/** Shows a made-up German catalog for one test. */
function withCatalog(catalog, run) {
  const code = `
    import assert from 'node:assert/strict';
    const i18n = await import(${JSON.stringify(new URL('../src/i18n/core.js', import.meta.url).href)});
    i18n.setCatalogLoader(async () => (${JSON.stringify(catalog)}));
    await i18n.setLanguage('de');
    await (${run.toString()})(i18n, assert);
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', code], { stdio: 'pipe' });
}

test('every translation keeps its placeholders, markup and plural forms', () => {
  for (const language of catalogLanguages) {
    const { broken, missing } = checkCatalog(language, messages);
    assert.deepEqual(broken, [], language);
    // Missing ones show in English: worth knowing, not worth stopping a release for.
    if (missing.length) console.log(`# ${language}: ${missing.length} of ${messages.size} messages aren’t translated yet (npm run i18n)`);
  }
});

test('every language in the menu has a catalog', () => {
  assert.deepEqual(languages.map((item) => item.value).filter((value) => value !== 'en').sort(), [...catalogLanguages].sort());
  for (const language of catalogLanguages) assert.ok(Object.keys(readCatalog(language)).length > 0, language);
});

test('no text is cut into pieces, built from parts or translated at load', () => {
  const serious = sourceProblems().filter((item) => /sentence in pieces|fragment|computed message|at load|no useLanguage|untranslated value/.test(item.kind));
  assert.deepEqual(serious.map((item) => `${item.file}:${item.line} ${item.kind}: ${item.text}`), []);
});

test('the check catches what would show wrong', () => {
  assert.deepEqual(translationProblems('de', 'Delete {name}?', '{name} löschen?'), []);
  assert.match(translationProblems('de', 'Delete {name}?', 'Löschen?').join(), /drops \{name\}/);
  assert.match(translationProblems('de', 'Delete {name}?', '{name} {id} löschen?').join(), /invents \{id\}/);
  assert.match(translationProblems('de', 'In <code>{path}</code>', 'In {path}').join(), /markup/);
  assert.match(translationProblems('ru', '{n} images', { one: '{n} изображение', other: '{n} изображения' }, { plural: true }).join(), /"few"/);
  assert.match(translationProblems('de', '{n} images', '{n} Bilder', { plural: true }).join(), /plural forms/);
  assert.deepEqual(translationProblems('ja', '{n} images', '{n} 枚の画像', { plural: true }), []);
});

test('English is the source: messages, notes, counts and values come out as written', () => {
  assert.equal(getLanguage(), 'en');
  assert.equal(t('Settings'), 'Settings');
  assert.equal(t('Open##status'), 'Open');
  assert.equal(t('constructor'), 'constructor');
  assert.equal(t('{missing} {known}', { known: '$& {missing}' }), '{missing} $& {missing}');
  assert.equal(tn(1, '{n} image', '{n} images'), '1 image');
  assert.equal(tn(0, '{n} image', '{n} images'), '0 images');
  assert.equal(tn(1200, '{n} image in {place}', '{n} images in {place}', { place: 'Hidden' }), '1,200 images in Hidden');
  assert.equal(formatList(['a', 'b', 'c']), 'a, b, and c');
  assert.equal(fromServer('Anything at all.'), 'Anything at all.');
});

test('browser tags find their language; Traditional Chinese isn’t handed Simplified', () => {
  for (const [tag, language] of [['ru-RU', 'ru'], ['RU_ru', 'ru'], ['en-GB', 'en'], ['de-AT', 'de'], ['pt', 'pt-BR'], ['pt-PT', 'pt-BR'], ['zh', 'zh-CN'], ['zh-Hans-SG', 'zh-CN'], ['zh-TW', null], ['zh-Hant-HK', null], ['fr', null], ['', null]]) assert.equal(supportedLanguage(tag), language, tag);
});

test('plural forms, values that look like messages, and text from the server', () => withCatalog({
  Settings: 'Einstellungen',
  '{n} images': { one: '{n} Bild', other: '{n} Bilder' },
  '{name} is ready.': '{name} ist bereit.',
  'Can’t reach ComfyUI at {0}.': 'ComfyUI ist unter {0} nicht erreichbar.',
  'Can’t reach ComfyUI.': 'ComfyUI ist nicht erreichbar.',
  '{0} It wasn’t installed.': '{0} Es wurde nicht installiert.',
  'That file is empty.': 'Die Datei ist leer.',
  'Downloading {what}': 'Lade {what} herunter',
  'Downloading the update failed': 'Das Update ließ sich nicht herunterladen',
  '{0} encoder': '{0}-Encoder',
  'Text encoder': 'Text-Encoder',
  'This checkpoint has no {0} built in.': 'Im Checkpoint fehlt: {0}.',
  'Try again in {0}.': 'Nächster Versuch in {0}.',
  '{0} seconds': '{0} Sekunden'
}, async (i18n, assert) => {
  assert.equal(i18n.tn(1, '{n} image', '{n} images'), '1 Bild');
  assert.equal(i18n.tn(1200, '{n} image', '{n} images'), '1.200 Bilder');
  assert.equal(i18n.t('{name} is ready.', { name: 'Settings' }), 'Settings ist bereit.');
  assert.equal(i18n.t('Not translated yet {name}', { name: 'x' }), 'Not translated yet x');
  assert.equal(i18n.fromServer('Can’t reach ComfyUI at http://127.0.0.1:8188.'), 'ComfyUI ist unter http://127.0.0.1:8188 nicht erreichbar.');
  assert.equal(i18n.fromServer('That file is empty. It wasn’t installed.'), 'Die Datei ist leer. Es wurde nicht installiert.');
  assert.equal(i18n.fromServer('Can’t reach ComfyUI. That file is empty.'), 'ComfyUI ist nicht erreichbar. Die Datei ist leer.');
  assert.equal(i18n.fromServer('CUDA out of memory (tried 2 GiB)'), 'CUDA out of memory (tried 2 GiB)');
  assert.equal(i18n.fromServer('Downloading the update failed: fatal: bad object'), 'Das Update ließ sich nicht herunterladen: fatal: bad object');
  assert.equal(i18n.fromServer('This checkpoint has no text encoder built in.'), 'Im Checkpoint fehlt: Text-Encoder.');
  assert.equal(i18n.fromServer('Try again in 30 seconds.'), 'Nächster Versuch in 30 Sekunden.');
  assert.equal(i18n.fromServer(undefined), undefined);
}));

const run = (setup, body) => execFileSync(process.execPath, ['--input-type=module', '-e', `
  import assert from 'node:assert/strict';
  const values = new Map();
  const handlers = new Map();
  globalThis.localStorage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  globalThis.document = { documentElement: { lang: 'en' } };
  globalThis.window = { addEventListener: (name, fn) => handlers.set(name, fn) };
  const browser = (...tags) => Object.defineProperty(globalThis, 'navigator', { value: { languages: tags, language: tags[0] }, configurable: true });
  ${setup}
  const i18n = await import(${JSON.stringify(new URL('../src/i18n/core.js', import.meta.url).href)});
  const catalogs = { de: { Settings: 'Einstellungen' }, ru: { Settings: 'Настройки' } };
  i18n.setCatalogLoader(async (language) => { if (!catalogs[language]) throw new Error('offline'); return catalogs[language]; });
  ${body}
`], { stdio: 'pipe' });

test('the first visit follows the browser, with or without storage', () => {
  run(`browser('fr-FR', 'ru-RU', 'en');`, `await i18n.startLanguage(); assert.equal(i18n.t('Settings'), 'Настройки'); assert.equal(document.documentElement.lang, 'ru'); assert.equal(i18n.getLanguagePreference(), 'auto'); assert.equal(values.size, 0);`);
  run(`browser('de-DE'); localStorage.getItem = () => { throw Error('blocked'); };`, `await i18n.startLanguage(); assert.equal(i18n.getLanguage(), 'de');`);
});

test('a choice is kept, shared with other tabs, and undone by Automatic', () => run(`browser('de-DE'); values.set('heiss-ui-language', 'en'); values.set('heiss-ui-draft', 'my prompt');`, `
  await i18n.startLanguage();
  assert.equal(i18n.getLanguage(), 'en');
  await i18n.setLanguage('ru');
  assert.equal(values.get('heiss-ui-language'), 'ru');
  assert.equal(values.get('heiss-ui-draft'), 'my prompt');
  values.set('heiss-ui-language', 'en');
  handlers.get('storage')({ key: 'heiss-ui-language', newValue: 'en' });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(i18n.getLanguage(), 'en');
  assert.equal(i18n.getLanguagePreference(), 'en');
  await i18n.setLanguage('auto');
  assert.equal(i18n.getLanguage(), 'de');
  assert.equal(values.has('heiss-ui-language'), false);
`));

test('a catalog that can’t load changes nothing, and never keeps the studio from opening', () => run(`browser('ja-JP');`, `
  await i18n.startLanguage();
  assert.equal(i18n.getLanguage(), 'en');
  await i18n.setLanguage('de');
  await assert.rejects(i18n.setLanguage('es'));
  assert.equal(i18n.getLanguage(), 'de');
  assert.equal(values.get('heiss-ui-language'), 'de');
  i18n.setCatalogLoader(() => new Promise(() => {}));
  values.set('heiss-ui-language', 'ru');
  handlers.get('storage')({ key: 'heiss-ui-language' });
  const started = Date.now();
  await i18n.startLanguage(20);
  assert.ok(Date.now() - started < 1000);
`));

test('the last of two quick choices wins', () => run(`browser('en');`, `
  i18n.setCatalogLoader((language) => new Promise((resolve) => setTimeout(() => resolve({ Settings: language }), language === 'de' ? 30 : 5)));
  const slow = i18n.setLanguage('de');
  await i18n.setLanguage('ru');
  await slow;
  assert.equal(i18n.getLanguage(), 'ru');
  assert.equal(i18n.getLanguagePreference(), 'ru');
  assert.equal(values.get('heiss-ui-language'), 'ru');
`));

test('labels made of names are collected too, and names alone are not', () => {
  const messages = serverMessages();
  for (const label of ['Newer ComfyUI', 'Checking ComfyUI’s PyTorch', 'Reference {0}']) assert.ok(messages.has(label), label);
  for (const name of ['Krea 2 Raw', 'SDXL VAE', 'Stability Matrix']) assert.ok(!messages.has(name), name);
});
