// KLN 90B unit: power-up sequence, the two page sides, the pages that take over the display
// (Direct To, messages, altitude, waypoint approval, Super NAV 1 and 5), input dispatch to pages
// and the cursor editor, messages and alerts, and the status line.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var Screen = KLN.Screen, fmt = KLN.fmt, NavDB = KLN.NavDB;
  var INV = Screen.INVERSE, FL = Screen.FLASH;
  var Pages = KLN.pages, Cursor = KLN.pages.Cursor;

  // Page groups in knob order (clockwise), with the sub-page numbers each one has.
  function range(a, b) { var r = []; for (var i = a; i <= b; i++) r.push(i); return r; }
  var LEFT_GROUPS = [
    { id: 'TRI', subs: range(0, 6) },
    { id: 'MOD', subs: range(1, 2) },
    { id: 'FPL', subs: range(0, 25) },
    { id: 'NAV', subs: range(1, 5) },
    { id: 'CAL', subs: range(1, 7) },
    { id: 'STA', subs: range(1, 5) },
    { id: 'SET', subs: range(0, 9) },
    { id: 'OTH', subs: range(1, 10) }
  ];
  var RIGHT_GROUPS = [
    { id: 'CTR', subs: range(1, 2) },
    { id: 'REF', subs: [1] },
    { id: 'ACT', subs: range(1, 8) },
    { id: 'D/T', subs: range(1, 4) },
    { id: 'NAV', subs: range(1, 5) },
    { id: 'APT', subs: range(1, 8) },
    { id: 'VOR', subs: [1] },
    { id: 'NDB', subs: [1] },
    { id: 'INT', subs: [1] },
    { id: 'SUP', subs: [1] }
  ];
  var SINGLE = { VOR: 1, NDB: 1, INT: 1, SUP: 1, REF: 1 };

  // Page name on the status line: 5 characters, e.g. "NAV 1", "FPL10", "APT+3", "VOR  ".
  function pageName(id, n, more) {
    if (SINGLE[id]) return fmt.pad(id, 5);
    var s = String(n);
    return s.length >= 2 ? (id + s).substr(0, 5) : id + (more ? '+' : ' ') + s;
  }

  function Side(id, groups, startGroup, startSub) {
    this.id = id;
    this.groups = groups;
    this.g = groups.findIndex(function (x) { return x.id === startGroup; });
    this.subIndex = groups.map(function () { return 0; });
    this.subIndex[this.g] = groups[this.g].subs.indexOf(startSub);
    this.cursor = false;
    this.fi = 0;
    this.edit = null;
    this.part = 0;            // continuation page ("APT+3") within the current sub-page
  }
  Side.prototype.group = function () { return this.groups[this.g]; };
  Side.prototype.sub = function () { return this.group().subs[this.subIndex[this.g]]; };
  Side.prototype.select = function (groupId, sub) {
    var g = this.groups.findIndex(function (x) { return x.id === groupId; });
    if (g < 0) return;
    this.g = g;
    var i = this.groups[g].subs.indexOf(sub);
    if (i >= 0) this.subIndex[g] = i;
    this.part = 0;
  };
  Side.prototype.turnOuter = function (dir) {
    var n = this.groups.length;
    this.g = (this.g + dir + n) % n;
    this.part = 0;
  };
  // parts: number of continuation pages of the current sub-page.
  Side.prototype.turnInner = function (dir, partsOf) {
    var parts = partsOf(this.sub());
    if (dir > 0 && this.part < parts - 1) { this.part++; return; }
    if (dir < 0 && this.part > 0) { this.part--; return; }
    var n = this.group().subs.length;
    this.subIndex[this.g] = (this.subIndex[this.g] + dir + n) % n;
    this.part = dir < 0 ? Math.max(0, partsOf(this.sub()) - 1) : 0;
  };

  // The message page covers both sides: neither side has fields or a page of its own.
  var MSG_STUB = { render: function () {} };

  // KLN 900 SAVE page (right side): a user waypoint at the present position (Pilot's Guide
  // 5.4.6). The ident comes filled with the first unused USR01-USR99 / US100-US999; ENT saves
  // it as a SUP waypoint, or asks OVERWRITE? when a user SUP waypoint has that name.
  var SAVE_PAGE = {
    render: function (u, P) {
      var sv = u.saveWpt;
      P.line(0, 'SAVE WPT AT');
      P.line(1, KLN.geo.fmtLat(sv.lat));
      P.line(2, KLN.geo.fmtLon(sv.lon));
      if (sv.overwrite) P.line(3, 'OVERWRITE?');
      P.line(4, 'IDENT:' + sv.ident);
    },
    name: function () { return 'SAVE '; },
    fields: function (u) {
      return [{ kind: 'text', row: 4, col: 6, len: 5, chars: ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        value: function (u2) { return u2.saveWpt.ident; },
        commit: function (u2, text) {
          if (!text) return;
          if (text !== u2.saveWpt.ident) { u2.saveWpt.ident = text; u2.saveWpt.overwrite = false; }
          u2.saveNow();
        },
        ent: function (u2) { u2.saveNow(); },
        clr: function (u2) { if (u2.saveWpt.overwrite) u2.saveWpt.overwrite = false; else u2.closeOverlay(); } }];
    },
    ent: function (u) { u.saveNow(); return true; },
    clr: function (u) { u.closeOverlay(); return true; }
  };

  function Unit(opts) {
    opts = opts || {};
    this.screen = new Screen();
    this.db = opts.db || KLN.navdb;
    this.sim = opts.sim || new KLN.Sim();
    this.fpl = opts.fpl || new KLN.FlightPlans(this.db);
    var self = this;
    this.nav = new KLN.Nav(function () { return self.fpl.plans[0]; });
    this.nav.db = this.db;
    this.vnav = { wpt: null, offset: 0, angle: 3.0, armed: false, live: 0, alerted: false };
    this.alt = { baro: 29.92, alert: false, warn: 300, sel: Math.round(this.sim.alt / 100) * 100, level: 0 };
    this.powerSwitch = false;
    this.brightness = 0.8;
    this.state = 'off';          // off | welcome | selftest | database | run
    this.timer = 0;
    this.left = new Side('L', LEFT_GROUPS, 'NAV', 2);
    this.right = new Side('R', RIGHT_GROUPS, 'APT', 4);
    this.scan = false;
    this.overlay = null;         // null | 'MSG' | 'ALT' | 'DCT' | 'SAVE' (KLN 900)
    this.confirm = null;         // a waypoint waiting for approval (see KLN.pages.confirm)
    this.flashOn = true;
    this.flashTimer = 0;
    this.msgText = ''; this.msgTimer = 0;
    this.messages = []; this.msgPage = 0;
    this.gpsTimer = 0;
    this.gpsAcquireTime = opts.gpsAcquireTime === undefined ? 12 : opts.gpsAcquireTime;
    this.nearCache = {};
    this.log = [];
    this.hsiCrs = 360;           // course set on the HSI when it does not follow the GPS
    this.remarks = KLN.storage.get('remarks', {}) || {};
    // The four lines of the turn-on page the owner can write on.
    var lines = KLN.storage.get('turnon', null);
    this.turnOn = [0, 1, 2, 3].map(function (i) { return lines && typeof lines[i] === 'string' ? lines[i].substr(0, 23) : ''; });
    this.welcomeEdit = null; this.stFi = 3;
    // SET page values, plus the trainer options kept on the web page (HSI, heliports).
    var saved = KLN.storage.get('settings', {}) || {};
    this.settings = {};
    var DEF = Unit.DEFAULT_SETTINGS;
    Object.keys(DEF).forEach(function (k) { self.settings[k] = saved[k] !== undefined ? saved[k] : DEF[k]; });
    if (saved.ver !== DEF.ver) {
      // Older saves: these three now use the real unit's ranges, and the zone list gained an entry.
      this.settings.volume = DEF.volume; this.settings.nearLen = DEF.nearLen; this.settings.htAbove = DEF.htAbove;
      if (saved.zone >= 2) this.settings.zone = saved.zone + 1;
      this.settings.ver = DEF.ver;
    }
    this.nav.turnAnticipation = this.settings.turnAnt;
    this.nav.cdiScale = this.settings.cdiScale;
    // Flight timer and unit counters (STA 4, D/T 4).
    this.flightTime = 0; this.depTime = null;
    this.stats = KLN.storage.get('stats', null) || { hours: 0, cycles: 0 };
  }
  Unit.DEFAULT_SETTINGS = {
    ver: 2, nearLen: 1000, nearSfc: 'HS', timerMode: 'GS', htAlert: false, htAbove: 800, turnAnt: true,
    baroUnits: 'IN', suaAlert: false, volume: 50, hsiSlew: true, showHeli: false, showWater: false,
    cdiScale: 5, zone: 0
  };
  Unit.prototype.saveSettings = function () {
    KLN.storage.set('settings', this.settings);
    this.nav.turnAnticipation = this.settings.turnAnt;
    this.nav.cdiScale = this.settings.cdiScale;
    this.nearCache = {};
  };

  // ----- helpers used by pages -------------------------------------------------------------
  // Nearest list of a type. Airports must have a runway meeting the SET 3 criteria.
  Unit.prototype.nearest = function (type) {
    var c = this.nearCache[type], now = this.clock || 0;
    if (c && now - c.t < 1 && Math.abs(c.lat - this.nav.lat) < 0.01 && Math.abs(c.lon - this.nav.lon) < 0.01) return c.list;
    var filter = null, st = this.settings;
    if (type === NavDB.APT) {
      filter = function (w) {
        return (w.runways || []).some(function (r) {
          var hard = r.surface === 'A' || r.surface === 'C' || r.surface === 'L';
          return r.length >= st.nearLen && (st.nearSfc === 'HS' || hard);
        });
      };
    }
    var list = isFinite(this.nav.lat) ? this.db.nearest(type, this.nav.lat, this.nav.lon, 9, 200, filter) : [];
    this.nearCache[type] = { t: now, lat: this.nav.lat, lon: this.nav.lon, list: list };
    return list;
  };
  // A short status-line text ("NO SUCH WPT"), shown for a few seconds in place of the mode.
  Unit.prototype.flashMessage = function (text) { this.msgText = text; this.msgTimer = 2.5; };
  Unit.prototype.closeOverlay = function () {
    if (this.overlay === 'DCT') {
      var s = this.dctSaved || {};
      this.left.edit = null; this.left.cursor = !!s.cursor; this.left.fi = s.fi || 0;
      this.dctWpt = this.dctOrig = null; this.dctSaved = null;
    }
    if (this.overlay === 'ALT') {
      this.left.cursor = this.altSaved ? this.altSaved.l : false; this.left.fi = this.altSaved ? this.altSaved.lfi : 0;
      this.right.cursor = this.altSaved ? this.altSaved.r : false; this.right.fi = this.altSaved ? this.altSaved.rfi : 0;
      this.left.edit = this.right.edit = null;
    }
    if (this.overlay === 'SAVE') {
      var sv = this.saveWpt || {};
      this.right.edit = null; this.right.cursor = !!sv.cursor; this.right.fi = sv.fi || 0;
      this.saveWpt = null;
    }
    if (this.overlay === 'MSG') {
      // Messages go away once every page of them has been shown.
      if (this.msgPage >= Pages.msg.pages(this) - 1) this.messages = [];
      this.msgNew = false; this.msgPage = 0;
    }
    this.overlay = null;
  };
  // Queue a message for the message page (newest first) and light the MSG prompt.
  Unit.prototype.addMessage = function (text) {
    var i = this.messages.indexOf(text);
    if (i >= 0) this.messages.splice(i, 1);
    this.messages.unshift(text);
    this.msgNew = true;
  };
  Unit.prototype.saveUser = function () {
    var KEYS = ['type', 'ident', 'name', 'lat', 'lon', 'freq', 'magvar', 'elev', 'runways', 'city', 'cls'];
    KLN.storage.set('userwpts', this.db.userWaypoints().map(function (w) {
      var o = {};
      KEYS.forEach(function (k) { if (w[k] !== undefined) o[k] = w[k]; });
      return o;
    }));
    this.nearCache = {};
  };
  Unit.prototype.both = function (sub) {
    return !this.overlay && !this.confirm && this.left.group().id === 'NAV' && this.left.sub() === sub &&
      this.right.group().id === 'NAV' && this.right.sub() === sub;
  };
  // Super NAV 1 / Super NAV 5: the same NAV page on both sides with nothing else over them.
  Unit.prototype.superNav1 = function () { return this.both(1); };
  Unit.prototype.superNav5 = function () { return this.both(5); };
  Unit.prototype.showsNav4 = function () {
    return this.overlay === 'ALT' || (this.right.group().id === 'NAV' && this.right.sub() === 4) ||
      (!this.overlay && this.left.group().id === 'NAV' && this.left.sub() === 4);
  };
  Unit.prototype.pageOf = function (side) {
    var isLeft = side === this.left, c = this.confirm;
    if (this.overlay === 'MSG') return MSG_STUB;
    if (c && isLeft && c.step === 'dup') return Pages.dupPage;
    if (c && !isLeft && c.step === 'page') return Pages.confirmPage;
    if (this.overlay === 'ALT') return isLeft ? Pages.alt.left : Pages.alt.right;
    if (this.overlay === 'SAVE' && !isLeft) return SAVE_PAGE;
    if (this.overlay === 'DCT') {
      if (isLeft) return Pages.dct;
      if (this.dctWpt) return Pages.dctRight;
    }
    if (this.superNav5()) return isLeft ? Pages.map.superLeft : Pages.map.superRight;
    return Pages.get(side.id, side.group().id);
  };
  Unit.prototype.partsOf = function (side) {
    var p = this.pageOf(side), self = this;
    return function (sub) { return p && p.parts ? p.parts(self, sub) : 1; };
  };
  Unit.prototype.sideName = function (side) {
    var p = this.pageOf(side), parts = p && p.parts ? p.parts(this, side.sub()) : 1;
    var nm = p && p.name ? p.name(this, side) : null;
    if (nm) return nm;
    return pageName(side.group().id, side.sub(), parts > 1);
  };

  // ----- input ------------------------------------------------------------------------------
  Unit.prototype.handle = function (ev) {
    this.log.unshift(describe(ev));
    if (this.log.length > 8) this.log.pop();

    if (ev.type === 'power') {
      this.powerSwitch = !this.powerSwitch;
      if (this.powerSwitch) this.powerOn(); else this.powerOff();
      return;
    }
    if (ev.type === 'brightness') { this.brightness = Math.max(0, Math.min(1, this.brightness + ev.dir * 0.05)); return; }
    if (ev.type === 'pull') { this.scan = !this.scan; return; }

    if (this.state === 'welcome') return this.welcomeInput(ev);
    if (this.state === 'selftest') return this.selfTestInput(ev);
    if (this.state === 'database') {
      if (ev.type === 'button' && ev.name === 'ENT') this.enterRun();
      return;
    }
    if (this.state !== 'run') return;

    // A waypoint waiting for approval takes ENT and CLR; anything else abandons it.
    if (this.confirm && Pages.confirm.input(this, ev)) return;
    if (ev.type === 'knob') return this.knob(ev.side === 'L' ? this.left : this.right, ev.ring, ev.dir);
    if (ev.type === 'button') return this.button(ev.name);
  };

  Unit.prototype.powerOn = function () {
    this.state = 'welcome'; this.timer = 4; this.welcomeEdit = null; this.stFi = 3;
    this.gpsTimer = 0; this.nav.gpsValid = false;
    this.overlay = null; this.confirm = null; this.messages = []; this.msgNew = false; this.msgPage = 0;
    this.vnav.armed = false; this.vnav.started = false;
    this.stats.cycles++; this.flightTime = 0; this.depTime = null; KLN.storage.set('stats', this.stats);
    // SIDs, STARs and approaches are dropped from FPL 0 when the unit was off for over 5 minutes.
    var last = KLN.storage.get('lastOn', 0);
    if (last && Date.now() - last > 5 * 60000 && this.fpl.dropProcs()) this.nav.routeChanged();
    KLN.storage.set('lastOn', Date.now()); this.onTimer = 0;
  };
  Unit.prototype.powerOff = function () {
    this.state = 'off'; this.overlay = null; this.confirm = null; this.welcomeEdit = null;
    Cursor.off(this, this.left); Cursor.off(this, this.right);
    this.nav.gpsValid = false;
    KLN.storage.set('lastOn', Date.now());
  };

  // Turn-on page: left CRSR starts writing on its four lines. The left inner knob picks the
  // character, the left outer knob moves along the line, ENT approves the line and goes to the
  // next one, left CRSR ends.
  Unit.prototype.welcomeInput = function (ev) {
    var e = this.welcomeEdit, A = Pages.ALPHABET;
    if (ev.type === 'button' && ev.name === 'CRSR_L') {
      if (e) { this.welcomeEdit = null; this.timer = Math.max(this.timer, 1.5); }
      else this.welcomeEdit = { line: 0, pos: 0, buf: fmt.pad(this.turnOn[0], 23) };
      return;
    }
    if (!e) return;
    if (ev.type === 'knob' && ev.side === 'L') {
      if (ev.ring === 'outer') e.pos = Math.max(0, Math.min(22, e.pos + ev.dir));
      else {
        var i = Math.max(0, A.indexOf(e.buf.charAt(e.pos)));
        e.buf = e.buf.substr(0, e.pos) + A.charAt((i + ev.dir + A.length) % A.length) + e.buf.substr(e.pos + 1);
      }
    } else if (ev.type === 'button' && ev.name === 'CLR') {
      e.buf = fmt.pad('', 23); e.pos = 0;
    } else if (ev.type === 'button' && ev.name === 'ENT') {
      this.turnOn[e.line] = e.buf.replace(/\s+$/, '');
      KLN.storage.set('turnon', this.turnOn);
      if (e.line >= 3) { this.welcomeEdit = null; this.timer = Math.max(this.timer, 1.5); return; }
      e.line++; e.pos = 0; e.buf = fmt.pad(this.turnOn[e.line], 23);
    }
  };

  // Self-test page: the right outer knob moves between the time zone, the altimeter setting and
  // APPROVE?; the right inner knob changes the value under the cursor; ENT on APPROVE? goes on.
  Unit.prototype.selfTestInput = function (ev) {
    var mb = this.settings.baroUnits === 'MB', Z = Pages.calc.ZONES;
    if (ev.type === 'knob' && ev.side === 'R') {
      if (ev.ring === 'outer') { this.stFi = Math.max(0, Math.min(3, this.stFi + ev.dir)); return; }
      if (this.stFi === 0) { this.settings.zone = ((this.settings.zone || 0) + ev.dir + Z.length) % Z.length; this.saveSettings(); }
      else if (this.stFi === 1 || this.stFi === 2) {
        var step = this.stFi === 1 ? (mb ? 10 / 33.8639 : 1) : (mb ? 1 / 33.8639 : 0.01);
        this.alt.baro = Math.round(Math.max(28, Math.min(31, this.alt.baro + ev.dir * step)) * 10000) / 10000;
      }
      return;
    }
    if (ev.type === 'button' && ev.name === 'ENT') {
      if (this.stFi < 3) { this.stFi++; return; }
      this.state = 'database';
    }
  };

  // After the database page: NAV 2 on the left; on the right the page of the waypoint that was
  // active when the unit was last switched off (the nearest airport when there was none).
  Unit.prototype.enterRun = function () {
    this.state = 'run';
    this.left.select('NAV', 2); this.left.cursor = false; this.left.edit = null;
    this.right.cursor = false; this.right.edit = null;
    var last = KLN.storage.get('lastActive', null), w = null;
    if (last && last.ident) w = this.db.lookup(last.ident, last.type, last.lat, last.lon)[0] || null;
    if (!w) { var near = this.db.nearest(NavDB.APT, this.sim.lat, this.sim.lon, 1, 200)[0]; w = near ? near.wpt : null; }
    if (w) {
      this.right.select(Pages.wpt.TYPE_GROUP[w.type], w.type === NavDB.APT ? 4 : 1);
      Pages.wpt.show(this, w.type, w, 0);
    }
    var exp = fmt.cycleExpiry((this.db.meta || {}).cycle);
    if (exp && exp.getTime() < Date.now()) this.addMessage('DATA BASE OUT OF DATE\nALL DATA MUST BE\nCONFIRMED BEFORE USE');
  };

  Unit.prototype.knob = function (side, ring, dir) {
    if (this.overlay === 'MSG') return;
    if (side === this.right && this.overlay === 'DCT') return;
    if (side === this.right && this.overlay === 'ALT' && !side.cursor) return;
    if (side === this.right && this.overlay === 'SAVE' && !side.cursor) this.closeOverlay();
    if (side.cursor) {
      if (ring === 'outer') Cursor.outer(this, side, dir); else Cursor.inner(this, side, dir);
      return;
    }
    // Super NAV 5 with the right inner knob pulled: scan the flight plan in the window.
    if (side === this.right && ring === 'inner' && this.scan && this.superNav5()) { Pages.map.scan(this, dir); return; }
    if (ring === 'outer') { side.turnOuter(dir); return; }
    var p = this.pageOf(side);
    if (p && p.inner && p.inner(this, dir, side.sub(), side)) return;
    side.turnInner(dir, this.partsOf(side));
  };

  Unit.prototype.button = function (name) {
    var L = this.left, R = this.right;
    switch (name) {
      case 'CRSR_L':
        if (this.overlay === 'ALT' || this.overlay === 'MSG') break;
        if (this.overlay === 'DCT') { this.closeOverlay(); break; }
        if (L.cursor) Cursor.off(this, L); else Cursor.on(this, L);
        break;
      case 'CRSR_R':
        if (this.overlay === 'MSG' || this.overlay === 'DCT') break;
        if (R.cursor) Cursor.off(this, R); else Cursor.on(this, R);
        break;
      case 'DCT':
        if (this.overlay === 'DCT') {
          // OBS mode: a second press changes DIRECT TO into ACTIVATE (keep the selected course).
          if (this.nav.obs) this.dctActivate = !this.dctActivate; else this.closeOverlay();
        } else { if (this.overlay) this.closeOverlay(); Pages.dct.open(this); }
        break;
      case 'MSG':
        if (this.overlay === 'MSG') {
          if (this.msgPage + 1 < Pages.msg.pages(this)) this.msgPage++; else this.closeOverlay();
        } else { if (this.overlay) this.closeOverlay(); this.overlay = 'MSG'; this.msgPage = 0; this.msgNew = false; }
        break;
      case 'ALT':
        if (this.overlay === 'ALT') { this.closeOverlay(); break; }
        if (this.overlay) this.closeOverlay();
        if (L.edit) Cursor.off(this, L);
        if (R.edit) Cursor.off(this, R);
        this.altSaved = { l: L.cursor, lfi: L.fi, r: R.cursor, rfi: R.fi };
        this.overlay = 'ALT';
        L.cursor = true; L.fi = 0; L.edit = null; R.cursor = false; R.fi = 0;
        break;
      // KLN 900 keys: OBS (LEG / OBS mode), NRST (nearest airport) and SAVE.
      case 'OBS':
        if (!this.nav.setObs(!this.nav.obs, this.settings.hsiSlew ? undefined : this.hsiCrs)) this.flashMessage('NO ACTV WPT');
        break;
      case 'NRST':
        if (this.overlay) this.closeOverlay();
        this.showNearestAirport();
        break;
      case 'SAVE':
        if (this.overlay === 'SAVE') { this.closeOverlay(); break; }
        if (!this.nav.gpsValid) { this.flashMessage('NO GPS POSN'); break; }
        if (this.overlay) this.closeOverlay();
        if (R.edit) Cursor.off(this, R);
        this.saveWpt = { lat: this.nav.lat, lon: this.nav.lon, ident: this.nextUserIdent(), overwrite: false, cursor: R.cursor, fi: R.fi };
        this.overlay = 'SAVE';
        R.cursor = true; R.fi = 0; R.edit = null;
        break;
      case 'CLR':
        if (this.overlay === 'MSG' || this.overlay === 'ALT') { this.closeOverlay(); break; }
        if (this.overlay === 'DCT') { Cursor.clr(this, L); break; }
        if (R.cursor && Cursor.clr(this, R)) break;
        if (L.cursor && Cursor.clr(this, L)) break;
        if (this.superNav5()) { Pages.map.declutter(this); break; }
        this.pageButton('clr');
        break;
      case 'ENT':
        if (this.overlay === 'MSG') {
          // MSG then ENT: the nearest airport, for an emergency.
          this.closeOverlay();
          this.showNearestAirport();
          break;
        }
        if (this.overlay === 'ALT') { this.closeOverlay(); break; }
        if (this.overlay === 'DCT') { Cursor.ent(this, L); break; }
        if (R.cursor && Cursor.ent(this, R)) break;
        if (L.cursor && Cursor.ent(this, L)) break;
        this.pageButton('ent');
        break;
    }
  };
  Unit.prototype.pageButton = function (which) {
    var sides = [this.right, this.left];
    for (var i = 0; i < 2; i++) {
      var p = this.pageOf(sides[i]);
      if (p && p[which] && p[which](this, sides[i].sub(), sides[i])) return true;
    }
    return false;
  };
  Unit.prototype.nextUserIdent = function () {
    var used = {};
    this.db.userWaypoints().forEach(function (w) { used[w.ident] = 1; });
    for (var i = 1; i < 1000; i++) {
      var id = i < 100 ? 'USR' + fmt.zero(i, 2) : 'US' + i;
      if (!used[id]) return id;
    }
    return 'USR01';
  };
  Unit.prototype.saveNow = function () {
    var sv = this.saveWpt;
    if (!sv || !sv.ident) return;
    var old = this.db.userWaypoints().filter(function (w) { return w.type === NavDB.SUP && w.ident === sv.ident; })[0];
    if (old && !sv.overwrite) { sv.overwrite = true; return; }
    var w = old;
    if (old) { old.lat = sv.lat; old.lon = sv.lon; this.db.rebuild(); }
    else {
      w = { type: NavDB.SUP, ident: sv.ident, name: '', lat: sv.lat, lon: sv.lon };
      if (!this.db.addUser(w)) { this.flashMessage('USR DB FULL'); return; }
    }
    this.saveUser();
    this.closeOverlay();
    Cursor.off(this, this.right);
    this.right.select('SUP', 1);
    Pages.wpt.show(this, NavDB.SUP, w, 0);
  };
  Unit.prototype.showNearestAirport = function () {
    var list = this.nearest(NavDB.APT);
    if (!list.length) { this.flashMessage('NO NEAREST APT'); return; }
    Cursor.off(this, this.right);
    this.right.select('APT', 1);
    Pages.wpt.show(this, NavDB.APT, list[0].wpt, 1);
  };
  // Is the unit waiting for ENT? (The status line then flashes "ENT".)
  Unit.prototype.entExpected = function () {
    if (this.confirm) return true;
    var sides = [this.left, this.right];
    for (var i = 0; i < 2; i++) {
      var side = sides[i];
      if (!side.cursor) continue;
      var f = Cursor.current(this, side);
      if (!f) continue;
      if (f.kind === 'action' && f.len && f.ent) return true;
      if ((f.kind === 'ident' || f.kind === 'text') && side.edit) return true;
    }
    return false;
  };

  // ----- time step --------------------------------------------------------------------------
  Unit.prototype.update = function (dt) {
    var flashed = false, self = this;
    this.clock = (this.clock || 0) + dt;
    this.flashTimer += dt;
    if (this.flashTimer >= 0.5) { this.flashTimer -= 0.5; this.flashOn = !this.flashOn; flashed = true; }
    if (this.msgTimer > 0) this.msgTimer -= dt;

    if (this.state === 'welcome' && !this.welcomeEdit) {
      this.timer -= dt;
      if (this.timer <= 0) { this.state = 'selftest'; this.stFi = 3; }
    }
    if (this.state !== 'off') {
      this.onTimer = (this.onTimer || 0) + dt;
      if (this.onTimer > 30) { this.onTimer = 0; KLN.storage.set('lastOn', Date.now()); }
    }
    if (this.state !== 'off' && !this.nav.gpsValid) {
      this.gpsTimer += dt;
      if (this.gpsTimer >= this.gpsAcquireTime) {
        this.nav.gpsValid = true;
        this.nav.setPosition(this.sim);
        if (!this.nav.to && this.fpl.plans[0].length >= 2) this.nav.activateNearestLeg();
      }
    }
    this.sim.update(dt, this.nav);
    this.nav.setPosition(this.sim);
    this.nav.update(dt);
    this.nav.events.forEach(function (e) {
      if (e.type === 'sequence') {
        self.actIdx = null;            // ACT pages follow the active waypoint
        // Without an HSI that follows the GPS the pilot is told to set the new course.
        if (!self.settings.hsiSlew) self.addMessage('ADJ NAV IND CRS TO ' + fmt.crs(self.nav.mag(e.crsTrue)) + '*');
      } else if (e.type === 'armed') self.addMessage('PRESS ALT TO SET BARO');
      else if (e.type === 'armPrompt') self.addMessage('ARM GPS APPROACH');
      else if (e.type === 'obsFar') self.addMessage('OBS WPT > 200NM');
    });
    if (this.nav.to !== this.lastTo) {
      this.lastTo = this.nav.to;
      var t = this.nav.to;
      if (t && this.state === 'run') KLN.storage.set('lastActive', { ident: t.ident, type: t.type, lat: t.lat, lon: t.lon });
    }
    this.vnavUpdate();
    if (this.state === 'run') { this.altAlerter(); this.timers(dt); this.heightAlert(); }

    this.render();
    var sig = this.screen.signature();
    this.screen.dirty = sig !== this.lastSig || (flashed && this.screen.hasFlash());
    this.lastSig = sig;
  };

  // VNAV (NAV 4): reach the selected altitude `offset` NM before the VNAV waypoint (default: the
  // destination). Until it is started NAV 4 shows the angle straight from here to that point.
  // Putting the cursor over ANGLE starts VNAV with that angle; dialling another angle arms it to
  // begin when the path is reached ("VNV ARMED" more than 10 minutes out, then "VNV IN m:ss").
  Unit.prototype.vnavUpdate = function () {
    var v = this.vnav, n = this.nav, r = this.fpl.plans[0], geo = KLN.geo;
    v.state = 'INACTV'; v.advisory = null; v.vdev = null; v.live = 0; n.vnavAlt = null; n.vnavAngle = v.angle;
    var onAngle = this.cursorOnAngle(), wasOn = this.vnavOnAngle;
    this.vnavOnAngle = onAngle;
    var di = this.fpl.destIndex(0);
    var w = v.wpt && r.indexOf(v.wpt) >= 0 ? v.wpt : (n.dct && n.act < 0 ? n.to : (di >= n.act ? r[di] : n.to));
    v.target = w || null;
    if (!w || !n.valid) return;
    // Distance along the route from the aircraft to the VNAV waypoint.
    var i = r.indexOf(w), dist;
    if (n.to === w) dist = n.dist;
    else if (i > n.act && n.act >= 0) {
      dist = n.dist;
      for (var k = n.act + 1; k <= i; k++) dist += geo.distance(r[k - 1].lat, r[k - 1].lon, r[k].lat, r[k].lon);
    } else return;
    dist -= v.offset;
    var dh = (n.alt || 0) - this.alt.sel;
    if (dist > 0.05) v.live = Math.atan(dh / (dist * 6076.12)) * 180 / Math.PI;     // + = descent
    if (onAngle && !wasOn && !v.armed && v.live > 0.05) {
      v.angle = Math.round(Math.min(9.9, v.live) * 10) / 10;
      v.armed = v.angle > 0; v.alerted = false;
    }
    if (!v.armed || !(n.gs > 1) || !(v.angle > 0)) return;
    if (dist <= 0 || dh < 100) {
      // Level at the selected altitude, or past the point: VNAV is finished.
      if (v.started) { v.armed = false; v.started = false; }
      return;
    }
    var tan = Math.tan(v.angle * Math.PI / 180);
    var need = dh / (tan * 6076.12);
    var t = (dist - need) / n.gs * 3600;
    if (t > 0) {
      v.state = t > 600 ? 'ARMED' : 'IN'; v.time = t;
      // About 90 seconds before the descent a message is given, unless NAV 4 is in view.
      if (t <= 90 && !v.alerted) { v.alerted = true; if (!this.showsNav4()) this.addMessage('VNV ALERT'); }
      return;
    }
    v.state = 'ACTIVE'; v.started = true;
    v.advisory = this.alt.sel + dist * 6076.12 * tan;
    v.vdev = (n.alt - v.advisory) / 100;        // dots, 100 ft per dot (+ = above the path)
    n.vnavAlt = v.advisory;
  };
  Unit.prototype.cursorOnAngle = function () {
    var sides = [this.left, this.right];
    for (var i = 0; i < 2; i++) {
      if (!sides[i].cursor || this.pageOf(sides[i]) === MSG_STUB) continue;
      var f = Cursor.current(this, sides[i]);
      if (f && f.vnavAngle) return true;
    }
    return false;
  };

  // Flight timer (SET 4: runs while GS > 30 kt, or whenever the power is on) and total hours.
  Unit.prototype.timers = function (dt) {
    var run = this.settings.timerMode === 'PWR' || (this.nav.gpsValid && this.nav.gs > 30);
    if (run) {
      if (this.depTime === null) this.depTime = Date.now();
      this.flightTime += dt * (this.sim.running ? this.sim.rate : 1);
    }
    this.stats.hours += dt / 3600;
    this.statTimer = (this.statTimer || 0) + dt;
    if (this.statTimer > 30) { this.statTimer = 0; KLN.storage.set('stats', this.stats); }
  };
  // SET 5 height above airport alert: counted (altBeeps) when descending through the set
  // height above the airport being flown to (the active waypoint, or the destination), within 5 NM.
  Unit.prototype.heightAlert = function () {
    var st = this.settings, n = this.nav, r = this.fpl.plans[0], a = null;
    if (!st.htAlert || !n.gpsValid) { this.lastHt = null; return; }
    if (n.to && n.to.type === NavDB.APT) a = n.to;
    else for (var i = r.length - 1; i >= 0 && !a; i--) if (r[i].type === NavDB.APT && !r[i].proc) a = r[i];
    if (!a || KLN.geo.distance(n.lat, n.lon, a.lat, a.lon) > 5) { this.lastHt = null; return; }
    var h = (n.alt || 0) - (a.elev || 0);
    if (this.lastHt !== null && this.lastHt !== undefined && this.lastHt > st.htAbove && h <= st.htAbove) {
      this.altBeeps = (this.altBeeps || 0) + 1;
    }
    this.lastHt = h;
  };

  // Altitude alerter: tracks 1000 ft before the selected altitude, reaching it (inside the warning
  // band), and drifting outside the band again. Alerts are counted in altBeeps.
  Unit.prototype.altAlerter = function () {
    var a = this.alt;
    if (!a.alert) { a.level = 0; return; }
    var d = Math.abs((this.nav.alt || 0) - a.sel), n = 0;
    if (a.level === 0 && d <= 1000 && d > a.warn) { a.level = 1; n = 3; }
    else if (a.level <= 1 && d <= a.warn) { a.level = 2; n = 2; }
    else if (a.level === 2 && d > a.warn) { a.level = 3; n = 4; }
    else if (a.level === 3 && d <= a.warn) a.level = 2;
    else if (a.level === 1 && d > 1000) a.level = 0;
    if (n) this.altBeeps = (this.altBeeps || 0) + 1;
  };

  // ----- drawing ----------------------------------------------------------------------------
  Unit.prototype.render = function () {
    var s = this.screen;
    s.clear();
    if (this.state === 'off') return;
    if (this.state === 'welcome') return this.renderWelcome(s);
    if (this.state === 'selftest') return this.renderSelfTest(s);
    if (this.state === 'database') return this.renderDatabase(s);

    if (this.overlay === 'MSG') {
      Pages.msg.render(this);
    } else if (this.superNav5()) {
      // The map page uses all seven lines: no page names, no status line.
      var full = new Pages.Pane(s, 'L', 23);
      Pages.map.superNav5.render(this);
      Cursor.draw(this, this.left, full);
      Cursor.draw(this, this.right, full);
      return;
    } else if (this.superNav1()) {
      Pages.superNav1(this);
    } else {
      var PL = new Pages.Pane(s, 'L'), PR = new Pages.Pane(s, 'R');
      s.divider();
      var pl = this.pageOf(this.left), pr = this.pageOf(this.right);
      if (pl) pl.render(this, PL, this.left.sub(), this.left);
      Cursor.draw(this, this.left, PL);
      if (pr) pr.render(this, PR, this.right.sub(), this.right);
      Cursor.draw(this, this.right, PR);
    }
    this.statusLine(s);
  };

  // Status line: left page name, the mode in the middle with the MSG / ENT prompts beside it,
  // right page name.
  Unit.prototype.statusLine = function (s) {
    var msgPage = this.overlay === 'MSG';
    if (this.overlay === 'ALT') s.put(6, 0, 'ALT  ');
    else if (this.left.cursor && !msgPage) s.put(6, 1, 'CRSR', INV);
    else s.put(6, 0, this.sideName(this.left));
    if (this.msgTimer > 0) s.put(6, 5, fmt.pad(center(this.msgText, 13), 13));
    else {
      s.put(6, 8, fmt.pad(this.nav.modeText(), 7));
      var ent = this.entExpected() && !msgPage, msg = this.messages.length > 0 && !msgPage;
      // "ENT" flashes to the right of the mode when ENT is expected; the message prompt sits
      // there otherwise, and moves to the left of the mode when both are wanted.
      if (ent) s.put(6, 15, 'ENT', FL);
      if (msg) s.put(6, ent ? 5 : 15, 'MSG', this.msgNew ? INV | FL : INV);
      if (this.scan && !ent && !msg && !this.right.cursor && !this.overlay) s.put(6, 17, '*');
    }
    if (this.right.cursor && !msgPage) s.put(6, 18, 'CRSR', INV);
    else if (this.overlay === 'ALT') s.put(6, 18, 'NAV 4');
    else s.put(6, 18, this.sideName(this.right));
  };

  Unit.prototype.renderWelcome = function (s) {
    var e = this.welcomeEdit;
    // The turn-on page of the model in use (KLN 900: ORS 04).
    var k900 = this.model === '900';
    s.put(0, 0, k900 ? ' GPS             ORS 04' : ' GPS             ORS 20');
    s.put(1, 0, ' ©2025 WEB TRAINER');
    for (var i = 0; i < 4; i++) s.put(2 + i, 0, this.turnOn[i]);
    if (!e) { s.put(6, 0, ' SELF TEST IN PROGRESS ', INV); return; }
    s.put(2 + e.line, 0, e.buf, INV);
    s.attr(2 + e.line, e.pos, 1, INV | FL);
    s.put(6, 1, 'CRSR', INV);
    s.put(6, 15, 'ENT', FL);
  };

  Unit.prototype.renderSelfTest = function (s) {
    var z = Pages.calc.ZONES[this.settings.zone || 0], now = new Date(Date.now() + z[1] * 3600e3);
    var mb = this.settings.baroUnits === 'MB', f = this.stFi;
    s.divider();
    s.put(0, 0, 'DIS  34.5NM'); s.put(0, 12, 'DATE/TIME');
    s.put(1, 0, Pages.cdi(0.46, 'FROM')); s.put(1, 12, '  ' + fmt.date(now));
    s.put(2, 0, 'OBS IN ---*'); s.put(2, 12, fmt.time(now) + z[0]);
    s.put(3, 0, '   OUT 315*'); s.put(3, 12, 'ALT' + fmt.padL(Math.max(0, Math.round(this.sim.alt / 100) * 100), 6) + 'FT');
    s.put(4, 0, 'RMI    130*'); s.put(4, 12, mb ? 'BARO:' + fmt.padL(Math.round(this.alt.baro * 33.8639), 4) + 'MB' : 'BARO:' + this.alt.baro.toFixed(2) + '"');
    s.put(5, 0, 'ANNUN    ON'); s.put(5, 14, 'APPROVE?');
    if (f === 0) s.attr(2, 20, 3, INV);
    else if (f === 1) s.attr(4, 17, 2, INV);
    else if (f === 2) s.attr(4, mb ? 19 : 20, 2, INV);
    else s.attr(5, 14, 8, INV | FL);
    s.put(6, 8, 'enr-leg');
    if (f === 3) s.put(6, 15, 'ENT', FL);
    s.put(6, 18, 'CRSR', INV);
  };

  Unit.prototype.renderDatabase = function (s) {
    var meta = this.db.meta || {};
    var exp = fmt.cycleExpiry(meta.cycle);
    function mid(row, text) { s.put(row, Math.max(0, Math.floor((23 - text.length) / 2)), text); }
    mid(0, meta.region === 'US' ? 'N AMERICAN' : 'SAMPLE');
    if (exp && exp.getTime() < Date.now()) {
      mid(1, 'DATA BASE EXPIRED');
      mid(3, 'ALL DATA MUST BE');
      mid(4, 'CONFIRMED BEFORE USE');
    } else {
      mid(1, 'DATA BASE EXPIRES');
    }
    mid(2, exp ? fmt.date(exp) : '-- --- --');
    s.put(5, 5, 'ACKNOWLEDGE?', INV | FL);
    s.put(6, 15, 'ENT', FL);
    s.put(6, 18, 'CRSR', INV);
  };

  function center(text, n) {
    var p = Math.max(0, Math.floor((n - text.length) / 2));
    return ' '.repeat(p) + text;
  }

  function describe(ev) {
    if (ev.type === 'knob') return ev.side + ' ' + (ev.ring === 'outer' ? 'OUTER' : 'INNER') + (ev.dir > 0 ? ' CW' : ' CCW');
    if (ev.type === 'button') return ev.name.replace('_', ' ').replace('DCT', 'DIRECT TO');
    if (ev.type === 'pull') return 'PULL SCAN';
    if (ev.type === 'power') return 'POWER';
    if (ev.type === 'brightness') return ev.dir > 0 ? 'BRT +' : 'BRT -';
    return ev.type;
  }

  Unit.LEFT_GROUPS = LEFT_GROUPS;
  Unit.RIGHT_GROUPS = RIGHT_GROUPS;
  Unit.pageName = pageName;
  Unit.describe = describe;
  KLN.Unit = Unit;
})();
