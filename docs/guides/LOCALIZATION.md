# Languages

HEISS UI speaks English, German, Spanish, Brazilian Portuguese, Russian,
Simplified Chinese and Japanese. **Settings › General › Language** picks one;
Automatic follows the browser. The choice belongs to the device, like the other
preferences, so a phone and a computer can differ.

Prompts, model, LoRA and workflow names, file paths, sampler names and anything
ComfyUI writes itself are never translated. Neither are logs, reports for GitHub
and text prepared for an AI agent: the people reading those work in English.

## Writing text

English is written where it's used, and is the key in the catalogs
(`src/i18n/locales/*.json`). A message without a translation shows in English.

```tsx
import { fromServer, msg, t, tn } from '../i18n/core.js';
import { rich, useLanguage } from '../i18n/react';

t('Delete {name}?', { name })
tn(count, '{n} image', '{n} images')
rich('Stored in <code>{path}</code>.', { path })
rich('Read the <a>guide</a>.', { a: (text) => <a href={url}>{text}</a> })
```

- **Whole sentences.** Never join pieces: word order differs. Use `rich()` for
  markup inside a sentence, and one message per variant instead of an optional
  half (`cond ? t('A. B.') : t('A.')`).
- **Counts use `tn()`.** Never add an "s". `n` is the count.
- **Name the placeholders** so a translator can read the sentence.
- **Values aren't translated**, so pass `t('…')` when a value is a word.
- **Constants outside a component use `msg()`** and are shown with `t()`.
  A `t()` that runs when the file loads would keep the first language for good.
- **Components call `useLanguage()`** so they follow a change without a reload.
  In a `useMemo`, add its result to the dependencies.
- **Text from the server goes through `fromServer()`.** The server keeps writing
  English; the tool reads its messages out of `server/*.js` for the catalogs.
- **Numbers, dates and lists**: numbers in a message are formatted already.
  Elsewhere use `formatNumber`, `formatList`, and `locale()` for `Intl` and
  `toLocale…String`.
- **Two meanings of one word**: `t('Open##status')` shows "Open" and is
  translated on its own.
- `// i18n-ignore` on or above a line keeps the check quiet about text that
  should stay English.

## Translating

```bash
npm run i18n                      # what's missing, unused or broken
npm run i18n -- source            # text in the source nobody can translate yet
npm run i18n -- missing de > de.missing.json
npm run i18n -- merge de de.missing.json
npm run i18n -- tidy              # sort, and drop messages no longer used
```

`npm test` fails when a translation would show wrong (a lost placeholder, broken
markup, a missing plural form). A missing translation doesn't fail it.

Keep translations short: buttons and rows are sized for a few words. Voice:

| Language | Address | Notes |
| --- | --- | --- |
| Deutsch | du | Sentence case as in German; "…" quotes as „…“ |
| Español | tú | Neutral, for Spain and Latin America |
| Português (Brasil) | você | |
| Русский | вы (lowercase) | Quotes as «…» |
| 简体中文 | 你 | Full-width punctuation; space around Latin words |
| 日本語 | です・ます | Buttons end in a noun or plain verb; 「…」 |

These stay as they are in every language: HEISS UI, ComfyUI, LoRA, VAE, CFG,
seed values, sampler and scheduler names, model names, file and folder names.

To add a language: a catalog in `src/i18n/locales`, a line in `languages` and in
`loadCatalog` in `src/i18n/core.js`, its type in `core.d.ts`, and its code in
`catalogLanguages` in `scripts/i18n.mjs`.
