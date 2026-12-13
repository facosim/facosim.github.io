// A very simple aircraft for practising with the KLN: it flies a heading (or follows the GPS
// course when the "GPS steering" autopilot is on) at a set speed and altitude. No wind.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var geo = KLN.geo;

  function Sim() {
    var saved = KLN.storage.get('sim', null) || {};
    this.lat = isFinite(saved.lat) ? saved.lat : 39.8617;   // Denver Intl
    this.lon = isFinite(saved.lon) ? saved.lon : -104.6731;
    this.hdg = isFinite(saved.hdg) ? saved.hdg : 360;        // true heading
    this.hdgSel = this.hdg;                                  // heading bug (true)
    this.speed = isFinite(saved.speed) ? saved.speed : 140;  // knots (TAS = GS, no wind)
    this.alt = isFinite(saved.alt) ? saved.alt : 8500;       // feet
    this.altSel = this.alt;
    this.mode = 'HDG';        // HDG | GPS
    this.running = false;
    this.rate = 1;            // time multiplier
    this.trk = this.hdg;
    this.saveTimer = 0;
    this.fuel = isFinite(saved.fuel) ? saved.fuel : 50;     // gallons on board
    this.ff = 10;                                            // gallons per hour
    this.fuelUsed = 0;
  }

  Sim.prototype.setPosition = function (lat, lon) { this.lat = lat; this.lon = lon; this.save(); };
  Sim.prototype.save = function () {
    KLN.storage.set('sim', { lat: this.lat, lon: this.lon, hdg: this.hdg, speed: this.speed, alt: this.alt, fuel: this.fuel });
  };

  // nav: the KLN.Nav state (for GPS steering). dt in real seconds.
  Sim.prototype.update = function (dt, nav) {
    if (!this.running) return;
    dt = Math.min(dt, 0.25) * this.rate;
    var cmd = this.hdgSel;
    if (this.mode === 'GPS' && nav && nav.valid) {
      // Intercept: 20 degrees per NM of cross-track, at most 45 degrees.
      var corr = Math.max(-45, Math.min(45, nav.xtk * 20));
      cmd = geo.norm360(nav.dtkTrue - corr);
      this.hdgSel = cmd;
    }
    var diff = geo.norm180(cmd - this.hdg);
    var maxTurn = 3 * dt;                      // standard rate turn
    this.hdg = geo.norm360(this.hdg + Math.max(-maxTurn, Math.min(maxTurn, diff)));
    this.bank = Math.abs(diff) > 0.5 ? (diff > 0 ? 1 : -1) * Math.min(25, Math.atan(this.speed / 362.1) * 180 / Math.PI) : 0;
    // With GPS steering on, the autopilot also follows the VNAV advisory altitude (NAV 4),
    // never going below the selected altitude.
    var tgt = this.altSel, fpm = 1000;
    var onPath = this.mode === 'GPS' && nav && typeof nav.vnavAlt === 'number' && isFinite(nav.vnavAlt);
    if (onPath) {
      tgt = Math.max(this.altSel, Math.min(this.alt, nav.vnavAlt));
      fpm = Math.max(1000, this.speed * 101.3 * Math.tan((nav.vnavAngle || 3) * Math.PI / 180) * 1.2);
    }
    var dAlt = tgt - this.alt, maxClimb = fpm / 60 * dt;
    this.vs = Math.abs(dAlt) < 1 ? 0 : (dAlt > 0 ? fpm : -fpm);
    this.alt += Math.max(-maxClimb, Math.min(maxClimb, dAlt));
    var p = geo.destination(this.lat, this.lon, this.hdg, this.speed * dt / 3600);
    this.lat = p.lat; this.lon = p.lon;
    this.trk = this.hdg;
    var burn = Math.min(this.fuel, this.ff * dt / 3600);
    this.fuel -= burn; this.fuelUsed += burn;
    this.saveTimer += dt;
    if (this.saveTimer > 10) { this.saveTimer = 0; this.save(); }
  };

  KLN.Sim = Sim;
})();
