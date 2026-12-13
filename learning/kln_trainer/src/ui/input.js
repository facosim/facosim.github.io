// Input events for the KLN 90B.
// The bezel (mouse) and the keyboard both push the same events into one queue.
// The unit logic drains the queue each frame.
//
// Event shapes:
//   { type: 'knob', side: 'L'|'R', ring: 'outer'|'inner', dir: +1 (clockwise) | -1 }
//   { type: 'button', name: 'MSG'|'ALT'|'DCT'|'CLR'|'ENT'|'CRSR_L'|'CRSR_R', KLN 900 also 'OBS'|'NRST'|'SAVE' }
//   { type: 'pull' }                      right inner knob pulled or pushed (scan mode)
//   { type: 'power' }                     power knob pushed
//   { type: 'brightness', dir: +1|-1 }    power knob turned
(function () {
  'use strict';
  window.KLN = window.KLN || {};

  function InputQueue() {
    this.queue = [];
    this.listeners = [];
  }
  InputQueue.prototype.push = function (ev) {
    this.queue.push(ev);
    this.listeners.forEach(function (fn) { fn(ev); });
  };
  InputQueue.prototype.drain = function () {
    var q = this.queue;
    this.queue = [];
    return q;
  };
  InputQueue.prototype.onEvent = function (fn) { this.listeners.push(fn); };
  InputQueue.prototype.offEvent = function (fn) { this.listeners = this.listeners.filter(function (f) { return f !== fn; }); };

  // Keyboard shortcuts. Listed on the page under the unit.
  var KEYMAP = {
    'q': { type: 'knob', side: 'L', ring: 'outer', dir: -1 },
    'w': { type: 'knob', side: 'L', ring: 'outer', dir: 1 },
    'a': { type: 'knob', side: 'L', ring: 'inner', dir: -1 },
    's': { type: 'knob', side: 'L', ring: 'inner', dir: 1 },
    'z': { type: 'button', name: 'CRSR_L' },
    'o': { type: 'knob', side: 'R', ring: 'outer', dir: -1 },
    'p': { type: 'knob', side: 'R', ring: 'outer', dir: 1 },
    'k': { type: 'knob', side: 'R', ring: 'inner', dir: -1 },
    'l': { type: 'knob', side: 'R', ring: 'inner', dir: 1 },
    'm': { type: 'button', name: 'CRSR_R' },
    'n': { type: 'pull' },
    '1': { type: 'button', name: 'MSG' },
    '2': { type: 'button', name: 'ALT' },
    '3': { type: 'button', name: 'DCT' },
    '4': { type: 'button', name: 'CLR' },
    '5': { type: 'button', name: 'ENT' },
    '6': { type: 'button', name: 'OBS' },
    '7': { type: 'button', name: 'NRST' },
    '8': { type: 'button', name: 'SAVE' },
    'backspace': { type: 'button', name: 'CLR' },
    'delete': { type: 'button', name: 'CLR' },
    'enter': { type: 'button', name: 'ENT' },
    'd': { type: 'button', name: 'DCT' },
    'f8': { type: 'power' },
    'pageup': { type: 'brightness', dir: 1 },
    'pagedown': { type: 'brightness', dir: -1 }
  };

  function attachKeyboard(queue, target) {
    target = target || window;
    target.addEventListener('keydown', function (e) {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var ev = KEYMAP[e.key.toLowerCase()];
      if (!ev) return;
      // Keys for buttons the model in use does not have (OBS, NRST, SAVE on the KLN 90B).
      if (ev.type === 'button' && KLN.bezel && !KLN.bezel.GEO.buttons[ev.name]) return;
      e.preventDefault();
      var copy = {};
      for (var k in ev) copy[k] = ev[k];
      copy.source = 'key';
      queue.push(copy);
    });
  }

  KLN.InputQueue = InputQueue;
  KLN.KEYMAP = KEYMAP;
  KLN.attachKeyboard = attachKeyboard;
})();
