// UnitScene: draws the bezel of the model in use (KLN 90B or KLN 900), turns mouse input on its controls into input events,
// animates knobs and buttons, and shows the unit's screen buffer.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var B = KLN.bezel, GEO = B.GEO;
  var S = 2;  // drawing scale: bezel units -> texture pixels (GEO.S, set in create)

  var KNOB_STEP = { outer: Math.PI / 12, inner: Math.PI / 9 };

  // What each control does, for the hint line under the unit.
  var HINTS = {
    L_outer: 'Left outer knob: selects the left page group. Click the left or right half, or scroll.',
    L_inner: 'Left inner knob: selects the page within the group. Click the left or right half, or scroll.',
    R_outer: 'Right outer knob: selects the right page group. Click the left or right half, or scroll.',
    R_inner: 'Right inner knob: selects the page within the group. Right-click to pull or push (scan mode).',
    POWER: 'Power / brightness knob: click to turn the unit on or off, scroll to change brightness.',
    MSG: 'MSG button: shows messages.',
    ALT: 'ALT button: altitude page (baro setting and alerter).',
    DCT: 'Direct-To button.',
    CLR: 'CLR button: clears an entry or closes a page.',
    ENT: 'ENT button: confirms an entry.',
    CRSR_L: 'Left CRSR button: turns the left cursor on or off.',
    CRSR_R: 'Right CRSR button: turns the right cursor on or off.',
    OBS: 'OBS button: changes between the LEG and OBS modes.',
    NRST: 'NRST button: shows the nearest airport on the right (NR 1).',
    SAVE: 'SAVE button: saves the present position as a user waypoint (SAVE page on the right).'
  };

  class UnitScene extends Phaser.Scene {
    constructor() { super({ key: 'UnitScene' }); }

    create() {
      var self = this;
      S = GEO.S || 2;
      this.unit = KLN.app.unit;
      this.queue = KLN.app.input;

      // Faceplate.
      var plate = this.textures.createCanvas('plate', GEO.W * S, GEO.H * S);
      B.drawPlate(plate.getContext(), S);
      plate.refresh();
      this.add.image(0, 0, 'plate').setOrigin(0, 0);

      // Display: a canvas the screen renderer draws on, plus a glass reflection.
      var d = GEO.display;
      this.screenTex = this.textures.createCanvas('screen', d.w * S, d.h * S);
      this.renderer = new KLN.ScreenRenderer(this.screenTex.getSourceImage());
      this.add.image(d.x * S, d.y * S, 'screen').setOrigin(0, 0);
      var glass = this.textures.createCanvas('glass', d.w * S, d.h * S);
      B.drawGlass(glass.getContext(), S);
      glass.refresh();
      this.add.image(d.x * S, d.y * S, 'glass').setOrigin(0, 0);
      this.lastPowered = null;

      // Buttons: an "up" and a "down" texture each.
      this.buttons = {};
      Object.keys(GEO.buttons).forEach(function (k) {
        var b = GEO.buttons[k];
        ['up', 'dn'].forEach(function (st) {
          var t = self.textures.createCanvas('btn_' + k + '_' + st, (b.w + 3) * S, (b.h + 4) * S);
          B.drawButton(t.getContext(), S, k, st === 'dn');
          t.refresh();
        });
        self.buttons[k] = self.add.image((b.x - 1) * S, (b.y - 1) * S, 'btn_' + k + '_up').setOrigin(0, 0);
      });

      // Knobs.
      this.knobs = {};
      this.makeKnob('L_outer', GEO.knobs.L.x, GEO.knobs.L.y, GEO.knobs.L.rOuter, {});
      this.makeKnob('L_inner', GEO.knobs.L.x, GEO.knobs.L.y, GEO.knobs.L.rInner, { ridges: 30 });
      this.makeKnob('R_outer', GEO.knobs.R.x, GEO.knobs.R.y, GEO.knobs.R.rOuter, {});
      // The KLN 90B prints PULL SCAN on the knob, the KLN 900 on the panel beside it.
      this.makeKnob('R_inner', GEO.knobs.R.x, GEO.knobs.R.y, GEO.knobs.R.rInner, { ridges: 30, text: GEO.model === '900' ? null : ['PULL', 'SCAN'] });
      this.makeKnob('POWER', GEO.knobs.POWER.x, GEO.knobs.POWER.y, GEO.knobs.POWER.r, { ridges: 22, pointer: true });

      // Mouse.
      this.input.on('pointerdown', function (p) { self.onPointerDown(p); });
      this.input.on('wheel', function (p, over, dx, dy) { self.onWheel(p, dy); });
      this.input.on('pointermove', function (p) { self.onPointerMove(p); });

      // Animate and click for every event, whether it came from the mouse or the keyboard.
      var onEv = function (ev) { self.animate(ev); };
      this.queue.onEvent(onEv);
      this.events.once('destroy', function () { self.queue.offEvent(onEv); });
    }

    makeKnob(key, x, y, r, opt) {
      var size = (r + 4) * 2 * S;
      var sh = this.textures.createCanvas('knob_' + key + '_shadow', (r + 8) * 2 * S, (r + 8) * 2 * S);
      B.drawKnobShadow(sh.getContext(), S, r);
      sh.refresh();
      var body = this.textures.createCanvas('knob_' + key + '_body', size, size);
      B.drawKnobBody(body.getContext(), S, r, opt);
      body.refresh();
      var light = this.textures.createCanvas('knob_' + key + '_light', size, size);
      B.drawKnobLight(light.getContext(), S, r);
      light.refresh();
      var k = {
        x: x, y: y, r: r, angle: 0,
        shadow: this.add.image(x * S, y * S, 'knob_' + key + '_shadow'),
        body: this.add.image(x * S, y * S, 'knob_' + key + '_body'),
        light: this.add.image(x * S, y * S, 'knob_' + key + '_light')
      };
      this.knobs[key] = k;
      return k;
    }

    // Which control is under a point (in bezel units)?
    hit(px, py) {
      var x = px / S, y = py / S;
      var keys = Object.keys(GEO.buttons);
      for (var i = 0; i < keys.length; i++) {
        var b = GEO.buttons[keys[i]];
        if (x >= b.x - 2 && x <= b.x + b.w + 2 && y >= b.y - 2 && y <= b.y + b.h + 2) return { kind: 'button', name: keys[i] };
      }
      var sides = ['L', 'R'];
      for (i = 0; i < 2; i++) {
        var k = GEO.knobs[sides[i]];
        var dist = Math.hypot(x - k.x, y - k.y);
        if (dist <= k.rInner) return { kind: 'knob', side: sides[i], ring: 'inner', half: x < k.x ? -1 : 1, key: sides[i] + '_inner' };
        if (dist <= k.rOuter + 3) return { kind: 'knob', side: sides[i], ring: 'outer', half: x < k.x ? -1 : 1, key: sides[i] + '_outer' };
      }
      var P = GEO.knobs.POWER;
      if (Math.hypot(x - P.x, y - P.y) <= P.r + 4) return { kind: 'power', key: 'POWER' };
      return null;
    }

    onPointerDown(p) {
      var h = this.hit(p.x, p.y);
      if (!h) return;
      var right = p.rightButtonDown() || p.button === 2;
      var middle = p.middleButtonDown() || p.button === 1;
      if (h.kind === 'button') this.queue.push({ type: 'button', name: h.name, source: 'mouse' });
      else if (h.kind === 'power') this.queue.push({ type: 'power', source: 'mouse' });
      else if (h.kind === 'knob') {
        if (h.side === 'R' && h.ring === 'inner' && (right || middle)) this.queue.push({ type: 'pull', source: 'mouse' });
        else if (!right && !middle) this.queue.push({ type: 'knob', side: h.side, ring: h.ring, dir: h.half, source: 'mouse' });
      }
    }

    onWheel(p, dy) {
      var h = this.hit(p.x, p.y);
      if (!h || dy === 0) return;
      var dir = dy < 0 ? 1 : -1;   // scroll up = clockwise
      if (h.kind === 'knob') this.queue.push({ type: 'knob', side: h.side, ring: h.ring, dir: dir, source: 'wheel' });
      else if (h.kind === 'power') this.queue.push({ type: 'brightness', dir: dir, source: 'wheel' });
    }

    onPointerMove(p) {
      var h = this.hit(p.x, p.y);
      this.input.setDefaultCursor(h ? 'pointer' : 'default');
      var key = h ? (h.kind === 'button' ? h.name : h.key) : null;
      if (key !== this.hoverKey) {
        this.hoverKey = key;
        if (KLN.app.onHint) KLN.app.onHint(key ? HINTS[key] : '');
      }
    }

    animate(ev) {
      var self = this;
      if (ev.type === 'button') {
        var img = this.buttons[ev.name];
        if (!img) return;
        img.setTexture('btn_' + ev.name + '_dn');
        this.time.delayedCall(130, function () { img.setTexture('btn_' + ev.name + '_up'); });
      } else if (ev.type === 'knob') {
        var k = this.knobs[ev.side + '_' + ev.ring];
        k.angle += ev.dir * KNOB_STEP[ev.ring];
        k.body.setRotation(k.angle);
      } else if (ev.type === 'power') {
        var pk = this.knobs.POWER;
        pk.body.setScale(0.94);
        this.time.delayedCall(140, function () { pk.body.setScale(1); });
      }
    }

    update(time, delta) {
      var unit = this.unit;
      var events = this.queue.drain();
      for (var i = 0; i < events.length; i++) unit.handle(events[i]);
      unit.update(delta / 1000);

      // Pulled right inner knob sits a little proud of the outer one.
      var ri = this.knobs.R_inner;
      var pulled = unit.scan;
      var sc = pulled ? 1.07 : 1;
      ri.body.setScale(sc);
      ri.light.setScale(sc);
      ri.shadow.setScale(pulled ? 1.14 : 1).setAlpha(pulled ? 1 : 0.85);

      // Power knob pointer shows the brightness setting.
      this.knobs.POWER.body.setRotation(-2.2 + 4.4 * unit.brightness);

      var powered = unit.state !== 'off';
      if (unit.screen.dirty || powered !== this.lastPowered || unit.brightness !== this.lastBrt) {
        this.renderer.brightness = unit.brightness;
        this.renderer.render(unit.screen, powered, unit.flashOn);
        this.screenTex.refresh();
        unit.screen.dirty = false;
        this.lastPowered = powered;
        this.lastBrt = unit.brightness;
      }
    }
  }

  KLN.UnitScene = UnitScene;
})();
