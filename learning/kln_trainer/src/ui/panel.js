// Aircraft panel under the unit: an HSI driven by the KLN (course = DTK, deviation, TO/FROM,
// NAV flag), the remote annunciators and switches (MSG, WPT, GPS APR, LEG/OBS), controls for the
// practice aircraft, flight plan files and the trainer options. Plain DOM + one canvas, no Phaser.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var geo = KLN.geo, fmt = KLN.fmt;

  function el(tag, attrs, html) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  function Panel(root, unit) {
    this.unit = unit;
    var sim = unit.sim;
    root.innerHTML = '';
    var hsiBox = el('div', { 'class': 'hsi' });
    this.canvas = el('canvas', { width: 440, height: 440, 'aria-label': 'HSI' });
    hsiBox.appendChild(this.canvas);
    root.appendChild(hsiBox);

    var ctl = el('div', { 'class': 'controls' });
    ctl.innerHTML =
      '<div class="row md41"><span class="ann" id="annMSG">MSG</span><span class="ann" id="annWPT">WPT</span>' +
      '<span class="ann" id="annARM">ARM</span><span class="ann" id="annACTV">ACTV</span>' +
      '<button id="btnApr" title="GPS APR: arm or disarm the approach">GPS APR</button>' +
      '<button id="btnObs" title="LEG / OBS switch">LEG</button>' +
      '<span id="swMsg" class="quiet"></span>' +
      '<span id="hsiBox" class="quiet">HSI course <button data-c="-10">-10</button><button data-c="-1">-1</button>' +
      '<button data-c="1">+1</button><button data-c="10">+10</button><button id="hsiSync">Sync</button></span>' +
      '<span id="obsBox" class="quiet">OBS course <button data-o="-10">-10</button><button data-o="-1">-1</button>' +
      '<span id="obsCrs" class="readout"></span><button data-o="1">+1</button><button data-o="10">+10</button></span></div>' +
      '<div class="row"><button id="simRun">Start</button>' +
      '<label>Speed up <select id="simRate"><option>1</option><option>2</option><option>4</option><option>8</option><option>16</option></select>x</label>' +
      '<label><input type="checkbox" id="simGps"> Autopilot follows GPS</label></div>' +
      '<div class="row"><label>Heading <button data-h="-10">-10</button><button data-h="-1">-1</button>' +
      '<input id="simHdg" type="number" min="1" max="360" step="1"><button data-h="1">+1</button><button data-h="10">+10</button></label></div>' +
      '<div class="row"><label>Speed <input id="simSpd" type="number" min="0" max="400" step="10"> kt</label>' +
      '<label>Altitude <input id="simAlt" type="number" min="0" max="45000" step="500"> ft</label></div>' +
      '<div class="row"><label>Move aircraft to <input id="simPlace" type="text" maxlength="5" placeholder="ident" size="6"></label>' +
      '<button id="simGo">Go</button><span id="simPlaceMsg" class="quiet"></span></div>' +
      '<div class="row"><label>Flight plan file: FPL <select id="fplNum"></select></label>' +
      '<button id="fplExport">Export .xml</button><label class="filebtn">Import .xml <input id="fplImport" type="file" accept=".xml,text/xml,application/xml"></label>' +
      '<span id="fplMsg" class="quiet"></span></div>' +
      '<div class="row"><label><input type="checkbox" id="optSlew"> HSI course follows the GPS</label>' +
      '<label><input type="checkbox" id="optHeli"> Heliports</label>' +
      '<label><input type="checkbox" id="optWater"> Seaplane bases</label><span id="optMsg" class="quiet"></span></div>' +
      '<div class="readout" id="simOut"></div>';
    root.appendChild(ctl);

    var self = this;
    function $(id) { return document.getElementById(id); }
    this.$ = $;
    $('simRun').onclick = function () { sim.running = !sim.running; self.sync(); };
    $('simRate').onchange = function () { sim.rate = +this.value; };
    $('simGps').onchange = function () { sim.mode = this.checked ? 'GPS' : 'HDG'; };
    // Heading is entered magnetic and kept true inside the sim.
    function setHdgMag(m) { sim.hdgSel = geo.toTrue(m, unit.nav.magvar()); if (!sim.running) sim.hdg = sim.hdgSel; sim.mode = 'HDG'; $('simGps').checked = false; self.sync(); }
    Array.prototype.forEach.call(ctl.querySelectorAll('button[data-h]'), function (b) {
      b.onclick = function () { setHdgMag(geo.norm360(self.hdgMag() + +b.getAttribute('data-h'))); };
    });
    $('simHdg').onchange = function () { setHdgMag(+this.value || 360); };
    $('simSpd').onchange = function () { sim.speed = Math.max(0, +this.value || 0); sim.save(); };
    $('simAlt').onchange = function () { sim.altSel = Math.max(0, +this.value || 0); if (!sim.running) sim.alt = sim.altSel; sim.save(); };
    function place() {
      var id = $('simPlace').value.trim().toUpperCase();
      var w = id && unit.db.lookup(id, null, sim.lat, sim.lon)[0];
      if (!w) { $('simPlaceMsg').textContent = id ? ' not found' : ''; return; }
      sim.setPosition(w.lat, w.lon);
      unit.nearCache = {};
      $('simPlaceMsg').textContent = ' moved to ' + w.ident + ' (' + KLN.NavDB.TYPE_NAMES[w.type] + ')';
    }
    $('simGo').onclick = place;
    // The course set on the HSI (used when the HSI does not follow the GPS) is kept on the unit,
    // because OBS mode takes its course from it.
    Array.prototype.forEach.call(ctl.querySelectorAll('button[data-c]'), function (b) {
      b.onclick = function () {
        unit.hsiCrs = ((unit.hsiCrs - 1 + +b.getAttribute('data-c')) % 360 + 360) % 360 + 1;
        if (unit.nav.obs) { unit.nav.obsCrs = unit.hsiCrs; unit.nav.update(0); }
      };
    });
    $('hsiSync').onclick = function () { var n = unit.nav; if (n.valid) unit.hsiCrs = Math.round(n.obs ? n.obsCrs : n.mag(n.dtkTrue)) || 360; };
    // The switches say why nothing happened, both here and on the unit's status line.
    function refuse(text, why) {
      if (unit.state === 'run') unit.flashMessage(text);
      $('swMsg').textContent = ' ' + why;
      clearTimeout(self.swTimer);
      self.swTimer = setTimeout(function () { $('swMsg').textContent = ''; }, 4000);
    }
    $('btnApr').onclick = function () {
      if (unit.nav.toggleApproach()) refuse('NO APPROACH', 'No approach is loaded in FPL 0.');
    };
    $('btnObs').onclick = function () {
      var n = unit.nav;
      if (!n.setObs(!n.obs, unit.settings.hsiSlew ? undefined : unit.hsiCrs)) refuse('NO ACTV WPT', 'OBS needs an active waypoint.');
    };
    Array.prototype.forEach.call(ctl.querySelectorAll('button[data-o]'), function (b) {
      b.onclick = function () {
        var n = unit.nav;
        n.obsCrs = ((n.obsCrs - 1 + +b.getAttribute('data-o')) % 360 + 360) % 360 + 1;
        if (!unit.settings.hsiSlew) unit.hsiCrs = n.obsCrs;
        n.update(0);
      };
    });
    for (var n = 0; n < 26; n++) { var o = document.createElement('option'); o.textContent = n; $('fplNum').appendChild(o); }
    $('fplExport').onclick = function () {
      var n = +$('fplNum').value, fp = unit.fpl;
      if (!fp.plans[n].length) { $('fplMsg').textContent = ' FPL ' + n + ' is empty'; return; }
      var p = fp.plans[n];
      KLN.storage.download((p[0].ident + '_' + p[p.length - 1].ident).replace(/\s/g, '') + '.xml', fp.toXml(n));
      $('fplMsg').textContent = ' exported FPL ' + n;
    };
    $('fplImport').onchange = function () {
      var file = this.files && this.files[0], input = this;
      if (!file) return;
      var rd = new FileReader();
      rd.onload = function () {
        var n = +$('fplNum').value;
        var r = unit.fpl.importXml(n, String(rd.result), { lat: sim.lat, lon: sim.lon });
        input.value = '';
        if (r.error) { $('fplMsg').textContent = ' not a flight plan file (' + r.error + ')'; return; }
        if (r.created) unit.saveUser();
        if (n === 0) unit.nav.routeChanged();
        $('fplMsg').textContent = ' FPL ' + n + ': ' + r.count + ' waypoints' +
          (r.created ? ', ' + r.created + ' new user waypoints' : '') +
          (r.skipped.length ? ', not found: ' + r.skipped.join(' ') : '') +
          (r.ok ? '' : ', user waypoint store is full');
      };
      rd.readAsText(file);
    };
    $('simPlace').onkeydown = function (e) { if (e.key === 'Enter') place(); e.stopPropagation(); };
    // Trainer options. These are not pages of the real unit: they describe the aircraft the unit
    // is fitted to and what the database holds.
    $('optSlew').onchange = function () {
      unit.settings.hsiSlew = this.checked; unit.saveSettings();
      if (!this.checked && unit.nav.valid) unit.hsiCrs = Math.round(unit.nav.obs ? unit.nav.obsCrs : unit.nav.mag(unit.nav.dtkTrue)) || 360;
    };
    function dbOption(id, key) {
      $(id).checked = !!unit.settings[key];
      $(id).onchange = function () {
        unit.settings[key] = this.checked; unit.saveSettings();
        $('optMsg').textContent = ' reload the page to rebuild the airport list';
      };
    }
    dbOption('optHeli', 'showHeli'); dbOption('optWater', 'showWater');
    this.sync();
  }

  Panel.prototype.hdgMag = function () { return geo.toMag(this.unit.sim.hdgSel, this.unit.nav.magvar()); };

  Panel.prototype.sync = function () {
    var sim = this.unit.sim, $ = this.$;
    $('simRun').textContent = sim.running ? 'Pause' : 'Start';
    if (document.activeElement !== $('simHdg')) $('simHdg').value = fmt.crs(this.hdgMag());
    if (document.activeElement !== $('simSpd')) $('simSpd').value = sim.speed;
    if (document.activeElement !== $('simAlt')) $('simAlt').value = Math.round(sim.altSel);
    $('simGps').checked = sim.mode === 'GPS';
    $('optSlew').checked = !!this.unit.settings.hsiSlew;
  };

  Panel.prototype.update = function () {
    var u = this.unit, sim = u.sim, n = u.nav;
    this.draw();
    // Keep the controls in step with the aircraft (lessons and pages change it too).
    this.syncTimer = (this.syncTimer || 0) + 1;
    if (this.syncTimer % 20 === 0) this.sync();
    // MD41 annunciators.
    var on = { MSG: u.messages.length > 0 && (u.flashOn || !u.msgNew), WPT: n.wptAlert, ARM: n.apr === 'ARM', ACTV: n.apr === 'ACTV' };
    var $ = this.$;
    Object.keys(on).forEach(function (k) { $('ann' + k).className = 'ann' + (on[k] ? ' on' : ''); });
    $('btnObs').textContent = n.obs ? 'OBS' : 'LEG';
    $('obsBox').style.display = n.obs ? '' : 'none';
    $('hsiBox').style.display = u.settings.hsiSlew ? 'none' : '';
    $('obsCrs').textContent = ' ' + fmt.crs(n.obsCrs) + '° ';
    if (sim.mode === 'GPS' && document.activeElement !== this.$('simHdg')) this.$('simHdg').value = fmt.crs(this.hdgMag());
    var mv = n.magvar();
    this.$('simOut').textContent =
      geo.fmtLat(sim.lat).replace('*', '°') + '  ' + geo.fmtLon(sim.lon).replace('*', '°') +
      '   HDG ' + fmt.crs(geo.toMag(sim.hdg, mv)) + '°M   GS ' + Math.round(sim.running ? sim.speed : 0) +
      ' kt   ALT ' + Math.round(sim.alt) + ' ft   VAR ' + Math.abs(mv).toFixed(1) + '°' + (mv < 0 ? 'W' : 'E');
  };

  // HSI: card rotates with magnetic heading; the course pointer shows the KLN's DTK.
  Panel.prototype.draw = function () {
    var u = this.unit, n = u.nav, c = this.canvas, g = c.getContext('2d');
    var W = c.width, cx = W / 2, cy = W / 2, R = W * 0.42;
    var hdg = geo.toMag(u.sim.hdg, n.magvar());
    var D = Math.PI / 180;
    g.clearRect(0, 0, W, W);
    g.fillStyle = '#0d0f11'; g.beginPath(); g.arc(cx, cy, W * 0.49, 0, 2 * Math.PI); g.fill();
    g.save(); g.translate(cx, cy);
    // Compass card.
    g.rotate(-hdg * D);
    g.strokeStyle = '#e8e8e8'; g.fillStyle = '#e8e8e8'; g.lineWidth = 2;
    g.font = 'bold 26px "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (var a = 0; a < 360; a += 5) {
      var len = a % 30 === 0 ? 22 : a % 10 === 0 ? 15 : 9;
      g.beginPath(); g.moveTo(0, -R); g.lineTo(0, -R + len); g.stroke();
      if (a % 30 === 0) {
        var lab = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a] || String(a / 10);
        g.fillText(lab, 0, -R + 42);
      }
      g.rotate(5 * D);
    }
    g.restore();
    // Lubber line and aircraft symbol.
    g.fillStyle = '#ffb000';
    g.beginPath(); g.moveTo(cx, cy - R - 2); g.lineTo(cx - 9, cy - R - 18); g.lineTo(cx + 9, cy - R - 18); g.fill();
    g.strokeStyle = '#ffb000'; g.lineWidth = 5;
    g.beginPath(); g.moveTo(cx - 40, cy); g.lineTo(cx + 40, cy); g.moveTo(cx, cy - 26); g.lineTo(cx, cy + 34);
    g.moveTo(cx - 16, cy + 30); g.lineTo(cx + 16, cy + 30); g.stroke();

    if (n.valid) {
      // The course follows the KLN when the option is on; otherwise the pilot sets it.
      var crs = !u.settings.hsiSlew ? u.hsiCrs : n.obs ? n.obsCrs : geo.toMag(n.dtkTrue, n.magvar());
      g.save(); g.translate(cx, cy); g.rotate((crs - hdg) * D);
      var dotSp = R * 0.11;
      g.fillStyle = '#ddd';
      for (var k = -5; k <= 5; k++) if (k) { g.beginPath(); g.arc(k * dotSp, 0, 4, 0, 2 * Math.PI); g.fill(); }
      g.strokeStyle = '#ff44dd'; g.lineWidth = 8; g.lineCap = 'butt';
      g.beginPath(); g.moveTo(0, -R + 26); g.lineTo(0, -R * 0.55); g.moveTo(0, R * 0.55); g.lineTo(0, R - 8); g.stroke();
      g.fillStyle = '#ff44dd';
      g.beginPath(); g.moveTo(0, -R + 8); g.lineTo(-13, -R + 32); g.lineTo(13, -R + 32); g.fill();
      var dev = n.deviation() * 5 * dotSp;
      g.beginPath(); g.moveTo(dev, -R * 0.5); g.lineTo(dev, R * 0.5); g.stroke();
      // TO / FROM triangle.
      g.fillStyle = '#fff';
      g.beginPath();
      if (n.tofrom === 'TO') { g.moveTo(R * 0.3, -R * 0.3); g.lineTo(R * 0.22, -R * 0.18); g.lineTo(R * 0.38, -R * 0.18); }
      else { g.moveTo(R * 0.3, R * 0.3); g.lineTo(R * 0.22, R * 0.18); g.lineTo(R * 0.38, R * 0.18); }
      g.fill();
      g.restore();
      g.fillStyle = '#ff44dd'; g.font = 'bold 22px Consolas, monospace'; g.textAlign = 'left';
      g.fillText('CRS ' + fmt.crs(crs), 10, 24);
      g.textAlign = 'right'; g.fillText(n.obs ? 'OBS' : 'GPS', W - 10, 24);
      // VNAV deviation (like a glideslope pointer): 5 dots, 100 ft per dot.
      var v = u.vnav;
      if (v && v.vdev !== null && v.vdev !== undefined) {
        var x = W - 22, sp = R * 0.09;
        g.fillStyle = '#ddd';
        for (var j = -2; j <= 2; j++) if (j) { g.beginPath(); g.arc(x, cy + j * sp, 4, 0, 2 * Math.PI); g.fill(); }
        var y = cy + Math.max(-2.5, Math.min(2.5, -v.vdev)) * sp;
        g.fillStyle = '#3dd17a'; g.beginPath(); g.moveTo(x - 12, y); g.lineTo(x + 2, y - 9); g.lineTo(x + 2, y + 9); g.fill();
        g.font = 'bold 16px Consolas, monospace'; g.textAlign = 'right'; g.fillText('VNV', W - 10, cy - 3 * sp - 6);
      }
    } else {
      g.fillStyle = '#d22'; g.fillRect(cx + 50, cy - 60, 70, 30);
      g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.textAlign = 'center'; g.fillText('NAV', cx + 85, cy - 44);
    }
  };

  KLN.Panel = Panel;
})();
