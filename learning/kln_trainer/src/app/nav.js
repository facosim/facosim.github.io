// Navigation state: GPS position, the active leg, and everything derived from it (distance,
// bearing, desired track, cross-track, TO/FROM, ETE), plus flight plan sequencing with the
// waypoint alert and turn anticipation, the LEG / OBS modes and the approach modes.
//
// The active leg is either a flight plan leg (FPL 0 waypoints act-1 -> act) or a Direct-To leg
// (from the position where D-> was pressed to the chosen waypoint). A Direct-To to a waypoint
// that is in FPL 0 continues along the plan after it.
//
// Sign conventions: xtk > 0 means the aircraft is RIGHT of course (so the pilot must fly left).
// Courses are TRUE internally; pages convert with mag() (variation at the aircraft position).
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var geo = KLN.geo;
  // Waypoint alert: about 20 s before turn anticipation starts, or about 36 s before the
  // waypoint when there is no turn to anticipate (Direct To, last waypoint, anticipation off).
  var ALERT_TURN = 20, ALERT_DIRECT = 36, ROLL_RATE = 5;

  function Nav(route) {
    this.routeOf = route || function () { return []; };
    this.gpsValid = false;
    this.lat = NaN; this.lon = NaN;
    this.gs = 0; this.trk = NaN;
    this.act = -1;             // index in FPL 0 of the active "to" waypoint (flight plan leg)
    this.dct = false;          // Direct-To leg active
    this.dctFrom = null; this.dctTo = null;
    this.from = null; this.to = null;
    this.scale = 5;            // CDI full scale, NM (ENR 5, TERM 1, APR 0.3)
    this.valid = false;
    this.wptAlert = false;
    this.lastLead = NaN;
    this.events = [];          // things that happened this update (pages read them)
    this.obs = false;          // OBS mode (MD41 LEG/OBS switch)
    this.obsCrs = 360;         // selected course, magnetic
    this.apr = 'ENR';          // ENR | ARM | ACTV
    this.aprDisarmed = false;  // pilot disarmed with GPS APR
    this.aprManual = false;    // armed by the pilot (may be more than 30 NM out)
    this.aprNoActv = null;     // pilot stepped back from ACTV to ARM at this waypoint
    this.scaleTarget = 5;
  }

  Nav.prototype.route = function () { return this.routeOf() || []; };
  Nav.prototype.magvar = function () { return isFinite(this.lat) ? geo.variationAt(this.lat, this.lon) : 0; };
  Nav.prototype.mag = function (trueDeg) { return geo.toMag(trueDeg, this.magvar()); };
  Nav.prototype.isActive = function (w) { return !!(this.to && w && this.to === w); };

  // keepCourse: in OBS mode, make the waypoint active without changing the selected course
  // ("ACTIVATE" on the Direct To page). Otherwise OBS mode takes the course direct to it.
  Nav.prototype.directTo = function (wpt, keepCourse) {
    if (!wpt) return false;
    if (this.obs && !keepCourse && isFinite(this.lat)) {
      this.obsCrs = Math.round(geo.toMag(geo.course(this.lat, this.lon, wpt.lat, wpt.lon), geo.variationAt(wpt.lat, wpt.lon))) || 360;
    }
    // Direct To while the approach is active (re-centring the D-bar) drops back to armed.
    if (this.apr === 'ACTV') { this.apr = 'ARM'; this.aprNoActv = wpt; }
    this.dct = true;
    this.dctFrom = { ident: '', lat: this.lat, lon: this.lon };
    this.dctTo = wpt;
    var i = this.route().indexOf(wpt);
    this.act = i;              // -1 when the waypoint is not in FPL 0
    this.resetAlert();
    this.legs();
    this.update();
    return true;
  };
  // Cancel Direct-To and go back to the flight plan (nearest leg), if there is one.
  Nav.prototype.cancelDirect = function () {
    this.dct = false; this.dctFrom = this.dctTo = null;
    this.act = -1;
    this.activateNearestLeg();
  };
  Nav.prototype.cancel = function () { this.dct = false; this.dctFrom = this.dctTo = null; this.act = -1; this.legs(); this.update(); };

  // Pick the FPL 0 leg closest to the aircraft.
  Nav.prototype.activateNearestLeg = function () {
    var r = this.route();
    this.act = -1;
    if (r.length >= 2) {
      var best = 1, bestD = Infinity;
      for (var i = 1; i < r.length; i++) {
        var a = r[i - 1], b = r[i];
        var len = geo.distance(a.lat, a.lon, b.lat, b.lon);
        var at = isFinite(this.lat) ? geo.alongTrack(a.lat, a.lon, b.lat, b.lon, this.lat, this.lon) : 0;
        var d;
        if (!isFinite(this.lat)) d = i;
        else if (at < 0) d = geo.distance(this.lat, this.lon, a.lat, a.lon);
        else if (at > len) d = geo.distance(this.lat, this.lon, b.lat, b.lon);
        else d = Math.abs(geo.crossTrack(a.lat, a.lon, b.lat, b.lon, this.lat, this.lon));
        if (d < bestD - 1e-6) { bestD = d; best = i; }
      }
      this.act = best;
    }
    this.resetAlert();
    this.legs();
    this.update();
  };

  // FPL 0 was edited: keep the same active waypoint if it is still there.
  Nav.prototype.routeChanged = function () {
    var r = this.route();
    if (this.dct) {
      this.act = r.indexOf(this.dctTo);
    } else if (this.to) {
      var i = r.indexOf(this.to);
      if (i >= 1) this.act = i;
      else if (i === 0) this.act = r.length >= 2 ? 1 : -1;
      else this.act = Math.min(this.act, r.length - 1);
      if (this.act < 1) this.act = -1;
    }
    if (!this.dct && this.act < 0 && r.length >= 2) { this.activateNearestLeg(); return; }
    this.legs();
    this.update();
  };

  // Work out from / to for the current state.
  Nav.prototype.legs = function () {
    var r = this.route();
    if (this.dct) { this.from = this.dctFrom; this.to = this.dctTo; }
    else if (this.act >= 1 && this.act < r.length) { this.from = r[this.act - 1]; this.to = r[this.act]; }
    else if (this.obs && this.act === 0 && r.length) { this.to = r[0]; this.from = null; }
    else { this.from = this.to = null; }
    if (this.obs && this.to) {
      // OBS: the leg is the selected course through the active waypoint (a point far back on
      // the reciprocal is used as the "from").
      var t = this.to, crsT = geo.toTrue(this.obsCrs, geo.variationAt(t.lat, t.lon));
      var back = geo.destination(t.lat, t.lon, geo.norm360(crsT + 180), 100);
      this.from = { ident: '', lat: back.lat, lon: back.lon, obs: true };
    }
  };
  // Switch between LEG and OBS. crs: course to start OBS with (the course set on a manual
  // HSI); otherwise the present desired track is kept. Returns false when OBS is refused
  // because there is no active waypoint ("NO ACTV WPT").
  Nav.prototype.setObs = function (on, crs) {
    if (on === this.obs) return true;
    if (on) {
      if (!this.to) return false;
      if (crs) this.obsCrs = crs;
      else if (this.valid) this.obsCrs = Math.round(geo.toMag(this.dtkTrue, geo.variationAt(this.to.lat, this.to.lon))) || 360;
      this.obs = true;
    } else {
      var t = this.to, wasFrom = this.valid && this.tofrom === 'FROM';
      this.obs = false;
      if (t && !wasFrom) {
        // Same active waypoint; the selected course becomes the desired track.
        var crsT = geo.toTrue(this.obsCrs, geo.variationAt(t.lat, t.lon));
        var back = geo.destination(t.lat, t.lon, geo.norm360(crsT + 180), 200);
        this.dct = true; this.dctFrom = { ident: '', lat: back.lat, lon: back.lon }; this.dctTo = t;
        this.act = this.route().indexOf(t);
      } else if (this.route().length >= 2) {
        // On the FROM side: go back to the flight plan.
        this.dct = false; this.dctFrom = this.dctTo = null;
        this.activateNearestLeg();
        return true;
      } else if (t) {
        this.dct = true; this.dctFrom = { ident: '', lat: this.lat, lon: this.lon }; this.dctTo = t; this.act = -1;
      }
    }
    this.resetAlert();
    this.legs();
    this.update();
    return true;
  };
  // GPS APR button: arm (allowed at any distance), step back from active to armed, or disarm.
  // Returns 'NO APPROACH' when there is no approach in the flight plan.
  Nav.prototype.toggleApproach = function () {
    if (!this.approachLoaded()) return 'NO APPROACH';
    if (this.apr === 'ENR') { this.apr = 'ARM'; this.aprDisarmed = false; this.aprManual = true; this.armedEvent = true; }
    else if (this.apr === 'ACTV') { this.apr = 'ARM'; this.aprNoActv = this.to; }
    else { this.apr = 'ENR'; this.aprDisarmed = true; this.aprManual = false; }
    return '';
  };
  Nav.prototype.approachLoaded = function () { return this.route().some(function (w) { return w.proc === 'APP'; }); };
  // The waypoint after the active one, if the plan continues.
  Nav.prototype.next = function () {
    var r = this.route();
    return this.act >= 0 && this.act + 1 < r.length ? r[this.act + 1] : null;
  };
  Nav.prototype.resetAlert = function () { this.wptAlert = false; this.lastLead = NaN; };

  // Called every frame with the aircraft state.
  Nav.prototype.setPosition = function (sim) {
    this.lat = sim.lat; this.lon = sim.lon;
    this.gs = sim.running ? sim.speed : 0;
    this.trk = sim.trk;
    this.alt = sim.alt;
  };

  // Turn anticipation distance (turnanti): turn radius at the standard bank for this speed,
  // times tan(half the course change), plus the distance flown while rolling in.
  Nav.prototype.lead = function (nextCourseTrue) {
    var gs = Math.max(this.gs, 1);
    var bank = Math.atan(gs / 362.1) * 180 / Math.PI;
    bank = Math.min(bank, 25);
    var r = gs * gs / (Math.tan(bank * Math.PI / 180) * 68625.4);
    // Course reversals would give an endless lead; like the real unit, anticipate at most a
    // 120 degree turn.
    var a = Math.min(120, Math.abs(geo.norm180(nextCourseTrue - this.dtkTrue))) * Math.PI / 180;
    return r * Math.tan(a / 2) + gs / 3600 * (bank / ROLL_RATE);
  };

  Nav.prototype.update = function (dt) {
    this.events.length = 0;
    this.legs();
    this.valid = this.gpsValid && !!this.to && !!this.from && isFinite(this.lat);
    if (!this.valid) { this.wptAlert = false; this.approach(dt); return; }
    this.compute();
    if (!this.obs) this.sequence();
    else {
      this.wptAlert = this.gs > 1 && this.tofrom === 'TO' && this.dist / this.gs * 3600 <= ALERT_DIRECT;
      // The OBS course is only good near the waypoint.
      if (this.dist > 200) { if (!this.obsFar) { this.obsFar = true; this.events.push({ type: 'obsFar' }); } }
      else this.obsFar = false;
    }
    this.approach(dt);
  };

  Nav.prototype.compute = function () {
    var f = this.from, t = this.to;
    this.dist = geo.distance(this.lat, this.lon, t.lat, t.lon);
    this.brgTrue = geo.course(this.lat, this.lon, t.lat, t.lon);
    this.ete = this.gs > 1 ? this.dist / this.gs * 3600 : NaN;
    var legLen = geo.distance(f.lat, f.lon, t.lat, t.lon);
    this.legLen = legLen;
    if (legLen < 0.01) { this.dtkTrue = this.brgTrue; this.xtk = 0; this.tofrom = 'TO'; return; }
    var along = geo.alongTrack(f.lat, f.lon, t.lat, t.lon, this.lat, this.lon);
    this.xtk = geo.crossTrack(f.lat, f.lon, t.lat, t.lon, this.lat, this.lon);
    // DTK is the great-circle course at the point abeam the aircraft, so it stays right on long legs.
    var frac = Math.max(0, Math.min(0.999, along / legLen));
    var abeam = geo.intermediate(f.lat, f.lon, t.lat, t.lon, frac);
    this.dtkTrue = geo.course(abeam.lat, abeam.lon, t.lat, t.lon);
    if (this.obs) this.dtkTrue = geo.toTrue(this.obsCrs, geo.variationAt(t.lat, t.lon));
    this.tofrom = along > legLen ? 'FROM' : 'TO';
  };

  // Approach arming / activation and the CDI scale (5 NM enroute, 1 NM armed, 0.3 NM active).
  // The approach arms by itself within 30 NM of the airport and goes active 2 NM before the
  // final approach fix in LEG mode.
  Nav.prototype.approach = function (dt) {
    var r = this.route(), loaded = this.approachLoaded(), d = Infinity;
    if (this.armedEvent) { this.armedEvent = false; this.events.push({ type: 'armed' }); }
    if (!loaded) { this.apr = 'ENR'; this.aprDisarmed = false; this.aprManual = false; this.aprNoActv = null; this.armPrompted = false; }
    else {
      var aptIdent = null, faf = -1, i;
      for (i = 0; i < r.length; i++) if (r[i].proc === 'APP') { aptIdent = r[i].procApt; break; }
      for (i = 0; i < r.length; i++) if (r[i].proc === 'APP' && r[i].faf) { faf = i; break; }
      var apt = aptIdent ? (this.db ? this.db.lookup(aptIdent, KLN.NavDB.APT, this.lat, this.lon)[0] : null) : null;
      d = apt && isFinite(this.lat) ? geo.distance(this.lat, this.lon, apt.lat, apt.lon) : Infinity;
      var onApp = this.to && this.to.proc === 'APP' && (!this.dct || this.act >= 0);
      if (this.aprNoActv && this.to !== this.aprNoActv) this.aprNoActv = null;
      if (this.apr === 'ENR' && !this.aprDisarmed && this.gpsValid && d <= 30 && (faf < 0 || this.act <= faf)) {
        this.apr = 'ARM'; this.aprManual = false; this.events.push({ type: 'armed' });
      }
      if (this.apr === 'ARM' && d > 30 && !this.aprManual) this.apr = 'ENR';
      if (this.apr === 'ARM' && !this.obs && !this.aprNoActv && this.valid && onApp && this.to.faf && this.dist <= 2 && this.tofrom === 'TO') this.apr = 'ACTV';
      // Active only while the final approach fix or the missed approach point is the active waypoint.
      if (this.apr === 'ACTV' && !(onApp && (this.to.faf || this.to.map))) this.apr = 'ARM';
      if (d > 30) this.aprDisarmed = false;
      // Disarmed and 3 NM from the final approach fix: prompt the pilot ("ARM GPS APPROACH").
      var near = this.apr === 'ENR' && this.valid && onApp && this.to.faf && this.dist <= 3 && this.tofrom === 'TO';
      if (near && !this.armPrompted) { this.armPrompted = true; this.events.push({ type: 'armPrompt' }); }
      if (!near && this.apr !== 'ENR') this.armPrompted = false;
    }
    // Target scale, then ramp towards it (the KLN changes scale gradually, over about 30 s).
    var target = this.cdiScale || 5;
    if (this.apr === 'ARM' && d <= 30) target = Math.min(1, target);
    if (this.apr === 'ACTV') {
      if (this.to && this.to.faf && this.tofrom === 'TO') target = Math.max(0.3, Math.min(1, 0.3 + 0.7 * (this.dist / 2)));
      else target = this.to && this.to.missed ? 1 : 0.3;
    }
    this.scaleLimit = this.apr === 'ACTV' ? 0.3 : (this.apr === 'ARM' && d <= 30 ? 1 : 5);
    var rate = (5 - 1) / 30 * (dt || 0);
    if (!this.apr || this.apr === 'ENR') { if (Math.abs(this.scale - target) > 1.5) rate = Math.max(rate, 10); }
    if (this.scale > target) this.scale = Math.max(target, this.scale - Math.max(rate, this.apr === 'ACTV' ? 1 : 0));
    else this.scale = Math.min(target, this.scale + rate);
    if (!dt) this.scale = this.scale || target;
  };

  // Text for the status line: "enr-leg", "arm-leg", "apr-leg", or "enr:123" in OBS mode.
  Nav.prototype.modeText = function () {
    var m = this.apr === 'ARM' ? 'arm' : this.apr === 'ACTV' ? 'apr' : 'enr';
    return this.obs ? m + ':' + KLN.fmt.crs(this.obsCrs) : m + '-leg';
  };

  // Waypoint alert and automatic leg sequencing.
  Nav.prototype.sequence = function () {
    var nx = this.next();
    // No automatic sequencing past the missed approach point ("NO WPT SEQ").
    var canSequence = !!nx && (!this.dct || this.act >= 0) && !this.to.map;
    if (!canSequence) {
      // Last waypoint (or Direct-To outside the plan): alert on arrival, no sequencing.
      this.wptAlert = this.gs > 1 && this.tofrom === 'TO' && this.dist / this.gs * 3600 <= ALERT_DIRECT;
      return;
    }
    var nextCrs = geo.course(this.to.lat, this.to.lon, nx.lat, nx.lon);
    var anticipate = !(this.to.flyover || this.turnAnticipation === false);
    var d2 = this.dist - (anticipate ? this.lead(nextCrs) : 0);
    if (!this.wptAlert && this.gs > 1 && d2 / this.gs * 3600 <= (anticipate ? ALERT_TURN : ALERT_DIRECT)) this.wptAlert = true;
    var passed = this.tofrom === 'FROM';
    if ((this.wptAlert && (d2 < 0 || (isFinite(this.lastLead) && d2 > this.lastLead + 1e-4))) || passed) {
      var oldDtk = this.dtkTrue;
      if (this.dct) { this.dct = false; this.dctFrom = this.dctTo = null; }
      this.act++;
      this.resetAlert();
      this.legs();
      this.compute();
      this.events.push({ type: 'sequence', to: this.to, crsTrue: geo.course(this.from.lat, this.from.lon, this.to.lat, this.to.lon), oldDtk: oldDtk });
      return;
    }
    this.lastLead = d2;
  };

  // CDI deviation for the needle, -1 .. +1, positive = needle right (course is right of the aircraft).
  Nav.prototype.deviation = function () {
    if (!this.valid) return 0;
    return Math.max(-1, Math.min(1, -this.xtk / this.scale));
  };

  KLN.Nav = Nav;
})();
