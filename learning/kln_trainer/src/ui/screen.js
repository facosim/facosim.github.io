// KLN 90B display: a 23 x 7 character-cell buffer and its CRT-style renderer.
//
// Layout:
//   rows 0-5  : left page in columns 0-10, divider "|" in column 11, right page in columns 12-22
//   row 6     : status line: left page name (cols 0-4), mode and prompts (cols 5-17), right page name (cols 18-22)
// Pages that use the whole screen (messages, Super NAV 1 and 5) write across all 23 columns.
//
// Each cell holds a character and attribute bits: INVERSE (lit block, dark glyph) and FLASH.
(function () {
  'use strict';
  window.KLN = window.KLN || {};

  var COLS = 23, ROWS = 7;
  var INVERSE = 1, FLASH = 2;

  function Screen() {
    this.cols = COLS;
    this.rows = ROWS;
    this.chars = [];
    this.attrs = [];
    this.clear();
  }

  Screen.INVERSE = INVERSE;
  Screen.FLASH = FLASH;

  Screen.prototype.clear = function () {
    for (var r = 0; r < ROWS; r++) {
      this.chars[r] = [];
      this.attrs[r] = [];
      for (var c = 0; c < COLS; c++) { this.chars[r][c] = ' '; this.attrs[r][c] = 0; }
    }
    this.px = {};        // graphics layer: lit dots keyed "x,y" (dot grid: 138 x 66)
    this.nopx = null;
    this.dirty = true;
  };

  // Graphics (moving map): dots on the same grid as the character dots. A cell is 6 x 9 dots.
  // Rows 0-5 take dots 0-53; the status line (row 6) starts at dot 57, after a 3-dot gap.
  Screen.DOTS_W = COLS * 6;
  Screen.DOTS_H = 6 * 9 + 3 + 9;
  Screen.prototype.plot = function (x, y, clip) {
    x = Math.round(x); y = Math.round(y);
    if (clip && (x < clip.x0 || x > clip.x1 || y < clip.y0 || y > clip.y1)) return;
    if (x < 0 || y < 0 || x >= Screen.DOTS_W || y >= Screen.DOTS_H) return;
    this.px[x + ',' + y] = 1;
  };
  // Line with an optional dash pattern (on, off) in dots.
  Screen.prototype.line = function (x0, y0, x1, y1, clip, dash) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    var dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    var err = dx + dy, n = 0, guard = 0;
    for (;;) {
      if (!dash || (n % (dash[0] + dash[1])) < dash[0]) this.plot(x0, y0, clip);
      n++;
      if ((x0 === x1 && y0 === y1) || ++guard > 2000) break;
      var e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  };
  Screen.prototype.hasPixels = function () { for (var k in this.px) return true; return false; };

  // Write text at (row, col). Text past the right edge is cut off.
  Screen.prototype.put = function (row, col, text, attr) {
    text = String(text);
    attr = attr || 0;
    for (var i = 0; i < text.length; i++) {
      var c = col + i;
      if (row < 0 || row >= ROWS || c < 0 || c >= COLS) continue;
      this.chars[row][c] = text.charAt(i);
      this.attrs[row][c] = attr;
    }
    this.dirty = true;
  };

  // Set attributes on a run of cells without changing the characters.
  Screen.prototype.attr = function (row, col, len, attr) {
    for (var i = 0; i < len; i++) {
      var c = col + i;
      if (row < 0 || row >= ROWS || c < 0 || c >= COLS) continue;
      this.attrs[row][c] = attr;
    }
    this.dirty = true;
  };

  // Left page area: 11 columns, rows 0-5.
  Screen.prototype.left = function (row, text, attr) { this.put(row, 0, pad(text, 11), attr); };
  // Right page area: 11 columns, rows 0-5.
  Screen.prototype.right = function (row, text, attr) { this.put(row, 12, pad(text, 11), attr); };

  Screen.prototype.divider = function () {
    for (var r = 0; r < 6; r++) { this.chars[r][11] = '|'; this.attrs[r][11] = 0; }
    this.dirty = true;
  };

  // A string that changes whenever any character or attribute changes.
  Screen.prototype.signature = function () {
    var out = '';
    for (var r = 0; r < ROWS; r++) out += this.chars[r].join('') + this.attrs[r].join('');
    return out + Object.keys(this.px).join(';');
  };

  Screen.prototype.hasFlash = function () {
    for (var r = 0; r < ROWS; r++) for (var c = 0; c < COLS; c++) if (this.attrs[r][c] & FLASH) return true;
    return false;
  };

  // Plain text dump, for tests and debugging.
  Screen.prototype.toText = function () {
    return this.chars.map(function (row) { return row.join(''); }).join('\n');
  };

  function pad(text, n) {
    text = String(text);
    if (text.length >= n) return text.substr(0, n);
    return text + new Array(n - text.length + 1).join(' ');
  }
  Screen.pad = pad;
  Screen.padLeft = function (text, n) {
    text = String(text);
    if (text.length >= n) return text.substr(text.length - n);
    return new Array(n - text.length + 1).join(' ') + text;
  };

  // ---------------------------------------------------------------------------
  // Renderer: draws the buffer onto a 2D canvas as glowing phosphor dots.

  function ScreenRenderer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dots = document.createElement('canvas');
    this.dots.width = canvas.width;
    this.dots.height = canvas.height;
    this.dctx = this.dots.getContext('2d');
    this.color = { r: 64, g: 255, b: 120 };   // P1 green phosphor
    this.brightness = 0.8;
    this.layout();
  }

  ScreenRenderer.prototype.layout = function () {
    var w = this.canvas.width, h = this.canvas.height;
    // Cell = 6 x 9 dots (5 x 7 glyph plus spacing). Extra 3-dot gap above the status line.
    var dotsW = COLS * 6;
    var dotsH = 6 * 9 + 3 + 9;
    this.pitch = Math.min(w / (dotsW + 2), h / (dotsH + 2));
    this.ox = (w - dotsW * this.pitch) / 2 + this.pitch * 0.5;
    this.oy = (h - dotsH * this.pitch) / 2 + this.pitch * 0.5;
  };

  ScreenRenderer.prototype.cellOrigin = function (row, col) {
    var y = row * 9 + (row === 6 ? 3 : 0);
    return { x: this.ox + col * 6 * this.pitch, y: this.oy + y * this.pitch };
  };

  // powered: false draws a dark tube. flashOn: phase of the 2 Hz flash.
  ScreenRenderer.prototype.render = function (screen, powered, flashOn) {
    var ctx = this.ctx, d = this.dctx, p = this.pitch;
    var w = this.canvas.width, h = this.canvas.height;
    var col = this.color;
    var lit = 'rgb(' + col.r + ',' + col.g + ',' + col.b + ')';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#020403';
    ctx.fillRect(0, 0, w, h);
    d.clearRect(0, 0, w, h);

    if (powered) {
      var dot = p * 0.9;
      for (var r = 0; r < ROWS; r++) {
        for (var c = 0; c < COLS; c++) {
          var ch = screen.chars[r][c];
          var a = screen.attrs[r][c];
          if ((a & FLASH) && !flashOn) continue;
          var o = this.cellOrigin(r, c);
          var inverse = (a & INVERSE) !== 0;
          if (inverse) {
            d.fillStyle = lit;
            d.fillRect(o.x - p * 0.5, o.y - p * 1.0, p * 6, p * 9);
          }
          if (ch === '|' ) {
            // The divider is a continuous line through the full row height.
            d.fillStyle = inverse ? '#000' : lit;
            d.fillRect(o.x + 2 * p + (p - dot) / 2, o.y - p, dot, p * 9);
            continue;
          }
          if (ch === ' ') continue;
          var g = KLN.font5x7.glyph(ch);
          d.fillStyle = inverse ? '#000' : lit;
          for (var gy = 0; gy < 7; gy++) {
            var bits = g[gy];
            if (!bits) continue;
            for (var gx = 0; gx < 5; gx++) {
              if (bits & (16 >> gx)) {
                d.fillRect(o.x + gx * p + (p - dot) / 2, o.y + gy * p + (p - dot) / 2, dot, dot);
              }
            }
          }
        }
      }

      // Graphics dots.
      d.fillStyle = lit;
      for (var key in screen.px) {
        var xy = key.split(',');
        d.fillRect(this.ox + (+xy[0]) * p + (p - dot) / 2, this.oy + (+xy[1]) * p + (p - dot) / 2, dot, dot);
      }

      var b = 0.25 + 0.75 * this.brightness;
      // Glow pass, then the sharp dots on top.
      ctx.save();
      ctx.globalAlpha = 0.75 * b;
      ctx.filter = 'blur(' + Math.max(1, p * 0.7).toFixed(1) + 'px)';
      ctx.drawImage(this.dots, 0, 0);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = b;
      ctx.drawImage(this.dots, 0, 0);
      ctx.restore();
    }

    // Faint scan lines and a vignette for the CRT look.
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = '#000';
    for (var y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
    ctx.restore();
    var vg = ctx.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, w * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);
  };

  KLN.Screen = Screen;
  KLN.ScreenRenderer = ScreenRenderer;
})();
