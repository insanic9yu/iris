// Steam remote control of this PC ("ClientComm"): install, pause, cancel, uninstall games and read the
// live progress, without Steam's dialog. The service is not publicly documented (see docs/DEVELOPMENT.md);
// the messages are encoded by hand with pb.js.
const os = require('os');
const { pbVarint, pbParse } = require('./pb');

// deps: { getClient: () => steam-user client, requireLogin, need, webGet }
function create(deps) {
  const { getClient, requireLogin, need, webGet } = deps;
  // Steam's service "ClientComm" (the same one the Steam phone app uses for "Install on this PC")
  // sends the command to the running Steam client on this PC. The service is not publicly documented;
  // the messages are small and are encoded here by hand (steam-user does not know them).
  function clientComm(method, body) {
    requireLogin();
    const SteamUser = need('steam-user');
    const emsg = (SteamUser.EMsg && SteamUser.EMsg.ServiceMethodCallFromClient) || 151;
    return new Promise((resolve, reject) => {
      let done = false;
      const t = setTimeout(() => {
        if (!done) {
          done = true;
          reject(new Error('Steam did not answer in time'));
        }
      }, 12000);
      try {
        getClient()._send({ msg: emsg, proto: { target_job_name: 'ClientComm.' + method + '#1' } }, body, (resp, hdr) => {
          if (done) return;
          done = true;
          clearTimeout(t);
          const er = hdr && hdr.proto ? Number(hdr.proto.eresult) : NaN;
          // steam-user returns unknown messages as a ByteBuffer, not as a Buffer
          const raw = Buffer.isBuffer(resp) ? resp : resp && typeof resp.toBuffer === 'function' ? resp.toBuffer() : Buffer.alloc(0);
          resolve({ eresult: er, body: raw });
        });
      } catch (e) {
        if (!done) {
          done = true;
          clearTimeout(t);
          reject(e);
        }
      }
    });
  }

  // Which Steam client is this PC? From the list of all signed-in clients of the account, by the computer name.
  let clientInst = null;
  async function clientSession() {
    if (clientInst) return clientInst;
    let list = [],
      info = '';
    for (let tries = 0; tries < 3 && !list.length; tries++) {
      if (tries) await new Promise(r => setTimeout(r, 2000));
      const r = await clientComm('GetAllClientLogonInfo', Buffer.alloc(0));
      info = 'eresult ' + r.eresult + ', ' + r.body.length + ' bytes';
      list = pbParse(r.body)
        .filter(x => x.f === 1 && x.b)
        .map(x => {
          const m = pbParse(x.b),
            get = f => m.find(y => y.f === f);
          const str = f => {
            const y = get(f);
            return y && y.b ? y.b.toString('utf8') : '';
          };
          return { id: get(1) ? get(1).v : 0n, os: str(3), machine: str(4) };
        })
        .filter(s => s.id);
    }
    if (!list.length) throw new Error('Steam is not running on this PC (' + info + ')');
    const host = os.hostname().toLowerCase();
    const me = list.find(s => s.machine.toLowerCase() === host) || (list.length === 1 ? list[0] : null);
    if (!me) throw new Error('Could not tell which Steam is on this PC: ' + list.map(s => s.machine + '/' + s.os).join(', '));
    clientInst = me.id;
    return clientInst;
  }

  async function installApp(appid) {
    appid = parseInt(appid, 10);
    if (!appid) throw new Error('Unknown game');
    try {
      const sess = await clientSession();
      const r = await clientComm('InstallClientApp', Buffer.concat([pbVarint(1, appid), pbVarint(2, sess)]));
      if (r.eresult !== 1) throw new Error('Steam refused the install (' + r.eresult + ')');
      return { ok: true };
    } catch (e) {
      clientInst = null;
      throw e;
    }
  }

  // Pause/resume a download, cancel, uninstall a game (cancel and uninstall are the same for Steam)
  async function appCommand(appid, cmd) {
    appid = parseInt(appid, 10);
    if (!appid) throw new Error('Unknown game');
    let method, body;
    const sess = await clientSession();
    if (cmd === 'pause' || cmd === 'resume') {
      method = 'SetClientAppUpdateState'; // action: 0 = pause, 1 = start/resume
      body = Buffer.concat([pbVarint(1, appid), pbVarint(2, cmd === 'pause' ? 0 : 1), pbVarint(3, sess)]);
    } else if (cmd === 'cancel' || cmd === 'uninstall') {
      method = 'UninstallClientApp';
      body = Buffer.concat([pbVarint(1, appid), pbVarint(2, sess)]);
    } else throw new Error('Unknown command');
    try {
      const r = await clientComm(method, body);
      if (r.eresult !== 1) throw new Error('Steam refused (' + r.eresult + ')');
    } catch (e) {
      clientInst = null;
      throw e;
    }
    return { ok: true };
  }

  // Live state of a download from the Steam client (the appmanifest is only updated rarely).
  // Answer fields per protobuf: bytes_downloaded, bytes_to_download, bytes_download_rate, download_paused, update_percentage.
  async function appProgress(appid) {
    requireLogin();
    appid = parseInt(appid, 10);
    const sess = await clientSession();
    const r = await webGet('IClientCommService', 'GetClientAppList', 1, {
      client_instanceid: String(sess),
      'filter_appids[0]': appid,
      include_client_info: 'false'
    });
    const a = (r.apps || []).find(x => Number(x.appid) === appid);
    if (!a) return { found: false, keys: Object.keys(r) };
    const got = Number(a.bytes_downloaded || 0),
      total = Number(a.bytes_to_download || 0);
    return {
      found: true,
      got,
      total,
      rate: Number(a.bytes_download_rate || 0),
      paused: !!a.download_paused,
      pct:
        total > 0
          ? Math.max(0, Math.min(100, Math.round((100 * got) / total)))
          : a.update_percentage != null
            ? Math.round(Number(a.update_percentage))
            : null,
      raw: a
    };
  }
  function reset() {
    clientInst = null;
  }
  return { installApp, appCommand, appProgress, reset };
}

module.exports = { create };
