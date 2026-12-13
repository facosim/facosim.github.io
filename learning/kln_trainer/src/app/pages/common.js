// Page framework: the page registry, the Pane (an 11-column window onto the screen), and the
// cursor / field editor shared by every page.
//
// A page is an object registered with KLN.pages.add(side, groupId, page):
//   render(u, P, sub, side)        draw rows 0-5 into the pane
//   fields(u, sub, side)  -> []    cursor fields, in outer-knob order (optional)
//   parts(u, sub)         -> n     number of "+" continuation pages for this sub-page (optional)
//   inner(u, dir, sub, side)       inner knob with the cursor off (scan etc.); return true if used
//   ent(u, sub, side) / clr(...)   buttons with the cursor off; return true if used
//
// Field kinds:
//   { kind:'ident', row, col, len:5, wtype, value(u) -> ident text,
//     preview(u, wpt) (optional, called while dialling), commit(u, wpt), noMatch(u, text) (optional),
//     revert(u) (optional, entry abandoned), confirm:false (optional, see below),
//     create:true (optional: an unknown identifier offers to create a user waypoint),
//     find(u, prefix) -> wpt and text(wpt) (optional: match something other than the ident,
//     such as the name) }
//   { kind:'choice', row, col, len, inner(u, dir), ent(u) (optional) }
//   { kind:'action', row, col, len, ent(u) }      (ENT does the action; the text flashes)
//   { kind:'text', row, col, len, chars (optional character set), value(u) -> text,
//     commit(u, text) }                           (free text, such as an airport remark)
// Any field may have clr(u), called for CLR while the cursor is on it.
//
// As on the real unit, a waypoint entered into a field has to be approved: ENT shows its
// waypoint page on the right side (after the Duplicate Waypoint page when the identifier is
// not unique) and a second ENT approves it. Fields with confirm:false (the ident on the
// waypoint pages themselves) take the waypoint as soon as it is dialled.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var Screen = KLN.Screen, fmt = KLN.fmt;
  var INV = Screen.INVERSE, FL = Screen.FLASH;

  var registry = { L: {}, R: {} };

  // width: 11 for a normal page; 23 for the pages that use the whole screen.
  function Pane(screen, side, width) { this.s = screen; this.c0 = side === 'L' ? 0 : 12; this.w = width || 11; }
  Pane.prototype.put = function (row, col, text, attr) {
    text = String(text);
    if (col < 0) { text = text.substr(-col); col = 0; }
    this.s.put(row, this.c0 + col, text.substr(0, Math.max(0, this.w - col)), attr);
  };
  Pane.prototype.line = function (row, text, attr) { this.put(row, 0, fmt.pad(text, this.w), attr); };
  Pane.prototype.attr = function (row, col, len, attr) {
    len = Math.min(len, this.w - col);
    if (len > 0) this.s.attr(row, this.c0 + col, len, attr);
  };
  Pane.prototype.lines = function (arr) { for (var i = 0; i < arr.length; i++) if (arr[i] !== null && arr[i] !== undefined) this.line(i, arr[i]); };

  // Character set the inner knob dials through: blank, digits, then letters.
  var ALPHABET = ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function nextChar(ch, dir) {
    var i = ALPHABET.indexOf(ch);
    if (i < 0) i = 0;
    return ALPHABET.charAt((i + dir + ALPHABET.length) % ALPHABET.length);
  }

  // Cursor state lives on the Side: side.fi (field index), side.edit (null or editor state).
  var Cursor = {
    // Fields of the page currently shown on this side.
    fields: function (u, side) {
      var p = u.pageOf(side);
      return p && p.fields ? p.fields(u, side.sub(), side) || [] : [];
    },
    on: function (u, side) {
      var f = this.fields(u, side);
      if (!f.length) return false;
      // The cursor comes on at the first field, unless the page says otherwise (onCursor).
      side.cursor = true;
      side.fi = 0;
      side.edit = null;
      var p = u.pageOf(side);
      if (p && p.onCursor) p.onCursor(u, side.sub(), side);
      return true;
    },
    off: function (u, side) {
      if (side.edit) this.finish(u, side, false);
      side.cursor = false;
      side.edit = null;
    },
    current: function (u, side) { var f = this.fields(u, side); return f[Math.min(side.fi, f.length - 1)]; },

    outer: function (u, side, dir) {
      var f = this.current(u, side);
      if (side.edit && f && f.kind === 'text') {
        side.edit.pos = Math.max(0, Math.min(f.len - 1, side.edit.pos + dir));
        return;
      }
      if (side.edit && f && f.kind === 'ident') {
        var e = side.edit;
        var np = e.pos + dir;
        if (np < 0) return;
        if (np >= f.len) {
          // Past the last character: the cursor moves on to the next field.
          var before = side.fi;
          this.finish(u, side, 'move');
          if (side.fi === before) side.fi = Math.min(this.fields(u, side).length - 1, side.fi + 1);
          return;
        }
        // Moving right keeps the completed character under the old position.
        if (dir > 0) e.buf = this.shown(u, f, e);
        e.pos = np;
        return;
      }
      if (side.edit) this.finish(u, side, false);
      var n = this.fields(u, side).length;
      side.fi = Math.max(0, Math.min(n - 1, side.fi + dir));
    },
    inner: function (u, side, dir) {
      var f = this.current(u, side);
      if (!f) return;
      if (f.kind === 'ident') {
        if (!side.edit) side.edit = { buf: fmt.pad(f.value(u) || '', f.len), pos: 0, orig: f.value(u) };
        var e = side.edit;
        e.buf = this.shown(u, f, e);
        e.buf = e.buf.substr(0, e.pos) + nextChar(e.buf.charAt(e.pos), dir) + ' '.repeat(f.len - e.pos - 1);
        var m = this.match(u, f, e);
        if (m && f.preview) f.preview(u, m);
      } else if (f.kind === 'text') {
        if (!side.edit) side.edit = { buf: fmt.pad(f.value(u) || '', f.len), pos: 0 };
        var t = side.edit, set = f.chars || ALPHABET, k = Math.max(0, set.indexOf(t.buf.charAt(t.pos)));
        t.buf = t.buf.substr(0, t.pos) + set.charAt((k + dir + set.length) % set.length) + t.buf.substr(t.pos + 1);
      } else if (f.kind === 'choice' && f.inner) {
        f.inner(u, dir);
      }
    },
    // The text in the field while editing: typed characters plus the database completion.
    shown: function (u, f, e) {
      var m = this.match(u, f, e);
      return m ? fmt.pad(f.text ? f.text(m) : m.ident, f.len) : e.buf;
    },
    match: function (u, f, e) {
      var prefix = e.buf.substr(0, e.pos + 1).replace(/\s+$/, '');
      if (!prefix) return null;
      if (f.find) return f.find(u, prefix);
      return u.db.prefixFirst(prefix, f.wtype === undefined ? null : f.wtype, u.nav.lat, u.nav.lon);
    },
    // End an edit. how: true (ENT was pressed), 'move' (the outer knob moved the cursor on) or
    // false (the cursor was switched off).
    finish: function (u, side, how) {
      var f = this.current(u, side), e = side.edit, byEnt = how === true;
      side.edit = null;
      if (f && e && f.kind === 'text') { if (byEnt) f.commit(u, e.buf.replace(/\s+$/, '')); return; }
      if (!f || !e || f.kind !== 'ident') return;
      var m = this.match(u, f, e), text = e.buf.replace(/\s+$/, '');
      if (f.confirm === false) {
        if (m) f.commit(u, m, how);
        else if (f.noMatch) f.noMatch(u, text, how);
        return;
      }
      // Anywhere else an entry only counts once ENT is pressed, and then it has to be approved.
      if (!byEnt) { if (f.revert) f.revert(u); return; }
      if (!m) {
        if (f.noMatch) f.noMatch(u, text, true); else if (f.revert) f.revert(u);
        if (!text) return;
        // In a flight plan an identifier that is not in the database brings up a page on the
        // right to create it as a user waypoint; once created it is entered like any other.
        if (f.create && !u.overlay) KLN.pages.wpt.create(u, text, function (u2, w) { f.commit(u2, w, true); });
        else u.flashMessage('NO SUCH WPT');
        return;
      }
      KLN.pages.confirm.start(u, { wpt: m, side: side, typed: true, wtype: f.wtype,
        accept: function (u2, w) { f.commit(u2, w, true); },
        cancel: function (u2) { if (f.revert) f.revert(u2); } });
    },
    ent: function (u, side) {
      var f = this.current(u, side);
      if (!f) return false;
      if (f.kind === 'ident') {
        if (side.edit) { this.finish(u, side, true); return true; }
        if (f.ent) { f.ent(u); return true; }
        return false;
      }
      if (f.kind === 'text' && side.edit) { this.finish(u, side, true); return true; }
      if (f.ent) { f.ent(u); return true; }
      return false;
    },
    clr: function (u, side) {
      var f = this.current(u, side);
      if (side.edit) {
        // CLR while dialling restores what was there before.
        side.edit = null;
        if (f && f.revert) f.revert(u);
        return true;
      }
      if (f && f.clr) { f.clr(u); return true; }
      return false;
    },

    // Draw the cursor over the pane after the page has rendered.
    draw: function (u, side, P) {
      if (!side.cursor) return;
      var f = this.current(u, side);
      if (!f || f.row < 0 || !f.len) return;
      var c = u.confirm;
      if (c && c.side === side && f.kind === 'ident') {
        // Waiting for approval: the entered identifier flashes in the field.
        P.put(f.row, f.col, fmt.pad(f.text ? f.text(c.wpt) : c.wpt.ident, f.len), INV | FL);
        return;
      }
      if (f.kind === 'text' && side.edit) {
        P.put(f.row, f.col, side.edit.buf, INV);
        P.attr(f.row, f.col + side.edit.pos, 1, INV | FL);
      } else if (f.kind === 'ident' && side.edit) {
        var e = side.edit, text = this.shown(u, f, e);
        P.put(f.row, f.col, text, INV);
        P.attr(f.row, f.col + e.pos, 1, INV | FL);
      } else if (f.kind === 'ident') {
        P.attr(f.row, f.col, f.len, INV);
        P.attr(f.row, f.col, 1, INV | FL);
      } else if (f.kind === 'action') {
        P.attr(f.row, f.col, f.len, INV | FL);
      } else {
        P.attr(f.row, f.col, f.len, INV);
      }
    }
  };

  KLN.pages = {
    add: function (side, id, page) { registry[side][id] = page; },
    get: function (side, id) { return registry[side][id] || null; },
    Pane: Pane,
    Cursor: Cursor,
    ALPHABET: ALPHABET
  };
})();
