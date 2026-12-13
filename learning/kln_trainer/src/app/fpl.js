// Flight plans: FPL 0 (the active plan) and FPL 1-25 (stored), 30 waypoints each, saved in the
// browser. A plan can be exported to, and imported from, a small XML file (see toXml).
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var NavDB = KLN.NavDB, geo = KLN.geo;
  var MAX_WPTS = 30, COUNT = 26;

  function FlightPlans(db) {
    this.db = db;
    this.plans = [];
    for (var i = 0; i < COUNT; i++) this.plans.push([]);
    this.load();
  }
  FlightPlans.MAX = MAX_WPTS;
  FlightPlans.COUNT = COUNT;

  // Find the database waypoint a saved reference points to (same type and ident, nearest).
  FlightPlans.prototype.resolve = function (ref) {
    var c = this.db.lookup(ref.ident, ref.type, ref.lat, ref.lon)[0];
    if (c && geo.distance(c.lat, c.lon, ref.lat, ref.lon) < 2) return c;
    return null;
  };
  var PROC_KEYS = ['proc', 'procName', 'procApt', 'iaf', 'faf', 'map', 'mahp', 'flyover', 'missed', 'alt'];
  FlightPlans.prototype.load = function () {
    var self = this, saved = KLN.storage.get('fpl', null);
    if (!saved) return;
    saved.forEach(function (list, i) {
      if (i < COUNT && Array.isArray(list)) self.plans[i] = list.map(function (r) {
        if (r.proc) return self.procWpt(r);
        return self.resolve(r);
      }).filter(Boolean);
    });
  };
  FlightPlans.prototype.save = function () {
    KLN.storage.set('fpl', this.plans.map(function (p) {
      return p.map(function (w) {
        var r = { type: w.type, ident: w.ident, lat: w.lat, lon: w.lon };
        if (w.proc) PROC_KEYS.forEach(function (k) { if (w[k] !== undefined) r[k] = w[k]; });
        return r;
      });
    }));
  };

  // ----- procedures in FPL 0 ------------------------------------------------------------------
  // A procedure waypoint is a copy of the database waypoint (or a new intersection) carrying
  // procedure fields: proc ('SID'|'STAR'|'APP'), procName, procApt, iaf, faf, map, mahp,
  // flyover, missed, alt (constraint text).
  FlightPlans.prototype.procWpt = function (r) {
    var base = this.db.lookup(r.ident, null, r.lat, r.lon).filter(function (w) {
      return geo.distance(w.lat, w.lon, r.lat, r.lon) < 1;
    })[0];
    var w = {};
    if (base) Object.keys(base).forEach(function (k) { w[k] = base[k]; });
    else { w.type = NavDB.INT; w.name = ''; }
    w.ident = r.ident; w.lat = r.lat; w.lon = r.lon;
    PROC_KEYS.forEach(function (k) { if (r[k] !== undefined) w[k] = r[k]; });
    return w;
  };
  FlightPlans.prototype.fromLegs = function (legs, kind, name, apt) {
    var self = this;
    return legs.map(function (l) {
      var f = l[3] || '';
      return self.procWpt({ ident: l[0], lat: l[1], lon: l[2], proc: kind, procName: name, procApt: apt,
        iaf: f.indexOf('I') >= 0, faf: f.indexOf('F') >= 0, map: f.indexOf('M') >= 0, mahp: f.indexOf('H') >= 0,
        flyover: f.indexOf('Y') >= 0, missed: f.indexOf('X') >= 0, alt: l[4] || '' });
    });
  };
  // Load a procedure into FPL 0, replacing one of the same kind. Returns false if FPL 0 would
  // hold more than 30 waypoints.
  //   kind 'SID' | 'STAR' | 'APP'; apt: the airport waypoint; rw / trans as listed by KLN.procs.
  FlightPlans.prototype.loadProc = function (kind, apt, name, rw, trans) {
    var key = kind === 'APP' ? 'app' : kind.toLowerCase();
    var legs = KLN.procs.build(apt.ident, key, name, rw, trans);
    if (!legs.length) return false;
    var wpts = this.fromLegs(legs, kind, name, apt.ident);
    var p = this.plans[0].filter(function (w) { return w.proc !== kind; });
    // Enroute waypoints that are also in the procedure ("REDUNDANT WPTS IN FPL").
    this.lastLoad = { addedApt: false, redundant: p.some(function (w) {
      return !w.proc && wpts.some(function (x) { return x.ident === w.ident && geo.distance(x.lat, x.lon, w.lat, w.lon) < 1; });
    }) };
    var isApt = function (w) { return w && !w.proc && w.type === NavDB.APT && w.ident === apt.ident; };
    if (kind === 'SID') {
      if (!isApt(p[0])) p.unshift(apt);
      var at = 1;
      while (at < p.length && p[at].proc === 'SID') at++;
      p.splice.apply(p, [1, 0].concat(wpts));
    } else if (kind === 'STAR') {
      var i = p.findIndex(function (w) { return w.proc === 'APP'; });
      if (i < 0) i = p.length;
      if (i > 0 && isApt(p[i - 1])) i--;
      p.splice.apply(p, [i, 0].concat(wpts));
    } else {
      // Approach: in front of the airport, which stays in the plan after the approach (it is
      // added when the plan does not have it yet).
      var j = -1, added = false;
      for (var k = p.length - 1; k >= 0 && j < 0; k--) if (isApt(p[k])) j = k;
      if (j < 0) { p.push(apt); j = p.length - 1; added = true; }
      p.splice.apply(p, [j, 0].concat(wpts));
      this.lastLoad.addedApt = added;
    }
    if (p.length > MAX_WPTS) return false;
    this.plans[0] = p;
    this.save();
    return true;
  };
  FlightPlans.prototype.hasProc = function (kind) { return this.plans[0].some(function (w) { return w.proc === kind; }); };
  // Remove one kind of procedure ('SID' | 'STAR' | 'APP'), or every procedure, from FPL 0.
  FlightPlans.prototype.dropProcs = function (kind) {
    var before = this.plans[0].length;
    this.plans[0] = this.plans[0].filter(function (w) { return kind ? w.proc !== kind : !w.proc; });
    if (this.plans[0].length !== before) this.save();
    return before - this.plans[0].length;
  };
  // The destination of plan n: the missed approach point when an approach is loaded, otherwise
  // the last waypoint. -1 for an empty plan.
  FlightPlans.prototype.destIndex = function (n) {
    var p = this.plans[n || 0], i;
    for (i = 0; i < p.length; i++) if (p[i].proc === 'APP' && p[i].map) return i;
    i = p.length - 1;
    while (i > 0 && p[i].missed) i--;
    return i;
  };
  // Which plans use this waypoint (for "USED IN FPL" on the OTH 3 page).
  FlightPlans.prototype.usedIn = function (w) {
    var out = [];
    this.plans.forEach(function (p, n) { if (p.indexOf(w) >= 0) out.push(n); });
    return out;
  };

  FlightPlans.prototype.insert = function (n, index, w) {
    var p = this.plans[n];
    if (p.length >= MAX_WPTS) return false;
    p.splice(Math.max(0, Math.min(index, p.length)), 0, w);
    this.save();
    return true;
  };
  FlightPlans.prototype.remove = function (n, index) { this.plans[n].splice(index, 1); this.save(); };
  FlightPlans.prototype.clear = function (n) { this.plans[n] = []; this.save(); };
  FlightPlans.prototype.copy = function (from, to, invert) {
    var p = this.plans[from].slice();
    if (invert) p.reverse();
    this.plans[to] = p;
    this.save();
  };
  // Remove a deleted user waypoint from every plan.
  FlightPlans.prototype.purge = function (w) {
    this.plans = this.plans.map(function (p) { return p.filter(function (x) { return x !== w; }); });
    this.save();
  };

  // ----- XML files ------------------------------------------------------------------------------
  //   <?xml version="1.0" encoding="UTF-8"?>
  //   <flightplan name="KDEN-KCOS">
  //     <waypoint ident="KDEN" type="APT" lat="39.861700" lon="-104.673100"/>
  //     <waypoint ident="FQF" type="VOR" lat="39.691300" lon="-104.621700"/>
  //     <waypoint ident="KCOS" type="APT" lat="38.805800" lon="-104.700800"/>
  //   </flightplan>
  // type is APT, VOR, NDB, INT or SUP. lat and lon are decimal degrees (north and east positive).
  // type, lat and lon may be left out for a waypoint that is in the database, so a file can be
  // as short as <flightplan><waypoint ident="KDEN"/><waypoint ident="KCOS"/></flightplan>.
  // SIDs, STARs and approaches are not written: they belong to the database, not to the plan.
  var TYPE_OF = { APT: NavDB.APT, VOR: NavDB.VOR, NDB: NavDB.NDB, INT: NavDB.INT, SUP: NavDB.SUP };
  function esc(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function unesc(t) {
    return String(t).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  }
  function attrs(tag) {
    var out = {};
    tag.replace(/([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, function (m, k, a, b) {
      out[k.toLowerCase()] = unesc(a !== undefined ? a : b).trim();
      return m;
    });
    return out;
  }

  FlightPlans.prototype.toXml = function (n) {
    var p = this.plans[n].filter(function (w) { return !w.proc; });
    var name = p.length ? p[0].ident + (p.length > 1 ? '-' + p[p.length - 1].ident : '') : 'FPL ' + n;
    var lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<flightplan name="' + esc(name) + '">'];
    p.forEach(function (w) {
      lines.push('  <waypoint ident="' + esc(w.ident) + '" type="' + NavDB.TYPE_NAMES[w.type] +
        '" lat="' + w.lat.toFixed(6) + '" lon="' + w.lon.toFixed(6) + '"/>');
    });
    lines.push('</flightplan>');
    return lines.join('\n') + '\n';
  };

  // Parse flight plan XML. near: { lat, lon } used to pick between waypoints with the same
  // ident when the file gives no position. Returns
  //   { wpts, missing (new user waypoints to create), skipped (idents that could not be used),
  //     name, error (text, when the file is not a flight plan) }.
  FlightPlans.prototype.parseXml = function (text, near) {
    var self = this, out = [], missing = [], skipped = [];
    text = String(text || '').replace(/<!--[\s\S]*?-->/g, '');
    var root = /<flightplan\b([^>]*)>/i.exec(text);
    if (!root) return { wpts: [], missing: [], skipped: [], name: '', error: 'no <flightplan> element' };
    var at = near && isFinite(near.lat) ? { lat: near.lat, lon: near.lon } : null;
    var re = /<waypoint\b([^>]*?)\/?>/gi, m;
    while ((m = re.exec(text))) {
      var a = attrs(m[1]), ident = (a.ident || a.id || '').toUpperCase().replace(/[^A-Z0-9]/g, '').substr(0, 5);
      if (!ident) continue;
      var type = TYPE_OF[(a.type || '').toUpperCase()];
      var lat = a.lat === undefined || a.lat === '' ? NaN : +a.lat, lon = a.lon === undefined || a.lon === '' ? NaN : +a.lon;
      var hasPos = isFinite(lat) && isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
      var w = null;
      if (hasPos) {
        if (type !== undefined) w = self.resolve({ type: type, ident: ident, lat: lat, lon: lon });
        if (!w) w = self.resolve({ type: null, ident: ident, lat: lat, lon: lon });
        if (!w) {
          // Not in the database: it becomes a user waypoint at the position in the file.
          w = missing.filter(function (x) { return x.ident === ident && geo.distance(x.lat, x.lon, lat, lon) < 0.5; })[0];
          if (!w) { w = { type: NavDB.SUP, ident: ident, name: '', lat: lat, lon: lon }; missing.push(w); }
        }
      } else {
        var c = at ? self.db.lookup(ident, type === undefined ? null : type, at.lat, at.lon) : self.db.lookup(ident, type === undefined ? null : type);
        if (!c.length && type !== undefined) c = at ? self.db.lookup(ident, null, at.lat, at.lon) : self.db.lookup(ident, null);
        w = c[0] || null;
      }
      if (!w) { skipped.push(ident); continue; }
      if (out.length >= MAX_WPTS) { skipped.push(ident); continue; }
      out.push(w);
      at = { lat: w.lat, lon: w.lon };
    }
    missing = missing.filter(function (w) { return out.indexOf(w) >= 0; });
    return { wpts: out, missing: missing, skipped: skipped, name: attrs(root[1]).name || '', error: out.length || skipped.length ? '' : 'no <waypoint> elements' };
  };

  // Replace plan n with the plan in the XML text. Returns
  //   { count, created (user waypoints made), skipped, error, ok (false when the user waypoint
  //     store filled up) }. Nothing changes when error is set.
  FlightPlans.prototype.importXml = function (n, text, near) {
    var r = this.parseXml(text, near), db = this.db, ok = true, failed = [];
    if (r.error) return { count: 0, created: 0, skipped: r.skipped, error: r.error, ok: false };
    r.missing.forEach(function (w) { if (!db.addUser(w)) { ok = false; failed.push(w); } });
    this.plans[n] = r.wpts.filter(function (w) { return failed.indexOf(w) < 0; });
    this.save();
    return { count: this.plans[n].length, created: r.missing.length - failed.length, skipped: r.skipped, error: '', ok: ok, name: r.name };
  };

  KLN.FlightPlans = FlightPlans;
})();
