// APT 7 (SID on the first page, STAR on APT+7) and APT 8 (approaches): choose a procedure and
// load it into FPL 0, as on the real unit (Pilot's Guide 6.1.2, 6.2.1 and 6.2.2):
//   list of procedures -> runway (if the procedure has runway branches) -> transition / IAF
//   -> the procedure's waypoints with "LOAD IN FPL"
//   -> "PRESS ENT TO ADD KXXX AND APPR TO FPL 0 APPROVE?", only when the airport is not in FPL 0
// Once a procedure is picked the top line names it ("V25R-KLAX", "PORTE9-SID"). With the right
// cursor on, the outer knob moves between the choices (and up through the waypoint list to
// scroll it), ENT picks one and CLR goes back a step. A list that is longer than the page
// keeps its last entry on the bottom line.
(function () {
  'use strict';
  var fmt = KLN.fmt, NavDB = KLN.NavDB, procs = KLN.procs, Cursor = KLN.pages.Cursor, WP = KLN.pages.wpt;
  var aptPage = WP.aptPage;
  var LABEL = { sid: 'SID', star: 'STAR', app: 'APPR' };
  var KIND = { sid: 'SID', star: 'STAR', app: 'APP' };

  // APT 7 has a SID page and a STAR page; with only one of the two there is a single page.
  function kindOf(u, sub) {
    if (sub === 8) return 'app';
    if (u.right.part) return 'star';
    var w = WP.state(u, NavDB.APT).w;
    return w && !has(w.ident).sid && has(w.ident).star ? 'star' : 'sid';
  }
  function has(icao) {
    return { sid: procs.names(icao, 'sid').length > 0, star: procs.names(icao, 'star').length > 0,
      app: procs.names(icao, 'app').length > 0 };
  }

  // Selection state, reset whenever the airport or the page changes.
  function sel(u, w, sub) {
    var kind = kindOf(u, sub), key = w.ident + '/' + kind;
    if (!u.psel || u.psel.key !== key) u.psel = { key: key, kind: kind, apt: w, step: 'list', back: [], name: null, rw: null, trans: null, top: 0 };
    return u.psel;
  }

  function display(kind, name) { return kind === 'app' ? procs.appName(name) : name; }

  // The choices of the current step: [{ text, value }]
  function choices(ps) {
    var icao = ps.apt.ident;
    if (ps.step === 'list') return procs.names(icao, ps.kind).map(function (n) { return { text: display(ps.kind, n), value: n }; });
    if (ps.step === 'rw') return procs.runways(icao, ps.kind, ps.name).map(function (r) { return { text: r, value: r }; });
    if (ps.step === 'trans') return procs.transitions(icao, ps.kind, ps.name).map(function (t) { return { text: t, value: t }; });
    return [];
  }
  function legs(ps) { return procs.build(ps.apt.ident, ps.kind, ps.name, ps.rw, ps.trans); }

  // The items shown on the `rows` lines of a list. When there are more items than lines the last
  // line always shows the last item; `focus` (an item index) is kept in view.
  function windowOf(ps, n, rows, focus) {
    if (focus !== null && focus !== undefined && focus >= 0 && n > rows && focus !== n - 1) {
      if (focus < ps.top) ps.top = focus;
      if (focus > ps.top + rows - 2) ps.top = focus - (rows - 2);
    }
    ps.top = Math.max(0, Math.min(ps.top, Math.max(0, n - rows)));
    var out = [];
    for (var r = 0; r < Math.min(rows, n); r++) out.push(n > rows && r === rows - 1 ? n - 1 : ps.top + r);
    return out;
  }
  // Where each step puts its list: the approach list starts right under the identifier.
  function listRows(ps) {
    if (ps.step === 'wpts') return { first: 1, rows: 4 };
    return ps.step === 'list' && ps.kind === 'app' ? { first: 1, rows: 5 } : { first: 2, rows: 4 };
  }
  function title(ps) {
    return ps.kind === 'app' ? procs.appHeader(ps.name) + '-' + ps.apt.ident : ps.name + '-' + LABEL[ps.kind];
  }
  function wptText(ps, l) {
    var f = l[3] || '';
    var suf = ps.kind !== 'app' ? '' : f.indexOf('I') >= 0 ? 'i' : f.indexOf('F') >= 0 ? 'f' : f.indexOf('M') >= 0 ? 'm' : f.indexOf('H') >= 0 ? 'h' : '';
    return l[0] + (suf ? '-' + suf : '');
  }

  function go(u, ps, step) {
    ps.back.push({ step: ps.step, fi: u.right.fi });
    ps.step = step; ps.top = 0;
    // On the waypoint list the cursor starts on LOAD IN FPL, under the waypoints.
    u.right.fi = step === 'wpts' ? legs(ps).length : 0;
  }
  function next(u, ps) {
    // After the procedure (and runway) is picked: runway, transition, then the waypoint list.
    var icao = ps.apt.ident;
    if (ps.step === 'list' && ps.kind !== 'app' && procs.runways(icao, ps.kind, ps.name).length) return go(u, ps, 'rw');
    if ((ps.step === 'list' || ps.step === 'rw') && procs.transitions(icao, ps.kind, ps.name).length) return go(u, ps, 'trans');
    go(u, ps, 'wpts');
  }
  function back(u, ps) {
    var b = ps.back.pop();
    if (!b) return false;
    ps.step = b.step; ps.top = 0; u.right.fi = b.fi;
    return true;
  }
  function reset(ps) { ps.step = 'list'; ps.back = []; ps.name = ps.rw = ps.trans = null; ps.top = 0; }

  function load(u, ps) {
    var kind = KIND[ps.kind];
    if (!u.fpl.loadProc(kind, ps.apt, ps.name, ps.rw, ps.trans)) { u.flashMessage('FPL FULL'); return; }
    u.nav.routeChanged();
    reset(ps);
    Cursor.off(u, u.right);
    // Enroute waypoints that are also part of the procedure are left for the pilot to tidy up.
    if (u.fpl.lastLoad && u.fpl.lastLoad.redundant) u.addMessage('REDUNDANT WPTS IN FPL\nEDIT ENROUTE WPTS\nAS NECESSARY');
    // The flight plan comes up on the left to be checked.
    if (!u.overlay) { Cursor.off(u, u.left); u.left.select('FPL', 0); }
  }
  function inPlan(u, apt) { return u.fpl.plans[0].some(function (w) { return !w.proc && w.type === NavDB.APT && w.ident === apt.ident; }); }
  function expired(u) { var e = fmt.cycleExpiry((u.db.meta || {}).cycle); return !!(e && e.getTime() < Date.now()); }

  function render(u, P, st, sub) {
    var w = st.w, h = has(w.ident), kind = kindOf(u, sub);
    if (!h[kind]) {
      if (sub === 8) { if (!st.nr) P.put(0, 8, 'IAP'); P.line(1, 'NO APPROACH'); }
      else P.line(1, 'NO SID/STAR');
      P.line(2, 'FOR THIS'); P.line(3, 'AIRPORT'); P.line(4, 'IN DATABASE');
      return;
    }
    var ps = sel(u, w, sub), side = u.right;
    if (!side.cursor && ps.step !== 'list') reset(ps);
    if (ps.step !== 'list') P.line(0, title(ps));
    if (ps.step === 'confirm') {
      // Only asked when the airport is not in FPL 0: it is then added along with the procedure.
      P.line(1, 'PRESS ENT');
      P.line(2, 'TO ADD ' + ps.apt.ident);
      P.line(3, 'AND ' + (ps.kind === 'app' ? 'APPR' : LABEL[ps.kind]) + ' TO');
      P.line(4, 'FPL 0');
      P.line(5, 'APPROVE?');
      return;
    }
    var lr = listRows(ps), focus = side.cursor ? side.fi - base(u, ps, sub, side) : null, i;
    if (ps.step === 'wpts') {
      var L = legs(ps), vw = windowOf(ps, L.length, lr.rows, focus < L.length ? focus : null);
      for (i = 0; i < vw.length; i++) P.line(lr.first + i, fmt.padL(vw[i] + 1, 2) + ' ' + wptText(ps, L[vw[i]]));
      P.line(5, 'LOAD IN FPL');
      return;
    }
    if (ps.step === 'list' && ps.kind === 'app') { if (!st.nr) P.put(0, 8, 'IAP'); }   // "nr N" keeps its place in a nearest list
    else P.line(1, ps.step === 'list' ? 'SELECT ' + LABEL[ps.kind] : ps.step === 'rw' ? 'RUNWAY' : (ps.kind === 'app' ? 'IAF' : 'TRANSITION'));
    var C = choices(ps), v = windowOf(ps, C.length, lr.rows, focus);
    for (i = 0; i < v.length; i++) P.line(lr.first + i, fmt.padL(v[i] + 1, 2) + ' ' + C[v[i]].text);
  }

  // The number of cursor fields in front of the list (the identifier fields of the airport page).
  var identCount = 1;
  function base(u, ps, sub, side) { return ps.step === 'list' ? identCount : 0; }

  function fields(u, sub, side, identFields) {
    var st = WP.state(u, NavDB.APT), w = st.w;
    if (!w || st.create || (side.edit && !(sub === 7 || sub === 8))) return identFields;
    var kind = kindOf(u, sub);
    if (!has(w.ident)[kind]) return identFields;
    var ps = sel(u, w, sub);
    function undo(u2) { back(u2, ps); }
    if (ps.step === 'confirm') {
      return [{ kind: 'action', row: 5, col: 0, len: 8, ent: function (u2) { load(u2, ps); }, clr: undo }];
    }
    identCount = identFields.length;
    var lr = listRows(ps), focus = side.cursor ? side.fi - base(u, ps, sub, side) : null, out;
    function rowOf(view, i) { var r = view.indexOf(i); return r < 0 ? -1 : lr.first + r; }
    if (ps.step === 'wpts') {
      // Every waypoint is a cursor position, so that the outer knob scrolls the list.
      var L = legs(ps), vw = windowOf(ps, L.length, lr.rows, focus < L.length ? focus : null);
      out = L.map(function (l, i) { return { kind: 'choice', row: rowOf(vw, i), col: 3, len: wptText(ps, l).length, clr: undo }; });
      out.push({ kind: 'action', row: 5, col: 0, len: 11, clr: undo,
        ent: function (u2) {
          // With the airport already in FPL 0 the procedure is loaded at once.
          if (inPlan(u2, ps.apt)) { load(u2, ps); return; }
          go(u2, ps, 'confirm'); u2.right.fi = 0;
        } });
      return out;
    }
    var C = choices(ps), v = windowOf(ps, C.length, lr.rows, focus);
    out = ps.step === 'list' ? identFields.slice() : [];
    C.forEach(function (c, i) {
      out.push({ kind: 'action', row: rowOf(v, i), col: 3, len: Math.min(8, c.text.length), clr: undo,
        ent: function (u2) {
          if (ps.step === 'list') {
            ps.name = c.value; ps.rw = ps.trans = null;
            // The real unit refuses approaches from an expired database; the trainer warns and goes on.
            if (ps.kind === 'app' && expired(u2)) u2.flashMessage('OUTDATED DB');
          }
          else if (ps.step === 'rw') ps.rw = c.value;
          else ps.trans = c.value;
          next(u2, ps);
        } });
    });
    return out;
  }

  WP.aptBodies[7] = function (u, P, st, sub) { render(u, P, st, 7); };
  WP.aptBodies[8] = function (u, P, st, sub) { render(u, P, st, 8); };

  var baseFields = aptPage.fields, baseParts = aptPage.parts;
  aptPage.fields = function (u, sub, side) {
    var f = baseFields.call(this, u, sub, side);
    return sub === 7 || sub === 8 ? fields(u, sub, side, f) : f;
  };
  aptPage.parts = function (u, sub) {
    if (sub === 7) { var w = WP.state(u, NavDB.APT).w, h = w ? has(w.ident) : {}; return h.sid && h.star ? 2 : 1; }
    return baseParts ? baseParts(u, sub) : 1;
  };
  aptPage.onCursor = function (u, sub, side) {
    // On APT 7/8 the cursor starts on the first procedure.
    if (sub !== 7 && sub !== 8) return;
    var w = WP.state(u, NavDB.APT).w;
    if (!w || !has(w.ident)[kindOf(u, sub)]) return;
    var ps = sel(u, w, sub);
    reset(ps);
    side.fi = procs.names(w.ident, ps.kind).length ? baseFields.call(this, u, sub, side).length : 0;
  };

  KLN.pages.procSel = { has: has, sel: sel, choices: choices };
})();
