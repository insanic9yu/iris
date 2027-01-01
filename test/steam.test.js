// steam.js: pure helper functions (persons, game names, status after sign-in); no network, no real Steam client
const test = require('node:test');
const assert = require('node:assert');
const store = require('../main/store');
const { _test } = require('../main/modules/steam-online/steam');
const { persona, nameGames, startPresence, setClient, S } = _test;

test('persona: game ID "0" means no game (bug "Playing App 0")', () => {
  const p = persona('1', { player_name: 'Kai', persona_state: 1, gameid: '0' });
  assert.strictEqual(p.game, '');
  assert.strictEqual(p.gameId, 0);
  assert.strictEqual(p.stateText, 'Online');
});

test('persona: an AppID without a name stays as gameId, a game_name wins', () => {
  assert.strictEqual(persona('1', { gameid: '730' }).gameId, 730);
  assert.strictEqual(persona('1', { gameid: '730' }).game, ''); // nameGames fills in the name later
  assert.strictEqual(persona('1', { gameid: '0', game_name: 'Hades' }).game, 'Hades');
});

test('persona: status texts, defaults and the ID as a fallback name', () => {
  assert.strictEqual(persona('1', { persona_state: 7 }).stateText, 'Invisible');
  assert.strictEqual(persona('1', { persona_state: 3 }).stateText, 'Away');
  const leer = persona('765', undefined);
  assert.strictEqual(leer.name, '765');
  assert.strictEqual(leer.state, 0);
  assert.strictEqual(leer.stateText, 'Offline');
});

test('nameGames fills in game names from the store', async () => {
  const orig = store.lookup;
  store.lookup = async ids => Object.fromEntries(ids.map(i => [i, { name: i === 730 ? 'Counter-Strike 2' : 'App ' + i }]));
  try {
    const list = [
      { gameId: 730, game: '' }, // the name comes from the store
      { gameId: 4262460, game: '' }, // the store does not know it: "App <ID>"
      { gameId: 9999999999, game: '' }, // non-Steam shortcut (ID from 2^31)
      { gameId: 0, game: '' }, // no game
      { gameId: 5, game: 'Own Name' } // already has a name
    ];
    await nameGames(list);
    assert.deepStrictEqual(
      list.map(x => x.game),
      ['Counter-Strike 2', 'App 4262460', 'a non-Steam game', '', 'Own Name']
    );
  } finally {
    store.lookup = orig;
  }
});

test('nameGames survives a store error', async () => {
  const orig = store.lookup;
  store.lookup = async () => {
    throw new Error('offline');
  };
  try {
    const list = [{ gameId: 730, game: '' }];
    await nameGames(list);
    assert.strictEqual(list[0].game, 'App 730');
  } finally {
    store.lookup = orig;
  }
});

// ----- startPresence: Steam only sends friend data if the own session has a status -----
function presence(accountState, chosen, answers = true) {
  const calls = [];
  setClient(
    {
      setPersona: st => calls.push(st),
      getPersonas: (ids, cb) => {
        if (answers) cb(null, { 765: { persona_state: accountState } });
      }
    },
    '765'
  );
  S.persona = chosen;
  startPresence();
  return { calls };
}

test('status after sign-in: that of the account (friends notice nothing)', () => {
  assert.deepStrictEqual(presence(1, null).calls, [1]);
  assert.strictEqual(S.persona, null); // nothing "chosen", only taken over
  assert.deepStrictEqual(presence(3, null).calls, [3]);
});

test('account offline (Steam runs nowhere): invisible online, so nobody notices Iris', () => {
  assert.deepStrictEqual(presence(0, null).calls, [7]);
  assert.strictEqual(S.persona, 7);
});

test('a status chosen in Iris takes precedence', () => {
  assert.deepStrictEqual(presence(1, 2).calls, [2]);
});

test('Steam does not answer: invisible online after 4 s', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { calls } = presence(0, null, false);
  assert.deepStrictEqual(calls, []);
  t.mock.timers.tick(4000);
  assert.deepStrictEqual(calls, [7]);
});
