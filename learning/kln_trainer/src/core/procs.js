// Terminal procedures (SID, STAR, approaches) built from the FAA CIFP by tools/build-kln-navdb.js
// into data/navdb_us_proc.js (window.KLN_NAVDB_PROC), keyed by airport ident:
//
//   { sid:  { NAME: { rw: { RW17L: legs, ... }, c: legs, tr: { TRANS: legs } } },
//     star: { NAME: { tr: { TRANS: legs }, c: legs, rw: { RW17L: legs } } },
//     app:  { IDENT: { tr: { IAF: legs }, f: legs } } }
//
// A leg is [ident, lat, lon, flags, alt]: flags letters I (IAF), F (FAF), M (MAP), H (missed
// approach holding fix), Y (fly-over), X (missed approach leg); alt like "+6700", "-9000",
// "@7000", "B9000/7000" or "".
// Like the real KLN 90B only non-precision approaches are kept (no ILS/LOC/LDA), and RNAV (RNP)
// approaches (idents starting with H), which the unit cannot fly, are left out of the lists.
(function () {
  'use strict';
  window.KLN = window.KLN || {};

  var APP_PREFIX = { R: 'RNV', H: 'RNV', P: 'GPS', V: 'VOR', D: 'VOR', S: 'VOR', N: 'NDB', Q: 'NDB', U: 'SDF' };

  function source() { return window.KLN_NAVDB_PROC || window.KLN_NAVDB_PROC_SAMPLE || {}; }

  function get(icao) { return source()[icao] || null; }

  // Display name of an approach ident: "R35R" -> "RNV 35R", "VDM-A" -> "VOR-A". When a runway
  // has several approaches of one type the letter that tells them apart is kept: "R17LY" ->
  // "RNV 17LY" (the RNAV (GPS) Y approach).
  function appName(ident) {
    var p = APP_PREFIX[ident.charAt(0)] || ident.charAt(0);
    var rest = ident.substr(1);
    var m = /^(\d\d[LRC]?)-?([A-Z])?/.exec(rest);
    if (m) return p + ' ' + m[1] + (m[2] || '');
    var c = /-?([A-Z])$/.exec(rest);
    return p + '-' + (c ? c[1] : rest);
  }
  // The approach part of a flight plan header: the first letter of the type and the runway,
  // "V25R" for the VOR 25R approach (shown as V25R-KLAX).
  function appHeader(ident) {
    var n = appName(ident), i = n.indexOf(' ');
    return i < 0 ? n : n.charAt(0) + n.substr(i + 1);
  }
  function flyable(kind, name) { return kind !== 'app' || name.charAt(0) !== 'H'; }

  function legsFlag(leg, f) { return (leg[3] || '').indexOf(f) >= 0; }

  // Lists for the selection pages.
  function names(icao, kind) {
    var p = get(icao); if (!p || !p[kind]) return [];
    return Object.keys(p[kind]).filter(function (n) { return flyable(kind, n); }).sort();
  }
  function runways(icao, kind, name) {
    var p = get(icao), s = p && p[kind] && p[kind][name];
    return s && s.rw ? Object.keys(s.rw).sort() : [];
  }
  function transitions(icao, kind, name) {
    var p = get(icao), s = p && p[kind] && p[kind][name];
    return s && s.tr ? Object.keys(s.tr).sort() : [];
  }

  // The legs of a full procedure, in flying order, without repeated fixes.
  function build(icao, kind, name, rw, trans) {
    var p = get(icao), s = p && p[kind] && p[kind][name];
    if (!s) return [];
    var parts;
    if (kind === 'sid') parts = [rw && s.rw ? s.rw[rw] : null, s.c, trans && s.tr ? s.tr[trans] : null];
    else if (kind === 'star') parts = [trans && s.tr ? s.tr[trans] : null, s.c, rw && s.rw ? s.rw[rw] : null];
    else parts = [trans && s.tr ? s.tr[trans] : null, s.f];
    var out = [];
    parts.forEach(function (legs) {
      (legs || []).forEach(function (l) {
        var last = out[out.length - 1];
        if (last && last[0] === l[0]) {
          // Same fix at a junction: keep one, merge the flags.
          last = out[out.length - 1] = last.slice();
          last[3] = (last[3] || '') + (l[3] || '');
          if (!last[4]) last[4] = l[4];
          return;
        }
        out.push(l);
      });
    });
    return out;
  }

  // Does the airport have approaches / which kind (for APT 2 "ILS" / "NP APR" / "NO APR")?
  function summary(icao) {
    var p = get(icao);
    return { app: names(icao, 'app').length > 0, ils: !!(p && p.ils) };
  }

  KLN.procs = { get: get, names: names, runways: runways, transitions: transitions, build: build,
    appName: appName, appHeader: appHeader, summary: summary, flag: legsFlag };
})();
