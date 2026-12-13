// NAV 5 moving map (left or right half of the screen) and Super NAV 5 (NAV 5 on both sides: a
// map over all seven lines with navigation data down the left edge). Drawn as dots on the
// display's dot grid, with labels in text cells.
//
// NAV 5: flight plan waypoints appear as their FPL 0 numbers, joined by lines, with an arrow
// to the active waypoint; "*" is a Direct To waypoint outside the plan and "+" the waypoint on
// the right-hand waypoint page. The orientation is at the lower left, the range (aircraft to
// the top of the map, in NM) at the lower right. CRSR puts the cursor on the range.
//
// Super NAV 5: waypoints are labelled with their identifiers. Left CRSR: the map scale (which
// also offers AUTO) and the three selectable data lines. Right CRSR: a menu to add nearby
// VORs, NDBs and airports and to choose the orientation. CLR hides / shows the nearby items.
// Pulling the right inner knob opens a window to scan the flight plan (the default for D->).
(function () {
  'use strict';
  var fmt = KLN.fmt, geo = KLN.geo, NavDB = KLN.NavDB, Screen = KLN.Screen;
  var INV = Screen.INVERSE, FL = Screen.FLASH;
  var RANGES = [1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 60, 80, 100, 120, 160, 240, 320, 480, 1000];
  var ORIENT = ['N', 'DTK', 'TK'];
  var VORS = ['OFF', 'H', 'LH', 'TLH'];          // which VOR classes to show (high, low, terminal)
  var LINES = [['ETE', 'XTK', 'VNV'], ['DTK', 'BRG', 'RAD'], ['TK', 'BRG', 'RAD']];
  var SYM = { VOR: '', NDB: '', APT: '' };
  var MAP_C0 = 7;                                // Super NAV 5: first text column of the map

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function settings(u) {
    if (!u.map) {
      var m = KLN.storage.get('map', null) || {};
      u.map = {
        range: RANGES.indexOf(m.range) >= 0 ? m.range : 10, auto: !!m.auto,
        orient: ORIENT.indexOf(m.orient) >= 0 ? m.orient : 'N',
        vor: VORS.indexOf(m.vor) >= 0 ? m.vor : 'OFF', ndb: !!m.ndb, apt: !!m.apt,
        lines: Array.isArray(m.lines) && m.lines.length === 3 ? m.lines.map(function (x) { return clamp(x | 0, 0, 2); }) : [0, 0, 0],
        declutter: false
      };
    }
    return u.map;
  }
  function save(u) {
    var m = u.map;
    KLN.storage.set('map', { range: m.range, auto: m.auto, orient: m.orient, vor: m.vor, ndb: m.ndb, apt: m.apt, lines: m.lines });
  }
  // DTK up needs an active waypoint; without one the map is drawn north up.
  function orientNow(u) { var o = settings(u).orient; return o === 'DTK' && !u.nav.valid ? 'N' : o; }
  // Orientation field: "N↑", or the direction at the top of the map ("123*"); with the cursor
  // on it, the selection itself ("DTK↑", "TK↑").
  function orientText(u, cursorOn) {
    var m = settings(u), n = u.nav;
    if (m.orient === 'N') return 'N↑';
    if (cursorOn) return m.orient + '↑';
    if (m.orient === 'DTK') return n.valid ? fmt.crs(n.mag(n.dtkTrue)) + '*' : 'N↑';
    return n.gpsValid && n.gs > 2 ? fmt.crs(n.mag(n.trk)) + '*' : 'TK↑';
  }
  function orientKnob(u, d) { var m = settings(u); m.orient = ORIENT[(ORIENT.indexOf(m.orient) + d + 3) % 3]; save(u); }
  function rangeKnob(withAuto) {
    return function (u, d) {
      var m = settings(u);
      if (!withAuto) m.range = RANGES[clamp(RANGES.indexOf(m.range) + d, 0, RANGES.length - 1)];
      else {
        // AUTO sits between 1000 and 1.
        var list = ['AUTO'].concat(RANGES), k = m.auto ? 0 : list.indexOf(m.range);
        k = (k + d + list.length) % list.length;
        m.auto = k === 0;
        if (k) m.range = list[k];
      }
      save(u);
    };
  }

  // Map geometry for a clip rectangle (in dots): where the aircraft sits and how positions project.
  function view(u, clip, range, orient) {
    var n = u.nav, W = clip.x1 - clip.x0, H = clip.y1 - clip.y0;
    var up = orient === 'N' ? 0 : orient === 'DTK' ? n.dtkTrue : n.trk;
    // The aircraft is in the middle for north up, in the lower part otherwise.
    var ax = clip.x0 + W / 2, ay = clip.y0 + (orient === 'N' ? H / 2 : H * 0.78);
    var scale = (ay - clip.y0) / range;          // dots per NM (range = aircraft to the top edge)
    var cosLat = Math.cos(n.lat * geo.D2R), sinU = Math.sin(up * geo.D2R), cosU = Math.cos(up * geo.D2R);
    return {
      ax: ax, ay: ay, up: up,
      proj: function (lat, lon) {
        var dx = geo.norm180(lon - n.lon) * 60 * cosLat, dy = (lat - n.lat) * 60;
        return { x: ax + (dx * cosU - dy * sinU) * scale, y: ay - (dx * sinU + dy * cosU) * scale };
      },
      inView: function (p, margin) {
        margin = margin || 0;
        return p.x >= clip.x0 + margin && p.x <= clip.x1 - margin && p.y >= clip.y0 + margin && p.y <= clip.y1 - margin;
      }
    };
  }
  // AUTO: the smallest scale that shows the active waypoint and the one after it.
  function autoRange(u, clip, orient) {
    var n = u.nav, pts = [];
    if (!n.valid) return settings(u).range;
    pts.push(n.to);
    var nx = n.next();
    if (nx && !n.to.map && !nx.missed) pts.push(nx);
    for (var i = 0; i < RANGES.length; i++) {
      var v = view(u, clip, RANGES[i], orient);
      if (pts.every(function (w) { return v.inView(v.proj(w.lat, w.lon), 4); })) return RANGES[i];
    }
    return 1000;
  }
  // The part of the segment a-b inside the clip rectangle, or null.
  function clipSeg(a, b, c) {
    var t0 = 0, t1 = 1, dx = b.x - a.x, dy = b.y - a.y;
    var p = [-dx, dx, -dy, dy], q = [a.x - c.x0, c.x1 - a.x, a.y - c.y0, c.y1 - a.y];
    for (var i = 0; i < 4; i++) {
      if (p[i] === 0) { if (q[i] < 0) return null; continue; }
      var t = q[i] / p[i];
      if (p[i] < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return [a.x + t0 * dx, a.y + t0 * dy, a.x + t1 * dx, a.y + t1 * dy];
  }
  function samePoint(a, b) { return a.ident === b.ident && Math.abs(a.lat - b.lat) < 0.02 && Math.abs(a.lon - b.lon) < 0.02; }

  // Draw a map into the clip rectangle. Labels go into text columns c0..c1, rows 0..maxRow.
  // o: { range, orient, numbers (plan waypoints as numbers), nearby (VOR / NDB / APT symbols),
  //      plus (waypoint to mark "+"), maxRow, reserve [[row, col, len], ...] (cells kept clear) }
  function drawMap(u, clip, c0, c1, o) {
    var s = u.screen, n = u.nav, m = settings(u), r = u.fpl.plans[0];
    var used = {}, cells = [];
    function claim(row, col) { used[row + ',' + col] = 1; cells.push([row, col]); }
    (o.reserve || []).forEach(function (z) { for (var k = 0; k < z[2]; k++) claim(z[0], z[1] + k); });
    function finish() {
      // Dots under text cells are removed so the text stays readable.
      cells.forEach(function (c) {
        var x0 = c[1] * 6 - 1, y0 = (c[0] === 6 ? 57 : c[0] * 9) - 1;
        for (var x = x0; x <= x0 + 6; x++) for (var y = y0; y <= y0 + 8; y++) delete s.px[x + ',' + y];
      });
    }
    if (!n.gpsValid || !isFinite(n.lat)) { finish(); return false; }
    // The track up map needs the aircraft to be moving.
    if (o.orient === 'TK' && !(n.gs > 2)) { finish(); return false; }

    var v = view(u, clip, o.range, o.orient);
    function proj(w) { return v.proj(w.lat, w.lon); }
    function line(a, b) { var c = clipSeg(a, b, clip); if (c) s.line(c[0], c[1], c[2], c[3], clip); }
    function cellOf(p) { return { row: p.y >= 55 ? 6 : Math.floor(p.y / 9), col: Math.floor(p.x / 6) }; }
    function place(row, col, text, attr) {
      if (row < 0 || row > o.maxRow || col < c0 || col + text.length - 1 > c1) return false;
      for (var k = 0; k < text.length; k++) if (used[row + ',' + (col + k)]) return false;
      for (k = 0; k < text.length; k++) claim(row, col + k);
      s.put(row, col, text, attr);
      return true;
    }
    // A label beside a point: to the right, else to the left, else on the line above or below.
    function label(p, text, attr) {
      var c = cellOf(p);
      return place(c.row, c.col + 1, text, attr) || place(c.row, c.col - text.length, text, attr) ||
        place(c.row - 1, c.col, text, attr) || place(c.row + 1, c.col, text, attr);
    }
    // A character standing on the point itself.
    function mark(p, text) { var c = cellOf(p); return place(c.row, c.col, text) || place(c.row, c.col - text.length + 1, text); }
    function dots(p, list) { list.forEach(function (q) { s.plot(p.x + q[0], p.y + q[1], clip); }); }
    var BOX = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
    var RING = [[-1, -2], [0, -2], [1, -2], [-2, -1], [2, -1], [-2, 0], [2, 0], [-2, 1], [2, 1], [-1, 2], [0, 2], [1, 2]];
    var DIAMOND = [[0, -2], [-1, -1], [1, -1], [-2, 0], [2, 0], [-1, 1], [1, 1], [0, 2]];

    // Flight plan legs. Nothing is drawn beyond the missed approach point.
    for (var i = 1; i < r.length; i++) {
      if (r[i].missed || r[i - 1].missed || r[i - 1].map) continue;
      line(proj(r[i - 1]), proj(r[i]));
    }
    // The active leg: its own line when it is not a plan leg (Direct To, OBS), and an arrowhead
    // at the active waypoint.
    if (n.valid) {
      var a = proj(n.from), b = proj(n.to);
      if (n.dct || n.obs) line(a, b);
      var dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy);
      if (len > 6) {
        var ux = dx / len, uy = dy / len, tip = { x: b.x - ux * 3, y: b.y - uy * 3 };
        [28, -28].forEach(function (deg) {
          var c = Math.cos(deg * geo.D2R), sn = Math.sin(deg * geo.D2R);
          line(tip, { x: tip.x - (ux * c - uy * sn) * 5, y: tip.y - (ux * sn + uy * c) * 5 });
        });
      }
    }
    // Runways of the airports in the plan at the two closest scales: every runway labelled at
    // 1 NM, only the longest at 2 NM.
    if (o.range <= 2) {
      var apts = r.filter(function (w) { return w.type === NavDB.APT; });
      if (n.to && n.to.type === NavDB.APT && apts.indexOf(n.to) < 0) apts.push(n.to);
      apts.forEach(function (w) {
        (w.runways || []).forEach(function (rw, k) {
          if (!isFinite(rw.lat1) || !isFinite(rw.lat2)) return;
          var p1 = v.proj(rw.lat1, rw.lon1), p2 = v.proj(rw.lat2, rw.lon2);
          line(p1, p2);
          if (o.range === 1 || k === 0) {
            if (v.inView(p1)) label(p1, rw.id1);
            if (v.inView(p2)) label(p2, rw.id2);
          }
        });
      });
    }
    // Flight plan waypoints, the active one first so that its label wins a tight spot.
    var order = [], start = Math.max(0, n.act);
    for (i = start; i < r.length; i++) order.push(i);
    for (i = start - 1; i >= 0; i--) order.push(i);
    order.forEach(function (k) {
      var p = proj(r[k]);
      if (!v.inView(p)) return;
      if (o.numbers) mark(p, String(k + 1));
      else { dots(p, BOX); label(p, r[k].ident); }
    });
    if (n.to && r.indexOf(n.to) < 0) {
      var pt = proj(n.to);
      if (v.inView(pt)) { if (o.numbers) mark(pt, '*'); else { dots(pt, BOX); label(pt, n.to.ident); } }
    }
    if (o.plus && r.indexOf(o.plus) < 0 && o.plus !== n.to) {
      var pp = proj(o.plus);
      if (v.inView(pp)) mark(pp, '+');
    }
    // Nearby VORs, NDBs and airports from the nearest lists.
    if (o.nearby) {
      var inPlan = function (w) { return r.some(function (x) { return samePoint(x, w); }) || (n.to && samePoint(n.to, w)); };
      var near = function (type, shape, ok) {
        u.nearest(type).forEach(function (e) {
          if (inPlan(e.wpt) || (ok && !ok(e.wpt))) return;
          var p = proj(e.wpt);
          if (!v.inView(p, 2)) return;
          dots(p, shape); if (shape === RING) s.plot(p.x, p.y, clip);
          label(p, e.wpt.ident);
        });
      };
      if (m.vor !== 'OFF') near(NavDB.VOR, RING, function (w) {
        var c = w.cls || '';
        return m.vor === 'TLH' || (m.vor === 'LH' ? c !== 'T' : c === 'H');
      });
      if (m.ndb) near(NavDB.NDB, BOX);
      if (m.apt) near(NavDB.APT, DIAMOND);
    }
    // Aircraft: a diamond when north or desired track is up, an aircraft symbol when track is up.
    var me = { x: v.ax, y: v.ay };
    if (o.orient === 'TK') dots(me, [[0, -3], [0, -2], [0, -1], [0, 0], [0, 1], [0, 2], [-2, 0], [-1, 0], [1, 0], [2, 0], [-1, 2], [1, 2]]);
    else { dots(me, DIAMOND); dots(me, [[0, -3], [-3, 0], [3, 0], [0, 3], [-2, -1], [2, -1], [-2, 1], [2, 1], [-1, -2], [1, -2], [-1, 2], [1, 2]]); }
    finish();
    return true;
  }

  // ----- NAV 5 ---------------------------------------------------------------------------------
  var nav5 = {
    render: function (u, P, sub, side) {
      var m = settings(u), c0 = P.c0, WP = KLN.pages.wpt;
      var oText = orientText(u, side.cursor && side.fi === 0), rText = String(m.range);
      // The waypoint on the right-hand waypoint page is marked "+".
      var plus = null, t = WP.GROUP_TYPE[u.right.group().id];
      if (side === u.left && !u.overlay && !u.confirm && t !== undefined) plus = WP.state(u, t).w;
      drawMap(u, { x0: c0 * 6, x1: c0 * 6 + 64, y0: 0, y1: 52 }, c0, c0 + 10, {
        range: m.range, orient: orientNow(u), numbers: true, plus: plus, maxRow: 5,
        reserve: [[5, c0, oText.length], [5, c0 + 11 - rText.length, rText.length]]
      });
      P.put(5, 0, oText);
      P.put(5, 11 - rText.length, rText);
    },
    fields: function (u) {
      var o = orientText(u, true), r = String(settings(u).range);
      return [
        { kind: 'choice', row: 5, col: 0, len: o.length, inner: orientKnob },
        { kind: 'choice', row: 5, col: 11 - r.length, len: r.length, inner: rangeKnob(false) }
      ];
    },
    // The cursor comes up on the range; one step counter-clockwise is the orientation.
    onCursor: function (u, sub, side) { side.fi = 1; }
  };

  // ----- Super NAV 5 -----------------------------------------------------------------------------
  function shortTime(sec) {
    if (!isFinite(sec) || sec < 0) return '-:--';
    var mnt = Math.round(sec / 60), h = Math.floor(mnt / 60);
    if (h >= 10) return fmt.padL(h + 'h', 4);
    return h + ':' + fmt.zero(mnt % 60, 2);  // Super NAV 5 shows "ETE0:26"
  }
  function lineText(u, kind) {
    var n = u.nav, v = u.vnav;
    switch (kind) {
      case 'ETE': return 'ETE' + (n.valid ? shortTime(n.ete) : '-:--');
      case 'XTK': return n.valid ? (n.xtk > 0 ? '←' : '→') + fmt.dyn(Math.abs(n.xtk), 4) + 'nm' : '→--.-nm';
      case 'VNV':
        if (v.state === 'ARMED') return 'V ARM';
        if (v.state === 'IN') return 'V' + fmt.padL(Math.floor(v.time / 60) + ':' + fmt.zero(Math.floor(v.time % 60), 2), 5);
        if (v.state === 'ACTIVE') return 'V' + fmt.padL(Math.round(v.advisory / 100) * 100, 6);
        return 'V OFF';
      case 'DTK': return 'DTK' + (n.valid ? fmt.crs(n.obs ? n.obsCrs : n.mag(n.dtkTrue)) : '---') + '*';
      case 'BRG': return 'BRG' + (n.valid ? fmt.crs(n.mag(n.brgTrue)) : '---') + '*';
      case 'RAD': return 'RAD' + (n.valid ? fmt.crs(n.mag(n.brgTrue + 180)) : '---') + '*';
      default: return 'TK ' + (n.gpsValid && n.gs > 2 ? fmt.crs(n.mag(n.trk)) : '---') + '*';
    }
  }
  function scanIndex(u) {
    var r = u.fpl.plans[0], i = u.mapScanIdx;
    if (!r.length) return -1;
    if (i === null || i === undefined || i >= r.length) i = u.nav.act >= 0 && u.nav.act < r.length ? u.nav.act : 0;
    return i;
  }
  var superNav5 = {
    render: function (u) {
      var s = u.screen, n = u.nav, m = settings(u), r = u.fpl.plans[0];
      if (!u.scan) u.mapScanIdx = null;
      var clip = { x0: MAP_C0 * 6, x1: 137, y0: 0, y1: 65 };
      var orient = orientNow(u), range = m.auto ? autoRange(u, clip, orient) : m.range;
      var menu = u.right.cursor, win = !menu && u.scan && r.length > 0;
      var onRange = u.left.cursor && u.left.fi === 3;
      var rText = m.auto && onRange ? 'AUTO' : String(range);
      var reserve = [[6, MAP_C0, 4]];
      if (u.messages.length) reserve.push([5, MAP_C0, 3]);
      if (menu) for (var row = 3; row <= 6; row++) reserve.push([row, 14, 9]);
      if (win) reserve.push([6, 16, 7]);
      drawMap(u, clip, MAP_C0, 22, { range: range, orient: orient, numbers: false, nearby: !m.declutter, maxRow: 6, reserve: reserve });

      // Data down the left edge: distance, active waypoint, mode, groundspeed, three chosen lines.
      s.put(0, 0, n.valid ? fmt.dyn(n.dist, 4) + 'nm' : '--.-nm');
      if (n.valid) s.put(1, 0, (n.to.ident + KLN.pages.suffix(n.to)).substr(0, 7), n.wptAlert ? FL : 0);
      s.put(2, 0, n.modeText());
      s.put(3, 0, (n.gpsValid ? fmt.padL(Math.round(n.gs), 3) : '---') + ' kt');
      for (var k = 0; k < 3; k++) s.put(4 + k, 0, fmt.pad(lineText(u, LINES[k][m.lines[k]]), 7));
      s.put(6, MAP_C0, rText);
      if (u.messages.length) s.put(5, MAP_C0, 'MSG', u.msgNew ? INV | FL : INV);
      if (menu) {
        s.put(3, 15, SYM.VOR + 'VOR:' + fmt.pad(m.vor, 3));
        s.put(4, 15, SYM.NDB + 'NDB:' + (m.ndb ? 'ON ' : 'OFF'));
        s.put(5, 15, SYM.APT + 'APT:' + (m.apt ? 'ON ' : 'OFF'));
        var dir = orient === 'N' ? '360' : fmt.crs(n.mag(orient === 'DTK' ? n.dtkTrue : n.trk));
        s.put(6, 15, dir + '*' + fmt.padL(m.orient + '↑', 4));
      } else if (win) {
        s.put(6, 17, fmt.pad(r[scanIndex(u)].ident, 6), INV);
      }
    }
  };
  // Cursor fields, in whole-screen coordinates (see Unit.render).
  var superLeft = {
    render: function () {},
    fields: function (u) {
      var m = settings(u);
      function line(i) {
        return { kind: 'choice', row: 4 + i, col: 0, len: 7, inner: function (u2, d) { m.lines[i] = (m.lines[i] + d + 3) % 3; save(u2); } };
      }
      return [line(0), line(1), line(2), { kind: 'choice', row: 6, col: MAP_C0, len: 4, inner: rangeKnob(true) }];
    },
    // The cursor comes up on the map scale.
    onCursor: function (u, sub, side) { side.fi = 3; }
  };
  var superRight = {
    render: function () {},
    fields: function (u) {
      var m = settings(u);
      return [
        { kind: 'choice', row: 3, col: 20, len: 3, inner: function (u2, d) { m.vor = VORS[(VORS.indexOf(m.vor) + d + VORS.length) % VORS.length]; save(u2); } },
        { kind: 'choice', row: 4, col: 20, len: 3, inner: function (u2) { m.ndb = !m.ndb; save(u2); } },
        { kind: 'choice', row: 5, col: 20, len: 3, inner: function (u2) { m.apt = !m.apt; save(u2); } },
        { kind: 'choice', row: 6, col: 19, len: 4, inner: orientKnob }
      ];
    },
    onCursor: function (u, sub, side) { side.fi = 0; }
  };

  KLN.pages.map = {
    nav5: nav5, superNav5: superNav5, superLeft: superLeft, superRight: superRight,
    drawMap: drawMap, RANGES: RANGES, settings: settings, autoRange: autoRange,
    scanIndex: scanIndex,
    // Right inner knob, pulled out: step the scan window through FPL 0.
    scan: function (u, dir) {
      var r = u.fpl.plans[0];
      if (r.length) u.mapScanIdx = clamp(scanIndex(u) + dir, 0, r.length - 1);
    },
    // CLR: take the nearby VORs, NDBs and airports off the map, or put them back.
    declutter: function (u) { var m = settings(u); m.declutter = !m.declutter; }
  };
})();
