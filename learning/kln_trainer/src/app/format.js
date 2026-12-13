// Number and text formatting in the KLN 90B display style: fixed-width fields, distances that
// drop their decimal as they grow, times, dates and database cycle dates.
(function () {
  'use strict';
  window.KLN = window.KLN || {};

  function pad(s, n) { s = String(s); return s.length >= n ? s.substr(0, n) : s + ' '.repeat(n - s.length); }
  function padL(s, n) { s = String(s); return s.length >= n ? s.substr(s.length - n) : ' '.repeat(n - s.length) + s; }
  function zero(n, w) { return String(Math.round(n)).padStart(w, '0'); }

  // A distance-like number in len characters, with one decimal while it fits (dynaround).
  //   dyn(34.53, 4) -> "34.5"   dyn(3.4, 4) -> " 3.4"   dyn(123.4, 4) -> " 123"   dyn(0.45, 3) -> ".45"
  function dyn(num, len) {
    if (!isFinite(num)) return '-'.repeat(len);
    var neg = num < 0; num = Math.abs(num);
    var s;
    if (len === 3 && num < 0.995) s = (Math.round(num * 100) / 100).toFixed(2).substr(1);
    else if (num < Math.pow(10, len - 2) - 0.05) s = num.toFixed(1);
    else s = String(Math.round(num));
    if (neg) s = '-' + s;
    if (s.length > len) return '9'.repeat(len);
    return padL(s, len);
  }

  // Course in whole degrees, 001-360 (the KLN never shows 000).
  function crs(deg) {
    if (!isFinite(deg)) return '---';
    var d = Math.round(((deg % 360) + 360) % 360);
    if (d === 0) d = 360;
    return zero(d, 3);
  }

  // Time span as "h:mm" in a 5-character field (convtime); hours past 99 show "--:--".
  function hmm(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '--:--';
    var m = Math.round(seconds / 60);
    var h = Math.floor(m / 60); m = m % 60;
    if (h > 99) return '--:--';
    return padL((h ? h : '') + ':' + zero(m, 2), 5);  // the hour is left blank under one hour (":11")
  }

  var MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  function date(d) { return zero(d.getUTCDate(), 2) + ' ' + MONTHS[d.getUTCMonth()] + ' ' + zero(d.getUTCFullYear() % 100, 2); }
  function time(d) { return zero(d.getUTCHours(), 2) + ':' + zero(d.getUTCMinutes(), 2) + ':' + zero(d.getUTCSeconds(), 2); }

  // AIRAC cycle "YYNN" -> Date the cycle ends (the next cycle's effective date).
  function cycleExpiry(cycle) {
    var m = /^(\d\d)(\d\d)$/.exec(cycle || '');
    if (!m) return null;
    var year = 2000 + +m[1], n = +m[2];
    // Cycle 2001 began on 2 Jan 2020; cycles are 28 days long.
    var first = Date.UTC(2020, 0, 2);
    // Count cycles from 2001 to the first cycle of the given year.
    var t = first, y = 2020;
    while (y < year) {
      var c = 0;
      while (new Date(t).getUTCFullYear() === y) { t += 28 * 864e5; c++; }
      y++;
    }
    return new Date(t + n * 28 * 864e5);
  }

  // Split a facility name over two 11-character lines at word breaks (namelines).
  function nameLines(str) {
    var words = String(str || '').split(/(?=[ /-])/), l1 = '', i = 0;
    for (; i < words.length; i++) {
      var w = l1 ? words[i] : words[i].replace(/^[ ]/, '');
      if ((l1 + w).length > 11) break;
      l1 += w;
    }
    if (!l1) { l1 = String(str).substr(0, 11); return [l1, String(str).substr(11, 11)]; }
    var rest = words.slice(i).join('').replace(/^[ ]/, '');
    return [l1, rest.substr(0, 11)];
  }

  KLN.fmt = { nameLines: nameLines, pad: pad, padL: padL, zero: zero, dyn: dyn, crs: crs, hmm: hmm, date: date, time: time,
    cycleExpiry: cycleExpiry, MONTHS: MONTHS };
})();
