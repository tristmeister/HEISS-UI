/**
 * The translation catalogs' tool. Reads every message out of the source, so
 * the catalogs can be checked against what the studio really says.
 *
 *   npm run i18n                 what's missing, unused or broken, per language
 *   npm run i18n -- missing de   the messages German lacks, as JSON to fill in
 *   npm run i18n -- merge de f   adds a filled-in file to de.json
 *   npm run i18n -- tidy         sorts every catalog and drops unused messages
 *   npm run i18n -- source [f…]  text in the source that isn't translatable yet
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const localesDir = path.join(root, 'src/i18n/locales');
export const catalogLanguages = ['de', 'es', 'pt-BR', 'ru', 'zh-CN', 'ja'];

const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(dir, entry.name)) : [path.join(dir, entry.name)]);
const sourceFiles = () => walk(path.join(root, 'src')).filter((file) => /\.(tsx?|js)$/.test(file) && !/\.d\.ts$/.test(file) && !file.includes(`${path.sep}i18n${path.sep}`)).sort();
const serverFiles = () => fs.readdirSync(path.join(root, 'server')).filter((name) => name.endsWith('.js') && !name.endsWith('.test.js')).sort().map((name) => path.join(root, 'server', name));

function parse(file) {
  const code = fs.readFileSync(file, 'utf8');
  const ast = parseAst(code, { lang: file.endsWith('x') ? 'tsx' : file.endsWith('.ts') ? 'ts' : 'js' });
  const line = (node) => code.slice(0, node.start).split('\n').length;
  return { code, ast, line };
}

function visit(node, enter, parents = []) {
  if (!node || typeof node.type !== 'string') return;
  if (enter(node, parents) === false) return;
  const next = [...parents, node];
  for (const key of Object.keys(node)) {
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) visit(child, enter, next);
    else if (value && typeof value === 'object') visit(value, enter, next);
  }
}

/** Every string an expression can be, with `{0}`, `{1}` where it's computed. Null when none of it is written here. */
function strings(node, { holes = true } = {}) {
  if (!node) return [];
  if (node.type === 'Literal') return typeof node.value === 'string' ? [node.value] : [];
  if (node.type === 'ConditionalExpression') return [...strings(node.consequent, { holes }), ...strings(node.alternate, { holes })];
  if (node.type === 'LogicalExpression') return [...strings(node.left, { holes }), ...strings(node.right, { holes })];
  if (['ParenthesizedExpression', 'TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression'].includes(node.type)) return strings(node.expression, { holes });
  const parts = node.type === 'TemplateLiteral' ? node.quasis.flatMap((quasi, index) => [quasi.value.cooked, ...(node.expressions[index] ? [node.expressions[index]] : [])])
    : node.type === 'BinaryExpression' && node.operator === '+' ? flattenSum(node) : null;
  if (!parts || (!holes && parts.length > 1)) return [];
  // `at ${url}` or '' inside a sentence: one message for each way it can read.
  let variants = [''];
  for (const part of parts) {
    const options = typeof part === 'string' ? [part] : choices(part);
    variants = variants.flatMap((start) => options.map((option) => start + option)).slice(0, 24);
  }
  return variants.map(number);
}
const HOLE = '\u0000';
function flattenSum(node) {
  if (node.type === 'BinaryExpression' && node.operator === '+') return [...flattenSum(node.left), ...flattenSum(node.right)];
  return node.type === 'Literal' && typeof node.value === 'string' ? [node.value] : [node];
}
function choices(node) {
  if (node.type === 'ParenthesizedExpression') return choices(node.expression);
  if (node.type === 'Literal' && typeof node.value === 'string') return [node.value];
  if (node.type === 'ConditionalExpression') return [...new Set([...choices(node.consequent), ...choices(node.alternate)])];
  if (node.type === 'TemplateLiteral') {
    let variants = [''];
    node.quasis.forEach((quasi, index) => {
      variants = variants.map((start) => start + quasi.value.cooked);
      if (node.expressions[index]) { const options = choices(node.expressions[index]); variants = variants.flatMap((start) => options.map((option) => start + option)).slice(0, 24); }
    });
    return variants;
  }
  return [HOLE];
}
const number = (text) => { let index = 0; return text.replaceAll(HOLE, () => `{${index++}}`); };

const calleeName = (node) => node.callee?.type === 'Identifier' ? node.callee.name : node.callee?.type === 'MemberExpression' ? node.callee.property?.name : '';
const translators = new Set(['t', 'tn', 'msg', 'rich']);
const isTranslator = (node) => node.type === 'CallExpression' && node.callee.type === 'Identifier' && translators.has(node.callee.name);

/** The messages the interface asks for: Map of message -> { files, plural }. */
export function interfaceMessages() {
  const found = new Map();
  for (const file of sourceFiles()) {
    visit(parse(file).ast, (node) => {
      if (!isTranslator(node)) return;
      const plural = node.callee.name === 'tn';
      for (const message of strings(node.arguments[plural ? 2 : 0], { holes: false })) {
        if (!message) continue;
        const entry = found.get(message) || { files: new Set(), plural: false };
        entry.files.add(path.relative(root, file));
        entry.plural ||= plural;
        if (plural) entry.one = strings(node.arguments[1], { holes: false })[0];
        found.set(message, entry);
      }
    });
  }
  return found;
}

/** Where the server writes text people read: errors, and these fields of what it sends. */
const serverFields = new Set(['error', 'message', 'title', 'summary', 'hint', 'detail', 'appleDetail', 'reason', 'note', 'description', 'label', 'text', 'action', 'warning', 'why', 'help', 'step', 'phase', 'blurb', 'tagline', 'requirement', 'fix', 'about']);
const isSentence = (text) => /\p{L}{2}/u.test(text) && (/^[\p{Lu}\d{“][^]*\s/u.test(text) && !/^[A-Z_\d]+$/.test(text)) && !/^(https?:|[\w.-]+\/[\w.-]+$)|\.(safetensors|gguf|py|js|json|pt|bin)$|[{}<>;]{2}|\n/.test(text);

/** Sentences anywhere else in the server count too, except where they go to the terminal, a file or a model. */
const notShown = /^(banner|launch|listen|crash-log|crash-log-install|exit-record|data-snapshot|release-swap|env|civitai|prompt-upsamplers|hidden-traces|workflow-risk|sharp-loader|kdf|png-text|metadata-strip)\.js$/;
const isLooseSentence = (text) => /^\{0\} (second|minute|hour)s?$|^a few seconds$|^npm [\p{Ll}’']+ /u.test(text) || /^\p{Lu}[\p{Ll}’']+(?: [\p{Ll}{]|…$)/u.test(text) && !/^(You are|Content|Mozilla|Reference images follow)/.test(text);

/** All capitals and numbers, and still words: "Newer ComfyUI", "Checking ComfyUI’s PyTorch", "Reference 2". */
const labelWithName = /^(Newer |\p{Lu}\p{Ll}+ing |Reference \{0\}$)/u;

export function serverMessages() {
  const found = new Map();
  const add = (node, file, loose = false) => {
    for (const message of strings(node)) {
      if (!(isSentence(message) || (loose && isLooseSentence(message)))) continue;
      if (!/(^|\s)\p{Ll}{2,}/u.test(message.replace(/\{\d+\}/g, '')) && !labelWithName.test(message)) continue; // "Krea 2 Raw" is a name
      const entry = found.get(message) || { files: new Set(), server: true };
      entry.files.add(path.relative(root, file));
      found.set(message, entry);
    }
  };
  // What a run is doing, in a word: "Decoding", "Saving".
  const phases = path.join(root, 'server/progress-phase.js');
  visit(parse(phases).ast, (node) => {
    if (node.type === 'Literal' && /^\p{Lu}\p{Ll}+(ing)$/u.test(String(node.value))) found.set(node.value, { files: new Set(['server/progress-phase.js']), server: true });
  });
  for (const file of serverFiles()) {
    const loose = !notShown.test(path.basename(file));
    visit(parse(file).ast, (node) => {
      if (node.type === 'CallExpression' && (node.callee.object?.name === 'console' || /^(log|warn|test|match|replace)$/.test(calleeName(node)))) return false;
      if (loose && (node.type === 'TemplateLiteral' || (node.type === 'Literal' && typeof node.value === 'string')) && strings(node).some(isLooseSentence)) add(node, file, true);
      if (node.type === 'NewExpression' && /Error$/.test(node.callee.name || '')) add(node.arguments[0], file);
      else if (node.type === 'CallExpression' && /^(fail|refuse|reject|problem|userError)$/.test(calleeName(node))) node.arguments.forEach((argument) => add(argument, file));
      else if (node.type === 'Property' && serverFields.has(node.key?.name ?? node.key?.value)) add(node.value, file);
      else if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && serverFields.has(node.left.property?.name)) add(node.right, file);
    });
  }
  return found;
}

/** Everything a catalog holds, in reading order: file by file, interface first. */
export function allMessages() {
  const messages = interfaceMessages();
  for (const [message, entry] of serverMessages()) if (!messages.has(message)) messages.set(message, entry);
  return messages;
}

export const catalogPath = (language) => path.join(localesDir, `${language}.json`);
export function readCatalog(language) {
  try { return JSON.parse(fs.readFileSync(catalogPath(language), 'utf8')); } catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}
function writeCatalog(language, catalog, messages) {
  const sorted = {};
  for (const message of [...messages.keys()].sort((a, b) => a.localeCompare(b, 'en') || (a < b ? -1 : 1))) if (Object.hasOwn(catalog, message)) sorted[message] = catalog[message];
  fs.writeFileSync(catalogPath(language), `${JSON.stringify(sorted, null, 2)}\n`);
}

/* ------------------------------------------------------------ Checks */

const names = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);
const tags = (text) => [...text.matchAll(/<(\/?\w+)>/g)].map((match) => match[1]).sort().join(' ');
export const pluralForms = (language) => new Intl.PluralRules(language).resolvedOptions().pluralCategories;

/** What would show wrong if this translation shipped. */
export function translationProblems(language, message, entry, { plural = false } = {}) {
  const problems = [];
  const forms = typeof entry === 'string' ? { other: entry } : entry;
  if (!forms || typeof forms !== 'object') return ['is neither text nor plural forms'];
  const wanted = pluralForms(language);
  if (typeof entry === 'object') {
    for (const form of wanted) if (typeof forms[form] !== 'string') problems.push(`lacks the "${form}" form`);
    for (const form of Object.keys(forms)) if (!wanted.includes(form)) problems.push(`has a form this language doesn't use: "${form}"`);
  } else if (plural && wanted.length > 1) problems.push(`needs plural forms: ${wanted.join(', ')}`);
  const source = message.replace(/##.*$/, '');
  for (const [form, text] of Object.entries(forms)) {
    if (typeof text !== 'string' || !text.trim()) { problems.push('is empty'); continue; }
    if (/\uFFFD|##/.test(text)) problems.push('has a stray marker');
    for (const name of names(text)) if (!names(source).includes(name)) problems.push(`invents {${name}}`);
    // "one image" may drop the number; any other placeholder has to be there.
    for (const name of new Set(names(source))) if (!names(text).includes(name) && !(typeof entry === 'object' && ['zero', 'one', 'two'].includes(form))) problems.push(`drops {${name}}`);
    if (tags(text) !== tags(source)) problems.push('has different markup');
    if (/^\s/.test(text) !== /^\s/.test(source) || /\s$/.test(text) !== /\s$/.test(source)) problems.push('differs in outer spaces');
  }
  return [...new Set(problems)];
}

export function checkCatalog(language, messages = allMessages()) {
  const catalog = readCatalog(language);
  const missing = [...messages.keys()].filter((message) => !Object.hasOwn(catalog, message));
  const unused = Object.keys(catalog).filter((message) => !messages.has(message));
  const broken = Object.entries(catalog).filter(([message]) => messages.has(message))
    .flatMap(([message, entry]) => translationProblems(language, message, entry, messages.get(message)).map((problem) => ({ message, problem })));
  return { missing, unused, broken };
}

/* ------------------------------------------------------------ Source: what isn't translatable yet */

const shownAttributes = new Set(['title', 'label', 'description', 'aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext', 'placeholder', 'alt', 'content', 'note', 'action', 'hint', 'afterRestart', 'heading', 'subtitle', 'text', 'message', 'caption', 'empty', 'what']);
const shownFields = new Set(['title', 'label', 'description', 'action', 'placeholder', 'note', 'hint', 'summary', 'message', 'text', 'detail', 'tip', 'help', 'body', 'heading', 'subtitle', 'caption', 'cancel', 'confirm', 'tooltip', 'name']);
const shownCalls = /^(showToast|toast|setNote|setError|setMessage|setStatus|setProblem|setNotice|setHint|setFailure|confirmAction|note|fail)$/;
/** Names, units and symbols that read the same in every language. */
const sameEverywhere = /^(?:\W|\d|_|HEISS( UI| AI| Nodes)?|ComfyUI(-Manager| Desktop|-GGUF)?|Manager|GitHub|Discord|Hugging Face|Civitai|SeedVR2(\s?\d?B)?|LoRAs?|VAE|CLIP|GPU|CPU|VRAM|RAM|FPS|fps|CFG|MP|PNG|JPG|JPEG|MP4|WEBP|WebP|GGUF|JSON|API|URL|HTTPS?|Wi-?Fi|Touch ID|Windows Hello|Windows|macOS|Linux|Mac|iPhone|iPad|Android|Safari|Chrome|Edge|Firefox|Python|Node\.js|Docker|Tailscale|MIT|SDXL|Flux|FLUX|Pony|Krea|Qwen|Wan|MB|GB|KB|TB|px|ms|K|x|v|s|Esc|Enter|Shift|Ctrl|Cmd|Alt|Tab|Space|Del|Delete|Backspace|Home|End|2K|4K|OK|Ref|INT|null|undefined|true|false)+$/;
const needsWords = (text) => /\p{L}{2}/u.test(text) && !sameEverywhere.test(text.trim());
/** Element text that is code or an example, not prose. */
const codeTags = new Set(['code', 'kbd', 'pre', 'style', 'script']);
const inlineTags = new Set(['code', 'strong', 'b', 'em', 'i', 'kbd', 'a', 'small', 'mark', 'span']);

export function sourceProblems(files = sourceFiles()) {
  const problems = [];
  for (const file of files) {
    const { code, ast, line } = parse(file);
    if (/i18n-ignore-file/.test(code)) continue;
    const lines = code.split('\n');
    const report = (node, kind, text) => {
      const at = line(node);
      if (/i18n-ignore/.test(lines[at - 1] || '') || /i18n-ignore/.test(lines[at - 2] || '')) return;
      problems.push({ file: path.relative(root, file), line: at, kind, text: String(text).replace(/\s+/g, ' ').trim().slice(0, 110) });
    };
    // A literal anywhere in a shown value, unless a translator call already holds it.
    const literals = (node, kind) => visit(node, (child, parents) => {
      if (child.type === 'CallExpression') return false;
      if (['ArrowFunctionExpression', 'FunctionExpression', 'JSXElement', 'JSXFragment', 'ObjectExpression', 'MemberExpression'].includes(child.type)) return false;
      if (child.type === 'BinaryExpression' && child.operator !== '+') return false;
      const parent = parents.at(-1);
      if (parent?.type === 'ConditionalExpression' && parent.test === child) return false;
      if (child.type === 'Literal' && typeof child.value === 'string' && needsWords(child.value)) report(child, kind, child.value);
      if (child.type === 'TemplateElement' && needsWords(child.value.cooked)) report(child, kind, child.value.cooked);
    });
    visit(ast, (node, parents) => {
      if (node.type === 'JSXText' && needsWords(node.value) && !codeTags.has(parents.at(-1)?.openingElement?.name?.name)) report(node, 'text', node.value);
      if (node.type === 'JSXAttribute' && node.value) {
        const name = node.name.name;
        if (shownAttributes.has(name)) {
          if (node.value.type === 'Literal') { if (needsWords(String(node.value.value))) report(node, `attribute ${name}`, node.value.value); }
          else if (node.value.expression) literals(node.value.expression, `attribute ${name}`);
        }
      }
      if (node.type === 'JSXExpressionContainer' && ['JSXElement', 'JSXFragment'].includes(parents.at(-1)?.type) && !codeTags.has(parents.at(-1)?.openingElement?.name?.name)) literals(node.expression, 'text');
      if (node.type === 'Property' && shownFields.has(node.key?.name ?? node.key?.value) && node.value) literals(node.value, `field ${node.key.name ?? node.key.value}`);
      if (node.type === 'CallExpression' && shownCalls.test(calleeName(node))) literals(node.arguments[0], `call ${calleeName(node)}`);
      if (isTranslator(node)) {
        const first = node.callee.name === 'tn' ? node.arguments[2] : node.arguments[0];
        if (first?.type === 'TemplateLiteral' && first.expressions.length) report(node, 'computed message', code.slice(node.start, node.end));
        for (const message of strings(first, { holes: false })) {
          if (!message || message !== message.trim()) report(node, 'fragment (outer space or empty)', JSON.stringify(message));
          else if (/^[,;:.)]|[(]$/.test(message) || /[a-z]\{\w+\}(?![\w ]*\{)(?=[\s.?!]|$)/.test(message) && /\{\w+\}/.test(message) && /\w\{\w+\}/.test(message)) report(node, 'fragment (glued)', message);
        }
        // English words handed over as a value never get translated.
        for (const argument of node.arguments) if (argument.type === 'ObjectExpression') for (const property of argument.properties) if (property.value) literals(property.value, 'untranslated value');
      }
      // A sentence cut into siblings: t("Stored in") <code>…</code>. Languages order these differently.
      if (['JSXElement', 'JSXFragment'].includes(node.type)) {
        const children = node.children.filter((child) => !(child.type === 'JSXText' && !child.value.trim()) && !(child.type === 'JSXExpressionContainer' && (child.expression.type === 'JSXEmptyExpression' || (child.expression.type === 'Literal' && !String(child.expression.value).trim()))));
        const holdsText = (child) => child.type === 'JSXExpressionContainer' && /(^|\W)(t|tn)\(/.test(code.slice(child.start, child.end)) && !/<\w/.test(code.slice(child.start, child.end));
        const holdsValue = (child) => (child.type === 'JSXExpressionContainer' && !/^\{[^]*(<\w|\bicon\b)[^]*\}$/.test(code.slice(child.start, child.end)) && child.expression.type !== 'LogicalExpression') || (child.type === 'JSXElement' && inlineTags.has(child.openingElement.name.name) && child.children.length > 0);
        children.forEach((child, index) => {
          const next = children[index + 1];
          const joint = next && code.slice(child.start, next.end);
          // "3 of 8 · FLUX" and two whole sentences in a row aren't one sentence in pieces.
          if (joint && (/['`>]\s*·\s|·\s*\$\{/.test(joint) || /[.!?]["'`)]*\)\}(\{" "\}|\s)*$/.test(code.slice(child.start, next.start)))) return;
          if (next && ((holdsText(child) && holdsValue(next)) || (holdsValue(child) && holdsText(next)))) report(child, 'sentence in pieces', code.slice(child.start, next.end));
        });
      }
    });
    // A component that shows text without following the language.
    visit(ast, (node, parents) => {
      if (!['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)) return;
      const name = node.id?.name || (parents.at(-1)?.type === 'VariableDeclarator' ? parents.at(-1).id?.name : '');
      if (!/^[A-Z]/.test(name || '') || !node.body) return;
      const body = code.slice(node.body.start, node.body.end);
      if (/(^|[^\w.])(t|tn|rich|fromServer|formatNumber|formatList|locale)\(/.test(body) && !/useLanguage(Preference)?\(\)/.test(body)) report(node, 'no useLanguage()', name);
    });
    // A constant built once, when the file loads, keeps the first language for good.
    visit(ast, (node) => {
      if (/Function|Class/.test(node.type)) return false;
      if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && ['t', 'tn', 'rich'].includes(node.callee.name)) report(node, 'translated at load (use msg)', code.slice(node.start, node.end));
    });
  }
  const seen = new Set();
  return problems.filter((item) => { const key = `${item.file}:${item.line}:${item.kind}:${item.text}`; return seen.has(key) ? false : seen.add(key); });
}

/* ------------------------------------------------------------ Command line */

function describe(messages, wanted) {
  return Object.fromEntries(wanted.map((message) => [message, messages.get(message)?.plural ? { one: messages.get(message).one, other: message.replace(/##.*$/, '') } : '']));
}

function main([command = 'status', ...args]) {
  if (command === 'source') {
    const files = args.length ? args.map((file) => path.resolve(file)) : undefined;
    const problems = sourceProblems(files);
    for (const item of problems) console.log(`${item.file}:${item.line}  ${item.kind}: ${item.text}`);
    console.log(problems.length ? `\n${problems.length} to look at.` : 'Every text in the source can be translated.');
    return;
  }
  const messages = allMessages();
  if (command === 'messages') { console.log(JSON.stringify([...messages].map(([message, entry]) => ({ message, ...entry, files: [...entry.files] })), null, 1)); return; }
  if (command === 'missing') { console.log(JSON.stringify(describe(messages, checkCatalog(args[0], messages).missing), null, 1)); return; }
  if (command === 'merge') {
    const [language, file] = args;
    const catalog = readCatalog(language);
    let added = 0;
    for (const [message, entry] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) {
      if (!messages.has(message)) { console.log(`Not a message: ${message}`); continue; }
      const problems = translationProblems(language, message, entry, messages.get(message));
      if (problems.length) { console.log(`Left out, ${problems.join(', ')}: ${message}`); continue; }
      catalog[message] = entry;
      added += 1;
    }
    writeCatalog(language, catalog, messages);
    console.log(`${added} merged into ${language}.json. ${checkCatalog(language, messages).missing.length} still missing.`);
    return;
  }
  if (command === 'tidy') for (const language of catalogLanguages) writeCatalog(language, readCatalog(language), messages);
  console.log(`${messages.size} messages`);
  let bad = 0;
  for (const language of catalogLanguages) {
    const { missing, unused, broken } = checkCatalog(language, messages);
    bad += broken.length;
    console.log(`${language.padEnd(6)} ${missing.length} missing, ${unused.length} unused, ${broken.length} broken`);
    for (const item of broken.slice(0, 40)) console.log(`       ${item.problem}: ${item.message}`);
  }
  if (bad) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
