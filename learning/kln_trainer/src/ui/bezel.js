// Drawing of the front panel, all in code (no image files, so the page works from file://).
// Two models share the same unit: the wide KLN 90B and the taller KLN 900, which has the
// screen in the middle, the buttons in two rows under it, and adds OBS, NRST and SAVE keys.
// Geometry is in "bezel units" (KLN 90B: 898 x 296, KLN 900: 600 x 380). GEO always holds the
// model in use; setModel() swaps it in place so code holding GEO sees the change.
// Everything is drawn at scale GEO.S for sharpness, then shown scaled down by Phaser.
(function () {
  'use strict';
  window.KLN = window.KLN || {};

  // Where the screen, buttons and knobs sit on the front panel.
  var GEO_90B = {
    model: '90B', name: 'KLN 90B', W: 898, H: 296, S: 2,
    display: { x: 248, y: 26, w: 400, h: 202 },           // glass area that shows the CRT
    displayBezel: { x: 234, y: 12, w: 428, h: 230 },
    buttons: {
      MSG: { x: 236, y: 250, w: 54, h: 30, label: 'MSG' },
      ALT: { x: 328, y: 250, w: 54, h: 30, label: 'ALT' },
      DCT: { x: 421, y: 250, w: 56, h: 30, label: 'D' },
      CLR: { x: 516, y: 250, w: 54, h: 30, label: 'CLR' },
      ENT: { x: 608, y: 250, w: 54, h: 30, label: 'ENT' },
      CRSR_L: { x: 79, y: 103, w: 64, h: 32, label: 'CRSR' },
      CRSR_R: { x: 753, y: 103, w: 64, h: 32, label: 'CRSR' }
    },
    knobs: {
      L: { x: 120, y: 222, rOuter: 50, rInner: 31 },
      R: { x: 780, y: 222, rOuter: 50, rInner: 31 },
      POWER: { x: 722, y: 48, r: 17 }
    },
    photocell: { x: 789, y: 50, r: 8 }
  };

  // KLN 900: screen on top in the middle, D-> CLR ENT and OBS ALT NRST under it, CRSR above
  // each concentric knob, MSG and SAVE under them.
  var GEO_900 = {
    model: '900', name: 'KLN 900', W: 600, H: 380, S: 3,
    display: { x: 150, y: 20, w: 300, h: 152 },
    displayBezel: { x: 138, y: 8, w: 324, h: 176 },
    buttons: {
      DCT: { x: 188, y: 196, w: 54, h: 30, label: 'D' },
      CLR: { x: 273, y: 196, w: 54, h: 30, label: 'CLR' },
      ENT: { x: 358, y: 196, w: 54, h: 30, label: 'ENT' },
      OBS: { x: 188, y: 254, w: 54, h: 30, label: 'OBS' },
      ALT: { x: 273, y: 254, w: 54, h: 30, label: 'ALT' },
      NRST: { x: 358, y: 254, w: 54, h: 30, label: 'NRST' },
      CRSR_L: { x: 62, y: 150, w: 54, h: 30, label: 'CRSR' },
      CRSR_R: { x: 484, y: 150, w: 54, h: 30, label: 'CRSR' },
      MSG: { x: 62, y: 332, w: 54, h: 30, label: 'MSG' },
      SAVE: { x: 484, y: 332, w: 54, h: 30, label: 'SAVE' }
    },
    knobs: {
      L: { x: 89, y: 252, rOuter: 34, rInner: 21 },
      R: { x: 511, y: 252, rOuter: 34, rInner: 21 },
      POWER: { x: 511, y: 64, r: 15 }
    },
    photocell: { x: 89, y: 64, r: 19 }
  };

  var MODELS = { '90B': GEO_90B, '900': GEO_900 };
  var GEO = {};
  function setModel(m) {
    var src = MODELS[m] || GEO_900;
    Object.keys(GEO).forEach(function (k) { delete GEO[k]; });
    var copy = JSON.parse(JSON.stringify(src));
    Object.keys(copy).forEach(function (k) { GEO[k] = copy[k]; });
    return GEO.model;
  }
  setModel((KLN.storage && KLN.storage.get('model', '900')) || '900');

  // --- small helpers --------------------------------------------------------

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // Condensed bold label text, like the panel's silk-screen.
  function label(ctx, text, x, y, opt) {
    opt = opt || {};
    var size = opt.size || 12;
    ctx.save();
    ctx.font = (opt.italic ? 'italic ' : '') + (opt.weight || 'bold') + ' ' + size + 'px "Arial Narrow", "Roboto Condensed", Arial, sans-serif';
    ctx.fillStyle = opt.color || '#ecece6';
    ctx.textBaseline = 'middle';
    var squeeze = opt.squeeze || 0.86;
    var tw = ctx.measureText(text).width * squeeze;
    var tx = x;
    if (opt.align === 'right') tx = x - tw;
    else if (opt.align === 'center') tx = x - tw / 2;
    ctx.translate(tx, y);
    ctx.scale(squeeze, 1);
    if (opt.shadow !== false) {
      ctx.shadowColor = 'rgba(0,0,0,0.6)';
      ctx.shadowOffsetY = 0.6;
      ctx.shadowBlur = 0.6;
    }
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // Deterministic pseudo-random numbers so the panel texture is the same every load.
  function rng(seed) {
    var s = seed >>> 0;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  // --- the faceplate ---------------------------------------------------------

  function drawPlate(ctx, S) {
    if (GEO.model === '900') { drawPlate900(ctx, S); return; }
    var W = GEO.W, H = GEO.H, i;
    ctx.save();
    ctx.scale(S, S);

    // Outer plate with a light bevel.
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#4a4b4e');
    g.addColorStop(0.5, '#3a3b3e');
    g.addColorStop(1, '#2d2e30');
    roundRect(ctx, 0, 0, W, H, 9);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#5c5d60';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Fine powder-coat speckle.
    var rand = rng(9090);
    for (i = 0; i < 9000; i++) {
      var x = rand() * W, y = rand() * H, v = rand();
      ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(x, y, 0.6, 0.6);
    }

    // Left and right control sections, slightly recessed.
    sectionPanel(ctx, 6, 6, 220, 284);
    sectionPanel(ctx, 672, 6, 220, 284);

    // Display surround (black frame) and recessed glass.
    var db = GEO.displayBezel;
    roundRect(ctx, db.x, db.y, db.w, db.h, 6);
    ctx.fillStyle = '#121213';
    ctx.fill();
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    var d = GEO.display;
    ctx.save();
    roundRect(ctx, d.x - 4, d.y - 4, d.w + 8, d.h + 8, 5);
    ctx.fillStyle = '#050505';
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 6;
    ctx.fill();
    ctx.restore();

    // Button wells under the display.
    Object.keys(GEO.buttons).forEach(function (k) {
      var b = GEO.buttons[k];
      var pad = (k.indexOf('CRSR') === 0) ? 9 : 3;
      ctx.save();
      roundRect(ctx, b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2, pad > 4 ? 4 : 3);
      ctx.fillStyle = (k.indexOf('CRSR') === 0) ? '#161617' : '#1d1d1f';
      ctx.shadowColor = 'rgba(255,255,255,0.08)';
      ctx.shadowOffsetY = 1;
      ctx.fill();
      ctx.restore();
    });

    // Branding.
    label(ctx, 'BENDIX/KING', 22, 26, { size: 15, italic: true, squeeze: 0.9 });
    label(ctx, 'KLN 90B  TSO', 24, 45, { size: 12, squeeze: 0.9 });

    // Left knob: arc and page group labels.
    var L = GEO.knobs.L;
    knobArc(ctx, L.x, L.y, L.rOuter + 9);
    var leftNames = ['NAV', 'FPL', 'MODE', 'TRIP'];
    var rightNames = ['CALC', 'STAT', 'SETUP', 'OTHER'];
    for (i = 0; i < 4; i++) {
      label(ctx, leftNames[i], L.x - 60, 204 + i * 19, { size: 13, align: 'right' });
      label(ctx, rightNames[i], L.x + 60, 204 + i * 19, { size: 13 });
    }

    // Right knob: arc and page group labels.
    var R = GEO.knobs.R;
    knobArc(ctx, R.x, R.y, R.rOuter + 9);
    var rl = ['NAV', 'D/T', 'ACTV', 'REF', 'CTR'];
    var rr = ['APT', 'VOR', 'NDB', 'INT', 'SUPL'];
    for (i = 0; i < 5; i++) {
      label(ctx, rl[i], R.x - 62, 198 + i * 18, { size: 13, align: 'right' });
      label(ctx, rr[i], R.x + 62, 198 + i * 18, { size: 13 });
    }

    // Power / brightness knob hole, photocell, labels.
    var P = GEO.knobs.POWER;
    ctx.beginPath();
    ctx.arc(P.x, P.y, P.r + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#121212';
    ctx.fill();
    var pc = GEO.photocell;
    var pg = ctx.createRadialGradient(pc.x - 2, pc.y - 2, 1, pc.x, pc.y, pc.r);
    pg.addColorStop(0, '#4a3a2a');
    pg.addColorStop(1, '#141210');
    ctx.beginPath();
    ctx.arc(pc.x, pc.y, pc.r, 0, Math.PI * 2);
    ctx.fillStyle = pg;
    ctx.fill();
    // Curved arrow with "BRT" under the knob.
    ctx.strokeStyle = '#ecece6';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(P.x + 18, P.y + 20, 14, Math.PI * 0.85, Math.PI * 1.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(P.x + 4, P.y + 14);
    ctx.lineTo(P.x + 7.5, P.y + 9);
    ctx.lineTo(P.x + 9, P.y + 15);
    ctx.fillStyle = '#ecece6';
    ctx.fill();
    label(ctx, 'BRT', P.x + 14, P.y + 34, { size: 11, align: 'center' });
    label(ctx, 'GPS', 846, 34, { size: 16, align: 'center' });
    label(ctx, 'PUSH', 846, 54, { size: 10.5, align: 'center' });
    label(ctx, 'ON', 846, 66, { size: 10.5, align: 'center' });

    // Corner screws.
    [[14, 14], [W - 14, 14], [14, H - 14], [W - 14, H - 14]].forEach(function (s) { screw(ctx, s[0], s[1]); });

    ctx.restore();
  }

  // KLN 900 faceplate: one dark plate, the screen in the middle, the knob labels beside each knob.
  function drawPlate900(ctx, S) {
    var W = GEO.W, H = GEO.H, i;
    ctx.save();
    ctx.scale(S, S);
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#3e3f42');
    g.addColorStop(0.5, '#333437');
    g.addColorStop(1, '#2a2b2e');
    roundRect(ctx, 0, 0, W, H, 8);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#58595c';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    var rand = rng(900);
    for (i = 0; i < 6000; i++) {
      var x = rand() * W, y = rand() * H, v = rand();
      ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.07)';
      ctx.fillRect(x, y, 0.6, 0.6);
    }

    // Display surround and glass.
    var db = GEO.displayBezel;
    roundRect(ctx, db.x, db.y, db.w, db.h, 6);
    ctx.fillStyle = '#101011';
    ctx.fill();
    ctx.strokeStyle = '#4c4c4e';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    var d = GEO.display;
    ctx.save();
    roundRect(ctx, d.x - 3, d.y - 3, d.w + 6, d.h + 6, 4);
    ctx.fillStyle = '#050505';
    ctx.shadowColor = 'rgba(0,0,0,0.9)';
    ctx.shadowBlur = 5;
    ctx.fill();
    ctx.restore();

    // Button wells.
    Object.keys(GEO.buttons).forEach(function (k) {
      var b = GEO.buttons[k], pad = 4;
      ctx.save();
      roundRect(ctx, b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2, 4);
      ctx.fillStyle = '#18181a';
      ctx.shadowColor = 'rgba(255,255,255,0.08)';
      ctx.shadowOffsetY = 1;
      ctx.fill();
      ctx.restore();
    });

    // Knob labels: page groups on each side of the left and right knobs.
    var L = GEO.knobs.L, R = GEO.knobs.R, sz = 11.5;
    ['NAV', 'FPL', 'MODE', 'TRIP'].forEach(function (t, k) { label(ctx, t, L.x - 41, L.y - 24 + k * 16, { size: sz, align: 'right' }); });
    ['CALC', 'STAT', 'SETUP', 'OTHER'].forEach(function (t, k) { label(ctx, t, L.x + 41, L.y - 24 + k * 16, { size: sz }); });
    ['NAV', 'D/T', 'ACTV', 'REF', 'CTR'].forEach(function (t, k) { label(ctx, t, R.x - 41, R.y - 30 + k * 15, { size: sz, align: 'right' }); });
    ['APT', 'VOR', 'NDB', 'INT', 'SUPL'].forEach(function (t, k) { label(ctx, t, R.x + 41, R.y - 30 + k * 15, { size: sz }); });
    // "PULL SCAN" under the right knob, with a small pulled-knob symbol.
    ctx.strokeStyle = '#ecece6';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(R.x - 30, R.y + 50, 4, 0, Math.PI * 2);
    ctx.moveTo(R.x - 26, R.y + 50);
    ctx.lineTo(R.x - 18, R.y + 50);
    ctx.stroke();
    label(ctx, 'PULL SCAN', R.x - 14, R.y + 50, { size: 10.5 });

    // Photocell (top left) and power / brightness knob (top right).
    var pc = GEO.photocell;
    var pg = ctx.createRadialGradient(pc.x - 4, pc.y - 4, 1, pc.x, pc.y, pc.r);
    pg.addColorStop(0, '#3a3a3c');
    pg.addColorStop(1, '#0d0d0e');
    ctx.beginPath();
    ctx.arc(pc.x, pc.y, pc.r, 0, Math.PI * 2);
    ctx.fillStyle = pg;
    ctx.fill();
    ctx.strokeStyle = '#555';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    var P = GEO.knobs.POWER;
    ctx.beginPath();
    ctx.arc(P.x, P.y, P.r + 4, 0, Math.PI * 2);
    ctx.fillStyle = '#121212';
    ctx.fill();
    // Curved brightness arrow to the left, "PUSH ON" to the right.
    ctx.strokeStyle = '#ecece6';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(P.x, P.y, P.r + 10, Math.PI * 0.75, Math.PI * 1.2);
    ctx.stroke();
    // "BRT" centred above the knob, clear of the screen.
    label(ctx, 'BRT', P.x, P.y - P.r - 14, { size: 9.5, align: 'center' });
    label(ctx, 'PUSH', P.x + 24, P.y + 12, { size: 9.5 });
    label(ctx, 'ON', P.x + 24, P.y + 23, { size: 9.5 });

    // Data card slot along the bottom, with its small light.
    roundRect(ctx, 188, 346, 224, 7, 3);
    ctx.fillStyle = '#0c0c0d';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 0.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(400, 362, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = '#2a2a2a';
    ctx.fill();

    [[12, 12], [W - 12, 12], [12, H - 12], [W - 12, H - 12]].forEach(function (s) { screw(ctx, s[0], s[1]); });
    ctx.restore();
  }

  function sectionPanel(ctx, x, y, w, h) {
    ctx.save();
    roundRect(ctx, x, y, w, h, 6);
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#303134');
    g.addColorStop(1, '#25262a');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.6)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    roundRect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 5);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  // The white arc printed above each concentric knob.
  function knobArc(ctx, x, y, r) {
    ctx.save();
    ctx.strokeStyle = '#dcd8cc';
    ctx.lineWidth = 5;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.arc(x, y, r, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.arc(x, y, r + 2.5, Math.PI * 1.18, Math.PI * 1.82);
    ctx.stroke();
    ctx.restore();
  }

  function screw(ctx, x, y) {
    var g = ctx.createRadialGradient(x - 1.5, y - 1.5, 0.5, x, y, 4.5);
    g.addColorStop(0, '#9a9a9a');
    g.addColorStop(1, '#3a3a3a');
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#222';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x - 3, y + 1);
    ctx.lineTo(x + 3, y - 1);
    ctx.stroke();
  }

  // --- buttons ---------------------------------------------------------------

  // Draws one button cap into a canvas of (w*S+pad) size. pressed = darker, shifted down.
  function drawButton(ctx, S, key, pressed) {
    var b = GEO.buttons[key];
    ctx.save();
    ctx.scale(S, S);
    var off = pressed ? 1.2 : 0;
    var x = 1, y = 1 + off, w = b.w, h = b.h - 1.5;
    if (!pressed) {
      ctx.save();
      roundRect(ctx, x, y + 1.5, w, h, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fill();
      ctx.restore();
    }
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    if (pressed) {
      g.addColorStop(0, '#c9c9c3');
      g.addColorStop(1, '#a9a9a3');
    } else {
      g.addColorStop(0, '#fbfbf7');
      g.addColorStop(0.55, '#e6e6e1');
      g.addColorStop(1, '#c3c3bd');
    }
    roundRect(ctx, x, y, w, h, 3);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    var cx = x + w / 2, cy = y + h / 2 + 0.5;
    if (key === 'DCT') {
      drawDirectTo(ctx, cx, cy);
    } else {
      label(ctx, b.label, cx, cy, { size: b.label.length > 3 ? 15 : 17, align: 'center', color: '#111', shadow: false, squeeze: 0.8 });
    }
    ctx.restore();
  }

  // The Direct-To symbol: a "D" with an arrow through it.
  function drawDirectTo(ctx, cx, cy) {
    ctx.save();
    ctx.strokeStyle = '#111';
    ctx.fillStyle = '#111';
    ctx.lineWidth = 2.2;
    // D
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy - 8);
    ctx.lineTo(cx - 2, cy - 8);
    ctx.arc(cx - 2, cy, 8, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(cx - 7, cy + 8);
    ctx.closePath();
    ctx.stroke();
    // arrow through it
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy);
    ctx.lineTo(cx + 9, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx + 15, cy);
    ctx.lineTo(cx + 7, cy - 5);
    ctx.lineTo(cx + 7, cy + 5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // --- knobs -----------------------------------------------------------------
  // A knob is two layers: a rotating body (knurled grip, so turns are visible)
  // and a fixed lighting overlay (highlight stays put while the knob turns).

  function drawKnobBody(ctx, S, r, opt) {
    opt = opt || {};
    var c = r + 4;
    ctx.save();
    ctx.scale(S, S);
    var ridges = opt.ridges || Math.round(r * 1.1);
    // Grip ridges around the rim.
    for (var i = 0; i < ridges; i++) {
      var a0 = (i / ridges) * Math.PI * 2;
      var a1 = ((i + 0.5) / ridges) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, r, a0, a1);
      ctx.closePath();
      ctx.fillStyle = '#202021';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, r, a1, a1 + (Math.PI * 2) / ridges / 2);
      ctx.closePath();
      ctx.fillStyle = '#0c0c0d';
      ctx.fill();
    }
    // Face.
    var faceR = r * (opt.faceRatio || 0.84);
    ctx.beginPath();
    ctx.arc(c, c, faceR, 0, Math.PI * 2);
    ctx.fillStyle = '#18181a';
    ctx.fill();
    // Faint machining rings on the face.
    for (var k = 1; k < 6; k++) {
      ctx.beginPath();
      ctx.arc(c, c, faceR * k / 6, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.025)';
      ctx.lineWidth = 0.5;
      ctx.stroke();
    }
    if (opt.text) {
      // "PULL / SCAN" printed on the face of the right inner knob.
      arcText(ctx, opt.text[0], c, c, faceR * 0.62, -Math.PI / 2, false);
      arcText(ctx, opt.text[1], c, c, faceR * 0.62, Math.PI / 2, true);
    }
    if (opt.pointer) {
      // Index line (power/brightness knob).
      ctx.strokeStyle = '#e8e8e2';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(c, c - faceR * 0.25);
      ctx.lineTo(c, c - faceR * 0.92);
      ctx.stroke();
    }
    ctx.restore();
  }

  function arcText(ctx, text, cx, cy, r, mid, bottom) {
    ctx.save();
    ctx.font = 'bold 8.5px "Arial Narrow", Arial, sans-serif';
    ctx.fillStyle = '#e9e9e3';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var step = 0.26;
    var start = mid - step * (text.length - 1) / 2 * (bottom ? -1 : 1);
    for (var i = 0; i < text.length; i++) {
      var a = start + (bottom ? -step * i : step * i);
      ctx.save();
      ctx.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      ctx.rotate(bottom ? a - Math.PI / 2 : a + Math.PI / 2);
      ctx.fillText(text.charAt(i), 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  function drawKnobLight(ctx, S, r) {
    var c = r + 4;
    ctx.save();
    ctx.scale(S, S);
    // Specular highlight from the upper left.
    var g = ctx.createRadialGradient(c - r * 0.45, c - r * 0.5, r * 0.05, c - r * 0.2, c - r * 0.25, r * 1.05);
    g.addColorStop(0, 'rgba(255,255,255,0.22)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0.25)');
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    // Thin bright rim on the top edge.
    ctx.beginPath();
    ctx.arc(c, c, r - 0.4, Math.PI * 1.05, Math.PI * 1.75);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }

  function drawKnobShadow(ctx, S, r) {
    var c = r + 8;
    ctx.save();
    ctx.scale(S, S);
    ctx.beginPath();
    ctx.arc(c + 1.5, c + 3, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 5;
    ctx.fill();
    ctx.restore();
  }

  // Subtle reflection over the display glass.
  function drawGlass(ctx, S) {
    var d = GEO.display;
    ctx.save();
    ctx.scale(S, S);
    var g = ctx.createLinearGradient(0, 0, d.w, d.h);
    g.addColorStop(0, 'rgba(255,255,255,0.07)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.015)');
    g.addColorStop(0.36, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(255,255,255,0.02)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, d.w, d.h);
    ctx.restore();
  }

  KLN.bezel = {
    GEO: GEO,
    setModel: setModel,
    MODELS: MODELS,
    drawPlate: drawPlate,
    drawButton: drawButton,
    drawKnobBody: drawKnobBody,
    drawKnobLight: drawKnobLight,
    drawKnobShadow: drawKnobShadow,
    drawGlass: drawGlass
  };
})();
