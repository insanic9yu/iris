// Iris – window for the SteamGridDB key (from app.js).
(function () {
  // from other files of the UI (namespace Iris, see util.js)
  var { $, toast } = Iris.app;
  // for other files: Iris.sgdb.<name>
  Object.assign(Iris.sgdb, { sgKey, setKey, openKey, closeKey, clearKey });
  Iris.sgdb.keyOpen = false;
  function sgKey() {
    try {
      return (localStorage.getItem('iris_sgdb') || '').trim();
    } catch (e) {
      return '';
    }
  }
  function openKey() {
    Iris.sgdb.keyOpen = true;
    $('keybox').classList.add('on');
    var i = $('kin');
    i.value = '';
    setTimeout(function () {
      i.focus();
    }, 50);
  }
  function closeKey() {
    Iris.sgdb.keyOpen = false;
    $('keybox').classList.remove('on');
    $('kin').blur();
    renderSettings();
  }
  function saveKey() {
    var v = $('kin').value.trim();
    if (!v) {
      closeKey();
      return;
    }
    closeKey();
    setKey(v);
  }
  function setKey(v) {
    try {
      localStorage.setItem('iris_sgdb', v);
    } catch (e) {}
    toast('SteamGridDB key saved');
    if (window.irisReloadArt) window.irisReloadArt();
  }
  function clearKey() {
    try {
      localStorage.removeItem('iris_sgdb');
    } catch (e) {}
    renderSettings();
    toast('SteamGridDB key removed');
  }
  $('kin').addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      saveKey();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeKey();
    }
  });
})();
