const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const O = require('../main/overlay-window');

// Window stand-in: remembers calls, the test fires "did-finish-load" itself
class FakeWin extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.calls = [];
    this.sent = [];
    this.focused = false;
    this.destroyed = false;
    this.webContents = new EventEmitter();
    this.webContents.send = (ch, data) => this.sent.push([ch, data]);
    for (const m of [
      'setMenuBarVisibility',
      'removeMenu',
      'setAlwaysOnTop',
      'setBounds',
      'showInactive',
      'moveTop',
      'hide',
      'loadFile',
      'setOpacity'
    ])
      this[m] = (...a) => this.calls.push([m, ...a]);
    this.focus = () => {
      this.calls.push(['focus']);
    };
    this.isDestroyed = () => this.destroyed;
    this.isFocused = () => this.focused;
    this.getNativeWindowHandle = () => {
      const b = Buffer.alloc(8);
      b.writeBigUInt64LE(123456n);
      return b;
    };
  }
}
function make() {
  const made = [],
    raised = [],
    toggled = [],
    logs = [];
  const BrowserWindow = function (opts) {
    const w = new FakeWin(opts);
    made.push(w);
    return w;
  };
  const screen = { getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }) };
  const ov = O.create({
    BrowserWindow,
    screen,
    log: (...a) => logs.push(a.join(' ')),
    raise: id => raised.push(id),
    toggled: v => toggled.push(v)
  });
  return { ov, made, raised, logs, toggled };
}
const onWin = process.platform === 'win32';

test('configure: without "on" the overlay stays off and no window is created', () => {
  const { ov, made } = make();
  ov.configure({ on: false, title: 'X' });
  assert.strictEqual(ov.enabled(), false);
  assert.strictEqual(made.length, 0);
});

test(
  'configure with "on": only active on Windows; the window is created in advance (transparent, frameless, always on top)',
  { skip: !onWin },
  () => {
    const { ov, made } = make();
    ov.configure({ on: true, title: 'Game', theme: 2, accent: ['#111111', '#222222'] });
    assert.strictEqual(ov.enabled(), true);
    assert.strictEqual(made.length, 1);
    const o = made[0].opts;
    assert.strictEqual(o.transparent, true);
    assert.strictEqual(o.frame, false);
    assert.strictEqual(o.skipTaskbar, true);
    assert.strictEqual(o.alwaysOnTop, true);
    assert.strictEqual(o.webPreferences.contextIsolation, true);
    assert.strictEqual(o.webPreferences.nodeIntegration, false);
  }
);

test('show: screen size, focus via the helper process; the data only comes after the page has loaded', { skip: !onWin }, () => {
  const { ov, made, raised } = make();
  ov.configure({ on: true, title: 'Game', theme: 1, accent: ['#aaaaaa', '#bbbbbb'] });
  const w = made[0];
  ov.show('menu');
  assert.ok(w.calls.some(c => c[0] === 'setBounds' && c[1].width === 1920 && c[1].height === 1080));
  assert.ok(w.calls.some(c => c[0] === 'showInactive'));
  assert.deepStrictEqual(raised, ['123456']); // the helper process brings the window to the front
  assert.strictEqual(ov.isVisible(), true);
  assert.strictEqual(ov.kind(), 'menu');
  assert.deepStrictEqual(w.sent, []); // page not loaded yet
  w.webContents.emit('did-finish-load');
  assert.deepStrictEqual(w.sent, [
    ['overlay-open', { kind: 'menu', playing: false, title: 'Game', theme: 1, accent: ['#aaaaaa', '#bbbbbb'] }]
  ]);
});

test('show after loading sends right away; hide closes the page and hides the window; a second hide does nothing', { skip: !onWin }, () => {
  const { ov, made } = make();
  ov.configure({ on: true, title: 'A' });
  const w = made[0];
  w.webContents.emit('did-finish-load');
  ov.show('power');
  assert.strictEqual(w.sent.at(-1)[1].kind, 'power');
  ov.hide();
  assert.strictEqual(w.sent.at(-1)[0], 'overlay-close');
  assert.ok(w.calls.some(c => c[0] === 'hide'));
  assert.strictEqual(ov.isVisible(), false);
  const n = w.sent.length;
  ov.hide();
  assert.strictEqual(w.sent.length, n);
});

test('title and color changes while the menu is open are sent along afterwards', { skip: !onWin }, () => {
  const { ov, made } = make();
  ov.configure({ on: true, title: 'A' });
  const w = made[0];
  w.webContents.emit('did-finish-load');
  ov.show('menu');
  ov.configure({ on: true, title: 'B', theme: 0 });
  assert.strictEqual(w.sent.at(-1)[1].title, 'B');
});

test('refocus only takes the focus back if the menu is open and does not have it', { skip: !onWin }, () => {
  const { ov, made, raised } = make();
  ov.configure({ on: true });
  const w = made[0];
  ov.refocus();
  assert.strictEqual(raised.length, 0); // not open: nothing
  ov.show('menu');
  const n = raised.length;
  w.focused = true;
  ov.refocus();
  assert.strictEqual(raised.length, n); // has the focus: nothing
  w.focused = false;
  ov.refocus();
  assert.strictEqual(raised.length, n + 1);
});

test('playing: the UI reports a running game, independently of the main process', () => {
  const { ov } = make();
  assert.strictEqual(ov.playing(), false);
  ov.configure({ on: true, playing: true, title: 'X' });
  assert.strictEqual(ov.playing(), true);
  ov.configure({ on: true, playing: false });
  assert.strictEqual(ov.playing(), false);
});

test('show remembers whether a game is running (menu entries); without a value the last one stays', { skip: !onWin }, () => {
  const { ov, made } = make();
  ov.configure({ on: true, title: 'A' });
  const w = made[0];
  w.webContents.emit('did-finish-load');
  ov.show('menu', true);
  assert.strictEqual(w.sent.at(-1)[1].playing, true);
  ov.show('power');
  assert.strictEqual(w.sent.at(-1)[1].playing, true);
  ov.show('menu', false);
  assert.strictEqual(w.sent.at(-1)[1].playing, false);
});

test('opening: invisible until the page has drawn (reveal); opening and closing are reported once', { skip: !onWin }, () => {
  const { ov, made, toggled } = make();
  ov.configure({ on: true });
  const w = made[0];
  const opacity = () => w.calls.filter(c => c[0] === 'setOpacity').map(c => c[1]);
  ov.show('menu');
  ov.show('power'); // already open: stays visible, nothing is reported again
  assert.deepStrictEqual(opacity(), [0]);
  assert.ok(w.calls.findIndex(c => c[0] === 'setOpacity') < w.calls.findIndex(c => c[0] === 'showInactive'));
  ov.reveal();
  assert.deepStrictEqual(opacity(), [0, 1]);
  ov.hide();
  ov.reveal(); // too late: stays hidden
  assert.deepStrictEqual(opacity(), [0, 1, 0]);
  assert.deepStrictEqual(toggled, [true, false]);
});
