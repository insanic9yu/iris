const test = require('node:test');
const assert = require('node:assert');
const os = require('os');
const { pbVarint, pbParse } = require('../main/modules/steam-online/pb');
const remote = require('../main/modules/steam-online/steam-remote');

// Field with a length prefix (bytes/string), field numbers < 16
const pbBytes = (f, b) => Buffer.concat([Buffer.from([(f << 3) | 2, b.length]), b]);
const session = (id, osName, machine) =>
  pbBytes(1, Buffer.concat([pbVarint(1, id), pbBytes(3, Buffer.from(osName)), pbBytes(4, Buffer.from(machine))]));

// Fake Steam client: answers each method with eresult + body and remembers the calls
function fake(handlers) {
  const calls = [];
  const client = {
    _send(opts, body, cb) {
      const method = opts.proto.target_job_name.replace('ClientComm.', '').replace('#1', '');
      calls.push({ method, body });
      const h = handlers[method];
      setImmediate(() => cb(h.body || Buffer.alloc(0), { proto: { eresult: h.eresult } }));
    }
  };
  return { client, calls };
}
const make = client =>
  remote.create({
    getClient: () => client,
    requireLogin() {},
    need: m => require(m),
    webGet: async () => ({})
  });

test('installApp: picks the Steam of this PC and sends InstallClientApp', async () => {
  const host = os.hostname();
  const { client, calls } = fake({
    GetAllClientLogonInfo: { eresult: 1, body: Buffer.concat([session(11, 'Android', 'Phone'), session(22, 'Windows', host)]) },
    InstallClientApp: { eresult: 1 }
  });
  const r = await make(client).installApp(730);
  assert.deepStrictEqual(r, { ok: true });
  const inst = calls.find(c => c.method === 'InstallClientApp');
  const f = pbParse(inst.body);
  assert.strictEqual(Number(f.find(x => x.f === 1).v), 730);
  assert.strictEqual(Number(f.find(x => x.f === 2).v), 22);
});

test('installApp: Steam refuses → error with eresult', async () => {
  const { client } = fake({
    GetAllClientLogonInfo: { eresult: 1, body: session(5, 'Windows', os.hostname()) },
    InstallClientApp: { eresult: 80 }
  });
  await assert.rejects(make(client).installApp(1), /refused the install \(80\)/);
});

test('appCommand: pause sends action 0, resume action 1, an unknown command fails', async () => {
  const { client, calls } = fake({
    GetAllClientLogonInfo: { eresult: 1, body: session(5, 'Windows', os.hostname()) },
    SetClientAppUpdateState: { eresult: 1 }
  });
  const r = make(client);
  await r.appCommand(10, 'pause');
  await r.appCommand(10, 'resume');
  const acts = calls.filter(c => c.method === 'SetClientAppUpdateState').map(c => Number(pbParse(c.body).find(x => x.f === 2).v));
  assert.deepStrictEqual(acts, [0, 1]);
  await assert.rejects(r.appCommand(10, 'nonsense'), /Unknown command/);
});

test('without a running Steam client: understandable error', async () => {
  const { client } = fake({ GetAllClientLogonInfo: { eresult: 1, body: Buffer.alloc(0) } });
  await assert.rejects(make(client).installApp(1), /Steam is not running on this PC/);
});
