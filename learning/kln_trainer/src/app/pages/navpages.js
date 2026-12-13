// NAV 1-4 pages (left and right), Super NAV 1, the Direct To page, waypoint approval (the
// waypoint page shown for ENT, and the Duplicate Waypoint page) and the message page.
(function () {
  'use strict';
  var fmt = KLN.fmt, geo = KLN.geo, NavDB = KLN.NavDB, CDI = KLN.font5x7.CDI;
  var Screen = KLN.Screen, INV = Screen.INVERSE, FL = Screen.FLASH;
  var Cursor = KLN.pages.Cursor, WP = KLN.pages.wpt;

  // 11-character CDI: 5 dots, TO/FROM triangle, 5 dots, with the needle at one of 55 positions.
  // dev: -1 .. +1, positive = needle right.
  function cdi(dev, tofrom) {
    var p = Math.round((Math.max(-1, Math.min(1, dev)) + 1) / 2 * 54);
    var cell = Math.floor(p / 5), col = p % 5, out = '';
    for (var i = 0; i < 11; i++) {
      var base = i === 5 ? (tofrom === 'FROM' ? 2 : 1) : 0;
      out += i === cell ? String.fromCharCode(CDI.NEEDLE + base * 5 + col) : String.fromCharCode(0xE000 + base);
    }
    return out;
  }

  // Approach waypoints carry a suffix: -i (IAF), -f (FAF), -m (MAP), -h (missed approach hold).
  function suffix(w) {
    if (!w || w.proc !== 'APP') return '';
    return w.iaf ? '-i' : w.faf ? '-f' : w.map ? '-m' : w.mahp ? '-h' : '';
  }

  function legLine(u) {
    var n = u.nav;
    if (!n.to) return '';
    var arrow = n.wptAlert && !u.flashOn ? ' ' : '→';
    if (n.dct || !n.from || !n.from.ident) return fmt.padL('Đ' + arrow, 6) + n.to.ident;
    return fmt.pad(n.from.ident, 5) + arrow + n.to.ident;
  }

  function flagLine(P, row) { P.line(row, '  F L A G  '); P.attr(row, 2, 7, INV); }

  var nav1 = {
    render: function (u, P) {
      var n = u.nav;
      P.line(3, n.gpsValid ? 'GS   ' + fmt.padL(Math.round(n.gs), 4) + 'kt' : 'GS    ---kt');
      if (!n.valid) {
        flagLine(P, 1);
        P.line(2, 'DIS  --.-nm'); P.line(4, 'ETE   --:--'); P.line(5, 'BRG    ---*');
        return;
      }
      P.line(0, legLine(u));
      P.line(1, cdi(n.deviation(), n.tofrom));
      P.line(2, 'DIS  ' + fmt.dyn(n.dist, 4) + 'nm');
      P.line(4, 'ETE   ' + fmt.hmm(n.ete));
      P.line(5, 'BRG    ' + fmt.crs(n.mag(n.brgTrue)) + '*');
    }
  };

  // Super NAV 1: NAV 1 on both sides spreads the same data over the whole screen.
  function superNav1(u) {
    var s = u.screen, n = u.nav;
    function centre(row, text) { s.put(row, Math.max(0, Math.floor((23 - text.length) / 2)), text); }
    s.put(4, 1, n.gpsValid ? 'GS   ' + fmt.padL(Math.round(n.gs), 4) + 'kt' : 'GS    ---kt');
    if (!n.valid) {
      s.put(2, 7, ' F L A G ', INV);
      s.put(3, 1, 'DIS  --.-nm'); s.put(3, 13, 'ETE  --:--'); s.put(4, 13, 'BRG   ---*');
      return;
    }
    var alert = n.wptAlert && !u.flashOn;
    var to = n.to.ident + suffix(n.to);
    centre(0, n.dct || !n.from || !n.from.ident ? 'Đ' + (alert ? ' ' : '→') + to : n.from.ident + suffix(n.from) + ' ' + (alert ? ' ' : '→') + to);
    // The same 11 CDI symbols, one every other column.
    var bar = cdi(n.deviation(), n.tofrom);
    for (var i = 0; i < 11; i++) s.put(2, 1 + i * 2, bar.charAt(i));
    s.put(3, 1, 'DIS  ' + fmt.dyn(n.dist, 4) + 'nm');
    s.put(3, 13, 'ETE  ' + fmt.hmm(n.ete));
    s.put(4, 13, 'BRG   ' + fmt.crs(n.mag(n.brgTrue)) + '*');
  }

  var nav2 = {
    render: function (u, P) {
      var n = u.nav;
      P.line(0, 'PRESENT POS');
      if (!n.gpsValid) {
        P.line(2, '--- ---*fr'); P.line(3, '  ---- -nm'); P.line(4, "- --*--.--'"); P.line(5, "----*--.--'");
        return;
      }
      // Radial and distance from a nearby VOR (terminal VORs are not used here).
      var list = u.nearest(NavDB.VOR), ref = null;
      for (var i = 0; i < list.length && !ref; i++) if (list[i].wpt.cls !== 'T') ref = list[i];
      if (!ref) ref = list[0];
      if (ref) {
        var v = ref.wpt, mv = isFinite(v.magvar) ? v.magvar : geo.variationAt(v.lat, v.lon);
        P.line(2, fmt.pad(v.ident, 5) + fmt.crs(geo.toMag(geo.course(v.lat, v.lon, n.lat, n.lon), mv)) + '*fr');
        P.line(3, '     ' + fmt.dyn(ref.dist, 4) + 'nm');
      }
      P.line(4, geo.fmtLat(n.lat));
      P.line(5, geo.fmtLon(n.lon));
    }
  };

  // Minimum enroute safe altitude: from the aircraft to the active waypoint, then along the
  // rest of the flight plan to the destination. Worked out again only when something moves.
  function esa(u) {
    var n = u.nav, r = u.fpl.plans[0];
    var key = [n.act, r.length, Math.round(n.lat * 20), Math.round(n.lon * 20), n.to.ident].join(',');
    if (u.esaCache && u.esaCache.key === key) return u.esaCache.val;
    var val = KLN.msa.along(n.lat, n.lon, n.to.lat, n.to.lon) || 0;
    if (!n.obs && n.act >= 0 && r[n.act] === n.to) {
      var end = u.fpl.destIndex(0);
      for (var i = n.act + 1; i <= end; i++) val = Math.max(val, KLN.msa.along(r[i - 1].lat, r[i - 1].lon, r[i].lat, r[i].lon) || 0);
    }
    u.esaCache = { key: key, val: val };
    return val;
  }
  // With an HSI whose course the pilot sets by hand, the DTK flashes while that course is more
  // than 10 degrees away from it.
  function dtkOff(u) {
    var n = u.nav;
    if (u.settings.hsiSlew || n.obs || !n.valid) return false;
    return Math.abs(geo.norm180(u.hsiCrs - n.mag(n.dtkTrue))) > 10;
  }

  var nav3 = {
    render: function (u, P) {
      var n = u.nav;
      P.line(2, n.gpsValid && n.gs > 1 ? 'TK     ' + fmt.crs(n.mag(n.trk)) + '*' : 'TK     ---*');
      var msa = n.gpsValid ? KLN.msa.at(n.lat, n.lon) : null;
      P.line(4, 'MSA ' + (msa ? fmt.padL(msa, 5) : '-----') + 'ft');
      if (!n.valid) {
        P.line(1, 'DTK    ---*'); P.line(3, 'FLY - -.-nm'); P.line(5, 'ESA -----ft');
        return;
      }
      P.line(0, legLine(u));
      P.line(1, n.obs ? 'OBS:   ' + fmt.crs(n.obsCrs) + '*' : 'DTK    ' + fmt.crs(n.mag(n.dtkTrue)) + '*');
      if (dtkOff(u)) P.attr(1, 7, 4, FL);
      P.line(3, 'FLY ' + (n.xtk > 0 ? 'L ' : 'R ') + fmt.dyn(Math.abs(n.xtk), 3) + 'nm');
      var e = esa(u);
      P.line(5, 'ESA ' + (e ? fmt.padL(e, 5) : '-----') + 'ft');
    },
    // OBS mode: the inner knob sets the selected course (the KLN shows it on NAV 3).
    fields: function (u) {
      if (!u.nav.obs) return [];
      return [{ kind: 'choice', row: 1, col: 7, len: 3, inner: function (u2, d) {
        u2.nav.obsCrs = ((u2.nav.obsCrs - 1 + d) % 360 + 360) % 360 + 1; u2.nav.update(0);
      } }];
    }
  };

  // NAV 4: VNAV. Reach the selected altitude `offset` NM before the VNAV waypoint at `angle`.
  // Until VNAV is started the ANGLE line shows the angle straight from here to that point;
  // putting the cursor over ANGLE starts VNAV with it, and dialling another angle arms VNAV to
  // begin later (see Unit.vnavUpdate).
  function vnavWpts(u) { return u.fpl.plans[0].slice(Math.max(0, u.nav.act)); }
  var nav4 = {
    render: function (u, P) {
      var v = u.vnav, n = u.nav;
      var st = v.state || 'INACTV';
      if (st === 'IN') P.line(0, 'VNV IN' + fmt.padL(Math.floor(v.time / 60) + ':' + fmt.zero(Math.floor(v.time % 60), 2), 5));
      else if (st === 'ACTIVE') P.line(0, 'VNV' + fmt.padL(Math.round(v.advisory / 100) * 100, 6) + 'ft');
      else P.line(0, 'VNV ' + (st === 'ARMED' ? 'ARMED' : 'INACTV'));
      P.line(2, 'IND ' + fmt.zero(Math.max(0, Math.round((n.alt || 0) / 100) * 100), 5) + 'ft');
      P.line(3, 'SEL:' + fmt.zero(u.alt.sel, 5) + 'ft');
      var w = v.target;
      var off = (v.offset < 0 ? '+' : '-') + fmt.zero(Math.abs(v.offset), 2);
      P.line(4, (w ? fmt.pad(w.ident, 5) : '-----') + ':' + off + 'nm');
      var a = v.armed ? v.angle : (v.live || 0);
      P.line(5, 'ANGLE:' + (a < 0 ? '+' : '-') + Math.min(9.9, Math.abs(a)).toFixed(1) + '*');
    },
    fields: function (u) {
      var v = u.vnav;
      return [
        { kind: 'choice', row: 3, col: 4, len: 5, inner: function (u2, d) { u2.alt.sel = Math.max(0, Math.min(65000, u2.alt.sel + d * 100)); u2.alt.level = 0; } },
        { kind: 'choice', row: 4, col: 0, len: 5, inner: function (u2, d) {
          var list = vnavWpts(u2); if (!list.length) return;
          var i = list.indexOf(v.target); v.wpt = list[Math.max(0, Math.min(list.length - 1, (i < 0 ? list.length - 1 : i) + d))];
        } },
        { kind: 'choice', row: 4, col: 6, len: 3, inner: function (u2, d) { v.offset = Math.max(-99, Math.min(99, v.offset + d)); } },
        { kind: 'choice', row: 5, col: 6, len: 4, vnavAngle: true, inner: function (u2, d) {
          v.angle = Math.max(0, Math.min(9.9, Math.round((v.angle + d * 0.1) * 10) / 10));
          v.armed = v.angle > 0; v.alerted = false;
        } }
      ];
    }
  };

  var nav5 = {
    render: function (u, P, sub, side) { KLN.pages.map.nav5.render(u, P, sub, side); },
    fields: function (u, sub, side) { return KLN.pages.map.nav5.fields(u, sub, side); },
    onCursor: function (u, sub, side) { KLN.pages.map.nav5.onCursor(u, sub, side); }
  };

  var NAVS = [null, nav1, nav2, nav3, nav4, nav5];
  function navGroup() {
    return {
      render: function (u, P, sub, side) { NAVS[sub].render(u, P, sub, side); },
      fields: function (u, sub, side) { var p = NAVS[sub]; return p.fields ? p.fields(u, sub, side) : []; },
      onCursor: function (u, sub, side) { var p = NAVS[sub]; if (p.onCursor) p.onCursor(u, sub, side); }
    };
  }
  KLN.pages.add('L', 'NAV', navGroup());
  KLN.pages.add('R', 'NAV', navGroup());

  // ----- a waypoint page drawn for some waypoint (approval, Direct To) --------------------------
  function drawWpt(u, P, w, side) {
    P.put(0, 0, (u.nav.isActive(w) ? '→' : ' ') + w.ident);
    WP.byType[w.type].body(u, P, { w: w, nr: 0 }, 1, side);
  }
  function wptName(w) { return w.type === NavDB.APT ? 'APT 1' : fmt.pad(WP.TYPE_GROUP[w.type], 5); }

  // ----- waypoint approval ---------------------------------------------------------------------
  // u.confirm = { wpt, list, sel, top, step: 'dup' | 'page', side, accept(u, wpt), cancel(u) }
  var confirm = {
    // o: { wpt, side, typed (dialled character by character: check for duplicates), wtype,
    //      accept(u, wpt), cancel(u) }
    start: function (u, o) {
      var list = [o.wpt];
      if (o.typed) {
        list = u.db.lookup(o.wpt.ident, o.wtype === undefined ? null : o.wtype, u.nav.lat, u.nav.lon);
        if (list.indexOf(o.wpt) < 0) list.unshift(o.wpt);
      }
      u.confirm = { wpt: list[0], list: list, sel: 0, top: 0, step: list.length > 1 ? 'dup' : 'page',
        side: o.side, accept: o.accept, cancel: o.cancel || function () {} };
    },
    end: function (u, approved) {
      var c = u.confirm;
      u.confirm = null;
      if (!c) return;
      if (approved) c.accept(u, c.wpt); else c.cancel(u);
    },
    // Returns true when the event was used up.
    input: function (u, ev) {
      var c = u.confirm;
      if (ev.type === 'brightness') return false;
      if (ev.type === 'button' && ev.name === 'ENT') {
        if (c.step === 'dup') { c.wpt = c.list[c.sel]; c.step = 'page'; }
        else this.end(u, true);
        return true;
      }
      if (ev.type === 'button' && ev.name === 'CLR') { this.end(u, false); return true; }
      if (c.step === 'dup' && ev.type === 'knob' && ev.side === 'L') {
        if (ev.ring === 'outer') {
          c.sel = Math.max(0, Math.min(c.list.length - 1, c.sel + ev.dir));
          if (c.sel < c.top) c.top = c.sel;
          if (c.sel > c.top + 3) c.top = c.sel - 3;
        }
        return true;
      }
      // Anything else abandons the entry and is then handled normally.
      this.end(u, false);
      return false;
    }
  };
  var confirmPage = {
    render: function (u, P, sub, side) { drawWpt(u, P, u.confirm.wpt, side); },
    name: function (u) { return wptName(u.confirm.wpt); }
  };
  // Duplicate Waypoint page (left side): the waypoints sharing an identifier, nearest first.
  var dupPage = {
    render: function (u, P) {
      var c = u.confirm;
      P.line(0, fmt.pad(c.wpt.ident, 6) + fmt.padL(c.list.length, 5));
      P.line(1, '  TYPE AREA');
      for (var k = 0; k < 4; k++) {
        var w = c.list[c.top + k];
        if (!w) break;
        var on = c.top + k === c.sel;
        P.line(2 + k, fmt.pad(String(c.top + k + 1), 2) + NavDB.TYPE_NAMES[w.type] + '  ' + (w.user ? 'USR' : 'USA') + (on ? '?' : ''));
        if (on) P.attr(2 + k, 0, 11, INV);
      }
    },
    name: function () { return null; }
  };

  // ----- Direct To -------------------------------------------------------------------------------
  // D-> puts the Direct To page on the left with the cursor on the identifier, and the page of
  // that waypoint on the right. ENT starts navigation. An identifier dialled character by
  // character is approved first: ENT shows its page, ENT again starts navigation. D->, CLR, ENT
  // cancels Direct To. In OBS mode a second press of D-> changes DIRECT TO to ACTIVATE (make
  // the waypoint active without changing the selected course).
  var dct = {
    open: function (u) {
      var w = null, L = u.left, R = u.right, n = u.nav, r = u.fpl.plans[0];
      var rp = R.group().id, t = WP.GROUP_TYPE[rp], wasSuper = u.superNav5();
      // 1. FPL 0 on the left with the cursor over a waypoint.
      if (L.cursor && L.group().id === 'FPL' && L.sub() === 0) { var f = Cursor.current(u, L); if (f && f.wpt) w = f.wpt; }
      // 2. Super NAV 5 with the right inner knob pulled: the waypoint in its window.
      if (!w && wasSuper && u.scan && r.length) w = r[KLN.pages.map.scanIndex(u)];
      // 3. A waypoint page on the right.
      if (!w && !wasSuper) {
        if (rp === 'ACT' && r.length) w = r[u.actIdx !== null && u.actIdx !== undefined && u.actIdx < r.length ? u.actIdx : Math.max(0, n.act)];
        else if (t !== undefined) w = WP.state(u, t).w;
      }
      // 4. The active waypoint; past the missed approach point, the first missed approach waypoint.
      if (!w) {
        w = n.to;
        if (w && w.map && n.valid && n.tofrom === 'FROM' && n.act >= 0 && r[n.act] === w && r[n.act + 1]) w = r[n.act + 1];
      }
      var saved = { cursor: L.cursor, fi: L.fi, superMap: wasSuper, leftNav1: L.group().id === 'NAV' && L.sub() === 1 };
      if (L.edit) Cursor.off(u, L);
      if (R.cursor) Cursor.off(u, R);
      u.dctSaved = saved;
      u.dctWpt = u.dctOrig = w || null;
      u.dctActivate = false;
      u.overlay = 'DCT';
      L.cursor = true; L.fi = 0; L.edit = null;
    },
    render: function (u, P) {
      P.line(0, u.dctActivate && u.nav.obs ? 'ACTIVATE:' : 'DIRECT TO:');
      P.line(2, '   ' + (u.dctWpt ? u.dctWpt.ident : ''));
    },
    fields: function () {
      return [{
        kind: 'ident', row: 2, col: 3, len: 5,
        value: function (u) { return u.dctWpt ? u.dctWpt.ident : ''; },
        preview: function (u, w) { u.dctWpt = w; },
        commit: function (u, w) { u.dctWpt = w; dct.activate(u); },
        noMatch: function (u) { u.dctWpt = u.dctOrig; },
        revert: function (u) { u.dctWpt = u.dctOrig; },
        // Not dialled: the waypoint's page is already in view on the right, so ENT approves it.
        ent: function (u) { dct.activate(u); },
        clr: function (u) { u.dctWpt = u.dctOrig = null; }
      }];
    },
    name: function () { return null; },
    activate: function (u) {
      var w = u.dctWpt, s = u.dctSaved || {};
      // D->, CLR, ENT: cancel Direct To and go back to the flight plan.
      if (!w) { if (u.nav.dct) u.nav.cancelDirect(); u.closeOverlay(); return; }
      u.nav.directTo(w, u.dctActivate && u.nav.obs);
      u.vnav.wpt = null;
      u.closeOverlay();
      // The right side shows NAV 1, unless that would only repeat what is on the left.
      if (!s.superMap && !s.leftNav1) { Cursor.off(u, u.right); u.right.select('NAV', 1); }
    }
  };
  // Right side while the Direct To page is up: the page of the waypoint being chosen.
  var dctRight = {
    render: function (u, P, sub, side) { drawWpt(u, P, u.dctWpt, side); },
    name: function (u) { return wptName(u.dctWpt); }
  };

  // ----- Messages --------------------------------------------------------------------------------
  // The message page uses the whole width of the screen: newest message first, each wrapped to
  // 23 characters. MSG again shows the next page, then goes back to the pages underneath.
  var msg = {
    rows: function (u) {
      var rows = [];
      (u.messages || []).forEach(function (m, k) {
        if (k) rows.push('');
        m.split('\n').forEach(function (part) {
          var line = '';
          part.split(' ').forEach(function (word) {
            if (line && (line + ' ' + word).length > 23) { rows.push(line); line = word; }
            else line = line ? line + ' ' + word : word;
          });
          if (line) rows.push(line);
        });
      });
      return rows;
    },
    pages: function (u) { return Math.max(1, Math.ceil(this.rows(u).length / 6)); },
    render: function (u) {
      var s = u.screen, rows = this.rows(u);
      if (!rows.length) { s.put(2, 2, 'NO ACTIVE MESSAGES'); return; }
      var top = Math.min(u.msgPage || 0, this.pages(u) - 1) * 6;
      for (var i = 0; i < 6 && top + i < rows.length; i++) s.put(i, 0, rows[top + i]);
    }
  };

  KLN.pages.dct = dct;
  KLN.pages.dctRight = dctRight;
  KLN.pages.confirm = confirm;
  KLN.pages.confirmPage = confirmPage;
  KLN.pages.dupPage = dupPage;
  KLN.pages.msg = msg;
  KLN.pages.cdi = cdi;
  KLN.pages.nav4 = nav4;
  KLN.pages.superNav1 = superNav1;
  KLN.pages.suffix = suffix;
  KLN.pages.drawWpt = drawWpt;
})();
