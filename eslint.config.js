// ESLint: mainly catches typos in names (no-undef). This matters because the UI consists of several script files with
// shared global names and there is no build step: a wrong name would otherwise only show up at runtime.
//
//   npm run lint
//
// The global names of the UI are read from the code here (not maintained by hand):
//  - everything declared at the top level of a file in src/ (including subfolders) (var/function/let/const), and
//  - everything provided somewhere via "window.name = ...".
const fs = require('fs');
const path = require('path');
const espree = require('espree');
const eslintScope = require('eslint-scope');
const globals = require('globals');

const SRC = path.join(__dirname, 'src');
// including subfolders (UI modules in src/modules/<id>/)
const srcFiles = fs
  .readdirSync(SRC, { recursive: true })
  .map(f => String(f))
  .filter(f => f.endsWith('.js'))
  .map(f => path.join(SRC, f));

function projectGlobals() {
  const names = new Set();
  for (const file of srcFiles) {
    const code = fs.readFileSync(file, 'utf8');
    const ast = espree.parse(code, { ecmaVersion: 'latest', sourceType: 'script', range: true });
    const scopes = eslintScope.analyze(ast, { ecmaVersion: 2022, sourceType: 'script' });
    for (const v of scopes.globalScope.variables) names.add(v.name);
    for (const m of code.matchAll(/\bwindow\.([A-Za-z_$][\w$]*)\s*=[^=]/g)) names.add(m[1]);
  }
  return Object.fromEntries([...names].map(n => [n, 'writable']));
}

// Rules: deliberately few, but ones that point to real bugs. (Style rules would produce hundreds of messages.)
const rules = {
  'no-undef': 'error',
  'no-const-assign': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-dupe-else-if': 'error',
  'no-func-assign': 'error',
  'no-self-assign': 'error',
  'no-unreachable': 'error',
  'no-unsafe-negation': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error'
};

module.exports = [
  { ignores: ['node_modules/**', 'backup/**', 'dist/**', 'out/**', 'tools/out/**', 'tools/baseline/**'] },
  {
    // Main process, tests, tools: Node (CommonJS)
    files: ['*.js', 'modules/**/*.js', 'test/**/*.js', 'tools/**/*.js'],
    ignores: ['eslint.config.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
    rules
  },
  {
    // Configuration itself
    files: ['eslint.config.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: { ...globals.node } },
    rules
  },
  {
    // UI: browser, classic scripts with shared global names
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'script',
      globals: { ...globals.browser, ...projectGlobals(), irisNative: 'readonly' /* comes from preload.js*/ }
    },
    rules
  }
];
