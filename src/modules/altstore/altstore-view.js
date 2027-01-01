// Altstore tab: same layout as the store (banner with the selected entry, below it a row of large tiles,
// categories as tabs), but the data comes from the JSON sources entered in Settings.
// Every source is a tab, "All" mixes all of them (newest first). The entries have no image: the tiles get a
// color from the title. Uses the shared frame from view-kit.js (window.irisViewKit); altstores_browse in the main process fetches the data.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { irisAnim } = Iris.app;
  var { glassPill } = Iris.pill;

  var K = window.irisViewKit;
  if (!K) return;
  var UI = K.UI,
    invoke = K.invoke,
    esc = K.esc,
    toast = K.toast,
    sec = K.sec,
    err = K.err,
    menu = K.menu,
    askText = K.askText,
    go = K.go,
    img = K.img;
  var ART = {}; // title → { cover, header, hero } | null (no image found); kept across tab switches

  function hue(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  function bg(t, a, b) {
    var h = hue(t);
    return 'linear-gradient(150deg,hsl(' + h + ' ' + a + '% 40%),hsl(' + ((h + 45) % 360) + ' ' + (a + 5) + '% ' + b + '%))';
  }
  function host(u) {
    if (/^magnet:/i.test(u)) return 'Magnet';
    try {
      return new URL(u).host.replace(/^www\./, '');
    } catch (e) {
      return '';
    }
  }
  function dateText(d) {
    var t = Date.parse(d);
    return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  }
  function sizeText(v) {
    if (!v) return '';
    if (/^\d+$/.test(v)) {
      var n = +v;
      return n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n >= 1048576 ? Math.round(n / 1048576) + ' MB' : n + ' B';
    }
    return v;
  }
  function links(it) {
    var h = [];
    it.uris.forEach(function (u) {
      var n = host(u);
      if (n && h.indexOf(n) < 0) h.push(n);
    });
    return h;
  }
  function copy(text) {
    function fallback() {
      var t = document.createElement('textarea');
      t.value = text;
      t.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(t);
      t.select();
      var ok = false;
      try {
        ok = document.execCommand('copy');
      } catch (e) {}
      t.remove();
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText)
      return navigator.clipboard.writeText(text).then(
        function () {
          return true;
        },
        function () {
          return fallback();
        }
      );
    return Promise.resolve(fallback());
  }

  // ================= Detail page: details, "Send to TorBox" and the addresses to copy =================
  // onSent(): called after a successful send (the tab then switches to the downloader)
  function detailScreen(it, onSent) {
    var scr = {},
      foc = 0,
      rows = [],
      busy = false;
    it.uris.slice(0, 6).forEach(function (u, i) {
      rows.push({
        k: 'tb',
        i: i,
        l: 'Send to TorBox · ' + (host(u) || 'link') + (it.uris.length > 1 ? ' (link ' + (i + 1) + ')' : ''),
        s: u
      });
    });
    it.uris.slice(0, 6).forEach(function (u, i) {
      rows.push({ k: 'copy', i: i, l: 'Copy link' + (it.uris.length > 1 ? ' ' + (i + 1) : '') + ' · ' + (host(u) || 'link'), s: u });
    });
    scr.build = function (r) {
      var kv = [['Source', it.source]];
      if (dateText(it.date)) kv.push(['Uploaded', dateText(it.date)]);
      if (sizeText(it.size)) kv.push(['Size', sizeText(it.size)]);
      kv.push(['Links', it.uris.length + (it.uris.length === 1 ? ' link' : ' links') + ' (' + links(it).join(', ') + ')']);
      r.innerHTML =
        '<div class="mg-box" style="width:1200px"><div class="mg-t">ALTSTORE</div><div class="mg-sub">' +
        esc(it.title) +
        '</div>' +
        '<div class="dt-kv" style="margin:10px 0 18px">' +
        kv
          .map(function (x) {
            return '<span>' + esc(x[0]) + '</span><span>' + esc(x[1]) + '</span>';
          })
          .join('') +
        '</div>' +
        '<div id="alb"></div>' +
        UI.foot(
          [
            ['A', 'Select'],
            ['B', 'Back']
          ],
          '↑↓ choose'
        ) +
        '</div>';
      scr.update();
    };
    scr.update = function () {
      var b = document.getElementById('alb');
      if (!b) return;
      irisMorph(
        b,
        rows
          .map(function (x, i) {
            return (
              '<button class="mg-o' +
              (i === foc ? ' foc' : '') +
              '" data-i="' +
              i +
              '"><span class="ml">' +
              esc(x.l) +
              '</span><small>' +
              esc(x.s.length > 70 ? x.s.slice(0, 67) + '…' : x.s) +
              '</small></button>'
            );
          })
          .join('')
      );
    };
    function send(x) {
      if (busy) return;
      busy = true;
      invoke('torbox_add', { uri: x.s, title: it.title })
        .then(function (r) {
          busy = false;
          if (r && r.error) {
            if (/API key/.test(r.error) && window.irisTorbox) {
              irisTorbox.askKey(function (ok) {
                if (ok) send(x);
              });
              return;
            }
            toast(r.error);
            return;
          }
          toast('Sent to TorBox');
          UI.close();
          if (onSent) onSent();
        })
        .catch(function () {
          busy = false;
          toast('Could not reach TorBox');
        });
    }
    function run() {
      var x = rows[foc];
      if (!x) return;
      if (x.k === 'tb') send(x);
      else
        copy(x.s).then(function (ok) {
          toast(ok ? 'Link copied' : 'Could not copy');
        });
    }
    scr.click = function (e) {
      var b = e.target.closest('.mg-o');
      if (b) {
        foc = +b.dataset.i;
        run();
        scr.update();
      }
    };
    scr.act = function (a) {
      if (a === 'b') {
        UI.close();
        return;
      }
      if (a === 'up') foc = Math.max(0, foc - 1);
      else if (a === 'down') foc = Math.min(rows.length - 1, foc + 1);
      else if (a === 'a') {
        run();
        return;
      }
      scr.update();
    };
    return scr;
  }

  function mbText(n) {
    return n >= 1073741824
      ? (n / 1073741824).toFixed(1) + ' GB'
      : n >= 1048576
        ? Math.round(n / 1048576) + ' MB'
        : n >= 1024
          ? Math.round(n / 1024) + ' KB'
          : n + ' B';
  }
  function etaText(s) {
    return !s
      ? ''
      : s >= 3600
        ? Math.floor(s / 3600) + ' h ' + Math.floor((s % 3600) / 60) + ' min'
        : s >= 60
          ? Math.floor(s / 60) + ' min'
          : s + ' s';
  }
  // What a download shows: text, progress (0 … 1) and the default action for A
  function dlInfo(d) {
    var l = d.local,
      su = d.setup;
    // Unpacking and installing (repack.js) take precedence: the ZIP is already deleted by then
    if (su && su.phase === 'queued') return { t: 'Waiting to install…', p: 1, a: '', cls: 'wait' };
    if (su && su.phase === 'extracting') return { t: 'Unpacking · ' + Math.round(su.p * 100) + ' %', p: su.p, a: '', cls: 'go' };
    if (su && su.phase === 'installing') {
      // The setup runs invisible and silent; the progress comes from its (hidden) progress bar
      if (su.p < 0) return { t: 'Installing to ' + su.target + ' · confirm the admin prompt', p: 0, a: '', cls: 'wait' };
      if (su.p >= 0.995) return { t: 'Finishing up…', p: 1, a: '', cls: 'go' }; // unpacking done; the helper ends the setup right away (QuickSFV & co. are skipped)
      return { t: 'Installing · ' + Math.round(su.p * 100) + ' % · ' + su.target, p: su.p, a: '', cls: 'go' };
    }
    if (su && su.phase === 'uninstalling')
      return { t: 'Uninstalling ' + su.name + ' · confirm the admin prompt', p: 0, a: '', cls: 'wait' };
    if (su && su.phase === 'installed')
      return { t: 'Installed' + (su.added ? ' · added to your library' : ' · add the game with “Add games”'), p: 1, a: 'game', cls: 'ok' };
    if (su && su.phase === 'error') return { t: 'Install failed: ' + su.error, p: 1, a: 'install', cls: 'bad' };
    if (l && l.state === 'downloading' && l.note)
      return { t: 'Saving to this PC · ' + l.note, p: l.total ? l.got / l.total : 0, a: 'pause', cls: 'wait' };
    if (l && l.state === 'downloading')
      return {
        t:
          'Saving to this PC · ' +
          mbText(l.got) +
          (l.total ? ' of ' + mbText(l.total) : '') +
          (l.speed ? ' · ' + mbText(l.speed) + '/s' : '') +
          (l.eta ? ' · ' + etaText(l.eta) + ' left' : ''),
        p: l.total ? l.got / l.total : 0,
        a: 'pause',
        cls: 'go'
      };
    if (l && l.state === 'starting') return { t: 'Saving to this PC · starting…', p: 0, a: 'pause', cls: 'go' };
    if (l && l.state === 'paused')
      return {
        t: 'Paused · ' + mbText(l.got) + (l.total ? ' of ' + mbText(l.total) : ''),
        p: l.total ? l.got / l.total : 0,
        a: 'download',
        cls: 'wait'
      };
    if (l && l.state === 'error') return { t: 'Could not save: ' + l.error, p: d.progress, a: 'download', cls: 'bad' };
    if (l && l.state === 'done') return { t: 'Saved on this PC', p: 1, a: d.files > 1 ? 'install' : 'show', cls: 'ok' };
    if (d.auto && /^(downloading|meta|queued|stalled)$/.test(d.state)) {
      // Iris then loads it to the PC by itself (torbox.js)
      var tb = dlTorbox(d);
      return { t: tb.t + ' · saves to this PC when done', p: tb.p, a: tb.a, cls: tb.cls };
    }
    if (d.state === 'ready') return { t: 'Ready on TorBox' + (d.size ? ' · ' + mbText(d.size) : ''), p: 1, a: 'download', cls: 'ready' };
    return dlTorbox(d);
  }
  window.irisAltDl = dlInfo; // the Downloads row in the store list (downloads.js) uses the same texts
  // State at TorBox itself (still downloading there)
  function dlTorbox(d) {
    if (d.state === 'error')
      return { t: 'TorBox could not fetch this (' + (d.stateText || 'error') + ')', p: d.progress, a: '', cls: 'bad' };
    if (d.state === 'paused') return { t: 'Paused on TorBox · ' + Math.round(d.progress * 100) + ' %', p: d.progress, a: '', cls: 'wait' };
    if (d.state === 'meta') return { t: 'TorBox is fetching the file list…', p: 0, a: '', cls: 'wait' };
    if (d.state === 'queued') return { t: 'Waiting in the TorBox queue', p: 0, a: '', cls: 'wait' };
    if (d.state === 'stalled')
      return { t: 'TorBox is waiting for sources · ' + Math.round(d.progress * 100) + ' %', p: d.progress, a: '', cls: 'wait' };
    return {
      t:
        'TorBox is downloading · ' +
        Math.round(d.progress * 100) +
        ' %' +
        (d.speed ? ' · ' + mbText(d.speed) + '/s' : '') +
        (d.eta ? ' · ' + etaText(d.eta) : ''),
      p: d.progress,
      a: '',
      cls: 'go'
    };
  }

  // ================= Tabs =================
  // Messages of the install (main process, repack.js); a finished game goes into the library right away
  if (window.irisNative)
    window.irisNative.listen('repack-progress', function (m) {
      if (!m) return;
      if (m.op === 'uninstall') {
        if (m.phase === 'uninstalled') {
          // remove from the library (the main process already removed it from games.json)
          var G_ = Iris.app.G,
            low = String(m.exe || '').toLowerCase();
          if (Array.isArray(G_) && low)
            for (var i = G_.length - 1; i >= 0; i--) if (String(G_[i].exe || '').toLowerCase() === low) G_.splice(i, 1);
          if (Iris.app.view === 'library' && Iris.library.buildLib) Iris.library.buildLib();
          else if (Iris.app.view === 'home' && Iris.home.build) Iris.home.build();
          toast(m.name + ' was uninstalled' + (m.error ? ' · ' + m.error : ''));
        } else if (m.phase === 'installed' && m.error) toast('Uninstall failed: ' + m.error);
        return;
      }
      if (m.phase === 'installed') {
        toast(m.name + ' is installed');
        if (window.irisRescan) window.irisRescan();
      } else if (m.phase === 'error') toast('Install failed: ' + m.error);
    });

  function altView() {
    var V = {
        mode: 'browse',
        tab: 0,
        secs: [],
        c: 0,
        zone: 'row',
        chip: 0,
        loading: false,
        msg: '',
        term: '',
        dl: { items: [], hasKey: true, err: '', loaded: false },
        dc: 0
      },
      pollT = 0;
    var mine = ++K.token,
      artT = 0,
      asking = {};

    function chipList() {
      var l = V.secs.map(function (s, i) {
        return { k: 'tab', i: i, l: s.title };
      });
      l.push({ k: 'dl', l: 'Downloader' }, { k: 'search', l: 'Search' });
      return l;
    }
    function isActive(c) {
      return c.k === 'tab' ? V.mode === 'browse' && V.tab === c.i : V.mode === c.k;
    }
    function activeChip() {
      var l = chipList();
      for (var i = 0; i < l.length; i++) if (isActive(l[i])) return i;
      return 0;
    }
    function cursec() {
      return V.secs[V.tab] || { items: [], count: 0, title: '' };
    }
    function list() {
      return cursec().items;
    }
    function cur1() {
      return list()[V.c];
    }

    function infoLine(g, total) {
      var s = cursec(),
        hs = links(g);
      return K.info(
        g.title,
        [
          '<span class="rc-st">' + esc(sizeText(g.size)) + '</span>',
          '<span>' + esc(g.source) + '</span>',
          dateText(g.date) ? '<span>' + esc(dateText(g.date)) + '</span>' : '',
          '<span>' + esc(g.uris.length + (g.uris.length === 1 ? ' link' : ' links') + (hs.length ? ' · ' + hs.join(', ') : '')) + '</span>'
        ],
        (V.mode === 'search' ? 'Results for “' + V.term + '” · ' : '') +
          (V.c + 1) +
          ' / ' +
          total +
          (s.count > total ? ' (newest of ' + s.count.toLocaleString() + ', Search finds the others)' : '')
      );
    }
    function card(g, i, on) {
      var a = ART[g.title];
      return (
        '<div class="sv-g' +
        (on ? ' on' : '') +
        '" data-id="' +
        i +
        '"><div class="sv-c' +
        (a ? '' : ' noimg') +
        ' al-c" style="background:' +
        bg(g.title, 45, 22) +
        '">' +
        '<div class="al-ini">' +
        esc(
          g.title
            .replace(/^[^A-Za-z0-9]+/, '')
            .charAt(0)
            .toUpperCase() || '#'
        ) +
        '</div>' +
        (a ? img(a.cover || a.header, a.header) : '') +
        '<div class="sv-n">' +
        esc(g.title) +
        '</div></div>' +
        '<div class="sv-t">' +
        esc(g.title) +
        '</div><div class="sv-p"><span>' +
        esc(sizeText(g.size)) +
        '</span></div></div>'
      );
    }
    // Load images for the entries near the selection (Steam store search in the main process, at most 12 at once)
    function want() {
      clearTimeout(artT);
      artT = setTimeout(function () {
        if (mine !== K.token || V.mode === 'dl') return;
        var L = list(),
          t = [];
        // the visible page of the grid and the rows around it
        var from = Math.max(0, (Math.floor(V.c / 8) - 1) * 8);
        for (var i = from; i < Math.min(L.length, from + 32) && t.length < 12; i++) {
          if (!(L[i].title in ART) && !asking[L[i].title]) t.push(L[i].title);
        }
        if (!t.length) return;
        t.forEach(function (x) {
          asking[x] = 1;
        });
        invoke('altstores_art', { titles: t })
          .then(function (r) {
            t.forEach(function (x) {
              delete asking[x];
            });
            var art = r && r.art;
            if (!art || mine !== K.token) return;
            Object.keys(art).forEach(function (k) {
              ART[k] = art[k];
            });
            if (!UI.depth() && K.isActive('altstore')) {
              draw();
              want();
            }
          })
          .catch(function () {
            t.forEach(function (x) {
              delete asking[x];
            });
          });
      }, 350);
    }

    function draw() {
      var chips = chipList()
        .map(function (c, i) {
          return (
            '<button class="sv-chip' +
            (V.zone === 'chips' && V.chip === i ? ' foc' : '') +
            '" aria-pressed="' +
            isActive(c) +
            '" data-chip="' +
            i +
            '">' +
            esc(c.l) +
            '</button>'
          );
        })
        .join('');
      var L = list(),
        body;
      if (V.mode === 'dl') body = dlBody();
      else if (V.loading) body = '<div class="sv-empty">Loading…</div>';
      else if (!V.secs.length)
        body =
          '<div class="sv-empty">No scraper is installed yet.<br>Scrapers are small modules in the “scrapers” folder of Iris;<br>once one is added, its entries show up here.</div>';
      else if (!L.length)
        body =
          '<div class="sv-empty">' + esc(cursec().error ? 'This scraper failed: ' + cursec().error : V.msg || 'Nothing here.') + '</div>';
      else {
        V.c = Math.min(V.c, L.length - 1);
        body =
          infoLine(L[V.c], L.length) +
          K.grid(L, V.c, V.zone === 'row', Iris.app.irisAnim && irisAnim(), card) +
          K.keys('Source', [
            ['A', V.zone === 'chips' ? 'Choose' : 'Details'],
            ['Y', 'Options']
          ]);
      }
      irisMorph(
        sec,
        '<div class="sv-head"><h1 class="sh">Altstore</h1><div class="sv-chips">' +
          chips +
          '<i class="navpill"></i></div></div><div class="sv-view">' +
          body +
          '</div>'
      );
      var box = sec.querySelector('.sv-chips');
      if (box) {
        glassPill(box, box.querySelector('.sv-chip[aria-pressed="true"]'));
        var pill = box.querySelector('.navpill');
        if (pill) pill.classList.toggle('foc', !!box.querySelector('.sv-chip.foc[aria-pressed="true"]'));
      }
    }
    V.draw = draw;

    function load() {
      V.msg = '';
      V.loading = true;
      draw();
      invoke('altstores_browse', { term: V.mode === 'search' ? V.term : '' }).then(function (r) {
        if (mine !== K.token) return;
        V.loading = false;
        if (Iris.app.irisEnter) Iris.app.irisEnter();
        if (err(r)) V.msg = err(r);
        else {
          V.secs = r.sections || [];
          V.secs.forEach(function (sc) {
            sc.items.forEach(function (it) {
              if (it.cover) ART[it.title] = { cover: it.cover, header: it.header, hero: it.hero };
              else if (it.noart) ART[it.title] = null;
            });
          });
          V.tab = Math.min(V.tab, Math.max(0, V.secs.length - 1));
          if (V.mode === 'search') V.msg = 'Nothing found for “' + V.term + '”';
        }
        V.c = 0;
        draw();
        want();
      });
    }
    V.start = function () {
      load();
    };

    function setMode(m) {
      if (m === 'search') {
        askText('ALTSTORE SEARCH', 'What are you looking for?', V.term, 'Search', function (t) {
          if (!t) return;
          V.term = t;
          V.mode = 'search';
          V.zone = 'row';
          V.chip = activeChip();
          load();
        });
        return;
      }
      if (m === 'dl') {
        V.mode = 'dl';
        V.zone = 'row';
        V.chip = activeChip();
        V.dc = Math.min(V.dc, Math.max(0, V.dl.items.length - 1));
        startDl();
        return;
      }
      V.mode = 'browse';
      V.term = '';
      V.zone = 'row';
      V.chip = activeChip();
      load();
    }

    // ---------- Downloader: TorBox list, refreshed every 2 s while the tab is open ----------
    function dlBody() {
      var D = V.dl;
      if (!D.hasKey)
        return '<div class="sv-empty">Downloads run through your TorBox account.<br>Add your API key (torbox.app → Settings) to get started.<br><button class="sv-btn foc" id="aldk">Add TorBox key</button></div>';
      if (!D.loaded) return '<div class="sv-empty">Loading…</div>';
      if (D.err && !D.items.length)
        return '<div class="sv-empty">' + esc(D.err) + '<br><button class="sv-btn foc" id="aldr">Try again</button></div>';
      if (!D.items.length)
        return '<div class="sv-empty">Nothing here yet.<br>Open an entry in the Altstore and choose “Send to TorBox”.</div>';
      V.dc = Math.max(0, Math.min(V.dc, D.items.length - 1));
      var off = Math.max(0, Math.min(V.dc - 2, D.items.length - 6));
      return (
        '<div class="al-dl">' +
        D.items
          .slice(off, off + 6)
          .map(function (d, j) {
            var i = off + j,
              f = dlInfo(d),
              pc = Math.round(Math.max(0, Math.min(1, f.p)) * 100);
            return (
              '<div class="al-d ' +
              f.cls +
              (V.zone === 'row' && i === V.dc ? ' on' : '') +
              '" data-i="' +
              i +
              '"><div class="al-dn">' +
              esc(d.name) +
              '</div>' +
              '<div class="al-dt">' +
              esc(f.t) +
              '</div><div class="al-bar"><i style="width:' +
              pc +
              '%"></i></div></div>'
            );
          })
          .join('') +
        '</div>' +
        (D.err ? '<div class="al-derr">' + esc(D.err) + '</div>' : '') +
        '<div class="al-dh"><span><b>A</b>' +
        esc(dlAct() || 'Select') +
        '</span><span><b>Y</b>Options</span><span><b>B</b>Back</span></div>'
      );
    }
    function dlAct() {
      var d = V.dl.items[V.dc];
      if (!d) return '';
      return { pause: 'Pause', download: 'Save to PC', show: 'Show file', install: 'Install', game: 'Open game folder' }[dlInfo(d).a] || '';
    }
    function dlRefresh() {
      if (mine !== K.token || !K.isActive('altstore') || V.mode !== 'dl') {
        clearInterval(pollT);
        pollT = 0;
        return Promise.resolve();
      }
      return invoke('torbox_state')
        .then(function (st) {
          V.dl.hasKey = !!(st && st.hasKey);
          if (!V.dl.hasKey) {
            V.dl.loaded = true;
            V.dl.items = [];
            V.dl.err = '';
            if (!UI.depth()) draw();
            return;
          }
          return invoke('torbox_list').then(function (r) {
            if (mine !== K.token || V.mode !== 'dl') return;
            V.dl.loaded = true;
            if (err(r)) V.dl.err = err(r);
            else {
              V.dl.err = '';
              V.dl.items = r.items || [];
            }
            if (!UI.depth()) draw();
          });
        })
        .catch(function () {
          V.dl.loaded = true;
          V.dl.err = 'Could not reach TorBox';
          if (!UI.depth()) draw();
        });
    }
    function startDl() {
      draw();
      dlRefresh();
      clearInterval(pollT);
      pollT = setInterval(dlRefresh, 2000);
    }
    function dlDo(op, d) {
      d = d || V.dl.items[V.dc];
      if (!d) return;
      var a = { kind: d.kind, id: d.id };
      var done = function (r) {
        if (r && r.error) toast(r.error);
        dlRefresh();
      };
      if (op === 'download')
        invoke('torbox_download', a).then(function (r) {
          if (!(r && r.error)) toast('Saving to Downloads\\Iris…');
          done(r);
        });
      else if (op === 'pause') invoke('torbox_pause', a).then(done);
      else if (op === 'show') invoke('torbox_show', a).then(done);
      else if (op === 'cancel') invoke('torbox_cancel', a).then(done);
      else if (op === 'install' || op === 'install-redist')
        invoke('repack_install', { kind: d.kind, id: d.id, redist: op === 'install-redist' }).then(function (r) {
          if (!(r && r.error)) toast('Installing ' + d.name + '…');
          done(r);
        });
      else if (op === 'game') invoke('repack_show', a).then(done);
      else if (op === 'uninstall')
        invoke('repack_uninstall', a).then(function (r) {
          if (!(r && r.error)) toast('Uninstalling ' + d.name + '…');
          done(r);
        });
      else if (op === 'install-cancel')
        invoke('repack_cancel', a).then(function (r) {
          if (!(r && r.error)) toast('Stopping the install…');
          done(r);
        });
      else if (op === 'delete')
        invoke('torbox_control', { kind: d.kind, id: d.id, op: 'delete' }).then(function (r) {
          if (!(r && r.error)) toast('Removed from TorBox');
          done(r);
        });
    }
    function dlOptions() {
      var d = V.dl.items[V.dc],
        items = [];
      if (d) {
        var f = dlInfo(d);
        if (f.a === 'pause')
          items.push(
            [
              'Pause',
              function () {
                dlDo('pause');
              }
            ],
            [
              'Cancel saving',
              function () {
                dlDo('cancel');
              }
            ]
          );
        if (f.a === 'download')
          items.push([
            d.local && d.local.state === 'paused' ? 'Resume saving' : 'Save to this PC',
            function () {
              dlDo('download');
            }
          ]);
        if (d.local && d.local.state === 'done')
          items.push([
            'Show file in folder',
            function () {
              dlDo('show');
            }
          ]);
        var su = d.setup,
          idle = !su || su.phase === 'installed' || su.phase === 'error' || su.phase === 'uninstalled';
        if (idle && ((d.local && d.local.state === 'done') || su)) {
          items.push(
            [
              su ? 'Install again' : 'Install',
              function () {
                dlDo('install');
              }
            ],
            [
              'Install with DirectX / VC++',
              function () {
                dlDo('install-redist');
              }
            ]
          );
        }
        if (su && su.phase === 'installed')
          items.push(
            [
              'Open game folder',
              function () {
                dlDo('game');
              }
            ],
            [
              'Uninstall game',
              function () {
                dlDo('uninstall');
              }
            ]
          );
        if (su && su.phase === 'installing')
          items.push([
            'Cancel install',
            function () {
              dlDo('install-cancel');
            }
          ]);
        items.push([
          'Remove from TorBox',
          function () {
            dlDo('delete');
          }
        ]);
      }
      items.push(
        [
          'Open downloads folder',
          function () {
            invoke('open_path', { what: 'downloads' }).then(function (x) {
              if (x && x.error) toast(x.error);
            });
          }
        ],
        [
          'Refresh',
          function () {
            dlRefresh();
          }
        ]
      );
      if (window.irisTorbox)
        items.push([
          V.dl.hasKey ? 'Change TorBox key…' : 'Add TorBox key…',
          function () {
            irisTorbox.askKey(function () {
              dlRefresh();
            });
          }
        ]);
      menu('DOWNLOADER', 'Options', items);
    }
    function pickChip(i) {
      var c = chipList()[i];
      if (!c) return;
      V.chip = i;
      if (c.k === 'tab') {
        var was = V.mode;
        V.mode = 'browse';
        V.tab = c.i;
        V.zone = 'row';
        V.c = 0;
        if (was === 'search') {
          V.term = '';
          load();
        } else {
          draw();
          want();
        }
      } else setMode(c.k);
    }
    function toDl() {
      setMode('dl');
    }
    function options() {
      if (V.mode === 'dl') {
        dlOptions();
        return;
      }
      var items = [
        [
          'Browse',
          function () {
            setMode('browse');
          }
        ],
        [
          'Downloader',
          function () {
            setMode('dl');
          }
        ],
        [
          'Search…',
          function () {
            setMode('search');
          }
        ],
        [
          'Refresh',
          function () {
            load();
          }
        ]
      ];
      menu('ALTSTORE', 'Options', items);
    }
    function stepTab(d) {
      var cl = chipList(),
        idx = -1,
        order = [];
      cl.forEach(function (c, i) {
        if (c.k !== 'search') order.push(i);
      });
      order.forEach(function (ci, p) {
        if (isActive(cl[ci])) idx = p;
      });
      if (idx < 0) idx = V.tab;
      var next = Math.max(0, Math.min(order.length - 1, idx + d));
      if (next === idx && V.mode === 'browse') return;
      pickChip(order[next]);
      V.zone = 'row';
      draw();
      want();
    }

    V.act = function (a) {
      if (a === 'y') {
        options();
        return;
      }
      if (a === 'lt' || a === 'rt') {
        stepTab(a === 'rt' ? 1 : -1);
        return;
      }
      if (a === 'b') {
        if (V.mode !== 'browse') setMode('browse');
        else K.storeBack();
        return;
      } // back to the store list
      if (V.mode === 'dl' && V.zone !== 'chips') {
        var n = V.dl.items.length;
        if (!V.dl.hasKey) {
          if (a === 'a')
            irisTorbox.askKey(function () {
              dlRefresh();
            });
          else if (a === 'up') {
            V.zone = 'chips';
            V.chip = activeChip();
            draw();
          }
          return;
        }
        if (a === 'up') {
          if (V.dc > 0) V.dc--;
          else {
            V.zone = 'chips';
            V.chip = activeChip();
          }
        } else if (a === 'a') {
          if (!n) {
            if (V.dl.err) dlRefresh();
            return;
          }
          var d = V.dl.items[V.dc],
            act = dlInfo(d).a;
          if (act) dlDo(act, d);
          else toast('TorBox is still working on this one');
          return;
        } else if (a === 'down') V.dc = Math.min(n - 1, V.dc + 1);
        else return;
        draw();
        return;
      }
      if (V.mode !== 'dl' && !V.secs.length && V.zone !== 'chips') return;
      var L = list();
      if (V.zone === 'chips') {
        var cl = chipList(),
          c;
        if (a === 'left' || a === 'right') {
          V.chip = Math.max(0, Math.min(cl.length - 1, V.chip + (a === 'left' ? -1 : 1)));
          c = cl[V.chip];
          if (c.k === 'tab' && V.mode === 'browse' && !isActive(c)) {
            V.tab = c.i;
            V.c = 0;
          }
        } else if (a === 'down' && (V.mode === 'dl' || L.length)) V.zone = 'row';
        else if (a === 'a') {
          c = cl[V.chip];
          if (c.k === 'tab') {
            if (V.mode === 'browse') {
              V.zone = 'row';
              draw();
            } else pickChip(V.chip);
            return;
          }
          setMode(c.k);
          return;
        } else return;
        draw();
        want();
        return;
      }
      if (!L.length) {
        if (a === 'up') {
          V.zone = 'chips';
          V.chip = activeChip();
          draw();
        }
        return;
      }
      if (/^(left|right|up|down)$/.test(a)) {
        var to = K.gridMove(a, V.c, L.length);
        if (to < 0) {
          V.zone = 'chips';
          V.chip = activeChip();
        } else V.c = to;
      } else if (a === 'a') {
        UI.open(detailScreen(cur1(), toDl));
        return;
      } else return;
      draw();
      want();
    };
    V.click = function (e) {
      var ch = e.target.closest('[data-chip]');
      if (ch) {
        pickChip(+ch.dataset.chip);
        return;
      }
      if (e.target.closest('#aldk')) {
        irisTorbox.askKey(function () {
          dlRefresh();
        });
        return;
      }
      if (e.target.closest('#aldr')) {
        dlRefresh();
        return;
      }
      var dr = e.target.closest('.al-d');
      if (dr) {
        V.dc = +dr.dataset.i;
        V.zone = 'row';
        var dd = V.dl.items[V.dc],
          da = dd && dlInfo(dd).a;
        if (da) dlDo(da, dd);
        else draw();
        return;
      }
      var gc = e.target.closest('.sv-g');
      if (gc) {
        V.c = +gc.dataset.id;
        V.zone = 'row';
        draw();
        UI.open(detailScreen(cur1(), toDl));
      }
    };
    return V;
  }

  K.views.altstore = altView;
})();
