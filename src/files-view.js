// File manager of Iris (controller). Data and file operations: files.js in the main process.
// A opens a folder or file · B one level up (at the top: close) · X mark · Y actions
// (copy, cut, paste, rename, new folder, move to recycle bin) · LT/RT page by page.
// window.irisFiles.open(folder, file) – also where Iris used to open Windows Explorer.
(function () {
  'use strict';
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;

  var N = window.irisNative;
  var K = window.irisViewKit;
  if (!N || !K) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    menu = K.menu,
    askText = K.askText;
  var VIS = 9;
  var CLIP = null; // { mode: 'copy' | 'cut', paths: [] }
  var JOB = null; // copy/move in progress
  var VIEW = null; // open file manager (only one)

  function size(n) {
    return n >= 1073741824
      ? (n / 1073741824).toFixed(1) + ' GB'
      : n >= 1048576
        ? Math.round(n / 1048576) + ' MB'
        : n >= 1024
          ? Math.round(n / 1024) + ' KB'
          : (n || 0) + ' B';
  }
  function base(p) {
    return (
      String(p || '')
        .replace(/[\\/]+$/, '')
        .split(/[\\/]/)
        .pop() || String(p)
    );
  }
  function err(r) {
    return r && r.error ? r.error : '';
  }
  function icon(e) {
    if (e.drive) return '💽';
    if (e.dir) return '📁';
    if (/\.(exe|msi|bat|lnk)$/i.test(e.name)) return '⚙';
    if (/\.(zip|rar|7z|tar|gz)$/i.test(e.name)) return '🗜';
    if (/\.(png|jpe?g|gif|bmp|webp)$/i.test(e.name)) return '🖼';
    if (/\.(mp3|flac|wav|ogg|m4a)$/i.test(e.name)) return '🎵';
    if (/\.(mp4|mkv|avi|mov|webm)$/i.test(e.name)) return '🎬';
    return '📄';
  }

  function view() {
    var scr = {},
      cur = { dir: '', parent: null, entries: [] },
      foc = 0,
      marked = {},
      msg = '',
      loading = false,
      pending = '',
      loaded = false;

    function marks() {
      return Object.keys(marked);
    }
    function focused() {
      return (cur.entries || [])[foc];
    }
    // What do the actions affect? The marked ones, otherwise the focused entry (not drives and places)
    function targets() {
      var m = marks();
      if (m.length) return m;
      var e = focused();
      return e && cur.dir ? [e.path] : [];
    }
    function open(dir, select) {
      loading = true;
      pending = select || '';
      msg = '';
      scr.update();
      invoke('fs_list', { dir: dir }).then(function (r) {
        loading = false;
        if (err(r)) {
          msg = err(r);
          toast(err(r));
          scr.update();
          return;
        }
        var same = r.dir === cur.dir;
        cur = r;
        if (!same) {
          marked = {};
          foc = 0;
        }
        if (pending) {
          var i = (r.entries || []).findIndex(function (e) {
            return e.path.toLowerCase() === pending.toLowerCase() || e.name.toLowerCase() === pending.toLowerCase();
          });
          if (i >= 0) foc = i;
          pending = '';
        }
        scr.update();
      });
    }
    function reload(select) {
      open(cur.dir, select);
    }
    scr.reload = reload;
    scr.jobDone = function () {
      reload();
    };

    function status() {
      var parts = [];
      if (JOB && JOB.state === 'running') {
        var pct = JOB.total ? Math.round((JOB.done / JOB.total) * 100) : 0;
        parts.push(
          (JOB.mode === 'move' ? 'Moving' : 'Copying') +
            ' · ' +
            (JOB.total ? pct + ' % of ' + size(JOB.total) : '…') +
            (JOB.current ? ' · ' + JOB.current : '')
        );
      } else {
        if (marks().length) parts.push(marks().length + ' marked');
        if (CLIP)
          parts.push(
            (CLIP.mode === 'cut' ? 'Cut: ' : 'Copied: ') +
              (CLIP.paths.length === 1 ? base(CLIP.paths[0]) : CLIP.paths.length + ' items') +
              ' · Y → Paste'
          );
        if (cur.free != null && isFinite(cur.free)) parts.push(size(cur.free) + ' free');
      }
      return parts.join('   ·   ');
    }
    scr.build = function (r) {
      r.innerHTML =
        '<div class="mg-box fm-box"><div class="mg-t">FILES</div><div class="fm-path"></div><div id="fml"></div><div class="fm-status"></div>' +
        UI.foot(
          [
            ['A', 'Open'],
            ['X', 'Mark'],
            ['Y', 'Actions'],
            ['B', 'Up']
          ],
          'LT / RT page'
        ) +
        '</div>';
      scr.update();
      if (!loaded && !loading) {
        loaded = true;
        open(scr.start || '', scr.startSelect);
      }
    };
    scr.update = function () {
      var b = document.getElementById('fml');
      if (!b) return;
      var box = b.parentNode;
      box.querySelector('.fm-path').textContent = cur.dir || 'This PC';
      box.querySelector('.fm-status').textContent = status();
      var L = cur.entries || [];
      foc = Math.max(0, Math.min(foc, L.length - 1));
      var off = Math.max(0, Math.min(foc - 4, L.length - VIS));
      var h = L.slice(off, off + VIS)
        .map(function (e, j) {
          var i = off + j,
            m = marked[e.path];
          var cut = CLIP && CLIP.mode === 'cut' && CLIP.paths.indexOf(e.path) >= 0;
          return (
            '<button class="mg-o' +
            (i === foc ? ' foc' : '') +
            (m ? ' fm-mark' : '') +
            (cut ? ' fm-cut' : '') +
            '" data-i="' +
            i +
            '"><span class="ml">' +
            (m ? '✔  ' : '') +
            icon(e) +
            '  ' +
            esc(e.name) +
            '</span><small>' +
            (e.dir ? (e.drive && isFinite(e.free) ? size(e.free) + ' free' : '') : size(e.size)) +
            '</small></button>'
          );
        })
        .join('');
      if (!L.length)
        h = '<div class="spv-note">' + esc(loading ? 'Loading…' : msg || 'This folder is empty · Y for “New folder” or “Paste”') + '</div>';
      else if (L.length > VIS) h += '<div class="spv-note">' + (foc + 1) + ' / ' + L.length + '</div>';
      irisMorph(b, h);
    };

    // ---------- Actions ----------
    function paste() {
      if (!CLIP) return;
      var c = CLIP;
      invoke('files_paste', { mode: c.mode, sources: c.paths, dest: cur.dir }).then(function (r) {
        if (err(r)) {
          toast(err(r));
          return;
        }
        JOB = r;
        if (c.mode === 'cut') CLIP = null;
        scr.update();
      });
    }
    function remove(list) {
      var label = list.length === 1 ? '“' + base(list[0]) + '”' : list.length + ' items';
      menu('FILES', 'Move ' + label + ' to the Recycle Bin?', [
        ['Cancel', function () {}],
        [
          'Move to Recycle Bin',
          function () {
            invoke('files_delete', { paths: list }).then(function (r) {
              if (err(r)) toast(err(r));
              else toast('Moved to the Recycle Bin');
              marked = {};
              reload();
            });
          },
          'You can restore it from the Recycle Bin in Windows'
        ]
      ]);
    }
    function rename(p) {
      askText('RENAME', base(p), base(p), 'Rename', function (n) {
        if (!n || n === base(p)) return;
        invoke('files_rename', { path: p, name: n }).then(function (r) {
          if (err(r)) {
            toast(err(r));
            return;
          }
          marked = {};
          reload(r.path);
        });
      });
    }
    function mkdir() {
      askText('NEW FOLDER', cur.dir, '', 'Create', function (n) {
        if (!n) return;
        invoke('files_mkdir', { dir: cur.dir, name: n }).then(function (r) {
          if (err(r)) {
            toast(err(r));
            return;
          }
          reload(r.path);
        });
      });
    }
    function openFile(e) {
      var run = function () {
        invoke('files_open', { path: e.path }).then(function (r) {
          if (err(r)) toast(err(r));
        });
      };
      if (/\.(exe|msi|bat|cmd|ps1|vbs|js|jar|scr|com|reg|lnk)$/i.test(e.name)) {
        menu('FILES', 'Run “' + e.name + '”?', [
          ['Cancel', function () {}],
          ['Run it', run, 'Only run programs you trust']
        ]);
      } else run();
    }
    function details(p) {
      toast('Calculating size…');
      invoke('files_size', { path: p }).then(function (r) {
        if (err(r)) toast(err(r));
        else toast(base(p) + ': ' + size(r.bytes) + ' · ' + r.files + (r.files === 1 ? ' file' : ' files'));
      });
    }
    function actions() {
      var t = targets(),
        e = focused(),
        items = [],
        n = t.length,
        what = n > 1 ? ' (' + n + ')' : '';
      if (JOB && JOB.state === 'running')
        items.push([
          'Stop copying',
          function () {
            invoke('files_cancel');
          },
          'The half-copied item is removed'
        ]);
      if (e)
        items.push([
          e.dir ? 'Open folder' : 'Open file',
          function () {
            if (e.dir) open(e.path);
            else openFile(e);
          }
        ]);
      if (n) {
        items.push([
          'Copy' + what,
          function () {
            CLIP = { mode: 'copy', paths: t };
            marked = {};
            scr.update();
            toast('Copied · open a folder and choose Paste');
          }
        ]);
        items.push([
          'Cut' + what,
          function () {
            CLIP = { mode: 'cut', paths: t };
            marked = {};
            scr.update();
            toast('Cut · open a folder and choose Paste');
          }
        ]);
      }
      if (CLIP && cur.dir)
        items.push([
          'Paste',
          paste,
          (CLIP.mode === 'cut' ? 'Move ' : 'Copy ') + CLIP.paths.length + (CLIP.paths.length === 1 ? ' item' : ' items') + ' here'
        ]);
      if (n === 1)
        items.push([
          'Rename',
          function () {
            rename(t[0]);
          }
        ]);
      if (cur.dir) items.push(['New folder', mkdir]);
      if (n)
        items.push([
          'Move to Recycle Bin' + what,
          function () {
            remove(t);
          }
        ]);
      if (n === 1)
        items.push([
          'Size',
          function () {
            details(t[0]);
          }
        ]);
      if (marks().length)
        items.push([
          'Unmark all',
          function () {
            marked = {};
            scr.update();
          }
        ]);
      if (!items.length) {
        toast('Open a folder first');
        return;
      }
      menu('FILES', n ? (n === 1 ? base(t[0]) : n + ' items') : 'Actions', items);
    }

    function run() {
      var e = focused();
      if (!e) return;
      if (e.dir) open(e.path);
      else openFile(e);
    }
    scr.click = function (ev) {
      var b = ev.target.closest('.mg-o');
      if (b) {
        foc = +b.dataset.i;
        run();
      }
    };
    scr.act = function (a) {
      var n = (cur.entries || []).length;
      if (a === 'b') {
        if (cur.dir) {
          var from = cur.dir;
          open(cur.parent || '', from);
        } else {
          UI.close();
          VIEW = null;
        }
        return;
      }
      if (a === 'a') {
        run();
        return;
      }
      if (a === 'y') {
        actions();
        return;
      }
      if (a === 'x') {
        var e = focused();
        if (!e || !cur.dir) return;
        if (marked[e.path]) delete marked[e.path];
        else marked[e.path] = true;
        foc = Math.min(n - 1, foc + 1);
      } else if (a === 'up') foc = Math.max(0, foc - 1);
      else if (a === 'down') foc = Math.min(n - 1, foc + 1);
      else if (a === 'lt' || a === 'left') foc = Math.max(0, foc - VIS);
      else if (a === 'rt' || a === 'right') foc = Math.min(n - 1, foc + VIS);
      else return;
      scr.update();
    };
    scr.dispose = function () {
      if (VIEW === scr) VIEW = null;
    };
    return scr;
  }

  function openFiles(dir, select) {
    var v = view();
    v.start = dir || '';
    v.startSelect = select || '';
    VIEW = v;
    UI.open(v);
  }

  N.listen('files-progress', function (j) {
    if (!j) return;
    JOB = j;
    if (j.state === 'done') toast(j.mode === 'move' ? 'Moved' : 'Copied');
    else if (j.state === 'error') toast('Not finished: ' + j.error);
    else if (j.state === 'canceled') toast('Copying stopped');
    if (VIEW) {
      if (j.state === 'running') VIEW.update();
      else VIEW.jobDone();
    }
  });
  N.listen('files-open', function (m) {
    if (m && typeof m.dir === 'string') openFiles(m.dir, m.select);
  });

  window.irisFiles = { open: openFiles };
})();
