// FPL 0-25 (left), ACT (right) and the ALT page.
//
// FPL page lines: a header line, one line per waypoint " 1:KDEN  ", and an empty " n:" slot for
// adding. With the left cursor on, the outer knob moves between lines and the inner knob dials
// an identifier; ENT shows that waypoint's page on the right and ENT again inserts it before the
// line under the cursor (or appends on the empty slot). An identifier that is not in the
// database brings up a page on the right to create it as a user waypoint. ENT without dialling
// takes the waypoint shown on the right-hand waypoint page. CLR over a waypoint asks "DEL xxxxx ?" (ENT deletes).
// CLR with the cursor off asks "DELETE FPL?". Stored plans offer "USE? INVRT?" (or
// "LOAD FPL 0?" when empty). When the plan is longer than the page, the bottom line keeps
// showing the last waypoint.
//
// Procedures in FPL 0 have a header line ("R35R-KCOS", "PORTE9-SID"). Approach waypoints have no colon
// after the number and carry a suffix (-i, -f, -m, -h); they cannot be added to or deleted one
// by one. With the cursor on a header it reads "CHANGE APR?" (ENT opens the airport's approach
// page) and after CLR "DELETE APR?" (ENT removes the whole procedure).
(function () {
  'use strict';
  var fmt = KLN.fmt, NavDB = KLN.NavDB, Cursor = KLN.pages.Cursor, WP = KLN.pages.wpt;
  var Screen = KLN.Screen, INV = Screen.INVERSE, FL = Screen.FLASH;
  var LEG_FROM = '', LEG_TO = '';
  var TYPE_LETTER = ['A', 'V', 'N', 'I', 'S'];

  function fst(u) { if (!u.fplState) u.fplState = { view: 0, del: -1, delPlan: -1 }; return u.fplState; }

  // Right-side preview of a waypoint while it is being dialled into a plan. Afterwards the
  // right side goes back to the page, and the waypoint, it showed before.
  function preview(u, w) {
    var R = u.right;
    if (!u.previewSaved) u.previewSaved = { g: R.g, si: R.subIndex.slice(), part: R.part, wp: {} };
    var s = u.previewSaved, st = WP.state(u, w.type);
    if (!s.wp[w.type]) s.wp[w.type] = { w: st.w, nr: st.nr };
    R.select(WP.TYPE_GROUP[w.type], 1);
    WP.show(u, w.type, w, 0);
  }
  function endPreview(u) {
    var s = u.previewSaved;
    if (!s) return;
    Object.keys(s.wp).forEach(function (t) { var st = WP.state(u, +t); st.w = s.wp[t].w; st.nr = s.wp[t].nr; });
    u.right.g = s.g; u.right.subIndex = s.si; u.right.part = s.part;
    u.previewSaved = null;
  }

  // The lines of plan n: [{kind:'head'}, {kind:'wpt', i}, ..., {kind:'slot', i}]
  function lines(u, n) {
    var p = u.fpl.plans[n], out = [{ kind: 'head' }];
    for (var i = 0; i < p.length; i++) {
      var w = p[i], prev = p[i - 1];
      // Procedure title line before the first waypoint of a SID, STAR or approach.
      if (w.proc && (!prev || prev.proc !== w.proc || prev.procName !== w.procName)) out.push({ kind: 'title', i: i });
      out.push({ kind: 'wpt', i: i });
      if (w.proc === 'APP' && w.map) out.push({ kind: 'noseq', i: i });
    }
    if (p.length < KLN.FlightPlans.MAX) out.push({ kind: 'slot', i: p.length });
    return out;
  }

  // Which line goes on which screen row (rows 0-5), keeping `focus` visible and pinning the last
  // waypoint to the bottom row while the list is longer than the page.
  function layout(u, n, focus) {
    var st = fst(u), L = lines(u, n), rows = [];
    if (L.length <= 6) { st.view = 0; return L.map(function (l, k) { return { line: l, idx: k, row: k }; }); }
    var lastW = L.length - (L[L.length - 1].kind === 'slot' ? 2 : 1);
    if (focus !== undefined && focus >= 0) {
      if (focus === lastW && focus > st.view + 4) { /* the pinned row shows it */ }
      else if (focus < st.view) st.view = focus;
      else if (focus > st.view + 4) st.view = Math.min(focus - 4, L.length - 6);
    }
    st.view = Math.max(0, Math.min(st.view, L.length - 6));
    var atEnd = st.view + 5 >= L.length - 1;
    for (var r = 0; r < 6; r++) {
      var k = (r === 5 && !atEnd) ? lastW : st.view + r;
      if (k < L.length) rows.push({ line: L[k], idx: k, row: r });
    }
    return rows;
  }

  function wptText(u, n, i, sel) {
    var w = u.fpl.plans[n][i], mark = ' ';
    if (n === 0 && !sel) {
      var nav = u.nav;
      if (nav.to === w && nav.act === i) mark = nav.wptAlert && !u.flashOn ? ' ' : (nav.dct ? '→' : LEG_TO);
      else if (!nav.dct && nav.act === i + 1) mark = LEG_FROM;
    }
    var sep = w.proc === 'APP' ? ' ' : w.proc ? '.' : ':';
    return mark + fmt.padL(i + 1, 2) + sep + fmt.pad(w.ident + KLN.pages.suffix(w), 7);
  }
  var PROC_SHORT = { APP: 'APR', SID: 'SID', STAR: 'STR' };
  function titleText(w) {
    if (w.proc !== 'APP') return (w.procName + '-' + w.proc).substr(0, 11);
    return (KLN.procs.appHeader(w.procName) + '-' + w.procApt).substr(0, 11);
  }
  // A waypoint cannot be put between two approach waypoints.
  function insideApproach(p, idx) { return !!(p[idx] && p[idx].proc === 'APP' && p[idx - 1] && p[idx - 1].proc === 'APP'); }

  function changed(u, n) { if (n === 0) u.nav.routeChanged(); }

  var fplPage = {
    render: function (u, P, n, side) {
      var st = fst(u), p = u.fpl.plans[n];
      var focus = side.cursor ? side.fi : -1;
      layout(u, n, focus).forEach(function (r) {
        var l = r.line;
        if (l.kind === 'head') {
          var h = '';
          if (st.delPlan === n) h = 'DELETE FPL?';
          else if (n !== 0) h = p.length ? 'USE? INVRT?' : 'LOAD FPL 0?';
          P.line(r.row, h);
        } else if (l.kind === 'wpt') {
          if (st.del === l.i && side.cursor) P.line(r.row, 'DEL ' + fmt.pad(p[l.i].ident, 5) + '?');
          else P.line(r.row, wptText(u, n, l.i, side.cursor && side.fi === r.idx));
        } else if (l.kind === 'title') {
          var on = side.cursor && side.fi === r.idx, kind = PROC_SHORT[p[l.i].proc];
          P.line(r.row, !on ? titleText(p[l.i]) : (st.delProc === p[l.i].proc ? 'DELETE ' : 'CHANGE ') + kind + '?');
        } else if (l.kind === 'noseq') {
          P.line(r.row, '*NO WPT SEQ');
        } else {
          P.line(r.row, ' ' + fmt.padL(l.i + 1, 2) + ':');
        }
      });
    },
    fields: function (u, n, side) {
      var st = fst(u), p = u.fpl.plans[n], out = [];
      var rows = {};
      layout(u, n, side.cursor ? side.fi : -1).forEach(function (r) { rows[r.idx] = r.row; });
      lines(u, n).forEach(function (l, k) {
        var row = rows[k] === undefined ? -1 : rows[k];
        if (l.kind === 'head') {
          if (st.delPlan === n) out.push({ kind: 'action', row: row, col: 0, len: 11, ent: function (u2) {
            u2.fpl.clear(n); st.delPlan = -1; changed(u2, n); Cursor.off(u2, u2.left);
          }, clr: function (u2) { st.delPlan = -1; Cursor.off(u2, u2.left); } });
          else if (n === 0) out.push({ kind: 'action', row: row, col: 0, len: 0 });
          else if (!p.length) out.push({ kind: 'action', row: row, col: 0, len: 11, ent: function (u2) { u2.fpl.copy(0, n); } });
          else out.push({ kind: 'choice', row: row, col: 0, len: 4, ent: function (u2) { use(u2, n, false); } },
                        { kind: 'choice', row: row, col: 5, len: 6, ent: function (u2) { use(u2, n, true); } });
          return;
        }
        if (l.kind === 'title' || l.kind === 'noseq') {
          var pw = p[l.i];
          if (l.kind === 'noseq') { out.push({ kind: 'action', row: row, col: 0, len: 0 }); return; }
          // Header of a procedure: ENT opens the airport's procedure page to pick another one;
          // after CLR, ENT removes the whole procedure.
          out.push({ kind: 'action', row: row, col: 0, len: 11,
            ent: function (u2) {
              if (st.delProc === pw.proc) {
                u2.fpl.dropProcs(pw.proc);
                st.delProc = null; changed(u2, n);
                side.fi = Math.min(side.fi, lines(u2, n).length - 1);
                return;
              }
              var apt = u2.db.lookup(pw.procApt, NavDB.APT, pw.lat, pw.lon)[0];
              if (!apt) return;
              Cursor.off(u2, u2.left);
              u2.right.select('APT', pw.proc === 'APP' ? 8 : 7);
              WP.show(u2, NavDB.APT, apt, 0);
              if (pw.proc === 'STAR') u2.right.part = 1;
              Cursor.on(u2, u2.right);
            },
            clr: function () { st.delProc = st.delProc === pw.proc ? null : pw.proc; } });
          return;
        }
        var idx = l.i;
        out.push({
          kind: 'ident', row: row, col: 4, len: 5, wtype: null, wpt: p[idx] || null, create: true,
          value: function () { return p[idx] ? p[idx].ident : ''; },
          preview: function (u2, w) { st.del = -1; preview(u2, w); },
          commit: function (u2, w, byEnt) {
            endPreview(u2);
            if (!byEnt) return;
            if (insideApproach(u2.fpl.plans[n], idx)) { u2.flashMessage('INVALID ADD'); return; }
            if (!u2.fpl.insert(n, idx, w)) { u2.flashMessage('FPL FULL'); return; }
            changed(u2, n);
            side.fi = Math.min(side.fi + 1, lines(u2, n).length - 1);
          },
          noMatch: function (u2) { endPreview(u2); },
          revert: function (u2) { endPreview(u2); },
          clr: function (u2) {
            if (l.kind !== 'wpt') return;
            if (p[idx].proc === 'APP') { u2.flashMessage('INVALID DEL'); return; }
            st.del = st.del === idx ? -1 : idx;
          },
          ent: function (u2) {
            if (st.del === idx) { u2.fpl.remove(n, idx); st.del = -1; changed(u2, n); return; }
            // ENT without dialling: take the waypoint on the right-hand waypoint page. Its
            // identifier flashes in the line until ENT approves it.
            var t = WP.GROUP_TYPE[u2.right.group().id], w = t !== undefined && !u2.overlay ? WP.state(u2, t).w : null;
            var self = this;
            if (w) KLN.pages.confirm.start(u2, { wpt: w, side: side, accept: function (u3, x) { self.commit(u3, x, true); } });
          }
        });
      });
      // Choice fields use ENT through the action path.
      out.forEach(function (f) { if (f.kind === 'choice') f.kind = 'action'; });
      return out;
    },
    // CLR with the cursor off: offer to delete the whole plan.
    clr: function (u, n, side) {
      if (side !== u.left || !u.fpl.plans[n].length) return false;
      var st = fst(u);
      st.delPlan = n; st.view = 0;
      side.cursor = true; side.fi = 0; side.edit = null;
      return true;
    },
    onCursor: function (u, n, side) {
      // The cursor starts on the empty slot (or the last line).
      var L = lines(u, n);
      side.fi = L.length - 1;
      fst(u).del = -1;
    }
  };

  function use(u, n, invert) {
    u.fpl.copy(n, 0, invert);
    u.nav.cancel();
    u.nav.activateNearestLeg();
    Cursor.off(u, u.left);
    u.left.select('FPL', 0);
  }

  KLN.pages.add('L', 'FPL', fplPage);

  // ----- ACT (waypoints of the active plan, on the right) -----------------------------------
  function actIndex(u) {
    var r = u.fpl.plans[0];
    if (!r.length) return -1;
    if (u.actIdx === undefined || u.actIdx === null || u.actIdx >= r.length) {
      return u.nav.act >= 0 ? u.nav.act : 0;
    }
    return u.actIdx;
  }
  var actPage = {
    render: function (u, P, sub, side) {
      var i = actIndex(u);
      if (i < 0) { P.line(2, ' NO ACTIVE'); P.line(3, ' WAYPOINTS'); return; }
      var w = u.fpl.plans[0][i];
      var body = WP.byType[w.user && w.type !== NavDB.APT ? w.type : w.type].body;
      body(u, P, { w: w, nr: 0 }, w.type === NavDB.APT ? sub : 1, side);
      var mark = u.nav.isActive(w) && u.nav.act === i ? (u.nav.wptAlert && !u.flashOn ? ' ' : '→') : ' ';
      P.line(0, mark + fmt.padL(i + 1, 2) + ' ' + fmt.pad(w.ident, 5) + ' ' + TYPE_LETTER[w.type]);
      // A VOR with DME shows D before the type letter: "→ 2 GPT D V".
      if (w.type === NavDB.VOR && w.dme && w.ident.length < 5) P.put(0, 8, 'D');
    },
    parts: function (u, sub) {
      var i = actIndex(u);
      return i < 0 ? 1 : WP.aptParts(u.fpl.plans[0][i], sub);
    },
    inner: function (u, dir, sub, side) {
      var r = u.fpl.plans[0], i = actIndex(u);
      if (u.scan && r.length) { u.actIdx = (i + dir + r.length) % r.length; side.part = 0; side.subIndex[side.g] = 0; return true; }
      // Only airports have more than one page.
      return i < 0 || r[i].type !== NavDB.APT;
    },
    name: function (u, side) {
      var i = actIndex(u), w = i >= 0 ? u.fpl.plans[0][i] : null;
      if (!w || w.type !== NavDB.APT) return 'ACT  ';
      return null;
    }
  };
  KLN.pages.add('R', 'ACT', actPage);

  // ----- ALT page (ALT button): baro, altitude alert on/off, warning band; right side NAV 4 --
  var altLeft = {
    render: function (u, P) {
      var a = u.alt;
      P.line(0, ' ALTITUDE');
      var baro = u.settings.baroUnits === 'MB' ? 'BARO:' + Math.round(a.baro * 33.8639) + 'MB' : 'BARO:' + a.baro.toFixed(2) + '"';
      if (!a.alert) { P.line(1, baro); P.line(2, 'ALERT:  OFF'); }
      else { P.line(2, baro); P.line(3, 'ALERT: ON →'); P.line(4, 'WARN:±' + a.warn + 'ft'); }
    },
    fields: function (u) {
      var a = u.alt, rowB = a.alert ? 2 : 1, rowA = a.alert ? 3 : 2;
      var f = [
        { kind: 'choice', row: rowB, col: 5, len: 2, inner: function (u2, d) { a.baro = clampBaro(a.baro + (u2.settings.baroUnits === 'MB' ? d * 10 / 33.8639 : d)); } },
        { kind: 'choice', row: rowB, col: u.settings.baroUnits === 'MB' ? 7 : 8, len: 2, inner: function (u2, d) { a.baro = clampBaro(a.baro + (u2.settings.baroUnits === 'MB' ? d / 33.8639 : d * 0.01)); } },
        { kind: 'choice', row: rowA, col: 7, len: 4, inner: function () { a.alert = !a.alert; a.level = 0; } }
      ];
      if (a.alert) f.push({ kind: 'choice', row: 4, col: 6, len: 3, inner: function (u2, d) { a.warn = Math.max(200, Math.min(900, a.warn + d * 100)); } });
      return f;
    }
  };
  function clampBaro(b) { return Math.round(Math.max(28.0, Math.min(31.0, b)) * 10000) / 10000; }
  var altRight = KLN.pages.nav4;
  KLN.pages.alt = { left: altLeft, right: altRight };

  KLN.pages.fpl = { preview: preview, endPreview: endPreview, lines: lines,
    // Rows of the plan as the left page shows them now (used by D/T).
    layoutRows: function (u, n) { return layout(u, n, u.left.cursor ? u.left.fi : -1); } };
})();
