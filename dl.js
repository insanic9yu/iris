// Shared file download for TorBox (modules/altstore/torbox.js) and itch.io (modules/itch/itch.js).
//  - Resume: writes into a .part file; if it already exists, loading continues there with "Range" (the server must return 206,
//    otherwise from the start). This way a large download survives connection drops, pauses and restarts of Iris.
//  - Retry: on network errors, 5xx/429 or a too short response up to `retries` attempts without progress
//    (anyone who makes progress in between starts again at zero). Waits 2, 4, 8, 15, 30 s. Before each attempt
//    getUrl() fetches a fresh address (signed links from TorBox/itch.io expire).
//  - Security: every address and every redirect goes through linkcheck.checkUrl (https, no local/private targets).
//  - Progress: onProgress({ got, total, speed, eta }) at most every 250 ms; speed smoothed in bytes/s, eta in s.
const fs = require('fs');
const path = require('path');
const alt = require('./linkcheck');

const BACKOFF = [2000, 4000, 8000, 15000, 30000];

function abortError() {
  const e = new Error('Canceled');
  e.name = 'AbortError';
  return e;
}
function sleep(ms, signal) {
  return new Promise((ok, no) => {
    if (signal && signal.aborted) return no(abortError());
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', on);
      ok();
    }, ms);
    const on = () => {
      clearTimeout(t);
      no(abortError());
    };
    if (signal) signal.addEventListener('abort', on, { once: true });
  });
}
const sizeOf = p => {
  try {
    return fs.statSync(p).size;
  } catch (e) {
    return 0;
  }
};
// "bytes 100-999/1000" → 1000
function rangeTotal(h) {
  const m = /\/(\d+)\s*$/.exec(String(h || ''));
  return m ? Number(m[1]) : 0;
}

class HttpError extends Error {
  constructor(status) {
    super('The download server answered ' + status);
    this.status = status;
  }
}
// Is another attempt worth it? (network error, timeout, server error, too short; not: 4xx, security check, abort)
function retryable(e) {
  if (!e || e.name === 'AbortError') return false;
  if (e instanceof HttpError) return e.status >= 500 || e.status === 429 || e.status === 408;
  if (e.short) return true;
  if (e.blocked) return false;
  return /fetch failed|network|socket|ECONN|ETIMEDOUT|EPIPE|EAI_AGAIN|ENOTFOUND|terminated|aborted|timeout|other side closed/i.test(
    String(e.message || '') + ' ' + String((e.cause && (e.cause.code || e.cause.message)) || '')
  );
}

// o: { getUrl(attempt) → url, part?: path of the .part file, choose?(res, url) → part (if part is not known yet),
//      fetch, lookup, headers?, signal?, onProgress?, onRetry?({ attempt, wait, error }), retries = 5, maxRedirects = 4, delay?(i) }
// Returns { part, got, total }. Throws an AbortError when aborted.
async function download(o) {
  const fetchImpl = o.fetch || fetch,
    lookup = o.lookup || alt.defaultLookup,
    signal = o.signal;
  const retries = o.retries == null ? 5 : o.retries,
    maxRedirects = o.maxRedirects == null ? 4 : o.maxRedirects;
  const delay = o.delay || (i => BACKOFF[Math.min(i, BACKOFF.length - 1)]);
  let part = o.part || '',
    fails = 0,
    attempt = 0;
  for (;;) {
    if (signal && signal.aborted) throw abortError();
    let before = part ? sizeOf(part) : 0,
      got = before;
    try {
      const url = await o.getUrl(attempt++);
      let u;
      try {
        u = await alt.checkUrl(url, lookup);
      } catch (e) {
        e.blocked = true;
        throw e;
      }
      let resume = part ? sizeOf(part) : 0,
        res;
      for (let hop = 0; ; hop++) {
        const headers = Object.assign({}, o.headers || {}, resume ? { Range: 'bytes=' + resume + '-' } : {});
        res = await fetchImpl(u.href, { redirect: 'manual', headers, signal });
        const loc = res.status >= 300 && res.status < 400 && res.headers.get('location');
        if (!loc) break;
        if (hop >= maxRedirects) {
          const e = new Error('Too many redirects');
          e.blocked = true;
          throw e;
        }
        try {
          u = await alt.checkUrl(new URL(loc, u).href, lookup);
        } catch (e) {
          e.blocked = true;
          throw e;
        }
      }
      if (res.status === 416 && resume) {
        // .part does not match the file (any more): from the start
        try {
          await res.body.cancel();
        } catch (e) {}
        try {
          fs.unlinkSync(part);
        } catch (e) {}
        before = got = 0;
        throw Object.assign(new Error('The download had to start over'), { short: true });
      }
      if (!res.ok) throw new HttpError(res.status);
      if (resume && res.status !== 206) resume = 0; // server cannot resume
      if (!part) part = o.choose ? o.choose(res, u.href) : '';
      if (!part) throw new Error('No file name for the download');
      const len = Number(res.headers.get('content-length') || 0);
      const total = res.status === 206 ? rangeTotal(res.headers.get('content-range')) || (len ? len + resume : 0) : len;
      before = got = resume;
      fs.mkdirSync(path.dirname(part), { recursive: true });
      const out = fs.createWriteStream(part, { flags: resume ? 'a' : 'w' });
      let werr = null;
      out.on('error', e => {
        werr = e;
      });
      const reader = res.body.getReader();
      let lastT = Date.now(),
        lastGot = got,
        speed = 0,
        lastEmit = 0;
      const report = force => {
        const now = Date.now();
        if (now - lastT >= 1000) {
          // Speed per second, softly smoothed
          const s = ((got - lastGot) * 1000) / (now - lastT);
          speed = speed ? speed * 0.7 + s * 0.3 : s;
          lastT = now;
          lastGot = got;
        }
        if (o.onProgress && (force || now - lastEmit >= 250)) {
          lastEmit = now;
          o.onProgress({ got, total, speed: Math.round(speed), eta: speed > 0 && total > got ? Math.round((total - got) / speed) : 0 });
        }
      };
      report(true);
      try {
        for (;;) {
          if (signal && signal.aborted) {
            try {
              await reader.cancel();
            } catch (e) {}
            throw abortError();
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (werr) throw werr;
          if (!out.write(Buffer.from(value))) await new Promise(ok => out.once('drain', ok));
          got += value.length;
          report(false);
        }
      } finally {
        await new Promise(ok => out.end(ok));
      }
      if (werr) throw werr.code === 'ENOSPC' ? new Error('The drive is full') : werr;
      if (total && got < total) throw Object.assign(new Error('The download was interrupted'), { short: true });
      report(true);
      return { part, got, total };
    } catch (e) {
      if (signal && signal.aborted) throw abortError();
      if (got > before) fails = 0; // it made progress: reset the counter
      if (!retryable(e) || fails >= retries) throw e;
      const wait = delay(fails++);
      if (o.onRetry) o.onRetry({ attempt: fails, wait, error: String((e && e.message) || e) });
      await sleep(wait, signal);
    }
  }
}

// Free space on the drive of p (looks for the nearest existing folder); Infinity if it cannot be determined
function freeBytes(p) {
  let d = path.resolve(p);
  while (!fs.existsSync(d)) {
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  try {
    const s = fs.statfsSync(d);
    return Number(s.bavail) * Number(s.bsize);
  } catch (e) {
    return Infinity;
  }
}
function gb(n) {
  return n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1048576)) + ' MB';
}
const driveOf = p => path.parse(path.resolve(p)).root.toLowerCase();
// needs: [{ dir, bytes }] – need per folder; folders on the same drive are added up. Throws with a readable text.
function ensureSpace(needs, free = freeBytes) {
  const by = new Map();
  for (const n of needs) {
    if (!(n.bytes > 0)) continue;
    const k = driveOf(n.dir),
      cur = by.get(k) || { dir: n.dir, bytes: 0 };
    cur.bytes += n.bytes;
    by.set(k, cur);
  }
  for (const [drive, n] of by) {
    const f = free(n.dir);
    if (f < n.bytes)
      throw new Error('Not enough space on ' + drive.replace(/\\$/, '') + ' – needs ' + gb(n.bytes) + ', ' + gb(Math.max(0, f)) + ' free');
  }
}

// Size of a folder in bytes (download folder, progress while unpacking); unreadable parts do not count
function dirSize(dir) {
  let n = 0;
  const walk = d => {
    let ents = [];
    try {
      ents = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      return;
    }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        try {
          n += fs.statSync(p).size;
        } catch (e2) {}
      }
    }
  };
  walk(dir);
  return n;
}

module.exports = { download, retryable, freeBytes, ensureSpace, rangeTotal, HttpError, dirSize };
