// Iris – small helper functions several files need (loaded first).
// Shared namespace of the UI: files with shared names hang them under Iris.<area> (section 7 in docs/DEVELOPMENT.md).
var Iris = {
  util: {},
  morph: {},
  app: {},
  home: {},
  input: {},
  pill: {},
  library: {},
  sgdb: {},
  sound: {},
  boot: {},
  logo: {},
  guide: {},
  mods: {},
  setup: {},
  bridge: {}
};
// Modules of the UI (e.g. Spotify in src/modules/spotify) register with Iris.mods.add({ id, … }). The core calls their
// hooks through call/any/html and does not know them by name. Hooks (all optional), see docs/DEVELOPMENT.md:
//   guideBrowse() → view  gameState(on)
//   musicBusy() → true  settings() → category  settingRun(r, j, again) → true  settingSet(r)
//   setupStep() → screen  setupExtra() → extra (guided setup, setup.js)
(function () {
  var list = [];
  function each(hook, args, stop) {
    for (var i = 0; i < list.length; i++) {
      var f = list[i][hook];
      if (typeof f !== 'function') continue;
      try {
        var r = f.apply(list[i], args);
        if (stop && r) return r;
      } catch (e) {
        console.error('[module ' + list[i].id + '] ' + hook, e);
      }
    }
    return null;
  }
  Object.assign(Iris.mods, {
    add: function (m) {
      if (
        m &&
        m.id &&
        !list.some(function (x) {
          return x.id === m.id;
        })
      )
        list.push(m);
    },
    ids: function () {
      return list.map(function (m) {
        return m.id;
      });
    },
    // call all modules with this hook
    call: function (hook) {
      each(hook, [].slice.call(arguments, 1), false);
    },
    // first result that is not empty (e.g. "key consumed")
    any: function (hook) {
      return each(hook, [].slice.call(arguments, 1), true);
    },
    // HTML of all modules joined together
    html: function (hook) {
      var args = [].slice.call(arguments, 1),
        out = '';
      list.forEach(function (m) {
        if (typeof m[hook] !== 'function') return;
        try {
          out += m[hook].apply(m, args) || '';
        } catch (e) {
          console.error('[module ' + m.id + '] ' + hook, e);
        }
      });
      return out;
    },
    // all results as a list (e.g. Settings categories)
    collect: function (hook) {
      var args = [].slice.call(arguments, 1),
        out = [];
      list.forEach(function (m) {
        if (typeof m[hook] !== 'function') return;
        try {
          var r = m[hook].apply(m, args);
          if (r) out.push(r);
        } catch (e) {
          console.error('[module ' + m.id + '] ' + hook, e);
        }
      });
      return out;
    }
  });
})();
(function () {
  // for other files: Iris.util.<name>
  Object.assign(Iris.util, { esc, hue, clamp, clean });
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function hue(s) {
    var h = 0;
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }
  function clean(s) {
    return String(s || '')
      .replace(/[®™©]/g, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  }
})();
