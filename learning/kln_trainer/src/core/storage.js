// Saved state in the browser (localStorage). Every access is guarded: a private window or
// blocked site data must not stop the trainer from running.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var PREFIX = 'kln90b.';

  function get(key, fallback) {
    try {
      var v = window.localStorage.getItem(PREFIX + key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  }
  function set(key, value) {
    try { window.localStorage.setItem(PREFIX + key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  function remove(key) {
    try { window.localStorage.removeItem(PREFIX + key); } catch (e) { /* ignore */ }
  }

  // Offer text as a file download (flight plan export).
  function download(filename, text) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  KLN.storage = { get: get, set: set, remove: remove, download: download };
})();
