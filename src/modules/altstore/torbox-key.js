// Enter the TorBox key (Settings and downloader tab). The key goes straight to the main process,
// which checks it with TorBox and stores it encrypted; the UI does not keep it.
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { toast } = Iris.app;

  var N = window.irisNative,
    K = window.irisViewKit;
  if (!N || !K || !K.askText) return;
  // cb(true) on success, otherwise cb(false)
  function askKey(cb) {
    K.askText('TORBOX', 'Paste your API key (torbox.app → Settings)', '', 'Save', function (t) {
      if (!t) {
        if (cb) cb(false);
        return;
      }
      N.invoke('torbox_set_key', { key: t })
        .then(function (r) {
          if (r && r.error) {
            if (Iris.app.toast) toast(r.error);
            if (cb) cb(false);
            return;
          }
          if (Iris.app.toast) toast('TorBox key saved');
          if (cb) cb(true);
        })
        .catch(function () {
          if (Iris.app.toast) toast('Could not save the key');
          if (cb) cb(false);
        });
    });
  }
  window.irisTorbox = { askKey: askKey };
})();
