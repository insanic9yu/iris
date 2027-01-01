// Pending Steam updates: what is due is in the appmanifest files (works without sign-in too). Live values
// (speed, remaining time, paused) come from the Steam client when Iris is signed in to Steam (steam-remote.js).
const fs = require('fs');
const path = require('path');

const TOOLS =
  /^(Steamworks Common Redistributables|Steam Linux Runtime.*|Proton( \d.*| Experimental| Hotfix| EasyAntiCheat Runtime)?|Steam Controller Configs)$/i;
// StateFlags: 256 update running, 1048576 downloading, 2097152 unpacking, 4194304 writing
const RUNNING = 256 | 1048576 | 2097152 | 4194304;

// Installed games (flag 4) for which Steam requires an update (flag 2) or a newer build is waiting
function pending(libs) {
  const out = new Map();
  for (const lib of libs) {
    const dir = path.join(lib, 'steamapps');
    let files = [];
    try {
      files = fs.readdirSync(dir).filter(f => /^appmanifest_\d+\.acf$/.test(f));
    } catch (e) {
      continue;
    }
    for (const f of files) {
      let t;
      try {
        t = fs.readFileSync(path.join(dir, f), 'utf8');
      } catch (e) {
        continue;
      }
      const get = k => {
        const m = t.match(new RegExp('"' + k + '"\\s+"([^"]*)"', 'i'));
        return m ? m[1] : '';
      };
      const num = k => parseInt(get(k) || '0', 10) || 0;
      const appid = num('appid'),
        name = get('name'),
        flags = num('StateFlags');
      const target = num('TargetBuildID');
      if (!appid || !name || TOOLS.test(name) || !(flags & 4)) continue;
      if (!(flags & 2) && !(target && target !== num('buildid'))) continue;
      out.set(appid, {
        appid,
        name,
        got: num('BytesDownloaded'),
        total: num('BytesToDownload'),
        scheduled: num('ScheduledAutoUpdate') * 1000,
        running: !!(flags & RUNNING) && !(flags & 512),
        paused: !!(flags & 512),
        rate: 0,
        eta: null
      });
    }
  }
  return [...out.values()];
}

// Complete with live values. progress(appid) like steam.appProgress; if it is missing or fails (Steam closed,
// not signed in), the manifest stays and control is false (then Iris cannot start anything).
async function list(libs, progress) {
  const items = pending(libs);
  let control = !!progress;
  for (const it of items) {
    if (!control) break;
    let live;
    try {
      live = await progress(it.appid);
    } catch (e) {
      control = false;
      break;
    }
    if (!live || !live.found) continue;
    const raw = live.raw || {};
    if (live.total > 0) {
      it.total = live.total;
      it.got = live.got;
    }
    it.rate = live.rate || 0;
    it.paused = !!live.paused;
    it.running = !it.paused && (it.rate > 0 || !!raw.changing);
    const secs = Number(raw.estimated_seconds_remaining || 0);
    if (it.running) it.eta = secs > 0 ? secs : it.rate > 0 ? Math.round(Math.max(0, it.total - it.got) / it.rate) : null;
  }
  return { items, control };
}

module.exports = { pending, list };
