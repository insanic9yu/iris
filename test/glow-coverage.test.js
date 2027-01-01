// Every view of Iris has a scene in the screenshot test (tools/shot.js), so the glow check runs there
// (docs/DEVELOPMENT.md, "Focus glow"). A new view without a scene fails here, before the glow is cut off unnoticed.
//
// Views, read from the code:
//  - the tabs of the top bar (NAV in src/app.js) and every view in K.views (stores, friends, profile, media):
//    need a scene with a walk (moves through the view, checks the glow after every move);
//  - every store (id + view in the module's *-ui.js): opened by its id (irisStoreWant) or by Iris.app.go(id);
//  - every panel that opens over the page (window.irisX = { open: ... }): a scene that opens it.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { SCENES } = require('../tools/shot.js');

function jsFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...jsFiles(p));
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}
const SRC = jsFiles(path.join(ROOT, 'src')).map(f => ({ f: path.relative(ROOT, f), s: fs.readFileSync(f, 'utf8') }));
const all = re => SRC.flatMap(({ f, s }) => [...s.matchAll(re)].map(m => ({ f, m })));

// Panels that other code opens for them; key: panel, value: what a scene calls to open it
const OPENED_BY = { irisUI: 'irisGames.' }; // the windows of manager.js (game search, game editor)

const steps = sc => sc.steps.join('\n');
const goes = (sc, v) => steps(sc).includes(`Iris.app.go('${v}')`);
const walked = SCENES.filter(sc => sc.walk);

test('shot.js can be read without Electron and has scenes', () => {
  assert.ok(SCENES.length > 20);
  for (const sc of SCENES) assert.ok(sc.name && Array.isArray(sc.steps), JSON.stringify(sc));
});

test('every tab of the top bar has a scene with a walk', () => {
  const nav = SRC.find(x => x.f === path.join('src', 'app.js')).s.match(/var NAV = \[([^\]]*)\]/);
  assert.ok(nav, 'NAV not found in src/app.js');
  const tabs = [...nav[1].matchAll(/'(\w+)'/g)].map(m => m[1]);
  assert.ok(tabs.length >= 5, 'NAV: ' + tabs);
  // home is the start page: a scene without steps shows it
  const shows = (sc, v) => goes(sc, v) || (v === tabs[0] && !sc.page && !sc.steps.length);
  const missing = tabs.filter(v => !walked.some(sc => shows(sc, v)));
  assert.deepStrictEqual(missing, [], 'tabs without a scene with walk in tools/shot.js: ' + missing.join(', '));
});

test('every view and every store has a scene with a walk', () => {
  // stores: id and view near each other in the module's store entry
  const stores = all(/id: '([\w-]+)',[^}]{0,200}?view: '([\w-]+)'/gs).map(({ f, m }) => ({ f, id: m[1], view: m[2] }));
  assert.ok(stores.length >= 4, 'stores: ' + JSON.stringify(stores));
  const views = all(/K\.views\.(\w+) = /g).map(({ f, m }) => ({ f, view: m[1] }));
  assert.ok(views.length >= 5, 'views: ' + JSON.stringify(views));
  const opens = (sc, id) => steps(sc).includes(`irisStoreWant = '${id}'`) || goes(sc, id);
  const missing = [];
  for (const st of stores) if (!walked.some(sc => opens(sc, st.id))) missing.push(`store ${st.id} (${st.f})`);
  for (const v of views) {
    if (v.view === 'storehub') {
      // the store list: opened with the remembered store removed
      if (!walked.some(sc => goes(sc, 'store') && steps(sc).includes("removeItem('iris_store')"))) missing.push('store list (' + v.f + ')');
      continue;
    }
    const st = stores.filter(x => x.view === v.view);
    const ok = st.length ? st.every(x => walked.some(sc => opens(sc, x.id))) : walked.some(sc => goes(sc, v.view));
    if (!ok) missing.push(`view ${v.view} (${v.f})`);
  }
  assert.deepStrictEqual(missing, [], 'without a scene with walk in tools/shot.js: ' + missing.join(', '));
});

test('every panel that opens over the page has a scene', () => {
  const panels = all(/window\.(iris\w+) = \{\s*open:/g).map(({ f, m }) => ({ f, name: m[1] }));
  assert.ok(panels.length >= 3, 'panels: ' + JSON.stringify(panels));
  const missing = panels.filter(p => !SCENES.some(sc => steps(sc).includes(OPENED_BY[p.name] || p.name + '.open(')));
  assert.deepStrictEqual(
    missing.map(p => `${p.name} (${p.f})`),
    [],
    'panels without a scene in tools/shot.js (or an entry in OPENED_BY)'
  );
});
