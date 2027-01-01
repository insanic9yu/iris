// Iris browser (tab "Browser"): use web pages with the controller.
// At the top a bar (back, forward, reload, address, start), below it the page in a <webview>.
// Without a page (or after "Start") the start page appears with the search and the bookmarks (defaults: Steam, Spotify, FMHY).
//
// Controls in the page:  D-pad/left stick = jump to the next link/button · A = click / enter text
//                        B = back (in full screen: leave full screen) · X = page menu (pointer, bookmarks, zoom, reload …) · Y = enter address
//                        LT/RT = page up/down · right stick = scroll · further up at the very top = into the bar.
// Embedded areas (iframes): the first A clicks the middle, the second A goes inside; then jumping happens in there,
// B or going over the edge leads out.
// Pointer mode (page menu):  left stick/D-pad moves the pointer · A clicks · right stick scrolls · B ends it.
// Bookmarks are on the start page (there X on a bookmark: remove). Zoom applies to all pages.
// Jumping and the focus frame run in the page (browser-preload.js); Iris sends clicks as real mouse clicks,
// text as real input – so pages that ignore synthetic events work too.
// Security (own storage, only http/https, downloads …): browser.js in the main process.
(function () {
  'use strict';
  // from other files of the UI (namespace Iris, see util.js)
  var { irisMorph } = Iris.morph;
  var { go } = Iris.app;
  var { firstPad } = Iris.input;

  var K = window.irisViewKit,
    N = window.irisNative;
  if (!K || !N) return;
  var esc = K.esc,
    toast = K.toast;
  var stage = document.getElementById('stage');

  // Start page (like a "New tab" page): search field at the top, below it the bookmarks as cards.
  // Default bookmarks: they are created the first time and can be removed like your own.
  // Card color matching the brand (own bookmarks: calm dark blue)
  var BRAND = { 'store.steampowered.com': '#1B2838', 'open.spotify.com': '#1ED760', 'fmhy.net': '#1E1E2E' };
  // Spotify's favicon is tiny and distorted when scaled up: a larger icon that fills the whole tile
  var FULL = { 'open.spotify.com': 'https://www.spotify.com/apple-touch-icon.png' };
  var DEFAULTS = [
    { u: 'https://store.steampowered.com/', t: 'Steam' },
    { u: 'https://open.spotify.com/', t: 'Spotify' },
    { u: 'https://fmhy.net/beginners-guide', t: 'FMHY' }
  ];
  var BAR = ['back', 'fwd', 'reload', 'addr', 'start'];

  var B = {
    wv: null,
    ready: false,
    queue: [],
    zone: 'start', // start | bar | page
    bar: 3,
    tile: -1, // start page: -1 = search field, 0… = card
    start: true, // show the start page
    url: '',
    title: '',
    loading: false,
    progress: 0,
    dl: null // running download { name, pct }
  };

  // ---------- Bookmarks and zoom (only on this PC, localStorage) ----------
  var BKEY = 'iris-browser-bookmarks',
    ZKEY = 'iris-browser-zoom',
    MAXMARKS = 15,
    ZOOMS = [0.75, 1, 1.25, 1.5, 1.75, 2],
    PERROW = 6;
  function marks() {
    try {
      var l = JSON.parse(localStorage.getItem(BKEY) || '[]');
      return Array.isArray(l)
        ? l
            .filter(function (m) {
              return m && /^https?:\/\//i.test(m.u);
            })
            .slice(0, MAXMARKS)
        : [];
    } catch (e) {
      return [];
    }
  }
  function saveMarks(l) {
    try {
      localStorage.setItem(BKEY, JSON.stringify(l.slice(0, MAXMARKS)));
    } catch (e) {}
  }
  // create the defaults once (before your own bookmarks); after that what you keep applies
  function addDefaults() {
    var have = marks(),
      add = DEFAULTS.filter(function (d) {
        return !have.some(function (m) {
          return m.u === d.u;
        });
      });
    saveMarks(add.concat(have));
  }
  try {
    if (localStorage.getItem('iris-browser-seeded') !== '1') {
      addDefaults();
      localStorage.setItem('iris-browser-seeded', '1');
    }
  } catch (e) {}
  function isMarked(u) {
    return marks().some(function (m) {
      return m.u === u;
    });
  }
  function hostName(u) {
    return String(u)
      .replace(/^https?:\/\/(www\.)?/i, '')
      .split('/')[0];
  }
  // Cards on the start page
  function allTiles() {
    return marks().map(function (m) {
      var s = hostName(m.u);
      return {
        name: m.t || s,
        dom: s,
        url: m.u,
        c: BRAND[s] || '#243452',
        ico: FULL[s] || 'https://' + s + '/favicon.ico',
        full: !!FULL[s],
        mark: true
      };
    });
  }
  var zoom = (function () {
    var z = Number(localStorage.getItem(ZKEY));
    return ZOOMS.indexOf(z) >= 0 ? z : 1;
  })();
  function applyZoom() {
    if (B.wv && B.ready) {
      try {
        B.wv.setZoomFactor(zoom);
      } catch (e) {}
    }
  }
  function stepZoom(d) {
    var i = ZOOMS.indexOf(zoom);
    zoom = d === 0 ? 1 : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + d))];
    try {
      localStorage.setItem(ZKEY, String(zoom));
    } catch (e) {}
    applyZoom();
    toast('Zoom ' + Math.round(zoom * 100) + ' %');
  }

  // ---------- Skeleton ----------
  var sec = document.createElement('section');
  sec.id = 'browser';
  sec.innerHTML =
    '<div class="bw-bar">' +
    '<button class="bw-b" data-k="back" title="Back">&#8249;</button>' +
    '<button class="bw-b" data-k="fwd" title="Forward">&#8250;</button>' +
    '<button class="bw-b" data-k="reload" title="Reload">&#8635;</button>' +
    '<button class="bw-addr" data-k="addr"><i class="bw-lock"></i><span class="bw-url"></span><span class="bw-dl"></span></button>' +
    '<button class="bw-b" data-k="start" title="Start page">&#8962;</button>' +
    '</div>' +
    '<div class="bw-load"><i></i></div>' +
    '<div class="bw-frame"><div class="bw-start"></div></div>' +
    '<div class="bw-hint"></div>';
  stage.insertBefore(sec, stage.querySelector('.legend'));
  var bar = sec.querySelector('.bw-bar'),
    frame = sec.querySelector('.bw-frame'),
    startEl = sec.querySelector('.bw-start');
  // Icon loaded: hide the initial letter behind it (it showed through transparent icons)
  startEl.addEventListener(
    'load',
    function (e) {
      if (e.target.tagName === 'IMG') e.target.parentNode.classList.add('has');
    },
    true
  );
  var cursor = document.createElement('div'); // pointer in pointer mode, over the page
  cursor.className = 'bw-cursor';
  cursor.innerHTML =
    '<svg viewBox="0 0 24 24" width="36" height="36"><path d="M5 3l14 8-6 1.5L10 19z" fill="#fff" stroke="#0c1729" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  frame.appendChild(cursor);

  function accent() {
    var v = getComputedStyle(document.documentElement).getPropertyValue('--cyan').trim();
    return /^#[0-9a-f]{3,8}$/i.test(v) ? v : '#3BC4FF';
  }

  // ---------- Webview ----------
  function wvSend(m) {
    if (!B.wv) return;
    if (!B.ready) {
      B.queue.push(m);
      return;
    }
    var f = FR[FR.length - 1];
    try {
      if (f) B.wv.sendToFrame(f.id, 'iris-nav', m);
      else B.wv.send('iris-nav', m);
    } catch (e) {}
  }

  // ---------- Embedded areas ----------
  var FR = []; // entered frames: { id: [process, frame], ox, oy } (offset in the outer frame)
  var entering = null; // A on an iframe: wait whether the content reports
  function frameOffset() {
    return FR.reduce(
      function (o, f) {
        return { x: o.x + f.ox, y: o.y + f.oy };
      },
      { x: 0, y: 0 }
    );
  }
  // 'offset' comes from the frame above the entered one: top page → first entered area, etc.
  function updateOffset(m, frameId) {
    var level =
      m.top === false
        ? FR.findIndex(function (f) {
            return frameId && f.id[0] === frameId[0] && f.id[1] === frameId[1];
          }) + 1
        : 0;
    var f = m.top === false && level === 0 ? null : FR[level];
    if (f) {
      f.ox = +m.ox || 0;
      f.oy = +m.oy || 0;
    } else if (entering) {
      entering.ox = +m.ox || 0;
      entering.oy = +m.oy || 0;
    }
  }
  function resetFrames() {
    FR = [];
    if (entering) {
      clearTimeout(entering.timer);
      entering = null;
    }
  }
  function leaveFrame() {
    if (!FR.length) return false;
    wvSend({ cmd: 'reset' });
    FR.pop();
    wvSend({ cmd: 'show' });
    return true;
  }
  function frameRequest(m) {
    if (entering) clearTimeout(entering.timer);
    var off = frameOffset();
    var q = (entering = { ox: +m.ox || 0, oy: +m.oy || 0, x: (+m.x || 0) + off.x, y: (+m.y || 0) + off.y });
    q.timer = setTimeout(function () {
      if (entering === q) {
        entering = null;
        clickAt(q.x, q.y);
      }
    }, 700); // does not report: click it
  }
  function frameEntered(m, frameId) {
    var q = entering;
    if (!q || !frameId) return;
    clearTimeout(q.timer);
    entering = null;
    if (!m.count) {
      clickAt(q.x, q.y);
      return;
    } // nothing to jump to (e.g. only a video): click it
    wvSend({ cmd: 'hide' });
    FR.push({ id: frameId, ox: q.ox, oy: q.oy });
  }
  function makeView(url) {
    var wv = document.createElement('webview');
    wv.className = 'bw-wv';
    wv.setAttribute('partition', 'persist:iris-browser');
    wv.setAttribute('allowpopups', '');
    wv.setAttribute('src', url);
    frame.appendChild(wv);
    B.wv = wv;
    wv.addEventListener('dom-ready', function () {
      B.ready = true;
      applyZoom();
      wv.send('iris-nav', { cmd: 'cfg', color: accent() });
      var q = B.queue;
      B.queue = [];
      q.forEach(function (m) {
        try {
          wv.send('iris-nav', m);
        } catch (e) {}
      });
      draw();
    });
    wv.addEventListener('did-start-loading', function () {
      B.loading = true;
      B.progress = 0.15;
      draw();
    });
    wv.addEventListener('did-stop-loading', function () {
      B.loading = false;
      B.progress = 1;
      draw();
    });
    wv.addEventListener('did-navigate', function (e) {
      B.url = e.url;
      blocked = '';
      remember(e.url);
      applyZoom();
      draw();
    });
    wv.addEventListener('did-navigate-in-page', function (e) {
      if (e.isMainFrame) {
        B.url = e.url;
        draw();
      }
    });
    wv.addEventListener('page-title-updated', function (e) {
      B.title = e.title || '';
      if (B.title) remember(B.url, B.title);
      draw();
    });
    wv.addEventListener('did-fail-load', function (e) {
      if (!e.isMainFrame || e.errorCode === -3) return; // -3: aborted (e.g. new address)
      toast('Page could not be loaded (' + (e.errorDescription || e.errorCode) + ')');
    });
    wv.addEventListener('ipc-message', function (e) {
      if (e.channel === 'iris-nav') fromPage(e.args && e.args[0], e.frameId);
    });
    wv.addEventListener('enter-html-full-screen', function () {
      isHtmlFull = true;
      setFull(true, true);
    });
    wv.addEventListener('leave-html-full-screen', function () {
      isHtmlFull = false;
      setFull(false);
    });
    wv.addEventListener('did-start-navigation', function (e) {
      if (e.isMainFrame && !e.isInPlace) resetFrames();
    });
  }
  function open(url) {
    if (!/^https?:\/\//i.test(url)) return;
    B.start = false;
    B.zone = 'page';
    B.url = url;
    if (!B.wv) makeView(url);
    else if (B.ready) B.wv.loadURL(url).catch(function () {});
    else B.wv.setAttribute('src', url);
    draw();
  }
  // Text from the address bar → address (or search at DuckDuckGo)
  function toUrl(t) {
    t = String(t || '').trim();
    if (!t) return '';
    if (/^https?:\/\//i.test(t)) return t;
    if (!/\s/.test(t) && (/^[^\s/]+\.[a-z]{2,}([/:?#]|$)/i.test(t) || /^localhost(:\d+)?([/?#]|$)/i.test(t))) return 'https://' + t;
    return 'https://duckduckgo.com/?q=' + encodeURIComponent(t);
  }
  function askAddress() {
    K.askText(
      'ADDRESS',
      'Type an address or what you are looking for',
      B.start ? '' : B.url,
      'Go',
      function (t) {
        var u = toUrl(t);
        if (u) open(u);
      },
      { suggest: suggest }
    );
  }

  // ---------- History and suggestions for the address input ----------
  // History: only on this PC (localStorage), at most 300 pages, search result pages are not remembered.
  var HKEY = 'iris-browser-history';
  function hist() {
    try {
      var h = JSON.parse(localStorage.getItem(HKEY) || '[]');
      return Array.isArray(h) ? h : [];
    } catch (e) {
      return [];
    }
  }
  function remember(url, title) {
    if (!/^https?:\/\//i.test(url || '') || /^https:\/\/duckduckgo\.com\/\?/i.test(url)) return;
    var h = hist(),
      i = h.findIndex(function (x) {
        return x.u === url;
      }),
      it = i >= 0 ? h.splice(i, 1)[0] : { u: url, t: '', n: 0 };
    if (title) it.t = String(title).slice(0, 200);
    if (!title) it.n++;
    it.at = Date.now();
    h.unshift(it);
    try {
      localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 300)));
    } catch (e) {}
  }
  function bare(u) {
    return u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
  }
  // Matches from history and speed dial: address starts with the text (counts most), address or title contains it
  function localHits(q) {
    var seen = {},
      all = hist().concat(
        marks().map(function (m) {
          return { u: m.u, t: m.t, n: 1, at: 0 };
        })
      );
    q = bare(q).toLowerCase();
    return all
      .map(function (x) {
        var b = bare(x.u).toLowerCase(),
          t = (x.t || '').toLowerCase();
        var sc = !q ? 1 : b.indexOf(q) === 0 ? 100 : b.indexOf(q) > 0 ? 40 : t.indexOf(q) >= 0 ? 30 : 0;
        return { x: x, sc: sc ? sc + Math.min(x.n || 0, 20) + (x.at ? 5 : 0) : 0 };
      })
      .filter(function (r) {
        if (!r.sc || seen[r.x.u]) return false;
        seen[r.x.u] = 1;
        return true;
      })
      .sort(function (a, b) {
        return b.sc - a.sc || (b.x.at || 0) - (a.x.at || 0);
      })
      .map(function (r) {
        return { l: r.x.t || bare(r.x.u), s: r.x.t ? bare(r.x.u).split('/')[0] : '', v: r.x.u, go: true };
      });
  }
  function suggest(text, cb) {
    var q = String(text || '').trim();
    var loc = localHits(q).slice(0, q ? 2 : 5);
    if (
      q &&
      !/^https?:/i.test(q) &&
      toUrl(q).indexOf('https://duckduckgo.com/') !== 0 &&
      !loc.some(function (x) {
        return bare(x.v) === bare(toUrl(q));
      })
    ) {
      loc.unshift({ l: bare(toUrl(q)), s: 'open', v: toUrl(q), go: true }); // looks like an address
    }
    cb(loc);
    if (!q || /^https?:\/\//i.test(q)) return;
    N.invoke('browser_suggest', { q: q }).then(function (r) {
      // Search suggestions (DuckDuckGo, like the search itself)
      if (!r || !Array.isArray(r.list)) return;
      var web = r.list.map(function (t) {
        return { l: t, s: '', v: t, go: true };
      });
      cb(loc.concat(web).slice(0, 5));
    });
  }
  function canBack() {
    try {
      return !!(B.wv && B.ready && B.wv.canGoBack());
    } catch (e) {
      return false;
    }
  }
  function canFwd() {
    try {
      return !!(B.wv && B.ready && B.wv.canGoForward());
    } catch (e) {
      return false;
    }
  }
  function showStart() {
    setFull(false);
    B.start = true;
    B.zone = 'start';
    wvSend({ cmd: 'reset' });
    resetFrames();
    draw();
  }

  // real mouse click at the spot the page reported
  function clickAt(x, y) {
    mouse({ type: 'click', x: Math.round(x * zoom), y: Math.round(y * zoom) }); // the page reports CSS pixels
  }
  // Mouse input to the page (main process, browser.js input: also reaches embedded areas of other websites)
  function mouse(ev) {
    if (!B.wv || !B.ready) return;
    var id;
    try {
      id = B.wv.getWebContentsId();
    } catch (e) {
      return;
    }
    N.invoke('browser_input', Object.assign({ id: id }, ev)).then(function (r) {
      if (r && r.error) console.warn('browser input', r.error);
    });
  }
  function key(k) {
    try {
      B.wv.sendInputEvent({ type: 'keyDown', keyCode: k });
      if (k === 'Enter') B.wv.sendInputEvent({ type: 'char', keyCode: '\r' });
      B.wv.sendInputEvent({ type: 'keyUp', keyCode: k });
    } catch (e) {}
  }

  // Text Iris types into the marked field after "ready"
  var fill = null;
  function fromPage(m, frameId) {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'entered') {
      frameEntered(m, frameId);
      return;
    }
    if (m.type === 'offset') {
      updateOffset(m, frameId);
      return;
    }
    // otherwise only accept messages from the frame currently controlled (other frames, e.g. ads, have nothing to report)
    var f = FR[FR.length - 1];
    if (f ? !(frameId && frameId[0] === f.id[0] && frameId[1] === f.id[1]) : m.top === false) return;
    if (m.type === 'frame') {
      frameRequest(m);
      return;
    }
    if (m.type === 'edge') {
      if (FR.length) {
        var dir = m.dir;
        leaveFrame();
        wvSend({ cmd: 'move', dir: dir });
        return;
      } // over the edge: continue outside
      if (m.dir === 'up') {
        B.zone = 'bar';
        B.bar = 3;
        draw();
      }
      return;
    }
    if (m.type === 'click') {
      var off = frameOffset();
      clickAt((+m.x || 0) + off.x, (+m.y || 0) + off.y);
      return;
    }
    if (m.type === 'text') {
      K.askText(
        String(m.label || 'TEXT').toUpperCase(),
        (m.password ? 'Password · ' : '') + hostOf(B.url),
        m.value || '',
        'OK',
        function (t) {
          fill = { text: t, submit: !m.multi };
          try {
            B.wv.focus();
          } catch (e) {}
          wvSend({ cmd: 'prepFill' });
        }
      );
      return;
    }
    if (m.type === 'ready' && fill) {
      var f = fill;
      fill = null;
      try {
        if (f.text) B.wv.insertText(f.text);
        else key('Backspace');
        if (f.submit)
          setTimeout(function () {
            key('Enter');
          }, 30);
      } catch (e) {}
      return;
    }
    if (m.type === 'select' && Array.isArray(m.options)) {
      var items = [];
      m.options.forEach(function (o, i) {
        if (o[1]) return;
        items.push([
          (i === m.index ? '● ' : '') + (o[0] || '—'),
          function () {
            wvSend({ cmd: 'choose', index: i });
          }
        ]);
      });
      if (items.length) K.menu(String(m.label || 'CHOOSE').toUpperCase(), hostOf(B.url), items);
    }
  }
  function hostOf(u) {
    try {
      return new URL(u).hostname.replace(/^www\./, '');
    } catch (e) {
      return '';
    }
  }

  // ---------- Drawing ----------
  var HINTS = {
    page: [
      ['A', 'Select'],
      ['B', 'Back'],
      ['X', 'Menu'],
      ['Y', 'Address'],
      ['LT RT', 'Page up / down'],
      ['RS', 'Scroll']
    ],
    pointer: [
      ['A', 'Click'],
      ['B', 'Pointer off'],
      ['X', 'Menu'],
      ['Y', 'Address'],
      ['LS', 'Move'],
      ['RS', 'Scroll']
    ],
    bar: [
      ['A', 'Select'],
      ['B', 'Back to page'],
      ['Y', 'Address']
    ],
    start: [
      ['A', 'Open'],
      ['B', 'Home'],
      ['X', 'Menu / remove bookmark'],
      ['Y', 'Address']
    ]
  };
  function draw() {
    sec.classList.toggle('on-start', B.start);
    // Bar
    var btns = bar.querySelectorAll('[data-k]');
    Array.prototype.forEach.call(btns, function (b) {
      var k = b.dataset.k;
      b.classList.toggle('foc', B.zone === 'bar' && BAR[B.bar] === k);
      b.classList.toggle(
        'dis',
        (k === 'back' && !canBack() && B.start) || (k === 'fwd' && !canFwd()) || (k === 'reload' && (B.start || !B.wv))
      );
    });
    var https = /^https:/i.test(B.url);
    bar.querySelector('.bw-lock').className = 'bw-lock' + (B.start ? '' : https ? ' ok' : ' warn');
    bar.querySelector('.bw-url').textContent = B.start
      ? 'Start page'
      : !B.url
        ? 'Search or type an address'
        : B.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
    bar.querySelector('.bw-dl').textContent = B.dl ? '⬇ ' + B.dl.pct + '%' : '';
    var ld = sec.querySelector('.bw-load');
    ld.classList.toggle('on', B.loading && !B.start);
    ld.firstChild.style.width = Math.round((B.loading ? Math.max(B.progress, 0.15) : 1) * 100) + '%';
    // Start page
    if (B.start) {
      var st = B.zone === 'start';
      irisMorph(
        startEl,
        '<button class="bw-search' +
          (st && B.tile < 0 ? ' foc' : '') +
          '" data-i="-1"><i class="bw-mag"></i><span>Search the web or type an address</span></button>' +
          '<div class="bw-tiles">' +
          allTiles()
            .map(function (t, i) {
              return (
                '<button class="bw-tile' +
                (st && i === B.tile ? ' foc' : '') +
                '" data-i="' +
                i +
                '">' +
                '<span class="bw-ico' +
                (t.full ? ' full' : '') +
                '" style="background:' +
                t.c +
                '"><b>' +
                esc(t.name.charAt(0)) +
                '</b><img src="' +
                esc(t.ico) +
                '" alt=""></span>' +
                '<span class="bw-tn">' +
                esc(t.name) +
                '</span><span class="bw-td">' +
                esc(t.dom) +
                '</span></button>'
              );
            })
            .join('') +
          '</div>' +
          '<div class="bw-note">Your sign-ins stay on this PC · downloads go to Downloads\\Iris</div>'
      );
    }
    var h = HINTS[B.zone === 'page' && P.on ? 'pointer' : B.zone] || HINTS.page;
    showCursor();
    irisMorph(
      sec.querySelector('.bw-hint'),
      h
        .map(function (x) {
          return '<span><b' + (x[0].length > 1 ? ' class="wide"' : '') + '>' + esc(x[0]) + '</b>' + esc(x[1]) + '</span>';
        })
        .join('')
    );
  }

  // ---------- Pointer mode ----------
  var P = { on: false, x: 0, y: 0 };
  function size() {
    return { w: frame.clientWidth, h: frame.clientHeight };
  }
  function showCursor() {
    cursor.style.display = P.on && !B.start ? 'block' : 'none';
    cursor.style.transform = 'translate(' + (P.x - 7) + 'px,' + (P.y - 4) + 'px)';
  }
  function wheel(dx, dy) {
    mouse({ type: 'wheel', x: Math.round(P.x), y: Math.round(P.y), dx: dx, dy: dy });
  }
  function movePointer(dx, dy) {
    var s = size();
    // pushing further at the edge scrolls the page
    var ox = P.x + dx,
      oy = P.y + dy;
    P.x = Math.max(0, Math.min(s.w - 2, ox));
    P.y = Math.max(0, Math.min(s.h - 2, oy));
    if (oy < 0 || oy > s.h - 2) wheel(0, oy < 0 ? oy : oy - (s.h - 2));
    mouse({ type: 'move', x: Math.round(P.x), y: Math.round(P.y) });
    showCursor();
  }
  function setPointer(on) {
    P.on = on;
    if (on) {
      var s = size();
      P.x = s.w / 2;
      P.y = s.h / 2;
      wvSend({ cmd: 'reset' });
      resetFrames();
      mouse({ type: 'move', x: Math.round(P.x), y: Math.round(P.y) });
    }
    showCursor();
    draw();
  }
  function pointerClick() {
    mouse({ type: 'click', x: Math.round(P.x), y: Math.round(P.y) });
    cursor.classList.add('click');
    setTimeout(function () {
      cursor.classList.remove('click');
    }, 150);
    setTimeout(function () {
      wvSend({ cmd: 'checkText' });
    }, 250); // clicked into a text field → on-screen keyboard
  }
  function leftStickActive() {
    var p = typeof firstPad === 'function' ? firstPad() : null;
    return !!(p && p.axes && (Math.abs(p.axes[0] || 0) > 0.3 || Math.abs(p.axes[1] || 0) > 0.3));
  }

  // ---------- Full screen ----------
  // The page fills the whole screen, header and browser bar are hidden. Videos in full screen trigger it too.
  function isFull() {
    return stage.classList.contains('bw-full');
  }
  var isHtmlFull = false; // an element of the page (video player) is in full screen
  function exitHtmlFull() {
    if (!B.wv || !B.ready) return;
    try {
      B.wv.send('iris-nav', { cmd: 'exitFs' });
    } catch (e) {}
    FR.forEach(function (f) {
      try {
        B.wv.sendToFrame(f.id, 'iris-nav', { cmd: 'exitFs' });
      } catch (e) {}
    });
  }
  function setFull(on, quiet) {
    if (isFull() === on) return;
    stage.classList.toggle('bw-full', on);
    if (on) {
      B.zone = 'page';
      if (!quiet) toast('Full screen · B to leave');
    }
    if (P.on) {
      var s = size();
      P.x = Math.min(P.x, s.w - 2);
      P.y = Math.min(P.y, s.h - 2);
    }
    draw();
  }

  // ---------- Popup blocker (browser.js reports blocked new windows) ----------
  var blocked = '';
  N.listen('browser-popup', function (m) {
    if (!m || !/^https?:\/\//i.test(m.url || '')) return;
    blocked = m.url;
    toast('Popup blocked (' + hostName(m.url) + ') · X to open it');
  });

  // ---------- Page menu ----------
  function pageMenu() {
    var items = [],
      here = !B.start && B.url;
    if (here)
      items.push([
        isFull() ? 'Leave full screen' : 'Full screen',
        function () {
          setFull(!isFull());
        },
        'The page fills the whole screen'
      ]);
    if (blocked)
      items.push([
        'Open blocked popup',
        function () {
          var u = blocked;
          blocked = '';
          open(u);
        },
        hostName(blocked)
      ]);
    items.push([
      P.on ? 'Pointer mode: On' : 'Pointer mode: Off',
      function () {
        setPointer(!P.on);
      },
      P.on ? 'Back to jumping between links' : 'Move a mouse pointer with the left stick'
    ]);
    if (here) {
      var m = isMarked(B.url);
      items.push([
        m ? 'Remove bookmark' : 'Add bookmark',
        function () {
          if (m)
            saveMarks(
              marks().filter(function (x) {
                return x.u !== B.url;
              })
            );
          else {
            if (marks().length >= MAXMARKS) {
              toast('No room: remove a bookmark first');
              return;
            }
            saveMarks(marks().concat([{ u: B.url, t: String(B.title || hostName(B.url)).slice(0, 60) }]));
          }
          toast(m ? 'Bookmark removed' : 'Bookmarked · it is on the start page');
          draw();
        },
        hostName(B.url)
      ]);
      items.push([
        'Reload',
        function () {
          if (B.wv) B.wv.reload();
        }
      ]);
      items.push([
        'Zoom in',
        function () {
          stepZoom(1);
        },
        'Now ' + Math.round(zoom * 100) + ' %'
      ]);
      items.push([
        'Zoom out',
        function () {
          stepZoom(-1);
        }
      ]);
      if (zoom !== 1)
        items.push([
          'Reset zoom',
          function () {
            stepZoom(0);
          }
        ]);
      items.push([
        'Copy address',
        function () {
          N.invoke('clipboard_write', { text: B.url }).then(function (r) {
            toast(r && r.error ? r.error : 'Address copied');
          });
        }
      ]);
    }
    items.push([
      'Start page',
      function () {
        setPointer(false);
        showStart();
      },
      'Bookmarks'
    ]);
    if (
      !here &&
      DEFAULTS.some(function (d) {
        return !isMarked(d.u);
      })
    )
      items.push([
        'Restore default bookmarks',
        function () {
          addDefaults();
          draw();
        },
        'Steam, Spotify, FMHY'
      ]);
    K.menu('BROWSER', here ? (B.title || hostName(B.url)).slice(0, 40) : 'Menu', items);
  }
  function removeMark(t) {
    if (!t || !t.mark) return;
    K.menu('BOOKMARK', t.name.slice(0, 40), [
      [
        'Open',
        function () {
          open(t.url);
        }
      ],
      [
        'Remove bookmark',
        function () {
          saveMarks(
            marks().filter(function (x) {
              return x.u !== t.url;
            })
          );
          B.tile = Math.min(B.tile, allTiles().length - 1);
          draw();
        },
        t.dom
      ]
    ]);
  }

  // ---------- Controls ----------
  function barDo(k) {
    if (k === 'back') {
      if (canBack()) {
        B.wv.goBack();
        B.start = false;
        B.zone = 'page';
      } else if (!B.start) showStart();
    } else if (k === 'fwd') {
      if (canFwd()) {
        B.wv.goForward();
        B.start = false;
        B.zone = 'page';
      }
    } else if (k === 'reload') {
      if (B.wv && !B.start) B.wv.reload();
    } else if (k === 'addr') askAddress();
    else if (k === 'start') showStart();
    draw();
  }
  function tileDo(i) {
    if (i < 0) {
      askAddress();
      return;
    }
    var t = allTiles()[i];
    if (t) open(t.url);
  }
  function act(a) {
    if (B.zone === 'bar') {
      if (a === 'left') B.bar = Math.max(0, B.bar - 1);
      else if (a === 'right') B.bar = Math.min(BAR.length - 1, B.bar + 1);
      else if (a === 'down' || a === 'b') {
        B.zone = B.start ? 'start' : 'page';
        if (!B.start) wvSend({ cmd: 'show' });
      } else if (a === 'a') {
        barDo(BAR[B.bar]);
        return;
      } else if (a === 'y') {
        askAddress();
        return;
      }
      draw();
      return;
    }
    if (B.start) {
      var n = allTiles().length;
      if (a === 'left') {
        if (B.tile > 0) B.tile--;
      } else if (a === 'right') {
        if (B.tile >= 0) B.tile = Math.min(n - 1, B.tile + 1);
      } else if (a === 'down') {
        if (!n) return;
        if (B.tile < 0) B.tile = 0;
        else if (B.tile + PERROW < n) B.tile += PERROW;
        else if (Math.floor(B.tile / PERROW) < Math.floor((n - 1) / PERROW)) B.tile = n - 1;
      } else if (a === 'up') {
        if (B.tile >= PERROW) B.tile -= PERROW;
        else if (B.tile >= 0) B.tile = -1;
        else {
          B.zone = 'bar';
          B.bar = 3;
        }
      } else if (a === 'x') {
        if (B.tile >= 0 && allTiles()[B.tile] && allTiles()[B.tile].mark) removeMark(allTiles()[B.tile]);
        else pageMenu();
        return;
      } else if (a === 'a') {
        tileDo(B.tile);
        return;
      } else if (a === 'y') {
        askAddress();
        return;
      } else if (a === 'b') {
        if (B.wv && B.url) {
          B.start = false;
          B.zone = 'page';
        } else go('home');
      }
      draw();
      return;
    }
    // Page
    var dir = a === 'up' || a === 'down' || a === 'left' || a === 'right';
    if (a === 'x') {
      pageMenu();
      return;
    }
    if (a === 'y') {
      askAddress();
      return;
    }
    if (P.on) {
      if (dir) {
        if (!leftStickActive()) movePointer(a === 'left' ? -40 : a === 'right' ? 40 : 0, a === 'up' ? -40 : a === 'down' ? 40 : 0);
      } // stick: own smooth polling
      else if (a === 'a') pointerClick();
      else if (a === 'b') setPointer(false);
      else if (a === 'lt' || a === 'rt') wheel(0, (a === 'rt' ? 1 : -1) * frame.clientHeight * 0.6);
      return;
    }
    if (dir) wvSend({ cmd: 'move', dir: a });
    else if (a === 'a') wvSend({ cmd: 'activate' });
    else if (a === 'b') {
      if (isHtmlFull) {
        exitHtmlFull();
        return;
      }
      if (leaveFrame()) return;
      if (isFull()) {
        setFull(false);
        return;
      }
      if (canBack()) B.wv.goBack();
      else showStart();
    } else if (a === 'lt' || a === 'rt')
      wvSend({ cmd: 'scroll', dx: 0, dy: (a === 'rt' ? 1 : -1) * frame.clientHeight * 0.85, smooth: true });
  }

  // right stick: smooth scrolling (own polling, the normal controls only know directions)
  (function stick() {
    requestAnimationFrame(stick);
    if (Iris.app.view !== 'browser' || B.start || B.zone !== 'page' || !B.wv || (window.irisUI && irisUI.depth())) return;
    if (!document.hasFocus() && !webFocus()) return;
    var p = typeof firstPad === 'function' ? firstPad() : null;
    if (!p || !p.axes || p.axes.length < 4) return;
    var x = p.axes[2] || 0,
      y = p.axes[3] || 0,
      dz = 0.18;
    x = Math.abs(x) < dz ? 0 : x;
    y = Math.abs(y) < dz ? 0 : y;
    var sp = function (v) {
      return Math.sign(v) * Math.pow((Math.abs(v) - dz) / (1 - dz), 2) * 34;
    };
    if (P.on) {
      // left stick: pointer, right: scroll
      var lx = p.axes[0] || 0,
        ly = p.axes[1] || 0;
      lx = Math.abs(lx) < dz ? 0 : lx;
      ly = Math.abs(ly) < dz ? 0 : ly;
      if (lx || ly) movePointer(sp(lx) * 0.7, sp(ly) * 0.7);
      if (x || y) wheel(x ? sp(x) : 0, y ? sp(y) : 0);
      return;
    }
    if (!x && !y) return;
    wvSend({ cmd: 'scroll', dx: sp(x), dy: sp(y) });
  })();

  // mouse/touch
  sec.addEventListener('click', function (e) {
    var b = e.target.closest('[data-k]');
    if (b && bar.contains(b)) {
      B.zone = 'bar';
      B.bar = BAR.indexOf(b.dataset.k);
      barDo(b.dataset.k);
      return;
    }
    var t = e.target.closest('.bw-tile, .bw-search');
    if (t) {
      B.tile = +t.dataset.i;
      B.zone = 'start';
      tileDo(B.tile);
    }
  });

  // The window has the focus, and it is in the web page right now (then document.hasFocus() reports false)
  var winFocus = true;
  N.listen('win-focus', function (f) {
    winFocus = !!f;
  });
  function webFocus() {
    return winFocus && !!document.activeElement && document.activeElement.tagName === 'WEBVIEW';
  }

  // Downloads (browser.js reports progress and end)
  N.listen('browser-download', function (d) {
    if (!d) return;
    if (d.state === 'progress') {
      B.dl = { name: d.name, pct: d.total ? Math.min(99, Math.round((d.received / d.total) * 100)) : 0 };
      draw();
      return;
    }
    B.dl = null;
    draw();
    if (d.state === 'cancelled') {
      toast('Download cancelled');
      return;
    }
    if (d.state !== 'completed') {
      toast('Download failed: ' + d.name);
      return;
    }
    if (/\.(exe|msi)$/i.test(d.name) && Iris.app.view === 'browser') {
      K.menu('DOWNLOAD FINISHED', d.name + ' · saved in Downloads\\Iris', [
        [
          'Run it now',
          function () {
            N.invoke('browser_download_run', { id: d.id }).then(function (r) {
              if (r && r.error) toast(r.error);
            });
          },
          'Windows may ask for permission'
        ],
        [
          'Show in folder',
          function () {
            N.invoke('browser_download_show', { id: d.id }).then(function (r) {
              if (r && r.error) toast(r.error);
            });
          }
        ],
        ['Later', function () {}]
      ]);
    } else toast('Downloaded: ' + d.name + ' (Downloads\\Iris)');
  });
  N.listen('browser-blocked', function (m) {
    var s = m && m.scheme;
    toast(
      s === 'magnet'
        ? 'Magnet links work in the Altstore (TorBox), not in the browser'
        : 'This link (' + (s || '?') + ':) can not be opened here'
    );
  });
  // Browser data cleared (Settings): reload the open page so it is signed out
  N.listen('browser-cleared', function () {
    if (B.wv && B.ready && !B.start) B.wv.reload();
  });
  // Links from Iris (stores, settings …) open here
  N.listen('browser-open', function (m) {
    if (!m || !/^https?:\/\//i.test(m.url || '')) return;
    if (Iris.app.view !== 'browser') go('browser');
    open(m.url);
  });

  // Tab switched (LB/RB, guide menu): leave full screen
  new MutationObserver(function () {
    if (stage.dataset.view !== 'browser') setFull(false);
  }).observe(stage, { attributes: true, attributeFilter: ['data-view'] });

  window.irisBrowser = {
    enter: function () {
      if (!B.wv) B.start = true;
      B.zone = B.start ? 'start' : 'page';
      if (B.ready) B.wv.send('iris-nav', { cmd: 'cfg', color: accent() });
      draw();
    },
    act: act,
    open: open,
    hasWebFocus: webFocus
  };
  draw();
})();
