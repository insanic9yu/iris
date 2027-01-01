// File manager of Iris (src/files-view.js): list, copy, move, rename, new folder, to the recycle bin.
// Rules: never overwrite (when pasting, the copy gets "(2)"), deleting always goes to the recycle bin, system folders
// (Windows, Program Files, drives, user folders themselves, Iris data) can neither be deleted nor moved or renamed.
'use strict';
const fs = require('fs');
const path = require('path');
const dl = require('./dl');

const HIDE = /^(\$|System Volume Information$|desktop\.ini$|thumbs\.db$)/i;
const BADNAME = /[<>:"/\\|?*\x00-\x1f]/;
const lc = p => path.resolve(p).toLowerCase();
const inside = (root, p) => {
  const r = path.relative(path.resolve(root), path.resolve(p));
  return !r.startsWith('..') && !path.isAbsolute(r);
};

// deps: { places: () => [[name, path]], protect: () => { roots: [..] (only the folder itself), trees: [..] (everything inside) },
//         trash(path) → Promise, log, emit(job), freeBytes? }
function create(deps) {
  const log = deps.log || (() => {});
  const emit = deps.emit || (() => {});
  let job = null;

  // Why may p not be changed? '' = it may
  function protectedReason(p) {
    const a = path.resolve(p);
    if (path.dirname(a) === a) return 'A drive can not be changed';
    const pr = deps.protect ? deps.protect() : { roots: [], trees: [] };
    if ((pr.trees || []).filter(Boolean).some(t => inside(t, a))) return 'This is a Windows or Iris system folder';
    if ((pr.roots || []).filter(Boolean).some(r => lc(r) === lc(a))) return 'This folder is needed by Windows';
    return '';
  }
  const check = p => {
    const r = protectedReason(p);
    if (r) throw new Error(r);
  };
  const okName = n => {
    n = String(n || '').trim();
    if (
      !n ||
      BADNAME.test(n) ||
      /^\.{1,2}$/.test(n) ||
      /[. ]$/.test(n) ||
      /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n) ||
      n.length > 200
    )
      throw new Error('This name is not allowed');
    return n;
  };

  function list(dir) {
    dir = String(dir || '');
    if (!dir) {
      const places = (deps.places ? deps.places() : [])
        .filter(p => fs.existsSync(p[1]))
        .map(p => ({ name: p[0], dir: true, path: p[1], place: true }));
      const drives = [];
      for (let c = 65; c <= 90; c++) {
        const d = String.fromCharCode(c) + ':\\';
        if (c < 67 && process.platform === 'win32') continue; // do not query A:/B: (old floppy drives)
        try {
          fs.accessSync(d);
          drives.push({ name: d, dir: true, path: d, drive: true, free: (deps.freeBytes || dl.freeBytes)(d) });
        } catch (e) {}
      }
      return { dir: '', parent: null, entries: places.concat(drives) };
    }
    const abs = path.resolve(dir);
    let ents;
    try {
      ents = fs.readdirSync(abs, { withFileTypes: true });
    } catch (e) {
      throw new Error(e.code === 'EPERM' || e.code === 'EACCES' ? 'Iris may not open this folder' : 'This folder can not be opened');
    }
    const out = [];
    for (const e of ents) {
      if (HIDE.test(e.name)) continue;
      const p = path.join(abs, e.name);
      let isDir = e.isDirectory(),
        size = 0,
        mtime = 0;
      try {
        const s = fs.statSync(p);
        isDir = s.isDirectory();
        size = isDir ? 0 : s.size;
        mtime = s.mtimeMs;
      } catch (er) {
        if (e.isSymbolicLink()) continue;
      }
      out.push({ name: e.name, dir: isDir, size, mtime, path: p });
    }
    out.sort((x, y) => y.dir - x.dir || x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }));
    const up = path.dirname(abs);
    return { dir: abs, parent: up === abs ? '' : up, entries: out.slice(0, 5000), free: (deps.freeBytes || dl.freeBytes)(abs) };
  }

  // freier Name in dir: "a.txt" → "a (2).txt"
  function freeName(dir, name, isDir) {
    const ext = isDir ? '' : path.extname(name),
      base = name.slice(0, name.length - ext.length);
    let p = path.join(dir, name);
    for (let n = 2; fs.existsSync(p); n++) p = path.join(dir, base + ' (' + n + ')' + ext);
    return p;
  }
  // Size and count (for progress and the space check); links are not followed
  async function measure(p, acc) {
    const s = await fs.promises.lstat(p);
    if (s.isDirectory()) {
      for (const n of await fs.promises.readdir(p)) await measure(path.join(p, n), acc);
    } else {
      acc.bytes += s.size;
      acc.files++;
    }
    return acc;
  }
  async function copyTree(src, dst, ctl, tick) {
    if (ctl.canceled) throw Object.assign(new Error('Canceled'), { canceled: true });
    const s = await fs.promises.lstat(src);
    if (s.isSymbolicLink()) {
      await fs.promises.symlink(await fs.promises.readlink(src), dst);
      return;
    }
    if (s.isDirectory()) {
      await fs.promises.mkdir(dst);
      for (const n of await fs.promises.readdir(src)) await copyTree(path.join(src, n), path.join(dst, n), ctl, tick);
      return;
    }
    await fs.promises.copyFile(src, dst, fs.constants.COPYFILE_EXCL);
    tick(s.size, path.basename(src));
  }

  /** mode: 'copy' | 'cut'. Runs in the background; state via emit*/
  function paste(mode, sources, destDir) {
    if (job && job.state === 'running') throw new Error('Another copy is still running');
    destDir = path.resolve(String(destDir || ''));
    if (!destDir || !fs.existsSync(destDir) || !fs.statSync(destDir).isDirectory()) throw new Error('Open a folder first');
    const srcs = (Array.isArray(sources) ? sources : []).map(s => path.resolve(String(s))).filter(s => fs.existsSync(s));
    if (!srcs.length) throw new Error('Nothing to paste (the files are not there any more)');
    for (const s of srcs) {
      if (inside(s, destDir)) throw new Error('A folder can not be pasted into itself');
      if (mode === 'cut') check(s);
    }
    const treeBlock = deps.protect ? (deps.protect().trees || []).filter(Boolean).some(t => inside(t, destDir)) : false;
    if (treeBlock) throw new Error('This is a Windows or Iris system folder');
    const ctl = { canceled: false };
    const moving = mode === 'cut';
    job = {
      state: 'running',
      mode: moving ? 'move' : 'copy',
      done: 0,
      total: 0,
      files: 0,
      current: '',
      error: '',
      count: srcs.length,
      ctl
    };
    const pub = () => ({
      state: job.state,
      mode: job.mode,
      done: job.done,
      total: job.total,
      current: job.current,
      error: job.error,
      count: job.count
    });
    let last = 0;
    const tell = force => {
      const now = Date.now();
      if (force || now - last > 250) {
        last = now;
        emit(pub());
      }
    };
    const run = (async () => {
      let made = '';
      try {
        // Moving on the same drive is instant via rename; otherwise copy and delete afterwards
        const rest = [];
        for (const s of srcs) {
          if (moving && lc(path.dirname(s)) === lc(destDir)) continue; // already there
          if (moving) {
            const target = freeName(destDir, path.basename(s), fs.statSync(s).isDirectory());
            try {
              await fs.promises.rename(s, target);
              continue;
            } catch (e) {
              if (e.code !== 'EXDEV') throw e;
            }
          }
          rest.push(s);
        }
        const acc = { bytes: 0, files: 0 };
        for (const s of rest) await measure(s, acc);
        job.total = acc.bytes;
        if (rest.length) dl.ensureSpace([{ dir: destDir, bytes: acc.bytes }], deps.freeBytes);
        tell(true);
        for (const s of rest) {
          const target = freeName(destDir, path.basename(s), fs.statSync(s).isDirectory());
          made = target;
          await copyTree(s, target, ctl, (n, name) => {
            job.done += n;
            job.current = name;
            tell(false);
          });
          made = '';
          if (moving) await fs.promises.rm(s, { recursive: true, force: true }); // only after a complete copy
        }
        job.state = 'done';
      } catch (e) {
        if (made) await fs.promises.rm(made, { recursive: true, force: true }).catch(() => {}); // remove the half copy
        job.state = e.canceled ? 'canceled' : 'error';
        job.error = e.canceled ? '' : errText(e);
        log('files paste', job.state, job.error);
      }
      tell(true);
      return pub();
    })();
    job.promise = run;
    tell(true);
    return pub();
  }
  const cancel = () => {
    if (job && job.state === 'running') job.ctl.canceled = true;
    return {};
  };
  const wait = () => (job && job.promise) || Promise.resolve(null);

  async function remove(paths) {
    const list_ = (Array.isArray(paths) ? paths : []).map(p => path.resolve(String(p)));
    if (!list_.length) throw new Error('Nothing selected');
    list_.forEach(check);
    let n = 0;
    for (const p of list_) {
      if (!fs.existsSync(p)) continue;
      try {
        await deps.trash(p);
        n++;
      } catch (e) {
        throw new Error('Could not move to the Recycle Bin: ' + errText(e));
      }
    }
    log('files trashed', n);
    return { n };
  }
  function rename(p, name) {
    p = path.resolve(String(p || ''));
    check(p);
    name = okName(name);
    const target = path.join(path.dirname(p), name);
    if (lc(target) !== lc(p) && fs.existsSync(target)) throw new Error('There is already something with this name');
    try {
      fs.renameSync(p, target);
    } catch (e) {
      throw new Error(errText(e));
    }
    return { path: target };
  }
  function mkdir(dir, name) {
    dir = path.resolve(String(dir || ''));
    name = okName(name);
    const trees = deps.protect ? deps.protect().trees || [] : [];
    if (trees.filter(Boolean).some(t => inside(t, dir))) throw new Error('This is a Windows or Iris system folder');
    const p = path.join(dir, name);
    if (fs.existsSync(p)) throw new Error('There is already something with this name');
    try {
      fs.mkdirSync(p);
    } catch (e) {
      throw new Error(errText(e));
    }
    return { path: p };
  }
  async function size(p) {
    return measure(path.resolve(String(p)), { bytes: 0, files: 0 });
  }

  return { list, paste, cancel, wait, remove, rename, mkdir, size, protectedReason };
}

function errText(e) {
  const c = e && e.code;
  if (c === 'EACCES' || c === 'EPERM') return 'Windows does not allow this (permission, or the file is in use)';
  if (c === 'EBUSY') return 'The file is in use';
  if (c === 'ENOSPC') return 'The drive is full';
  if (c === 'ENOENT') return 'It is not there any more';
  return String((e && e.message) || e).slice(0, 200);
}

module.exports = { create };
