const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');

const file = require.resolve('../src/lib/theme.ts');
const mod = new Module(file);
mod.filename = file;
mod.paths = Module._nodeModulePaths(__dirname);
mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, file);
const { parseTheme, THEMES, DEFAULT_THEME } = mod.exports;

test('theme cookie: known values pass, anything else falls back to dark', () => {
  for (const theme of THEMES) assert.equal(parseTheme(theme), theme);
  for (const bad of [undefined, null, '', 'Light', 'blue', 'dark; x=1', 42]) assert.equal(parseTheme(bad), DEFAULT_THEME);
  assert.equal(DEFAULT_THEME, 'dark');
});

test('light theme: every pale text and dark surface colour in use has a light value', () => {
  const path = require('node:path'), src = path.join(__dirname, '..', 'src');
  const css = fs.readFileSync(path.join(src, 'app', 'globals.css'), 'utf8');
  const at = css.indexOf('html[data-theme="light"] {'), sys = css.indexOf('html[data-theme="system"] {');
  const blocks = [css.slice(at, css.indexOf('}', at)), css.slice(sys, css.indexOf('}', sys))];
  const used = new Set();
  for (const f of fs.readdirSync(src, { recursive: true }).map(String).filter(n => n.endsWith('.tsx'))) {
    const s = fs.readFileSync(path.join(src, f), 'utf8');
    for (const m of s.matchAll(/\btext-((?:emerald|amber|rose|sky|blue|purple|red)-(?:100|200|300|400))\b/g)) used.add(m[1]);
    for (const m of s.matchAll(/\bbg-((?:emerald|amber|rose|sky|blue|purple|red)-(?:900|950))\b/g)) used.add(m[1]);
  }
  for (const block of blocks) assert.deepEqual([...used].filter(c => !block.includes(`--color-${c}:`)), []);
  assert.match(css, /html\[data-theme\] \.bg-white \{\s*--color-white: #ffffff;/);
});
