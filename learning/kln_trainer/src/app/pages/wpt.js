// Waypoint pages on the right side: APT 1-8, VOR, NDB, INT, SUP. Each type remembers the
// waypoint last shown.
//
// With the right cursor on, the identifier is dialled character by character; the outer knob
// then moves on to the nearest-list position ("nr 1"), the name (to find a waypoint by name,
// or an airport by its city on APT 2) and any other fields of the page. An identifier that is
// not in the database offers to create a user waypoint of that type.
// Pull-scan (right inner knob pulled) steps through the database in identifier order; scanning
// back past the first identifier enters the nearest list (nr 9 .. nr 1).
(function () {
  'use strict';
  var fmt = KLN.fmt, geo = KLN.geo, NavDB = KLN.NavDB, Cursor = KLN.pages.Cursor;
  var Screen = KLN.Screen, FL = Screen.FLASH;
  var APT = NavDB.APT, VOR = NavDB.VOR, NDB = NavDB.NDB, INT = NavDB.INT, SUP = NavDB.SUP;
  var GROUP_TYPE = { APT: APT, VOR: VOR, NDB: NDB, INT: INT, SUP: SUP };
  var SURFACE = { A: 'HRD', C: 'HRD', L: 'HRD', T: 'TRF', D: 'DRT', G: 'GRV', W: 'WTR', S: 'SNW', O: '   ' };
  var REMARK_CHARS = KLN.pages.ALPHABET + '-';
  var MAX_REMARKS = 100;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  // Shared per-type state: { w: waypoint or null, nr: nearest index (0 = not nearest), create }
  function state(u, type) {
    if (!u.wp) u.wp = {};
    var st = u.wp[type];
    if (!st) {
      st = u.wp[type] = { w: null, nr: 0 };
      var n = isFinite(u.nav.lat) ? u.nearest(type)[0] : null;
      st.w = n ? n.wpt : (u.db.list(type)[0] || null);
    }
    // A user waypoint that was deleted is no longer shown.
    if (st.w && st.w.user && u.db.all.indexOf(st.w) < 0) st.w = u.db.list(type)[0] || null;
    if (st.nr && st.hold) {
      // The cursor is on "nr N": show whatever is in that place of the nearest list now.
      var hl = u.nearest(type), he = hl[Math.min(st.hold, hl.length) - 1];
      if (he) { st.w = he.wpt; st.nr = Math.min(st.hold, hl.length); }
    } else if (st.nr) {
      // Keep the same waypoint while the nearest list re-sorts; leave nearest mode if it drops out.
      var list = u.nearest(type), i = -1;
      for (var k = 0; k < list.length; k++) if (list[k].wpt === st.w) { i = k; break; }
      st.nr = i < 0 ? 0 : i + 1;
    }
    return st;
  }

  function show(u, type, w, nr) {
    var st = state(u, type);
    st.w = w; st.nr = nr || 0; st.create = null; st.hold = 0;
    if (u.right.part) u.right.part = 0;
  }

  // Row 0: active-waypoint marker, ident, and "nr N" in nearest mode.
  function header(u, P, st) {
    var w = st.w;
    P.put(0, 0, (u.nav.isActive(w) ? '→' : ' ') + (w ? w.ident : ''));
    if (st.nr) { P.put(0, 6, 'nr ' + st.nr); P.attr(0, 6, 2, FL); }
  }

  function brgDist(u, w) {
    if (!u.nav.gpsValid) return { brg: '---', dist: '----' };
    return {
      brg: fmt.crs(u.nav.mag(geo.course(u.nav.lat, u.nav.lon, w.lat, w.lon))),
      dist: fmt.dyn(geo.distance(u.nav.lat, u.nav.lon, w.lat, w.lon), 4)
    };
  }

  // Bottom two rows: lat/lon, or bearing/distance to the waypoint in nearest mode.
  function position(u, P, st, prefix4) {
    var w = st.w;
    if (st.nr) {
      var bd = brgDist(u, w);
      P.line(4, fmt.pad(prefix4 || '', 5) + bd.brg + '*to');
      P.line(5, '     ' + bd.dist + 'nm');
    } else {
      P.line(4, geo.fmtLat(w.lat));
      P.line(5, geo.fmtLon(w.lon));
    }
  }

  // ----- cursor fields ----------------------------------------------------------------------
  function restore(st) { if (st.saved) { st.w = st.saved.w; st.nr = st.saved.nr; st.saved = null; } }
  // A field that looks waypoints up as it is dialled: by identifier, or by something else
  // (find / text) such as the name. The page follows the waypoint found.
  function lookupField(type, o) {
    var f = {
      kind: 'ident', row: o.row, col: o.col, len: o.len, wtype: type, confirm: false,
      value: function (u) { var st = state(u, type); return st.w ? o.text(st.w) : ''; },
      preview: function (u, w) {
        var st = state(u, type);
        if (!st.saved) st.saved = { w: st.w, nr: st.nr };
        show(u, type, w, 0);
      },
      commit: function (u, w) { var st = state(u, type); st.saved = null; show(u, type, w, 0); },
      revert: function (u) { restore(state(u, type)); },
      noMatch: function (u, text, how) {
        restore(state(u, type));
        // An identifier that is not in the database: offer to create it (ENT, or the cursor
        // moved on with the outer knob; not when the cursor was simply switched off).
        if (o.create && text && how) startCreate(u, type, text);
      }
    };
    if (o.find) { f.find = o.find; f.text = o.text; }
    return f;
  }
  function identField(type) {
    return lookupField(type, { row: 0, col: 1, len: 5, create: true, text: function (w) { return w.ident; } });
  }
  function nameField(type) {
    return lookupField(type, { row: 1, col: 0, len: 11,
      text: function (w) { return (w.name || '').substr(0, 11); },
      find: function (u, prefix) { return u.db.namePrefixFirst(prefix, type); } });
  }
  // Airports by city (APT 2): an index sorted by city name, built the first time it is used.
  function cityFind(u, prefix) {
    var db = u.db;
    if (!db.cityIndex || db.cityCount !== db.all.length) {
      db.cityIndex = db.list(APT).filter(function (w) { return w.city; }).sort(function (a, b) {
        return a.city < b.city ? -1 : a.city > b.city ? 1 : (a.ident < b.ident ? -1 : 1);
      });
      db.cityCount = db.all.length;
    }
    var arr = db.cityIndex, lo = 0, hi = arr.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (arr[mid].city < prefix) lo = mid + 1; else hi = mid; }
    return lo < arr.length && arr[lo].city.indexOf(prefix) === 0 ? arr[lo] : null;
  }
  // "nr N": the inner knob steps through the nearest list. While the cursor stays here the page
  // keeps showing the waypoint in that place of the list as the flight goes on.
  function nrField(type) {
    return { kind: 'choice', row: 0, col: 6, len: 4, nrField: true, inner: function (u, d) {
      var st = state(u, type), list = u.nearest(type);
      if (!list.length) return;
      var n = clamp((st.hold || st.nr) + d, 1, list.length);
      st.w = list[n - 1].wpt; st.nr = n; st.hold = n;
    } };
  }
  function baseFields(u, type, sub) {
    var st = state(u, type), f = [identField(type)];
    if (st.nr) f.push(nrField(type));
    if (type === VOR || type === NDB || (type === APT && sub === 1 && !st.nr)) f.push(nameField(type));
    return f;
  }

  // ----- scanning (pull scan) -------------------------------------------------------------
  function scan(u, type, dir) {
    var st = state(u, type);
    var hasNearest = type === APT || type === VOR || type === NDB;
    var list = hasNearest ? u.nearest(type) : [];
    if (st.nr) {
      var n = st.nr + dir;
      if (n < 1) n = 1;
      if (n > list.length) { show(u, type, u.db.list(type)[0] || st.w, 0); return; }
      show(u, type, list[n - 1].wpt, n);
      return;
    }
    if (!st.w) { show(u, type, u.db.list(type)[0] || null, 0); return; }
    var next = u.db.step(st.w, dir, type);
    if (!next && dir < 0 && hasNearest && list.length) { show(u, type, list[list.length - 1].wpt, list.length); return; }
    if (next) show(u, type, next, 0);
  }

  // ----- page factory ----------------------------------------------------------------------
  function wptPage(type, body, parts, extraFields) {
    return {
      type: type,
      body: body,
      render: function (u, P, sub, side) {
        var st = state(u, type);
        // A waypoint being created for a flight plan line is abandoned with the right cursor.
        if (st.create && st.create.back && !side.cursor) { leaveCreate(u, st); return; }
        if (st.create) return renderCreate(u, P, st, type);
        var f = side.cursor ? Cursor.current(u, side) : null;
        // Dialling an identifier that matches nothing: the offer to create it shows already.
        if (f && side.edit && f.kind === 'ident' && !f.find && !Cursor.match(u, f, side.edit)) {
          P.line(2, 'CREATE NEW'); P.line(3, 'WPT AT:'); P.line(4, 'USER POS?'); P.line(5, 'PRES POS?');
          return;
        }
        // While the cursor is on "nr N" the page holds that place in the nearest list, so
        // that the nearest airport stays in view as the flight goes on (see state()).
        st.hold = f && f.nrField ? (st.hold || st.nr) : 0;
        if (!st.w) { P.line(0, ' -----'); P.line(2, ' NO ' + NavDB.TYPE_NAMES[type]); P.line(3, ' WAYPOINTS'); return; }
        header(u, P, st);
        body(u, P, st, sub, side);
      },
      fields: function (u, sub, side) {
        var st = state(u, type);
        if (st.create) return createFields(u, st, type);
        var f = baseFields(u, type, sub);
        return extraFields && st.w ? f.concat(extraFields(u, st, sub) || []) : f;
      },
      parts: parts || null,
      inner: function (u, dir, sub, side) {
        if (!u.scan) return false;
        scan(u, type, dir);
        return true;
      }
    };
  }

  // ----- creating a user waypoint ---------------------------------------------------------------
  // st.create = { ident, step: 'ask' | 'pos', lat, lon (hundredths of a minute, with signs ns / ew),
  //               ref, rad, dis (INT and SUP: position from a reference waypoint) }
  function startCreate(u, type, ident) {
    var st = state(u, type);
    st.create = { ident: ident, step: 'ask' };
    u.right.fi = 1;
  }
  // An identifier entered somewhere else (a flight plan line) that is not in the database: the
  // supplemental waypoint page comes up on the right, offering to create it. done(u, wpt) is
  // called once the waypoint has a position; CLR, or switching the right cursor off, abandons it.
  function create(u, ident, done) {
    var R = u.right;
    if (R.cursor) Cursor.off(u, R);
    var back = { g: R.g, si: R.subIndex.slice(), part: R.part };
    R.select('SUP', 1);
    state(u, SUP).create = { ident: ident, step: 'ask', done: done, back: back };
    R.cursor = true; R.fi = 1; R.edit = null;
  }
  // Leave the create page: back to the page the right side showed before, if it was put there.
  function leaveCreate(u, st) {
    var c = st.create;
    st.create = null;
    if (!c || !c.back) return;
    u.right.g = c.back.g; u.right.subIndex = c.back.si; u.right.part = c.back.part;
    u.right.cursor = false; u.right.edit = null; u.right.fi = 0;
  }
  function latOf(c) { return c.ns * c.lat / 6000; }
  function lonOf(c) { return c.ew * c.lon / 6000; }
  function renderCreate(u, P, st, type) {
    var c = st.create;
    P.line(0, ' ' + c.ident);
    if (c.step === 'ask') { P.line(2, 'CREATE NEW'); P.line(3, 'WPT AT:'); P.line(4, 'USER POS?'); P.line(5, 'PRES POS?'); return; }
    if (type === INT || type === SUP) {
      P.line(1, 'REF: ' + (c.ref ? c.ref.ident : '-----'));
      P.line(2, 'RAD: ' + (c.ref ? fmt.zero(c.rad, 3) + '.0*' : '---.-*'));
      P.line(3, 'DIS:' + (c.ref ? fmt.zero(c.dis, 3) + '.0nm' : '---.-nm'));
    }
    P.line(4, geo.fmtLat(latOf(c)));
    P.line(5, geo.fmtLon(lonOf(c)));
  }
  function make(u, st, type, lat, lon) {
    var c = st.create;
    var w = { type: type, ident: c.ident, name: '', lat: lat, lon: lon };
    if (type === VOR) { w.magvar = Math.round(geo.variationAt(lat, lon)); w.cls = 'U'; w.dme = false; }
    if (type === APT) { w.runways = []; w.freqs = []; w.city = ''; }
    if (!u.db.addUser(w)) { u.flashMessage('USR DB FULL'); return; }
    u.saveUser();
    show(u, type, w, 0);
    Cursor.off(u, u.right);
    // Created for an entry somewhere else: hand it over and put the right side back.
    if (c.back) { st.create = c; leaveCreate(u, st); }
    if (c.done) c.done(u, w);
  }
  function createFields(u, st, type) {
    var c = st.create;
    // Field 0 stands where the identifier is; CLR anywhere abandons the new waypoint.
    function cancel() { if (c.back) leaveCreate(u, st); else { st.create = null; u.right.fi = 0; } }
    var head = { kind: 'choice', row: 0, col: 1, len: 5, clr: cancel };
    if (c.step === 'ask') {
      return [head,
        { kind: 'action', row: 4, col: 0, len: 9, clr: cancel, ent: function (u2) {
          var ok = u2.nav.gpsValid && isFinite(u2.nav.lat), la = ok ? u2.nav.lat : 0, lo = ok ? u2.nav.lon : 0;
          c.step = 'pos'; c.ns = la < 0 ? -1 : 1; c.ew = lo > 0 ? 1 : -1;
          c.lat = Math.round(Math.abs(la) * 6000); c.lon = Math.round(Math.abs(lo) * 6000);
          c.ref = null; c.rad = 360; c.dis = 0;
          u2.right.fi = type === INT || type === SUP ? 4 : 1;       // on the latitude
        } },
        { kind: 'action', row: 5, col: 0, len: 9, clr: cancel, ent: function (u2) {
          if (!u2.nav.gpsValid) { u2.flashMessage('NO GPS POSITION'); return; }
          make(u2, st, type, u2.nav.lat, u2.nav.lon);
        } }];
    }
    var out = [head], refs = type === INT || type === SUP;
    function fromRef() {
      if (!c.ref) return;
      var mv = isFinite(c.ref.magvar) ? c.ref.magvar : geo.variationAt(c.ref.lat, c.ref.lon);
      var p = geo.destination(c.ref.lat, c.ref.lon, geo.toTrue(c.rad, mv), c.dis);
      c.ns = p.lat < 0 ? -1 : 1; c.ew = p.lon > 0 ? 1 : -1;
      c.lat = Math.round(Math.abs(p.lat) * 6000); c.lon = Math.round(Math.abs(p.lon) * 6000);
    }
    if (refs) {
      out.push({ kind: 'ident', row: 1, col: 5, len: 5, wtype: null, confirm: false, clr: cancel,
        value: function () { return c.ref ? c.ref.ident : ''; },
        commit: function (u2, w) { c.ref = w; fromRef(); } });
      out.push({ kind: 'choice', row: 2, col: 5, len: 5, clr: cancel, inner: function (u2, d) { c.rad = ((c.rad - 1 + d) % 360 + 360) % 360 + 1; fromRef(); } });
      out.push({ kind: 'choice', row: 3, col: 4, len: 5, clr: cancel, inner: function (u2, d) { c.dis = clamp(c.dis + d, 0, 999); fromRef(); } });
    }
    var firstLon = out.length + 4;
    function part(row, col, len, key, step, max, isLat) {
      return { kind: 'choice', row: row, col: col, len: len, clr: cancel,
        inner: function (u2, d) {
          if (!step) c[key] = -c[key];
          else c[key] = clamp(c[key] + d * step, 0, max);
        },
        // ENT approves the latitude (the cursor jumps to the longitude), then the position.
        ent: function (u2) { if (isLat) u2.right.fi = firstLon; else make(u2, st, type, latOf(c), lonOf(c)); } };
    }
    out.push(part(4, 0, 1, 'ns', 0, 0, true), part(4, 2, 2, 'lat', 6000, 90 * 6000 - 1, true),
      part(4, 5, 2, 'lat', 100, 90 * 6000 - 1, true), part(4, 8, 2, 'lat', 1, 90 * 6000 - 1, true));
    out.push(part(5, 0, 1, 'ew', 0, 0, false), part(5, 1, 3, 'lon', 6000, 180 * 6000 - 1, false),
      part(5, 5, 2, 'lon', 100, 180 * 6000 - 1, false), part(5, 8, 2, 'lon', 1, 180 * 6000 - 1, false));
    return out;
  }

  // ----- APT 1-8 -----------------------------------------------------------------------------
  function longest(w) { return w.runways && w.runways.length ? w.runways[0] : null; }
  function hasDiagram(w) {
    return (w.runways || []).some(function (r) { return isFinite(r.lat1) && isFinite(r.lon1) && isFinite(r.lat2) && isFinite(r.lon2) && (r.lat1 || r.lon1); });
  }
  // North-up runway diagram (first APT 3 page), for airports with runway end positions.
  function diagram(u, P, w) {
    var s = u.screen, cosLat = Math.cos(w.lat * geo.D2R), ext = 0.05, used = {};
    var rws = w.runways.filter(function (r) { return isFinite(r.lat1) && isFinite(r.lat2) && (r.lat1 || r.lon1); });
    function xy(lat, lon) { return { x: geo.norm180(lon - w.lon) * 60 * cosLat, y: (lat - w.lat) * 60 }; }
    // Centre the drawing on the middle of all runway ends.
    var all = [];
    rws.forEach(function (r) { all.push(xy(r.lat1, r.lon1), xy(r.lat2, r.lon2)); });
    var mx = 0, my = 0;
    all.forEach(function (p) { mx += p.x / all.length; my += p.y / all.length; });
    all.forEach(function (p) { ext = Math.max(ext, Math.abs(p.x - mx), Math.abs(p.y - my)); });
    var cx = P.c0 * 6 + 32, cy = 31, sc = 15 / ext;
    var clip = { x0: P.c0 * 6, x1: P.c0 * 6 + 64, y0: 9, y1: 53 };
    function dot(p) { return { x: cx + (p.x - mx) * sc, y: cy - (p.y - my) * sc }; }
    function label(p, from, text) {
      // Just beyond the runway end, in the nearest free text cell.
      var dx = p.x - from.x, dy = p.y - from.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
      var q = { x: p.x + dx / len * 6, y: p.y + dy / len * 6 };
      var row = clamp(Math.floor(q.y / 9), 1, 5), col = clamp(Math.floor(q.x / 6) - P.c0 - (text.length > 2 ? 1 : 0), 0, 11 - text.length);
      for (var k = 0; k < text.length; k++) if (used[row + ',' + (col + k)]) return;
      for (k = 0; k < text.length; k++) used[row + ',' + (col + k)] = 1;
      P.put(row, col, text);
    }
    rws.forEach(function (r) {
      var a = dot(xy(r.lat1, r.lon1)), b = dot(xy(r.lat2, r.lon2));
      s.line(a.x, a.y, b.x, b.y, clip);
      label(a, b, r.id1); label(b, a, r.id2);
    });
  }
  function rwyParts(w) { return (hasDiagram(w) ? 1 : 0) + Math.max(1, Math.ceil((w.runways || []).length / 2)); }
  function aptParts(w, sub) {
    if (!w) return 1;
    if (sub === 3) return w.user ? 1 : rwyParts(w);
    if (sub === 4) return Math.max(1, Math.ceil((w.freqs || []).length / 5));
    return 1;
  }

  var aptBodies = {
    1: function (u, P, st) {
      var w = st.w, nl = KLN.fmt.nameLines(w.name || '');
      P.line(1, nl[0]);
      if (st.nr) {
        var r = longest(w);
        if (r) P.line(3, fmt.padL(r.length, 6) + "' " + SURFACE[r.surface]);
        position(u, P, st, r && r.lit ? 'L' : ' ');
      } else {
        P.line(2, nl[1]);
        position(u, P, st);
      }
    },
    2: function (u, P, st) {
      // City, state, elevation (nearest 10 ft), time zone with daylight time, best approach.
      var w = st.w;
      if (!w.user) { P.line(1, (w.city || '').substr(0, 11)); P.line(2, w.state || ''); }
      P.line(3, 'ELV' + (isFinite(w.elev) && !(w.user && !w.elev) ? fmt.padL(Math.round(w.elev / 10) * 10, 6) : ' -----') + 'ft');
      var z = Math.floor((w.lon + 7.5) / 15);
      function zs(h) { return (h < 0 ? '-' : '+') + fmt.zero(Math.abs(h), 2); }
      P.line(4, 'Z' + zs(z) + '(' + zs(z + 1) + 'DT)');
      var p = KLN.procs ? KLN.procs.summary(w.ident) : null;
      if (!w.user) P.line(5, p && p.ils ? 'ILS' : p && p.app ? 'NP APR' : 'NO APR');
    },
    3: function (u, P, st, sub) {
      var w = st.w, part = u.right.part || 0;
      var rw = w.runways || [];
      if (w.user) {
        // A user airport holds one runway: its length and whether it is hard or soft.
        P.line(2, 'RWY LEN');
        P.line(3, rw.length ? fmt.padL(rw[0].length, 6) + "' " + (rw[0].surface === 'T' ? 'SFT' : 'HRD') : " -----'");
        return;
      }
      if (!rw.length) { P.line(2, 'RUNWAY DATA'); P.line(3, 'NOT'); P.line(4, 'AVAILABLE'); return; }
      if (hasDiagram(w)) { if (part === 0) { diagram(u, P, w); return; } part--; }
      for (var k = 0; k < 2; k++) {
        var r = rw[part * 2 + k];
        if (!r) break;
        P.line(2 + k * 2, fmt.pad(r.id1 + '/' + r.id2, 9) + ' ' + (r.lit ? 'L' : ' '));
        P.line(3 + k * 2, fmt.padL(r.length, 6) + "' " + SURFACE[r.surface]);
      }
    },
    4: function (u, P, st) {
      var f = st.w.freqs || [], part = u.right.part || 0;
      if (!f.length) { P.line(2, ' COMM FREQ'); P.line(3, ' DATA NOT'); P.line(4, ' AVAILABLE'); return; }
      for (var k = 0; k < 5; k++) {
        var q = f[part * 5 + k];
        if (q) P.line(1 + k, fmt.pad(q.kind, 4) + ' ' + fmt.padL(q.freq.toFixed(2), 6));
      }
    },
    5: function (u, P, st) {
      P.line(1, 'REMARKS:');
      var rm = (u.remarks && u.remarks[st.w.ident]) || [];
      for (var k = 0; k < 3; k++) if (rm[k]) P.line(2 + k, rm[k]);
    },
    6: function (u, P) { P.line(1, 'SERVICES'); P.line(2, 'DATA NOT'); P.line(3, 'AVAILABLE'); },
    7: function (u, P) { P.line(1, 'NO SID/STAR'); P.line(2, 'FOR THIS'); P.line(3, 'AIRPORT'); P.line(4, 'IN DATABASE'); },
    8: function (u, P) { P.line(1, 'NO APPROACH'); P.line(2, 'FOR THIS'); P.line(3, 'AIRPORT'); P.line(4, 'IN DATABASE'); }
  };
  function userRunway(w) {
    if (!w.runways) w.runways = [];
    if (!w.runways.length) w.runways.push({ id1: '', id2: '', length: 0, surface: 'A', lit: false });
    return w.runways[0];
  }
  // Fields below the identifier on the airport pages: the city (APT 2), a user airport's
  // elevation and runway, and the three remark lines (APT 5).
  function aptFields(u, st, sub) {
    var w = st.w, f = [];
    if (sub === 2) {
      if (!w.user) f.push(lookupField(APT, { row: 1, col: 0, len: 11, text: function (x) { return (x.city || '').substr(0, 11); }, find: cityFind }));
      else f.push({ kind: 'choice', row: 3, col: 4, len: 5, inner: function (u2, d) {
        w.elev = clamp((isFinite(w.elev) ? w.elev : 0) + d * 10, 0, 29990); u2.saveUser();
      } });
    } else if (sub === 3 && w.user) {
      f.push({ kind: 'choice', row: 3, col: 1, len: 5, inner: function (u2, d) {
        var r = userRunway(w); r.length = clamp(r.length + d * 100, 0, 30000); u2.saveUser();
      } });
      f.push({ kind: 'choice', row: 3, col: 8, len: 3, inner: function (u2) {
        var r = userRunway(w); r.surface = r.surface === 'T' ? 'A' : 'T'; u2.saveUser();
      } });
    } else if (sub === 5) {
      [0, 1, 2].forEach(function (k) {
        f.push({ kind: 'text', row: 2 + k, col: 0, len: 11, chars: REMARK_CHARS,
          value: function (u2) { return ((u2.remarks[w.ident] || [])[k]) || ''; },
          commit: function (u2, text) {
            var has = u2.remarks[w.ident];
            if (!has && Object.keys(u2.remarks).length >= MAX_REMARKS) { u2.flashMessage('RMKS FULL'); return; }
            var rm = has || ['', '', ''];
            rm[k] = text;
            if (rm.some(Boolean)) u2.remarks[w.ident] = rm; else delete u2.remarks[w.ident];
            KLN.storage.set('remarks', u2.remarks);
            // The cursor moves on to the next line.
            u2.right.fi = Math.min(u2.right.fi + 1, Cursor.fields(u2, u2.right).length - 1);
          } });
      });
    }
    return f;
  }
  var aptPage = wptPage(APT, function (u, P, st, sub, side) { aptBodies[sub](u, P, st, sub, side); }, function (u, sub) {
    return aptParts(state(u, APT).w, sub);
  }, aptFields);

  // ----- VOR, NDB, INT, SUP ------------------------------------------------------------------
  function magvarText(v) {
    if (!isFinite(v)) return ' --*-';
    var a = Math.round(Math.abs(v));
    return fmt.padL(a, 3) + '*' + (v < 0 ? 'W' : 'E');
  }

  var vorPage = wptPage(VOR, function (u, P, st) {
    var w = st.w;
    if (w.dme) P.put(0, 5, 'D');
    P.line(1, (w.name || '').substr(0, 11));
    P.put(2, 10, w.cls || ' ');
    // Frequency + variation: "117.90 11*E" is 11 characters.
    P.line(3, (isFinite(w.freq) ? w.freq.toFixed(2) : '---.--') + magvarText(w.magvar));
    position(u, P, st);
  }, null, function (u, st) {
    var w = st.w;
    // A user VOR may be given a frequency.
    return w.user ? [{ kind: 'choice', row: 3, col: 0, len: 6, inner: function (u2, d) {
      w.freq = Math.round(clamp((isFinite(w.freq) ? w.freq : 108) + d * 0.05, 108, 117.95) * 100) / 100; u2.saveUser();
    } }] : [];
  });

  var ndbPage = wptPage(NDB, function (u, P, st) {
    var w = st.w;
    P.line(1, (w.name || '').substr(0, 11));
    P.line(3, 'FREQ   ' + (isFinite(w.freq) ? fmt.padL(Math.round(w.freq), 4) : '----'));
    position(u, P, st);
  }, null, function (u, st) {
    var w = st.w;
    return w.user ? [{ kind: 'choice', row: 3, col: 7, len: 4, inner: function (u2, d) {
      w.freq = clamp((isFinite(w.freq) ? w.freq : 190) + d, 190, 1750); u2.saveUser();
    } }] : [];
  });

  // Reference VOR, radial and distance (INT and SUP pages): the VOR nearest the waypoint.
  function refBlock(u, P, w) {
    var ref = u.db.nearest(VOR, w.lat, w.lon, 1, 400)[0];
    if (!ref) {
      P.line(1, 'REF: -----'); P.line(2, 'RAD: ---.-*'); P.line(3, 'DIS:---.-nm');
      return;
    }
    var v = ref.wpt, mv = isFinite(v.magvar) ? v.magvar : geo.variationAt(v.lat, v.lon);
    var rad = geo.toMag(geo.course(v.lat, v.lon, w.lat, w.lon), mv);
    var r10 = Math.round(rad * 10) % 3600;
    var d10 = Math.min(9999, Math.round(ref.dist * 10));
    P.line(1, 'REF: ' + v.ident);
    P.line(2, 'RAD: ' + fmt.zero(Math.floor(r10 / 10), 3) + '.' + (r10 % 10) + '*');
    P.line(3, 'DIS:' + fmt.zero(Math.floor(d10 / 10), 3) + '.' + (d10 % 10) + 'nm');
  }
  var intPage = wptPage(INT, function (u, P, st) { refBlock(u, P, st.w); position(u, P, st); });
  var supPage = wptPage(SUP, function (u, P, st) { refBlock(u, P, st.w); position(u, P, st); });

  KLN.pages.add('R', 'APT', aptPage);
  KLN.pages.add('R', 'VOR', vorPage);
  KLN.pages.add('R', 'NDB', ndbPage);
  KLN.pages.add('R', 'INT', intPage);
  KLN.pages.add('R', 'SUP', supPage);
  var BY_TYPE = {}; BY_TYPE[APT] = aptPage; BY_TYPE[VOR] = vorPage; BY_TYPE[NDB] = ndbPage; BY_TYPE[INT] = intPage; BY_TYPE[SUP] = supPage;
  var TYPE_GROUP = ['APT', 'VOR', 'NDB', 'INT', 'SUP'];
  KLN.pages.wpt = { aptBodies: aptBodies, aptPage: aptPage, state: state, show: show, create: create, GROUP_TYPE: GROUP_TYPE, TYPE_GROUP: TYPE_GROUP,
    SURFACE: SURFACE, byType: BY_TYPE, aptParts: aptParts, hasDiagram: hasDiagram, MAX_REMARKS: MAX_REMARKS };
})();
