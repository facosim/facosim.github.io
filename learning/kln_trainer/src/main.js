// Starts the trainer: creates the shared state, wires the keyboard, boots Phaser.
(function () {
  'use strict';
  var GEO = KLN.bezel.GEO;

  // Nav database: the generated US file if present, else the small sample.
  var settings = KLN.storage.get('settings', {}) || {};
  KLN.navdb = new KLN.NavDB(window.KLN_NAVDB || window.KLN_NAVDB_SAMPLE,
    { showHeli: !!settings.showHeli, showWater: !!settings.showWater });

  // User waypoints saved from earlier sessions.
  (KLN.storage.get('userwpts', []) || []).forEach(function (w) {
    if (w && w.ident && isFinite(w.lat) && isFinite(w.lon)) KLN.navdb.addUser(w);
  });

  KLN.app = {
    unit: new KLN.Unit(),
    input: new KLN.InputQueue(),
    onHint: function (text) {
      var el = document.getElementById('hint');
      if (el) el.textContent = text || 'Hover over a control to see what it does.';
    }
  };

  KLN.attachKeyboard(KLN.app.input, window);

  var panelRoot = document.getElementById('panel');
  if (panelRoot) {
    KLN.app.panel = new KLN.Panel(panelRoot, KLN.app.unit);
    var lessonRoot = document.getElementById('lessons');
    if (lessonRoot && KLN.Lessons) KLN.app.lessons = new KLN.Lessons(lessonRoot, KLN.app.unit);
    (function loop() {
      KLN.app.panel.update();
      if (KLN.app.lessons) KLN.app.lessons.update();
      requestAnimationFrame(loop);
    })();
  }


  // The front panel: KLN 900 (default) or KLN 90B. Both run the same unit, so switching keeps
  // the flight plans, the position and the pages in use.
  function showModel() {
    var name = GEO.name || 'KLN 900';
    KLN.app.unit.model = GEO.model;
    document.title = name + ' GPS Trainer | FACO';
    var h1 = document.querySelector('header h1');
    if (h1) h1.textContent = name + ' Trainer';
    var unitEl = document.getElementById('unit');
    // The taller KLN 900 is shown narrower (wider side padding) so the whole unit stays in view.
    if (unitEl) unitEl.style.padding = GEO.model === '900' ? '18px max(18px, calc((100% - 720px) / 2))' : '';
    Array.prototype.forEach.call(document.querySelectorAll('.only900'), function (el) { el.style.display = GEO.model === '900' ? '' : 'none'; });
    var sel = document.getElementById('model');
    if (sel) sel.value = GEO.model;
  }
  function startGame() {
    showModel();
    KLN.app.game = new Phaser.Game({
      type: Phaser.AUTO,
      parent: 'unit',
      width: GEO.W * GEO.S,
      height: GEO.H * GEO.S,
      transparent: true,
      disableContextMenu: true,
      scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_HORIZONTALLY },
      scene: [KLN.UnitScene]
    });
  }
  KLN.app.setModel = function (m) {
    if (m === GEO.model) return;
    KLN.storage.set('model', m);
    var old = KLN.app.game;
    KLN.bezel.setModel(m);
    if (!old) { startGame(); return; }
    old.events.once('destroy', function () { setTimeout(startGame, 0); });
    old.destroy(true);
  };
  var modelSel = document.getElementById('model');
  if (modelSel) modelSel.addEventListener('change', function () { KLN.app.setModel(modelSel.value); });
  startGame();
})();
