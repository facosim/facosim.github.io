// Navigation database: loads the generated data file (window.KLN_NAVDB) and answers the
// questions the pages ask: ident lookup and scanning, name search, nearest lists, user waypoints.
//
// Waypoint objects all share: { type, ident, name, lat, lon } plus type-specific fields.
//   type 0 APT : elev, runways [{id1,id2,length,surface,lit,lat1,lon1,lat2,lon2}], freqs [{kind,freq}], heli, water
//   type 1 VOR : freq (MHz), elev, magvar (east +), dme (bool), cls
//   type 2 NDB : freq (kHz)
//   type 3 INT : region
//   type 4 SUP : user waypoint (any kind of user-defined point)
// User-created airports, VORs, NDBs and intersections keep their own type and get user: true.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var geo = KLN.geo;

  var APT = 0, VOR = 1, NDB = 2, INT = 3, SUP = 4;
  var TYPE_NAMES = ['APT', 'VOR', 'NDB', 'INT', 'SUP'];

  // APT 4 frequency labels and order, as in the Pilot's Guide. Older databases used GND / FSS.
  var FREQ_RENAME = { GND: 'GRND', FSS: 'RDO', COM: 'MCOM' };
  var FREQ_ORDER = ['ATIS', 'PTAX', 'CLR', 'GRND', 'RAMP', 'TWR', 'UNIC', 'MCOM', 'CTAF', 'RDO', 'MF', 'ATF', 'AFIS', 'CL B',
    'CL C', 'TRSA', 'APR', 'DEP', 'CTR', 'ARVL', 'RDR', 'DIR', 'ASOS', 'AWOS', 'AAS', 'PCL'];
  function sortFreqs(list) {
    function rank(k) { var i = FREQ_ORDER.indexOf(k); return i < 0 ? FREQ_ORDER.length : i; }
    return list.map(function (f, i) { return { f: f, i: i }; })
      .sort(function (a, b) { return rank(a.f.kind) - rank(b.f.kind) || a.i - b.i; })
      .map(function (x) { return x.f; });
  }
  function cmpIdent(a, b) { return a.ident < b.ident ? -1 : a.ident > b.ident ? 1 : 0; }
  function cmpName(a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : cmpIdent(a, b); }

  // First index in a sorted array whose key >= value.
  function lowerBound(arr, value, key) {
    var lo = 0, hi = arr.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid][key] < value) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  function NavDB(raw, options) {
    options = options || {};
    raw = raw || {};
    this.meta = raw.meta || { cycle: '----', expires: '', region: '' };
    this.showHeli = !!options.showHeli;
    this.showWater = !!options.showWater;
    this.all = [];
    var self = this;

    (raw.apt || []).forEach(function (r) {
      var kind = r[5] || 'A';
      var w = {
        type: APT, ident: r[0], name: r[1], lat: r[2], lon: r[3], elev: r[4],
        heli: kind === 'H', water: kind === 'S', city: r[8] || '', state: r[9] || '',
        runways: (r[6] || []).map(function (q) {
          return { id1: q[0], id2: q[1], length: q[2], surface: q[3], lit: !!q[4], lat1: q[5], lon1: q[6], lat2: q[7], lon2: q[8] };
        }),
        freqs: sortFreqs((r[7] || []).map(function (f) { return { kind: FREQ_RENAME[f[0]] || f[0], freq: f[1] }; }))
      };
      w.runways.sort(function (a, b) { return b.length - a.length; });
      self.all.push(w);
    });
    (raw.vor || []).forEach(function (r) {
      self.all.push({ type: VOR, ident: r[0], name: r[1], freq: r[2], lat: r[3], lon: r[4], elev: r[5], magvar: r[6], dme: !!r[7], cls: r[8] || '' });
    });
    (raw.ndb || []).forEach(function (r) {
      self.all.push({ type: NDB, ident: r[0], name: r[1], freq: r[2], lat: r[3], lon: r[4] });
    });
    (raw.fix || []).forEach(function (r) {
      self.all.push({ type: INT, ident: r[0], name: '', lat: r[1], lon: r[2], region: r[3] || '' });
    });
    this.rebuild();
  }

  // (Re)build the sorted indexes and the spatial grid. Called after user waypoints change.
  NavDB.prototype.rebuild = function () {
    var self = this;
    var visible = this.all.filter(function (w) {
      if (w.type !== APT || w.user) return true;
      if (w.heli && !self.showHeli) return false;
      if (w.water && !self.showWater) return false;
      return true;
    });
    this.byIdent = visible.slice().sort(cmpIdent);
    this.typeIdent = [[], [], [], [], []];
    this.typeName = [[], [], [], [], []];
    this.grid = {};
    visible.forEach(function (w) {
      self.typeIdent[w.type].push(w);
      if (w.name) self.typeName[w.type].push(w);
      var key = Math.floor(w.lat) + ',' + Math.floor(w.lon);
      (self.grid[key] = self.grid[key] || []).push(w);
    });
    for (var t = 0; t < 5; t++) {
      this.typeIdent[t].sort(cmpIdent);
      this.typeName[t].sort(cmpName);
    }
  };

  NavDB.prototype.list = function (type) { return type === null || type === undefined ? this.byIdent : this.typeIdent[type]; };

  // All waypoints with exactly this ident (any type if type is null), nearest to (lat, lon) first.
  NavDB.prototype.lookup = function (ident, type, lat, lon) {
    ident = ident.trim();
    var arr = this.list(type);
    var out = [];
    for (var i = lowerBound(arr, ident, 'ident'); i < arr.length && arr[i].ident === ident; i++) out.push(arr[i]);
    if (lat !== undefined) sortByDistance(out, lat, lon);
    return out;
  };

  // The first waypoint (ident order) whose ident starts with prefix, or null.
  // This is what the KLN shows while you dial an ident in character by character.
  NavDB.prototype.prefixFirst = function (prefix, type, lat, lon) {
    prefix = prefix.replace(/[\s_]+$/, '');
    var arr = this.list(type);
    var i = lowerBound(arr, prefix, 'ident');
    if (i >= arr.length || arr[i].ident.indexOf(prefix) !== 0) return null;
    // Same ident more than once: the nearest one comes first.
    if (lat !== undefined && arr[i].ident === prefix) return this.lookup(prefix, type, lat, lon)[0];
    return arr[i];
  };

  // Next (dir +1) or previous (dir -1) waypoint in ident order, for scanning.
  NavDB.prototype.step = function (w, dir, type) {
    var arr = this.list(type === undefined ? w.type : type);
    if (!arr.length) return null;
    var i = arr.indexOf(w);
    if (i < 0) i = lowerBound(arr, w.ident, 'ident') - (dir > 0 ? 1 : 0);
    i += dir;
    if (i < 0 || i >= arr.length) return null;
    return arr[i];
  };

  // Name search (APT, VOR, NDB): first waypoint whose name starts with prefix.
  NavDB.prototype.namePrefixFirst = function (prefix, type) {
    prefix = prefix.replace(/[\s_]+$/, '');
    var arr = this.typeName[type];
    var i = lowerBound(arr, prefix, 'name');
    if (i >= arr.length || arr[i].name.indexOf(prefix) !== 0) return null;
    return arr[i];
  };
  NavDB.prototype.nameStep = function (w, dir) {
    var arr = this.typeName[w.type];
    var i = arr.indexOf(w);
    if (i < 0) return null;
    i += dir;
    return i < 0 || i >= arr.length ? null : arr[i];
  };

  // Nearest waypoints of a type: up to max (default 9) within maxDist NM (default 200),
  // as { wpt, dist, brg (true) }. filter(w) can exclude entries (runway length, surface ...).
  NavDB.prototype.nearest = function (type, lat, lon, max, maxDist, filter) {
    max = max || 9;
    maxDist = maxDist || 200;
    var out = [];
    var dLat = Math.ceil(maxDist / 60);
    var dLon = Math.ceil(maxDist / (60 * Math.max(0.05, Math.cos(lat * geo.D2R))));
    var la0 = Math.floor(lat), lo0 = Math.floor(lon);
    for (var a = la0 - dLat; a <= la0 + dLat; a++) {
      for (var o = lo0 - dLon; o <= lo0 + dLon; o++) {
        var cell = this.grid[a + ',' + (((o + 180) % 360 + 360) % 360 - 180)];
        if (!cell) continue;
        for (var i = 0; i < cell.length; i++) {
          var w = cell[i];
          if (w.type !== type) continue;
          if (filter && !filter(w)) continue;
          var d = geo.distance(lat, lon, w.lat, w.lon);
          if (d <= maxDist) out.push({ wpt: w, dist: d });
        }
      }
    }
    out.sort(function (x, y) { return x.dist - y.dist; });
    out = out.slice(0, max);
    out.forEach(function (n) { n.brg = geo.course(lat, lon, n.wpt.lat, n.wpt.lon); });
    return out;
  };

  // User waypoints. Up to 250 on the real unit.
  NavDB.prototype.userWaypoints = function () { return this.all.filter(function (w) { return w.user; }); };
  NavDB.prototype.addUser = function (w) {
    if (this.userWaypoints().length >= 250) return false;
    w.user = true;
    if (w.name === undefined) w.name = '';
    this.all.push(w);
    this.rebuild();
    return true;
  };
  NavDB.prototype.removeUser = function (w) {
    var i = this.all.indexOf(w);
    if (i < 0 || !w.user) return false;
    this.all.splice(i, 1);
    this.rebuild();
    return true;
  };

  function sortByDistance(arr, lat, lon) {
    arr.forEach(function (w) { w._d = geo.distance(lat, lon, w.lat, w.lon); });
    arr.sort(function (a, b) { return a._d - b._d; });
  }

  NavDB.APT = APT; NavDB.VOR = VOR; NavDB.NDB = NDB; NavDB.INT = INT; NavDB.SUP = SUP;
  NavDB.TYPE_NAMES = TYPE_NAMES;
  KLN.NavDB = NavDB;
})();
