// Left pages TRI 0-6 (trip planning), MOD 1-2 (LEG / OBS mode) and CAL 1-7 (calculators).
// Values are changed with the left cursor: the outer knob picks a field and the inner knob
// changes it (whole values rather than digit by digit).
(function () {
  'use strict';
  var fmt = KLN.fmt, geo = KLN.geo, NavDB = KLN.NavDB, Cursor = KLN.pages.Cursor;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function num(u, key, def) { if (!u.calc) u.calc = {}; if (u.calc[key] === undefined) u.calc[key] = def; return u.calc[key]; }
  function setNum(u, key, v) { u.calc[key] = v; }
  // A choice field that steps a number in u.calc.
  function stepField(row, col, len, key, step, lo, hi, def) {
    return { kind: 'choice', row: row, col: col, len: len, inner: function (u, d) {
      setNum(u, key, Math.round(clamp(num(u, key, def) + d * step, lo, hi) * 1000) / 1000);
    } };
  }
  // An ident field storing a waypoint in u.calc[key].
  function identField(row, col, key) {
    return {
      kind: 'ident', row: row, col: col, len: 5, wtype: null,
      value: function (u) { var w = num(u, key, null); return w ? w.ident : ''; },
      commit: function (u, w) { setNum(u, key, w); },
      revert: function () {}
    };
  }
  function signed(v, n) { return (v < 0 ? '-' : '+') + fmt.zero(Math.abs(Math.round(v)), n); }
  // Temperatures as on the CAL pages: "005*C", "-05*C".
  function temp3(v) { v = Math.round(v); return v < 0 ? '-' + fmt.zero(-v, 2) : fmt.zero(v, 3); }

  // Time zones the KLN offers (hours from UTC).
  // [code, offset in hours, long name shown on SET 2 and CAL 6 ("CORD UNIV/Z", "CENTRAL STD")]
  var ZONES = [['UTC', 0, 'CORD UNIV/Z'], ['GST', -3, 'GRNLND STD'], ['GDT', -2, 'GRNLND DAY'], ['ATS', -4, 'ATLANTC STD'],
    ['ATD', -3, 'ATLANTC DAY'], ['EST', -5, 'EASTERN STD'], ['EDT', -4, 'EASTERN DAY'], ['CST', -6, 'CENTRAL STD'],
    ['CDT', -5, 'CENTRAL DAY'], ['MST', -7, 'MOUNTAN STD'], ['MDT', -6, 'MOUNTAN DAY'], ['PST', -8, 'PACIFIC STD'],
    ['PDT', -7, 'PACIFIC DAY'], ['AKS', -9, 'ALASKA STD'], ['AKD', -8, 'ALASKA DAY'], ['HAS', -10, 'HAWAII STD'],
    ['HAD', -9, 'HAWAII DAY'], ['SST', -11, 'SAMOA STD'], ['SDT', -10, 'SAMOA DAY']];
  function hhmm(minutes) {
    minutes = ((Math.round(minutes) % 1440) + 1440) % 1440;
    return fmt.zero(Math.floor(minutes / 60), 2) + ':' + fmt.zero(minutes % 60, 2);
  }

  // ----- TRI ---------------------------------------------------------------------------------
  // Fuel required = fuel flow x time + reserve.
  function fuelLines(u, P, hours) {
    var ff = num(u, 'ff', 32), res = num(u, 'res', 32);
    // Leading zeros as in the manual: "FF: 00032.0", "RES:00025.0".
    function z7(v) { var t = v.toFixed(1); while (t.length < 7) t = '0' + t; return t; }
    P.line(3, 'FF: ' + z7(ff));
    P.line(4, 'RES:' + z7(res));
    if (!isFinite(hours)) { P.line(5, 'F REQ ---.-'); return; }
    var req = ff * hours + res;
    P.line(5, 'F REQ' + fmt.padL(req >= 1000 ? Math.round(req) : req.toFixed(1), 6));
  }
  function fuelFields() {
    return [stepField(3, 4, 7, 'ff', 0.5, 0, 9999, 32), stepField(4, 4, 7, 'res', 0.5, 0, 9999, 32)];
  }
  function pposWpt(u) { return u.nav.gpsValid ? { ident: 'P.POS', lat: u.nav.lat, lon: u.nav.lon } : null; }
  // Distance along FPL n (from the present position for FPL 0 when it is active).
  function planDist(u, n) {
    var p = u.fpl.plans[n], d = 0, i0 = 1;
    if (n === 0 && u.nav.valid && u.nav.act >= 1) { d = u.nav.dist; i0 = u.nav.act + 1; }
    for (var i = i0; i < p.length; i++) d += geo.distance(p[i - 1].lat, p[i - 1].lon, p[i].lat, p[i].lon);
    return p.length >= 2 ? d : NaN;
  }

  // Two-waypoint trip pages: from/to, distance and course, speed and time, fuel.
  function tripPair(fromKey, spdKey) {
    return {
      render: function (u, P) {
        var a = fromKey ? num(u, fromKey, null) : pposWpt(u), b = num(u, spdKey + 'to', null);
        P.line(0, (fromKey ? fmt.pad(a ? a.ident : '', 5) : 'P.POS') + '-' + fmt.pad(b ? b.ident : '', 5));
        var spd = num(u, spdKey, 175), hours = NaN;
        if (a && b) {
          var d = geo.distance(a.lat, a.lon, b.lat, b.lon);
          P.line(1, fmt.padL(Math.round(d), 4) + 'nm ' + fmt.crs(u.nav.mag(geo.course(a.lat, a.lon, b.lat, b.lon))) + '*');
          hours = spd > 0 ? d / spd : NaN;
        } else P.line(1, '----nm ---*');
        P.line(2, fmt.zero(spd, 3) + 'kt ' + fmt.hmm(hours * 3600));
        fuelLines(u, P, hours);
      },
      fields: function () {
        var f = [];
        if (fromKey) f.push(identField(0, 0, fromKey));
        f.push(identField(0, 6, spdKey + 'to'), stepField(2, 0, 3, spdKey, 5, 0, 999, 175));
        return f.concat(fuelFields());
      }
    };
  }
  function tripEsa(fromKey, spdKey) {
    return {
      render: function (u, P) {
        var a = fromKey ? num(u, fromKey, null) : pposWpt(u), b = num(u, spdKey + 'to', null);
        P.line(0, (fromKey ? fmt.pad(a ? a.ident : '', 5) : 'P.POS') + '-' + fmt.pad(b ? b.ident : '', 5));
        var esa = a && b ? KLN.msa.along(a.lat, a.lon, b.lat, b.lon) : null;
        P.line(1, 'ESA ' + (esa ? fmt.padL(esa, 5) : '-----') + 'ft');
      }
    };
  }

  var tri = {
    0: {
      render: function (u, P) {
        P.line(0, ' TRIP PLAN'); P.line(1, ' ESTIMATES');
        P.line(3, 'TAS:  ' + fmt.zero(num(u, 'tas', 150), 3) + 'kt');
        P.line(4, 'WIND: ' + fmt.zero(num(u, 'wdir', 210), 3) + '*');
        P.line(5, '      ' + fmt.zero(num(u, 'wspd', 18), 3) + 'kt');
      },
      fields: function () {
        return [stepField(3, 6, 3, 'tas', 5, 0, 999, 150),
          { kind: 'choice', row: 4, col: 6, len: 3, inner: function (u, d) { setNum(u, 'wdir', ((num(u, 'wdir', 210) + d * 10 - 1) % 360 + 360) % 360 + 1); } },
          stepField(5, 6, 3, 'wspd', 1, 0, 999, 18)];
      }
    },
    1: tripPair(null, 't1spd'),
    2: tripEsa(null, 't1spd'),
    3: tripPair('t3from', 't3spd'),
    4: tripEsa('t3from', 't3spd'),
    5: {
      render: function (u, P) {
        var n = num(u, 't5num', 0), d = planDist(u, n), spd = num(u, 't5spd', 175);
        P.line(0, 'FP' + fmt.padL(n, 2) + ' ' + (isFinite(d) ? fmt.padL(Math.round(d), 4) : '----') + 'nm');
        var p = u.fpl.plans[n];
        P.line(1, p.length >= 2 ? fmt.pad(p[0].ident, 5) + '-' + p[p.length - 1].ident : '     -     ');
        var hours = isFinite(d) && spd > 0 ? d / spd : NaN;
        P.line(2, fmt.zero(spd, 3) + 'kt ' + fmt.hmm(hours * 3600));
        fuelLines(u, P, hours);
      },
      fields: function () { return [stepField(0, 2, 2, 't5num', 1, 0, 25, 0), stepField(2, 0, 3, 't5spd', 5, 0, 999, 175)].concat(fuelFields()); }
    },
    6: {
      render: function (u, P) {
        var n = num(u, 't5num', 0), p = u.fpl.plans[n], esa = 0;
        P.line(0, 'FP' + fmt.padL(n, 2));
        for (var i = 1; i < p.length; i++) esa = Math.max(esa, KLN.msa.along(p[i - 1].lat, p[i - 1].lon, p[i].lat, p[i].lon) || 0);
        P.line(1, 'ESA ' + (p.length >= 2 && esa ? fmt.padL(esa, 5) : '-----') + 'ft');
      },
      fields: function () { return [stepField(0, 2, 2, 't5num', 1, 0, 25, 0)]; }
    }
  };

  // ----- MOD ---------------------------------------------------------------------------------
  // MOD 1 (LEG) and MOD 2 (OBS). The page of the mode in use reads ACTIVE MODE; on the other one
  // ENT makes it active. The CDI scale can be changed, but never to one less sensitive than the
  // approach mode in use calls for.
  var SCALES = [0.3, 1, 5];
  function modPage(obs) {
    return {
      render: function (u, P) {
        var n = u.nav, active = n.obs === obs, m = n.apr === 'ARM' ? 'arm' : n.apr === 'ACTV' ? 'apr' : 'enr';
        if (active) P.line(0, 'ACTIVE MODE');
        else { P.line(0, 'PRESS ENT'); P.line(1, 'TO ACTIVATE'); }
        // MOD 2 reads "OBS:023*" when OBS is in use and "OBS:---*" when it is not.
        if (obs) P.line(3, 'OBS:' + (n.obs ? fmt.crs(n.obsCrs) : '---') + '*');
        else P.line(3, m + '-leg');
        P.line(5, 'CDI:±' + Math.min(u.settings.cdiScale, n.scaleLimit || 5).toFixed(2) + 'NM');
      },
      fields: function (u) {
        var f = [];
        if (obs && u.nav.obs) f.push({ kind: 'choice', row: 3, col: 4, len: 3, inner: function (u2, d) {
          u2.nav.obsCrs = ((u2.nav.obsCrs - 1 + d) % 360 + 360) % 360 + 1; u2.nav.update(0);
        } });
        f.push({ kind: 'choice', row: 5, col: 4, len: 7, inner: function (u2, d) {
          var i = SCALES.indexOf(u2.settings.cdiScale), v = SCALES[clamp((i < 0 ? 2 : i) + d, 0, 2)];
          u2.settings.cdiScale = Math.min(v, u2.nav.scaleLimit || 5); u2.saveSettings();
        } });
        return f;
      },
      ent: function (u) {
        if (u.nav.obs === obs) return false;
        // OBS needs an active waypoint; with an HSI set by hand its course is taken over.
        if (!u.nav.setObs(obs, obs && !u.settings.hsiSlew ? u.hsiCrs : 0)) u.flashMessage('NO ACTV WPT');
        return true;
      }
    };
  }
  var mod = { 1: modPage(false), 2: modPage(true) };

  // ----- CAL ---------------------------------------------------------------------------------
  function isaTemp(pa) { return 15 - 1.98 * pa / 1000; }
  function pressAlt(ind, baro) { return ind + (29.92 - baro) * 1000; }
  function densAlt(pa, t) { return pa + 120 * (t - isaTemp(pa)); }
  function tas(cas, pa, t) {
    var pr = Math.pow(1 - 6.8756e-6 * pa, 5.2559), tr = (t + 273.15) / 288.15;
    return cas / Math.sqrt(pr / tr);
  }
  function baroText(u, b) { return u.settings.baroUnits === 'MB' ? fmt.padL(Math.round(b * 33.8639), 4) + 'MB' : b.toFixed(2) + '"'; }

  // Sunrise / sunset (UTC minutes) for a date and place; null when the sun does not rise / set.
  function sunTime(date, lat, lon, rising) {
    var start = Date.UTC(date.getUTCFullYear(), 0, 0), N = Math.floor((date.getTime() - start) / 864e5);
    var lh = lon / 15, t = N + ((rising ? 6 : 18) - lh) / 24, D = Math.PI / 180;
    var M = 0.9856 * t - 3.289;
    var L = geo.norm360(M + 1.916 * Math.sin(M * D) + 0.020 * Math.sin(2 * M * D) + 282.634);
    var RA = geo.norm360(Math.atan(0.91764 * Math.tan(L * D)) / D);
    RA = (RA + Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90) / 15;
    var sinDec = 0.39782 * Math.sin(L * D), cosDec = Math.cos(Math.asin(sinDec));
    var cosH = (Math.cos(90.833 * D) - sinDec * Math.sin(lat * D)) / (cosDec * Math.cos(lat * D));
    if (cosH > 1 || cosH < -1) return null;
    var H = (rising ? 360 - Math.acos(cosH) / D : Math.acos(cosH) / D) / 15;
    var T = H + RA - 0.06571 * t - 6.622;
    return (((T - lh) % 24) + 24) % 24 * 60;
  }

  var cal = {
    1: {
      render: function (u, P) {
        var ind = num(u, 'c1ind', Math.round((u.nav.alt || 0) / 10) * 10), baro = num(u, 'c1baro', u.alt.baro), t = num(u, 'c1temp', 15);
        var pa = pressAlt(ind, baro);
        P.line(0, '  ALTITUDE');
        P.line(1, 'IND:' + fmt.zero(ind, 5) + 'ft');
        P.line(2, 'BARO:' + baroText(u, baro));
        P.line(3, 'PRS ' + fmt.padL(Math.round(pa / 100) * 100, 5) + 'ft');
        P.line(4, 'TEMP: ' + temp3(t) + '*C');
        P.line(5, 'DEN ' + fmt.padL(Math.round(densAlt(pa, t) / 100) * 100, 5) + 'ft');
      },
      fields: function () {
        return [stepField(1, 4, 5, 'c1ind', 100, -1000, 65000, 0), stepField(2, 5, 5, 'c1baro', 0.01, 28, 31, 29.92), stepField(4, 6, 3, 'c1temp', 1, -60, 60, 15)];
      }
    },
    2: {
      render: function (u, P) {
        // "TAS / CAS: 138KT / ALT: 08500ft / BARO:30.04" / TEMP: 002*C / TAS 158KT"
        var cas = num(u, 'c2cas', 140), alt = num(u, 'c2pa', 8500), baro = num(u, 'c2baro', u.alt.baro), t = num(u, 'c2temp', 5);
        P.line(0, '    TAS');
        P.line(1, 'CAS:  ' + fmt.zero(cas, 3) + 'kt');
        P.line(2, 'ALT:' + fmt.zero(alt, 5) + 'ft');
        P.line(3, 'BARO:' + baroText(u, baro));
        P.line(4, 'TEMP: ' + temp3(t) + '*C');
        P.line(5, 'TAS   ' + fmt.padL(Math.round(tas(cas, pressAlt(alt, baro), t)), 3) + 'kt');
      },
      fields: function () {
        return [stepField(1, 6, 3, 'c2cas', 1, 0, 999, 140), stepField(2, 4, 5, 'c2pa', 100, -1000, 65000, 8500),
          stepField(3, 5, 5, 'c2baro', 0.01, 28, 31, 29.92), stepField(4, 6, 3, 'c2temp', 1, -60, 60, 5)];
      }
    },
    3: {
      // Wind from heading + TAS (entered) and the GPS track + ground speed.
      render: function (u, P) {
        var n = u.nav, hdg = num(u, 'c3hdg', Math.round(geo.toMag(u.sim.hdg, n.magvar()))), ts = num(u, 'c3tas', u.sim.speed);
        P.line(0, '   WIND');
        // "WIND / TAS 164KT / HDG 000* / HDWND 12KT / WIND 340*t / 16KT" (direction true).
        P.line(1, 'TAS:  ' + fmt.zero(ts, 3) + 'kt');
        P.line(2, 'HDG:   ' + fmt.zero(hdg, 3) + '*');
        if (!n.gpsValid || !(n.gs > 30)) { P.line(3, 'HDWND ---kt'); P.line(4, 'WIND  ---*t'); P.line(5, '      ---kt'); return; }
        var D = Math.PI / 180, trk = n.mag(n.trk);
        var ax = ts * Math.sin(hdg * D) - n.gs * Math.sin(trk * D), ay = ts * Math.cos(hdg * D) - n.gs * Math.cos(trk * D);
        var ws = Math.sqrt(ax * ax + ay * ay), wd = geo.norm360(Math.atan2(ax, ay) / D);
        var head = ws * Math.cos((wd - hdg) * D);
        P.line(3, (head >= 0 ? 'HDWND ' : 'TLWND ') + fmt.padL(Math.round(Math.abs(head)), 3) + 'kt');
        P.line(4, 'WIND  ' + (ws < 1 ? '---' : fmt.crs(geo.toTrue(wd, n.magvar()))) + '*t');
        P.line(5, '      ' + fmt.zero(Math.round(ws), 3) + 'kt');
      },
      fields: function () {
        return [stepField(1, 6, 3, 'c3tas', 1, 0, 999, 140),
          { kind: 'choice', row: 2, col: 7, len: 3, inner: function (u, d) { setNum(u, 'c3hdg', ((num(u, 'c3hdg', 360) + d - 1) % 360 + 360) % 360 + 1); } }];
      }
    },
    4: {
      // Descent angle for a ground speed and vertical speed.
      render: function (u, P) {
        var gs = num(u, 'c4gs', u.nav.gs > 30 ? Math.round(u.nav.gs) : 120), vs = num(u, 'c4vs', -500);
        P.line(0, ' VNV ANGLE');
        // "VNV ANGLE / GS: 175KT / FPM:-0800 / ANGLE:-2.6*"
        P.line(2, 'GS:   ' + fmt.zero(gs, 3) + 'kt');
        P.line(3, 'FPM:' + (vs < 0 ? '-' : ' ') + fmt.zero(Math.abs(Math.round(vs)), 4));
        var ang = gs > 0 ? Math.atan(-vs / (gs * 101.27)) * 180 / Math.PI : 0;
        P.line(4, 'ANGLE:' + (ang > 0.05 ? '-' : ' ') + Math.abs(ang).toFixed(1) + '*');
      },
      fields: function () { return [stepField(2, 6, 3, 'c4gs', 5, 0, 999, 120), stepField(3, 4, 5, 'c4vs', 50, -6000, 6000, -500)]; }
    },
    5: {
      render: function (u, P) {
        var c = num(u, 'c5c', 15), kt = num(u, 'c5kt', 100);
        P.line(0, 'TEMP/SPEED');
        P.line(1, '     ' + signed(c, 3) + '*C');
        P.line(2, '     ' + signed(c * 9 / 5 + 32, 3) + '*F');
        P.line(4, '    ' + fmt.zero(kt, 3) + 'kt');
        P.line(5, '    ' + fmt.padL(Math.round(kt * 1.15078), 3) + 'mph');
      },
      fields: function () { return [stepField(1, 5, 4, 'c5c', 1, -99, 99, 15), stepField(4, 4, 3, 'c5kt', 1, 0, 999, 100)]; }
    },
    6: {
      render: function (u, P) {
        var t = num(u, 'c6t', null);
        if (t === null) { var now = new Date(); t = now.getUTCHours() * 60 + now.getUTCMinutes(); setNum(u, 'c6t', t); }
        var z1 = ZONES[num(u, 'c6z1', 0)], z2 = ZONES[num(u, 'c6z2', 5)];
        P.line(0, ' TIME CONV');
        P.line(1, '  ' + hhmm(t) + ' ' + z1[0]);
        P.line(2, z1[2]);
        P.line(4, '  ' + hhmm(t - z1[1] * 60 + z2[1] * 60) + ' ' + z2[0]);
        P.line(5, z2[2]);
      },
      fields: function () {
        function zone(key, row) { return { kind: 'choice', row: row, col: 8, len: 3, inner: function (u, d) { setNum(u, key, (num(u, key, 0) + d + ZONES.length) % ZONES.length); } }; }
        return [{ kind: 'choice', row: 1, col: 2, len: 5, inner: function (u, d) { setNum(u, 'c6t', ((num(u, 'c6t', 0) + d * 15) % 1440 + 1440) % 1440); } },
          zone('c6z1', 1), zone('c6z2', 4)];
      }
    },
    7: {
      render: function (u, P) {
        var w = num(u, 'c7w', null) || (u.nav.to || null);
        var day = num(u, 'c7day', 0), z = ZONES[u.settings.zone || 0];
        var d = new Date(Date.now() + day * 864e5);
        P.line(0, 'SUNRISE/SET');
        P.line(1, 'WPT: ' + (w ? fmt.pad(w.ident, 5) : '-----'));
        P.line(2, '  ' + fmt.date(d));
        P.line(3, '        ' + z[0]);
        if (!w) { P.line(4, 'RISE  --:--'); P.line(5, 'SET   --:--'); return; }
        var r = sunTime(d, w.lat, w.lon, true), s = sunTime(d, w.lat, w.lon, false);
        P.line(4, 'RISE  ' + (r === null ? '--:--' : hhmm(r + z[1] * 60)));
        P.line(5, 'SET   ' + (s === null ? '--:--' : hhmm(s + z[1] * 60)));
      },
      fields: function () {
        return [identField(1, 5, 'c7w'), stepField(2, 2, 9, 'c7day', 1, -365, 365, 0),
          { kind: 'choice', row: 3, col: 8, len: 3, inner: function (u, d) { u.settings.zone = ((u.settings.zone || 0) + d + ZONES.length) % ZONES.length; u.saveSettings(); } }];
      }
    }
  };

  function group(pages) {
    return {
      render: function (u, P, sub, side) { pages[sub].render(u, P, sub, side); },
      fields: function (u, sub, side) { var p = pages[sub]; return p.fields ? p.fields(u, sub, side) : []; },
      ent: function (u, sub, side) { var p = pages[sub]; return p.ent ? p.ent(u, sub, side) : false; }
    };
  }
  KLN.pages.add('L', 'TRI', group(tri));
  KLN.pages.add('L', 'MOD', group(mod));
  KLN.pages.add('L', 'CAL', group(cal));
  KLN.pages.calc = { pressAlt: pressAlt, densAlt: densAlt, tas: tas, sunTime: sunTime, ZONES: ZONES, hhmm: hhmm, isaTemp: isaTemp };
})();
