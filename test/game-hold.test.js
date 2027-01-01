const test = require('node:test');
const assert = require('node:assert');
const H = require('../main/game-hold');
const LIM = require('../main/limits');

function make(t, state = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const s = Object.assign({ wanted: true, ready: true, away: true, calls: [] }, state);
  const hold = H.create({
    wanted: () => s.wanted,
    ready: () => s.ready,
    away: () => s.away,
    freeze: () => (s.calls.push('freeze'), true),
    thaw: () => s.calls.push('thaw')
  });
  return { s, hold, tick: ms => t.mock.timers.tick(ms) };
}

test('setting off: the game is never frozen', t => {
  const { s, hold, tick } = make(t, { wanted: false });
  hold.hold();
  tick(60000);
  assert.deepStrictEqual(s.calls, []);
});

test('hold: freezes after a moment, renews before the helper would resume, drop resumes once', t => {
  const { s, hold, tick } = make(t);
  hold.hold();
  assert.deepStrictEqual(s.calls, []);
  tick(LIM.HOLD_DELAY_MS);
  assert.deepStrictEqual(s.calls, ['freeze']);
  assert.ok(LIM.HOLD_RENEW_MS < 600000); // MAX_FROZEN in helper/src/main.rs
  tick(LIM.HOLD_RENEW_MS);
  assert.deepStrictEqual(s.calls, ['freeze', 'freeze']);
  hold.drop();
  hold.drop();
  tick(LIM.HOLD_RENEW_MS);
  assert.deepStrictEqual(s.calls, ['freeze', 'freeze', 'thaw']);
});

test('no freeze if Iris is not in front, or the player went back before the delay ended', t => {
  const { s, hold, tick } = make(t, { ready: false });
  hold.hold();
  tick(LIM.HOLD_DELAY_MS);
  s.ready = true;
  hold.hold();
  hold.drop();
  tick(LIM.HOLD_DELAY_MS);
  assert.deepStrictEqual(s.calls, []);
});

test('leaving Iris resumes; losing the focus only to the overlay menu does not', t => {
  const { s, hold, tick } = make(t, { away: false });
  hold.hold();
  tick(LIM.HOLD_DELAY_MS);
  hold.left();
  tick(LIM.HOLD_LEAVE_MS);
  assert.strictEqual(hold.held(), true);
  s.away = true;
  hold.left();
  tick(LIM.HOLD_LEAVE_MS);
  assert.deepStrictEqual(s.calls, ['freeze', 'thaw']);
  assert.strictEqual(hold.held(), false);
});
