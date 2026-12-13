// Left pages STA 1-5 (status), SET 0-9 (setup) and OTH 1-10 (other), and right pages CTR 1-2,
// REF and D/T 1-4.
(function () {
  'use strict';
  var fmt = KLN.fmt, geo = KLN.geo, NavDB = KLN.NavDB, Cursor = KLN.pages.Cursor, calc = KLN.pages.calc;
  var Screen = KLN.Screen, FL = Screen.FLASH;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function setting(key, values) {
    return function (u, d) {
      var i = values.indexOf(u.settings[key]);
      u.settings[key] = values[clamp((i < 0 ? 0 : i) + d, 0, values.length - 1)];
      u.saveSettings();
    };
  }
  function toggle(key) { return function (u) { u.settings[key] = !u.settings[key]; u.saveSettings(); }; }
  function center(t) { return fmt.pad(' '.repeat(Math.max(0, Math.floor((11 - t.length) / 2))) + t, 11); }
  // Pages whose data (flight service and center frequencies, center boundaries) is not in the
  // free data the trainer's database is built from.
  function noData(P, what) { P.line(0, what); P.line(2, ' DATA NOT'); P.line(3, ' AVAILABLE'); }
  // The fuel reserve is shared with the TRI pages (u.calc.res).
  function reserve(u) { return u.calc && isFinite(u.calc.res) ? u.calc.res : 32; }
  function resField(row) {
    return { kind: 'choice', row: row, col: 4, len: 5, inner: function (u, d) {
      if (!u.calc) u.calc = {};
      u.calc.res = clamp(Math.round(reserve(u)) + d, 0, 99999);
    } };
  }
  function suaBuffer(u) { return isFinite(u.settings.suaBuffer) ? u.settings.suaBuffer : 500; }
  function zone(u) { return calc.ZONES[u.settings.zone || 0]; }
  function nowMin(u) { var d = new Date(); return d.getUTCHours() * 60 + d.getUTCMinutes() + zone(u)[1] * 60; }

  // ----- STA ---------------------------------------------------------------------------------
  // Simulated satellites: pseudo-random but steady positions that drift slowly.
  function sats(u) {
    var t = (Date.now() / 1000 / 600) % 1, out = [];
    var ids = [2, 5, 7, 9, 13, 17, 20, 24];
    ids.forEach(function (sv, k) {
      var ele = Math.round(15 + 70 * Math.abs(Math.sin(k * 1.7 + t * 6.28)));
      out.push({ sv: sv, snr: Math.round(36 + ele / 6), ele: ele });
    });
    return out;
  }
  var sta = {
    1: {
      render: function (u, P) {
        var n = u.nav, part = u.left.part || 0;
        var state = n.gpsValid ? 'NAV' : (u.gpsTimer < 3 ? 'INIT' : 'ACQ');
        P.line(0, 'STATE' + fmt.padL(state, 6));
        P.line(1, ' SV SNR ELE');
        if (!n.gpsValid) return;
        var s = sats(u);
        for (var k = 0; k < 4; k++) {
          var x = s[part * 4 + k];
          if (x) P.line(2 + k, ' ' + fmt.padL(x.sv, 2) + '  ' + x.snr + '  ' + fmt.padL(x.ele, 2));
        }
      },
      parts: function (u) { return u.nav.gpsValid ? 2 : 1; }
    },
    2: {
      render: function (u, P) {
        P.line(0, 'ESTIMATED'); P.line(1, 'POSN ERROR');
        P.line(2, '     ' + (u.nav.gpsValid ? (u.nav.apr === 'ACTV' ? '0.02' : '0.05') : '-.--') + 'nm');
      }
    },
    3: { render: function (u, P) { P.lines(['HOST SW  20', 'RCVR SW  20', 'OBS CAL  86']); } },
    4: {
      render: function (u, P) {
        var h = u.stats.hours;
        P.line(0, 'TOTAL TIME');
        P.line(1, fmt.padL(Math.floor(h) + ' HR', 9));
        P.line(2, 'PWR CYCLES');
        P.line(3, fmt.padL(u.stats.cycles, 6));
      }
    },
    5: {
      // RAIM prediction for the destination and an arrival time: enter the waypoint (ENT twice),
      // adjust the ETA, press ENT. The result is a bar for every 5 minutes from 15 minutes
      // before to 15 minutes after the ETA; a bar above the line means RAIM will be available.
      // The trainer's satellites never fail, so every bar is above the line.
      render: function (u, P) {
        var r = raim(u), w = raimDest(u, r);
        P.line(0, 'RAIM STATUS');
        P.line(1, 'DEST: ' + (w ? fmt.pad(w.ident, 5) : '-----'));
        var eta = raimEta(u, r, w);
        P.line(2, 'ETA:  ' + (isFinite(eta) ? calc.hhmm(eta) : '--:--'));
        P.line(3, '        ' + zone(u)[0]);
        if (r.until > (u.clock || 0)) { P.line(4, ' COMPUTING'); return; }
        if (!r.done) return;
        var s = u.screen, x0 = P.c0 * 6 + 5;
        for (var b = 0; b < 7; b++) for (var x = 0; x < 5; x++) for (var y = 0; y < 5; y++) s.plot(x0 + b * 8 + x, 37 + y);
        s.line(x0 - 2, 43, x0 + 54, 43);
        P.line(5, '-15  0  +15');
      },
      fields: function (u) {
        var r = raim(u);
        return [{ kind: 'ident', row: 1, col: 6, len: 5, wtype: null,
          value: function () { var w = raimDest(u, r); return w ? w.ident : ''; },
          commit: function (u2, w) { r.w = w; r.eta = null; r.done = false; u2.left.fi = 1; } },
          { kind: 'choice', row: 2, col: 6, len: 5,
            inner: function (u2, d) { var e = raimEta(u2, r, raimDest(u2, r)); r.eta = ((isFinite(e) ? e : nowMin(u2)) + d * 5 + 1440) % 1440; r.done = false; },
            ent: function (u2) { if (!raimDest(u2, r)) return; r.until = (u2.clock || 0) + 3; r.done = true; } }];
      }
    }
  };
  function raim(u) { return u.raim || (u.raim = { w: null, eta: null, until: 0, done: false }); }
  function raimDest(u, r) { var p = u.fpl.plans[0]; return r.w || p[u.fpl.destIndex(0)] || null; }
  function raimEta(u, r, w) {
    if (r.eta !== null && r.eta !== undefined) return r.eta;
    if (w && u.nav.gpsValid && u.nav.gs > 30) return nowMin(u) + geo.distance(u.nav.lat, u.nav.lon, w.lat, w.lon) / u.nav.gs * 60;
    return NaN;
  }

  // ----- SET ---------------------------------------------------------------------------------
  var set = {
    0: {
      render: function (u, P) {
        var exp = fmt.cycleExpiry((u.db.meta || {}).cycle);
        P.lines([' UPDATE DB', ' ON GROUND', '   ONLY', '', exp && exp.getTime() < Date.now() ? 'DB EXPIRED' : 'DB EXPIRES', exp ? '  ' + fmt.date(exp) : '  -- --- --']);
      }
    },
    1: {
      // Initialization: where the unit is told it is, and the speed and heading it then moves
      // with when used away from the aircraft. In the trainer this sets the practice aircraft:
      // enter a waypoint (ENT twice) to move there, or change the speed and heading.
      render: function (u, P) {
        var w = u.initWpt || null, sim = u.sim, side = arguments[3];
        P.line(0, 'INIT POSN');
        P.line(1, 'WPT: ' + (w ? fmt.pad(w.ident, 5) : '     '));
        if (isFinite(sim.lat)) { P.line(2, geo.fmtLat(sim.lat)); P.line(3, geo.fmtLon(sim.lon)); }
        P.line(4, fmt.padL(Math.round(sim.speed), 3) + 'kt ' + fmt.crs(geo.toMag(sim.hdgSel, u.nav.magvar())) + '*');
        if (side && side.cursor) P.line(5, ' CONFIRM?');
      },
      fields: function (u) {
        return [{ kind: 'ident', row: 1, col: 5, len: 5, wtype: null,
          value: function () { return u.initWpt ? u.initWpt.ident : ''; },
          commit: function (u2, w) {
            u2.initWpt = w;
            u2.sim.setPosition(w.lat, w.lon); u2.nearCache = {};
          } },
          { kind: 'choice', row: 4, col: 0, len: 3, inner: function (u2, d) { u2.sim.speed = clamp(u2.sim.speed + d * 10, 0, 990); u2.sim.save(); } },
          { kind: 'choice', row: 4, col: 6, len: 3, inner: function (u2, d) {
            var m = geo.norm360(Math.round(geo.toMag(u2.sim.hdgSel, u2.nav.magvar())) + d * 5);
            u2.sim.hdgSel = geo.toTrue(m, u2.nav.magvar());
            if (!u2.sim.running) u2.sim.hdg = u2.sim.hdgSel;
            u2.sim.mode = 'HDG';
          } }];
      }
    },
    2: {
      fields: function () {
        return [{ kind: 'choice', row: 3, col: 0, len: 11, inner: function (u, d) {
          u.settings.zone = ((u.settings.zone || 0) + d + calc.ZONES.length) % calc.ZONES.length; u.saveSettings();
        } }];
      }
    },
    3: {
      render: function (u, P) {
        P.lines(['NEAREST APT', ' CRITERIA', 'MIN LENGTH:', '    ' + fmt.padL(u.settings.nearLen, 5) + "'", 'SURFACE:',
          u.settings.nearSfc === 'HS' ? '    HRD SFT' : '   HRD']);
      },
      fields: function () {
        return [{ kind: 'choice', row: 3, col: 4, len: 5, inner: function (u, d) { u.settings.nearLen = clamp(u.settings.nearLen + d * 100, 1000, 5000); u.saveSettings(); } },
          { kind: 'choice', row: 5, col: 3, len: 8, inner: setting('nearSfc', ['HS', 'H']) }];
      }
    },
    4: {
      render: function (u, P) {
        P.lines(['  FLIGHT', '  TIMER', ' OPERATION', '', 'RUN WHEN', u.settings.timerMode === 'PWR' ? 'POWER IS ON' : 'GS > 30kt']);
      },
      fields: function () { return [{ kind: 'choice', row: 5, col: 0, len: 11, inner: setting('timerMode', ['GS', 'PWR']) }]; }
    },
    5: {
      render: function (u, P) {
        var s = u.settings;
        P.lines([' HT ABOVE', ' APT ALERT', s.htAlert ? '    ON' : '    OFF']);
        if (s.htAlert) { P.line(4, ' APT ELEV'); P.line(5, '  +' + fmt.padL(s.htAbove, 4) + 'ft'); }
      },
      fields: function (u) {
        var f = [{ kind: 'choice', row: 2, col: 4, len: 3, inner: toggle('htAlert') }];
        if (u.settings.htAlert) f.push({ kind: 'choice', row: 5, col: 3, len: 4, inner: function (u2, d) { u2.settings.htAbove = clamp(u2.settings.htAbove + d * 100, 800, 2000); u2.saveSettings(); } });
        return f;
      }
    },
    6: {
      render: function (u, P) { P.lines(['   TURN', 'ANTICIPATE', '', u.settings.turnAnt ? '  ENABLE' : ' DISABLE']); },
      fields: function () { return [{ kind: 'choice', row: 3, col: 1, len: 7, inner: toggle('turnAnt') }]; }
    },
    7: {
      render: function (u, P) {
        var mb = u.settings.baroUnits === 'MB';
        P.lines([' BARO SET', '  UNITS', '', mb ? '    MB' : '    "', '', mb ? ' MILLIBARS' : '  INCHES']);
      },
      fields: function () { return [{ kind: 'choice', row: 3, col: 4, len: 2, inner: setting('baroUnits', ['IN', 'MB']) }]; }
    },
    8: {
      render: function (u, P) {
        P.lines([' AIRSPACE', '  ALERT', u.settings.suaAlert ? '  ENABLE' : ' DISABLE']);
        // Enabled, the vertical buffer is shown and can be set: "VERT BUFFER / ±00500FT".
        if (u.settings.suaAlert) { P.line(4, 'VERT BUFFER'); P.line(5, ' ±' + fmt.zero(suaBuffer(u), 5) + 'ft'); }
      },
      fields: function (u) {
        var f = [{ kind: 'choice', row: 2, col: 1, len: 7, inner: toggle('suaAlert') }];
        if (u.settings.suaAlert) f.push({ kind: 'choice', row: 5, col: 2, len: 5, inner: function (u2, d) {
          u2.settings.suaBuffer = clamp(suaBuffer(u2) + d * 100, 0, 9900); u2.saveSettings();
        } });
        return f;
      }
    },
    9: {
      render: function (u, P) { P.lines(['ALTITUDE', '  ALERT', ' VOLUME: ' + fmt.zero(u.settings.volume, 2)]); },
      fields: function () {
        return [{ kind: 'choice', row: 2, col: 9, len: 2, inner: function (u, d) {
          u.settings.volume = clamp(u.settings.volume + d, 0, 99); u.saveSettings();
        } }];
      }
    }
  };
  // SET 2 time line, written plainly.
  set[2].render = function (u, P) {
    var d = new Date(Date.now() + zone(u)[1] * 3600e3);
    // "DATE/TIME / 30 MAY 92 / 14:59:28UTC / CORD UNIV/Z". The MAG V line only appears outside
    // the database coverage area, which a US-only database never leaves.
    P.line(0, ' DATE/TIME');
    P.line(1, '  ' + fmt.date(d));
    P.line(2, fmt.zero(d.getUTCHours(), 2) + ':' + fmt.zero(d.getUTCMinutes(), 2) + ':' + fmt.zero(d.getUTCSeconds(), 2) + zone(u)[0]);
    P.line(3, zone(u)[2]);
  };

  // ----- OTH ---------------------------------------------------------------------------------
  // A list page (user waypoints, airports with remarks). With the cursor off the inner knob
  // scrolls. With the left cursor on, the outer knob moves down the list, CLR asks to delete the
  // entry under the cursor ("DEL xxxxx ?") and ENT then deletes it.
  // items(u) -> [{ id, text, ref }]; del(u, item) does the deleting.
  function listPage(title, items, del) {
    function top(u, n, focus) {
      var t = u.othTop || 0;
      if (focus !== null && focus !== undefined) { if (focus < t) t = focus; if (focus > t + 4) t = focus - 4; }
      return (u.othTop = clamp(t, 0, Math.max(0, n - 5)));
    }
    return {
      render: function (u, P, sub, side) {
        var list = items(u), t = top(u, list.length, side.cursor ? side.fi : null);
        P.line(0, title);
        if (!list.length) { P.line(2, '   NONE'); return; }
        for (var k = 0; k < 5; k++) {
          var it = list[t + k];
          if (!it) break;
          P.line(1 + k, side.cursor && u.othDel === it.id ? 'DEL ' + fmt.pad(it.id, 5) + '?' : it.text);
        }
      },
      fields: function (u, sub, side) {
        var list = items(u), t = top(u, list.length, side.cursor ? side.fi : null);
        return list.map(function (it, i) {
          var row = i - t, pending = u.othDel === it.id;
          return { kind: pending ? 'action' : 'choice', row: row >= 0 && row < 5 ? 1 + row : -1, col: 0, len: pending ? 10 : 5,
            clr: function (u2) { u2.othDel = pending ? null : it.id; },
            ent: pending ? function (u2) { u2.othDel = null; del(u2, it); } : null };
        });
      },
      inner: function (u, dir) {
        var n = items(u).length;
        if (n <= 5) return false;
        u.othTop = clamp((u.othTop || 0) + dir, 0, n - 5);
        return true;
      },
      onCursor: function (u, sub, side) { side.fi = 0; u.othDel = null; }
    };
  }
  var LETTER = ['A', 'V', 'N', 'I', 'S'];
  function fuelUnits(u) { return 'GAL'; }
  var oth = {
    1: { render: function (u, P) { noData(P, 'NEAREST FSS'); } },
    2: { render: function (u, P) { noData(P, 'NEAREST CTR'); } },
    // User waypoints by kind: airports, VORs, NDBs, intersections, supplementals. One that is
    // the active waypoint or is in a flight plan cannot be deleted.
    3: listPage(' USER WPTS', function (u) {
      return u.db.userWaypoints().slice().sort(function (a, b) { return a.type - b.type || (a.ident < b.ident ? -1 : 1); })
        .map(function (w) { return { id: w.ident, text: fmt.pad(w.ident, 6) + LETTER[w.type], ref: w }; });
    }, function (u, it) {
      var w = it.ref;
      if (u.nav.isActive(w)) { u.flashMessage('ACTIVE WPT'); return; }
      if (u.fpl.usedIn(w).length) { u.flashMessage('USED IN FPL'); return; }
      u.db.removeUser(w); u.saveUser();
    }),
    4: listPage('APTS W/RMKS', function (u) {
      return Object.keys(u.remarks || {}).filter(function (k) { return (u.remarks[k] || []).some(Boolean); }).sort()
        .map(function (k) { return { id: k, text: k }; });
    }, function (u, it) { delete u.remarks[it.id]; KLN.storage.set('remarks', u.remarks); }),
    5: {
      // Fuel required to the destination, fuel left on board on arrival, extra over reserve.
      render: function (u, P) {
        var r = u.fpl.plans[0], w = r[u.fpl.destIndex(0)] || u.nav.to, n = u.nav, s = u.sim;
        // "KLFT    GAL / FOB 126 / REQD 90 / L FOB 36 / RES: 00030 / EXTRA 6"
        P.line(0, fmt.pad((w && n.isActive(w) ? '→' : ' ') + (w ? w.ident : ''), 8) + fuelUnits(u));
        P.line(1, 'FOB' + fmt.padL(Math.round(s.fuel), 8));
        P.line(4, 'RES:' + fmt.zero(Math.round(reserve(u)), 5));
        if (!w || !n.gpsValid || !(n.gs > 30)) { P.line(2, 'REQD  -----'); P.line(3, 'L FOB -----'); P.line(5, 'EXTRA -----'); return; }
        var d = n.valid && n.act >= 1 ? routeDist(u) : geo.distance(n.lat, n.lon, w.lat, w.lon);
        var req = s.ff * d / n.gs;
        P.line(2, 'REQD' + fmt.padL(Math.round(req), 7));
        P.line(3, 'L FOB' + fmt.padL(Math.round(s.fuel - req), 6));
        P.line(5, 'EXTRA' + fmt.padL(Math.round(s.fuel - req - reserve(u)), 6));
      },
      fields: function () { return [resField(4)]; }
    },
    6: {
      render: function (u, P) {
        var s = u.sim, n = u.nav;
        // "FUEL DATA / ENDUR 3:19 / RANGE 597 / NM/GAL 6.2 / RES: 00030"; endurance after the reserve.
        P.line(0, ' FUEL DATA');
        var end = s.ff > 0 ? Math.max(0, s.fuel - reserve(u)) / s.ff : NaN;
        P.line(1, ' ENDUR' + fmt.padL(fmt.hmm(end * 3600).trim(), 5));
        P.line(2, ' RANGE ' + (n.gs > 30 && isFinite(end) ? fmt.padL(Math.round(end * n.gs), 4) : ' ---'));
        P.line(3, ' NM/GAL' + (n.gs > 30 && s.ff > 0 ? fmt.padL((n.gs / s.ff).toFixed(1), 4) : ' -.-'));
        P.line(5, 'RES:' + fmt.zero(Math.round(reserve(u)), 5));
      },
      fields: function () { return [resField(5)]; }
    },
    7: {
      render: function (u, P) {
        P.line(0, ' FUEL FLOW'); P.line(2, '     GAL/HR'); P.line(3, fmt.padL(u.sim.ff.toFixed(1), 9));
      },
      fields: function () {
        return [{ kind: 'choice', row: 3, col: 4, len: 5, inner: function (u, d) { u.sim.ff = clamp(Math.round((u.sim.ff + d * 0.5) * 10) / 10, 0, 999); } }];
      }
    },
    8: {
      render: function (u, P) {
        P.line(0, ' FUEL USED'); P.line(2, '        GAL'); P.line(3, fmt.padL(u.sim.fuelUsed.toFixed(1), 9));
        P.line(5, 'CLR = RESET');
      },
      clr: function (u, sub, side) { if (side !== u.left) return false; u.sim.fuelUsed = 0; return true; }
    },
    9: {
      render: function (u, P) {
        var pa = calc.pressAlt(u.nav.alt || 0, u.alt.baro), sat = calc.isaTemp(pa);
        // "AIR DATA / TAS 229KT / MACH .34 / HDWND 30KT / WIND 078*t / 32KT". The trainer flies
        // in still air, so the wind is calm.
        P.line(0, ' AIR DATA');
        P.line(1, 'TAS   ' + fmt.padL(Math.round(u.sim.speed), 3) + 'kt');
        P.line(2, 'MACH    ' + (u.sim.speed / (38.967 * Math.sqrt(sat + 273.15))).toFixed(2).replace(/^0/, ''));
        P.line(3, 'HDWND   0kt');
        P.line(4, 'WIND  ---*t');
        P.line(5, '      000kt');
      }
    },
    10: {
      // "AIR DATA / SAT 20*C / TAT 26*C / PRS 6500ft / DEN 9100ft"
      render: function (u, P) {
        var pa = calc.pressAlt(u.nav.alt || 0, u.alt.baro), sat = calc.isaTemp(pa);
        function t(v) { return fmt.padL((v < 0 ? '-' : '') + Math.abs(Math.round(v)), 3) + '*C'; }
        P.line(0, ' AIR DATA');
        P.line(1, 'SAT   ' + t(sat));
        P.line(2, 'TAT   ' + t(sat + Math.pow(u.sim.speed / 100, 2)));
        P.line(3, 'PRS ' + fmt.padL(Math.round(pa / 100) * 100, 5) + 'ft');
        P.line(4, 'DEN ' + fmt.padL(Math.round(calc.densAlt(pa, sat) / 100) * 100, 5) + 'ft');
      }
    }
  };
  function routeDist(u) {
    var r = u.fpl.plans[0], n = u.nav, d = n.dist, end = u.fpl.destIndex(0);
    for (var i = n.act + 1; i <= end; i++) d += geo.distance(r[i - 1].lat, r[i - 1].lon, r[i].lat, r[i].lon);
    return d;
  }

  function group(pages) {
    return {
      render: function (u, P, sub, side) { pages[sub].render(u, P, sub, side); },
      fields: function (u, sub, side) { var p = pages[sub]; return p.fields ? p.fields(u, sub, side) : []; },
      parts: function (u, sub) { var p = pages[sub]; return p && p.parts ? p.parts(u, sub) : 1; },
      inner: function (u, dir, sub, side) { var p = pages[sub]; return p.inner ? p.inner(u, dir, sub, side) : false; },
      ent: function (u, sub, side) { var p = pages[sub]; return p.ent ? p.ent(u, sub, side) : false; },
      clr: function (u, sub, side) { var p = pages[sub]; return p.clr ? p.clr(u, sub, side) : false; },
      onCursor: function (u, sub, side) { var p = pages[sub]; if (p.onCursor) p.onCursor(u, sub, side); }
    };
  }
  KLN.pages.add('L', 'STA', group(sta));
  KLN.pages.add('L', 'SET', group(set));
  KLN.pages.add('L', 'OTH', group(oth));

  // ----- right side: CTR, REF, D/T -------------------------------------------------------------
  function leftFpl(u) { return u.left.group().id === 'FPL' && !u.overlay ? u.left.sub() : -1; }
  function wantFpl(P) { P.line(1, 'DISPLAY'); P.line(2, 'DESIRED'); P.line(3, 'FPL ON'); P.line(4, 'LEFT PAGE'); }

  // CTR: center (ARTCC boundary) waypoints need boundary data the trainer does not have.
  var ctr = { render: function (u, P) { if (leftFpl(u) >= 0) noData(P, 'CTR WPTS'); else wantFpl(P); } };

  // REF: with a flight plan on the left, enter a reference waypoint; the point on the plan
  // abeam it is added to the plan as a user waypoint.
  var ref = {
    render: function (u, P) {
      var n = leftFpl(u);
      if (n < 0) { wantFpl(P); return; }
      P.line(2, 'ENTER REF');
      P.line(3, 'WPT:  ' + (u.refWpt ? fmt.pad(u.refWpt.ident, 5) : '     '));
    },
    fields: function (u) {
      var n = leftFpl(u);
      if (n < 0 || u.fpl.plans[n].length < 2) return [];
      return [{ kind: 'ident', row: 3, col: 6, len: 5, wtype: null,
        value: function () { return u.refWpt ? u.refWpt.ident : ''; },
        commit: function (u2, w, byEnt) { u2.refWpt = w; if (byEnt) ref.abeam(u2, n, w); } }];
    },
    abeam: function (u, n, w) {
      var p = u.fpl.plans[n], best = -1, bestD = Infinity, at = 0;
      for (var i = 1; i < p.length; i++) {
        var a = p[i - 1], b = p[i], len = geo.distance(a.lat, a.lon, b.lat, b.lon);
        var al = geo.alongTrack(a.lat, a.lon, b.lat, b.lon, w.lat, w.lon);
        if (al <= 0 || al >= len) continue;
        var x = Math.abs(geo.crossTrack(a.lat, a.lon, b.lat, b.lon, w.lat, w.lon));
        if (x < bestD) { bestD = x; best = i; at = al / len; }
      }
      u.refWpt = null;
      if (best < 0) { u.flashMessage('INVALID REF'); return; }
      var a2 = p[best - 1], b2 = p[best], pt = geo.intermediate(a2.lat, a2.lon, b2.lat, b2.lon, at);
      var base = w.ident.replace(/\s+$/, '').substr(0, 4), id = null;
      for (var c = 0; c < 26 && !id; c++) {
        var cand = base + String.fromCharCode(65 + c);
        if (!u.db.lookup(cand).length) id = cand;
      }
      var nw = { type: NavDB.SUP, ident: id || base + 'Z', name: '', lat: pt.lat, lon: pt.lon };
      if (!u.db.addUser(nw)) { u.flashMessage('USR DB FULL'); return; }
      u.saveUser();
      u.fpl.insert(n, best, nw);
      if (n === 0) u.nav.routeChanged();
      Cursor.off(u, u.right);
    }
  };

  // D/T: distance / time. With a flight plan on the left, one value per plan line.
  function legCum(u, n) {
    // Distance from the start (or from the aircraft for FPL 0) to each waypoint index; NaN before the active one.
    var p = u.fpl.plans[n], nav = u.nav, out = [];
    if (n === 0 && nav.valid && nav.act >= 0) {
      var d = nav.dist;
      for (var i = 0; i < p.length; i++) {
        if (i < nav.act) { out.push(NaN); continue; }
        if (i > nav.act) d += geo.distance(p[i - 1].lat, p[i - 1].lon, p[i].lat, p[i].lon);
        out.push(d);
      }
      return { d: out, live: true };
    }
    var s = 0;
    for (var k = 0; k < p.length; k++) { if (k) s += geo.distance(p[k - 1].lat, p[k - 1].lon, p[k].lat, p[k].lon); out.push(s); }
    return { d: out, live: false };
  }
  function fplColumns(u, P, n, sub) {
    var c = legCum(u, n), gs = u.nav.gs, p = u.fpl.plans[n];
    P.line(0, ['', 'DIS     ETE', 'DIS     ' + zone(u)[0], 'DIS     DTK', ''][sub]);
    var rows = KLN.pages.fpl.layoutRows ? KLN.pages.fpl.layoutRows(u, n) : [];
    rows.forEach(function (r) {
      if (r.line.kind !== 'wpt' || r.row === 0) return;
      var i = r.line.i, d = c.d[i];
      if (!isFinite(d)) { P.line(r.row, '----  --:--'); return; }
      var t = c.live && gs > 30 ? d / gs * 3600 : NaN, txt = fmt.padL(Math.round(d), 4) + '  ';
      if (sub === 1) txt += c.live ? fmt.hmm(t) : '     ';
      else if (sub === 2) txt += c.live && isFinite(t) ? calc.hhmm(nowMin(u) + t / 60) : '--:--';
      else txt = fmt.padL(Math.round(d), 4) + '   ' + (i > 0 ? fmt.crs(u.nav.mag(geo.course(p[i - 1].lat, p[i - 1].lon, p[i].lat, p[i].lon))) + '*' : '---*');
      P.line(r.row, txt);
    });
  }
  // Destination: the missed approach point of a loaded approach, else the last waypoint.
  function destIndex(u) { return Math.max(0, u.fpl.destIndex(0)); }
  var dt = {
    render: function (u, P, sub) {
      var n = leftFpl(u), nav = u.nav, r = u.fpl.plans[0];
      if (n >= 0 && sub <= 3) { fplColumns(u, P, n, sub); return; }
      if (sub === 4) {
        var di = destIndex(u), dest = r[di];
        P.line(0, (dest ? fmt.pad(dest.ident, 6) : '      ') + '  ' + zone(u)[0]);
        P.line(1, 'DEP   ' + (u.depTime !== null ? calc.hhmm(new Date(u.depTime).getUTCHours() * 60 + new Date(u.depTime).getUTCMinutes() + zone(u)[1] * 60) : '--:--'));
        P.line(2, 'TIME  ' + calc.hhmm(nowMin(u)));
        var ok = dest && nav.valid && nav.act >= 0 && nav.gs > 30, t = ok ? routeDist(u) / nav.gs * 3600 : NaN;
        P.line(3, 'ETA   ' + (ok ? calc.hhmm(nowMin(u) + t / 60) : '--:--'));
        P.line(4, 'FLT   ' + fmt.hmm(u.flightTime));
        P.line(5, 'ETE   ' + (ok ? fmt.hmm(t) : '--:--'));
        return;
      }
      if (!nav.valid) { P.line(2, ' NO ACTIVE'); P.line(3, ' WAYPOINT'); return; }
      var a = nav.to, idx = nav.act >= 0 ? nav.act + 1 : 1;
      P.line(0, (nav.wptAlert && !u.flashOn ? ' ' : '→') + fmt.padL(idx, 2) + ' ' + a.ident);
      P.line(1, 'DIS  ' + fmt.padL(Math.round(nav.dist), 4) + 'NM');
      var gsOk = nav.gs > 30;
      if (sub === 1) P.line(2, 'ETE   ' + (gsOk ? fmt.hmm(nav.ete) : '--:--'));
      else if (sub === 2) P.line(2, '   ' + (gsOk ? calc.hhmm(nowMin(u) + nav.ete / 60) : '--:--') + zone(u)[0]);
      else P.line(2, 'DTK    ' + fmt.crs(nav.mag(nav.dtkTrue)) + '*');
      // Second block: destination (D/T 1, 2) or the waypoint after the active one (D/T 3).
      var w2 = null, d2 = NaN, i2 = -1;
      if (sub === 3) { w2 = nav.next(); if (w2) { i2 = nav.act + 1; d2 = nav.dist + geo.distance(a.lat, a.lon, w2.lat, w2.lon); } }
      else if (nav.act >= 0 && destIndex(u) > nav.act) { i2 = destIndex(u); w2 = r[i2]; d2 = routeDist(u); }
      if (!w2) return;
      P.line(3, '  ' + fmt.padL(i2 + 1, 2) + ' ' + w2.ident);
      P.line(4, 'DIS  ' + fmt.padL(Math.round(d2), 4) + 'NM');
      if (sub === 1) P.line(5, 'ETE   ' + (gsOk ? fmt.hmm(d2 / nav.gs * 3600) : '--:--'));
      else if (sub === 2) P.line(5, '   ' + (gsOk ? calc.hhmm(nowMin(u) + d2 / nav.gs * 60) : '--:--') + zone(u)[0]);
      else P.line(5, 'DTK    ' + fmt.crs(nav.mag(geo.course(a.lat, a.lon, w2.lat, w2.lon))) + '*');
    }
  };

  KLN.pages.add('R', 'CTR', ctr);
  KLN.pages.add('R', 'REF', ref);
  KLN.pages.add('R', 'D/T', dt);
  KLN.pages.sta = sta; KLN.pages.set = set; KLN.pages.oth = oth;
})();
