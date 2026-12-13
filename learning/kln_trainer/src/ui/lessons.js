// Guided lessons shown under the practice panel. Each lesson can set the unit up (position,
// flight plan, pages), then lists steps; a step is ticked off as soon as its check passes.
(function () {
  'use strict';
  window.KLN = window.KLN || {};
  var NavDB = KLN.NavDB, geo = KLN.geo;

  function apt(u, id) { return u.db.lookup(id, NavDB.APT)[0]; }
  function wpt(u, id) { return u.db.lookup(id, null, u.nav.lat, u.nav.lon)[0]; }
  // Power on and skip the start-up pages, with the GPS position valid and nothing left over
  // from whatever was being done before.
  function ready(u) {
    if (!u.powerSwitch) u.handle({ type: 'power' });
    u.state = 'run'; u.overlay = null; u.confirm = null; u.welcomeEdit = null;
    u.left.cursor = u.right.cursor = false; u.left.edit = u.right.edit = null;
    u.left.fi = u.right.fi = 0;
    u.scan = false; u.messages = []; u.msgNew = false; u.msgPage = 0;
    u.nav.gpsValid = true; u.gpsTimer = u.gpsAcquireTime;
    u.nav.setObs(false);
  }
  function place(u, id, hdgTo) {
    var w = typeof id === 'string' ? wpt(u, id) : id;
    if (!w) return;
    u.sim.lat = w.lat; u.sim.lon = w.lon; u.sim.running = false; u.sim.mode = 'HDG';
    if (hdgTo) { var t = wpt(u, hdgTo); if (t) u.sim.hdg = u.sim.hdgSel = geo.course(w.lat, w.lon, t.lat, t.lon); }
    u.nav.setPosition(u.sim); u.nearCache = {};
  }
  function setPlan(u, ids) {
    u.fpl.plans[0] = ids.map(function (i) { return wpt(u, i); }).filter(Boolean);
    u.fpl.save();
    u.nav.cancel();
    if (u.fpl.plans[0].length >= 2) u.nav.activateNearestLeg();
  }
  // The pages a lesson starts on. A waypoint may be given for a right-hand waypoint page.
  function pages(u, lg, ls, rg, rs, w) {
    u.left.select(lg, ls); u.right.select(rg, rs);
    if (w) KLN.pages.wpt.show(u, w.type, w, 0);
  }
  function idents(u) { return u.fpl.plans[0].map(function (w) { return w.ident; }).join(' '); }
  // The approach the two approach lessons use: an RNAV approach to runway 35R at Colorado Springs
  // when the database has one (what it is called depends on the database), otherwise the first
  // approach listed for the airport.
  function lessonApproach() {
    var P = KLN.procs, names = P.names('KCOS', 'app');
    var name = names.filter(function (n) { return /^R35R/.test(n); })[0] ||
      names.filter(function (n) { return n.charAt(0) === 'R'; })[0] || names[0];
    if (!name) return null;
    var tr = P.transitions('KCOS', 'app', name);
    return { name: name, text: P.appName(name), iafs: tr, trans: tr.indexOf('QUAIL') >= 0 ? 'QUAIL' : (tr[0] || null) };
  }
  // Identifier of the first waypoint of FPL 0 that passes the test, for the step texts.
  function planWpt(u, test) {
    var r = u.fpl.plans[0];
    for (var i = 0; i < r.length; i++) if (test(r[i], i, r)) return r[i].ident;
    return '';
  }
  function started(u) { return u.state === 'database' || u.state === 'run'; }

  var LESSONS = [
    {
      title: 'Power-up',
      intro: 'Turn the unit on and work through the start-up pages, as before every flight.',
      setup: function (u) { if (u.powerSwitch) u.handle({ type: 'power' }); },
      steps: [
        ['Turn the power on (click the small knob at the top right, or press F8). The turn-on page shows for a few seconds.', function (u) { return u.state !== 'off'; }],
        ['On the self-test page, turn the right outer knob counter-clockwise to put the cursor on the altimeter setting (BARO) and set it with the right inner knob.', function (u) { return (u.state === 'selftest' && u.stFi < 3) || started(u); }],
        ['Turn the right outer knob clockwise back to APPROVE? and press ENT.', function (u) { return started(u); }],
        ['Check the database date, then press ENT to acknowledge it.', function (u) { return u.state === 'run'; }],
        ['Wait for the GPS to find its position. NAV 2 on the left shows it; the right side shows the frequencies of the nearest airport (APT 4).', function (u) { return u.state === 'run' && u.nav.gpsValid; }]
      ]
    },
    {
      title: 'Nearest airport',
      intro: 'Find the nearest airports in an emergency.',
      setup: function (u) { ready(u); place(u, 'KBJC'); pages(u, 'NAV', 2, 'VOR', 1); },
      steps: [
        ['Press MSG.', function (u) { return u.overlay === 'MSG'; }],
        ['Press ENT: the nearest airport appears on the right (APT 1, "nr 1").', function (u) { return u.right.group().id === 'APT' && KLN.pages.wpt.state(u, NavDB.APT).nr === 1; }],
        ['Turn the right inner knob clockwise to APT 3 to see the runways.', function (u) { return u.right.group().id === 'APT' && u.right.sub() === 3; }],
        ['Pull the right inner knob (right-click it) and turn it to step through the nearest list.', function (u) { return KLN.pages.wpt.state(u, NavDB.APT).nr > 1; }]
      ]
    },
    {
      title: 'Direct To',
      intro: 'Fly direct to the Falcon VOR (FQF) from Denver.',
      setup: function (u) { ready(u); place(u, 'KDEN'); setPlan(u, []); pages(u, 'NAV', 1, 'APT', 1, apt(u, 'KDEN')); },
      steps: [
        ['Press the Direct To button (D->). The Direct To page comes up on the left with its cursor on.', function (u) { return u.overlay === 'DCT'; }],
        ['Dial FQF with the left knobs (the inner knob changes a letter, the outer knob moves to the next one).', function (u) { return u.dctWpt && u.dctWpt.ident === 'FQF'; }],
        ['Press ENT: the Falcon VOR page shows on the right so that you can check it.', function (u) { return !!u.confirm || (u.nav.dct && u.nav.to && u.nav.to.ident === 'FQF'); }],
        ['Press ENT again to approve it and fly direct.', function (u) { return u.nav.dct && u.nav.to && u.nav.to.ident === 'FQF'; }],
        ['Press Start and tick "Autopilot follows GPS" under the unit.', function (u) { return u.sim.running && u.sim.mode === 'GPS'; }],
        ['Watch NAV 1 and the HSI until FQF is less than 2 NM away (use Speed up).', function (u) { return u.nav.valid && u.nav.dist < 2; }]
      ]
    },
    {
      title: 'Build a flight plan',
      intro: 'Enter KDEN - FQF - KCOS into FPL 0.',
      setup: function (u) { ready(u); place(u, 'KDEN'); setPlan(u, []); pages(u, 'FPL', 0, 'APT', 1, apt(u, 'KDEN')); },
      steps: [
        ['Press the left CRSR button.', function (u) { return u.left.cursor; }],
        ['Dial KDEN with the left inner knob (outer knob for the next letter). Press ENT to see its page on the right, then ENT again to approve it.', function (u) { return idents(u) === 'KDEN'; }],
        ['Add FQF, then KCOS, the same way (ENT twice for each).', function (u) { return idents(u) === 'KDEN FQF KCOS'; }],
        ['Press the left CRSR button to finish. The plan is active.', function (u) { return !u.left.cursor && u.nav.valid; }],
        ['Turn the right outer knob to D/T: with the plan on the left it lists the distance and time to every waypoint.', function (u) { return u.right.group().id === 'D/T'; }]
      ]
    },
    {
      title: 'Load an approach',
      intro: 'Add an RNAV approach at Colorado Springs to the plan.',
      setup: function (u) { ready(u); place(u, 'KDEN'); setPlan(u, ['KDEN', 'KCOS']); u.psel = null; pages(u, 'FPL', 0, 'APT', 1, apt(u, 'KCOS')); },
      steps: [
        ['Turn the right inner knob to APT 8 (KCOS approaches).', function (u) { return u.right.group().id === 'APT' && u.right.sub() === 8; }],
        [function () {
          var a = lessonApproach();
          return 'Press the right CRSR button, put the cursor on ' + (a ? a.text : 'an approach') + ' with the right outer knob and press ENT.';
        }, function (u) { return (u.psel && u.psel.kind === 'app' && !!u.psel.name) || u.fpl.hasProc('APP'); }],
        [function () {
          var a = lessonApproach();
          return a && !a.iafs.length ? 'The top line now names the approach. This one has a single way in, so its waypoints are listed straight away.' :
            'The top line now names the approach. Pick an initial approach fix (IAF) from the list and press ENT.';
        }, function (u) { return (u.psel && (u.psel.step === 'wpts' || u.psel.step === 'confirm')) || u.fpl.hasProc('APP'); }],
        ['The approach waypoints are listed with the cursor on LOAD IN FPL (turning the right outer knob counter-clockwise moves up through them). Press ENT on LOAD IN FPL.', function (u) { return u.fpl.hasProc('APP'); }],
        ['FPL 0 now lists the approach under a header line that names it, in front of KCOS. Press the left CRSR button and move the cursor onto the header: it offers CHANGE APR?', function (u) {
          var l = u.left.cursor && u.left.group().id === 'FPL' && KLN.pages.fpl.lines(u, 0)[u.left.fi];
          return !!l && l.kind === 'title';
        }]
      ]
    },
    {
      title: 'Fly the approach',
      intro: 'Approach mode arms within 30 NM and goes active 2 NM before the final approach fix. The map page (Super NAV 5) is the one to fly it on. Use Speed up to save time.',
      setup: function (u) {
        ready(u); setPlan(u, ['KDEN', 'KCOS']);
        var a = lessonApproach(), dest = apt(u, 'KCOS');
        if (a) u.fpl.loadProc('APP', dest, a.name, null, a.trans);
        // Start two waypoints before the final approach fix, 8 NM out on the leg into that
        // waypoint. When the route within 30 NM behind that point leaves the 30 NM circle
        // where the approach arms, start out there instead, so that the arming is seen.
        var r = u.fpl.plans[0], faf = 1;
        r.forEach(function (w, i) { if (w.faf) faf = i; });
        var k = Math.max(1, faf - 2), start = null, first = null, walked = 0;
        for (var j = k; j >= 1 && !start && walked < 30; j--) {
          var to = r[j], from = r[j - 1];
          var back = geo.course(to.lat, to.lon, from.lat, from.lon), len = geo.distance(from.lat, from.lon, to.lat, to.lon);
          for (var d = j === k ? Math.min(8, len) : 0; d <= len && walked + d <= 30; d += 1) {
            var q = geo.destination(to.lat, to.lon, back, d);
            if (!first) first = { p: q, leg: j };
            if (geo.distance(q.lat, q.lon, dest.lat, dest.lon) >= 32) { start = { p: q, leg: j }; break; }
          }
          walked += len;
        }
        start = start || first;
        var next = r[start.leg];
        place(u, { lat: start.p.lat, lon: start.p.lon }); u.sim.hdg = u.sim.hdgSel = geo.course(start.p.lat, start.p.lon, next.lat, next.lon);
        u.nav.routeChanged(); u.nav.act = start.leg; u.nav.legs(); u.nav.update(0);
        pages(u, 'NAV', 5, 'NAV', 5);
        u.sim.speed = 120; u.sim.running = true; u.sim.mode = 'GPS';
      },
      steps: [
        ['Fly the plan (the autopilot is on). Within 30 NM of KCOS the approach is armed: the mode on the left reads "arm-leg", ARM is lit and MSG flashes.', function (u) { return u.nav.apr !== 'ENR'; }],
        ['Press MSG to read the message (it asks you to press ALT and set the altimeter), then MSG again.', function (u) { return u.overlay === 'MSG' || u.nav.apr === 'ACTV'; }],
        [function (u) { return 'Keep going: 2 NM before the final approach fix (' + planWpt(u, function (w) { return w.faf; }) + '-f) the mode becomes "apr-leg" and ACTV lights.'; },
          function (u) { return u.nav.apr === 'ACTV'; }],
        [function (u) { return 'At the missed approach point (' + planWpt(u, function (w) { return w.map; }) + '-m) the KLN stops sequencing and the TO/FROM flag turns to FROM.'; },
          function (u) { return u.nav.to && u.nav.to.map && u.nav.tofrom === 'FROM'; }],
        [function (u) { return 'For the missed approach press D->: the first waypoint of the missed approach (' + planWpt(u, function (w) { return w.missed || w.mahp; }) + ') is offered. Press ENT.'; },
          function (u) { return u.nav.dct && u.nav.to && (u.nav.to.missed || u.nav.to.mahp); }]
      ]
    },
    {
      title: 'OBS mode',
      intro: 'Fly a selected course to or from the active waypoint.',
      setup: function (u) { ready(u); place(u, 'KAPA'); setPlan(u, []); u.nav.directTo(wpt(u, 'FQF')); pages(u, 'NAV', 3, 'NAV', 1); },
      steps: [
        ['Press the LEG button under the unit to switch to OBS (on the unit itself: the MOD 2 page, then ENT).', function (u) { return u.nav.obs; }],
        ['Set course 090 with the OBS course buttons (or the left cursor on NAV 3).', function (u) { return u.nav.obsCrs === 90; }],
        ['Note the status line "enr:090" and the CDI on NAV 1. Press OBS again to go back to LEG.', function (u) { return !u.nav.obs; }]
      ]
    },
    {
      title: 'VNAV descent',
      intro: 'Plan a 3 degree descent to 7000 ft at Colorado Springs.',
      setup: function (u) {
        ready(u); place(u, 'KDEN', 'KCOS'); setPlan(u, ['KDEN', 'KCOS']);
        u.sim.alt = u.sim.altSel = 12500; u.alt.sel = 12500;
        u.vnav.wpt = null; u.vnav.offset = 0; u.vnav.angle = 3; u.vnav.armed = false; u.vnav.started = false;
        pages(u, 'NAV', 4, 'NAV', 1);
      },
      steps: [
        ['Press the left CRSR button and set SEL to 7000 ft with the left inner knob.', function (u) { return u.alt.sel === 7000; }],
        ['Press Start and tick "Autopilot follows GPS". The ANGLE line shows the angle straight down to KCOS from here.', function (u) { return u.sim.running && u.sim.mode === 'GPS'; }],
        ['Turn the left outer knob to put the cursor on ANGLE, then dial 3.0 with the left inner knob. VNAV is now armed for a 3 degree descent.', function (u) { return u.vnav.armed && Math.abs(u.vnav.angle - 3) < 0.05; }],
        ['NAV 4 shows VNV ARMED, then counts down the last ten minutes ("VNV IN 9:59"). Use Speed up.', function (u) { return u.vnav.state === 'IN' || u.vnav.state === 'ACTIVE'; }],
        ['At zero the descent starts: NAV 4 shows the advisory altitude and the HSI the VNV pointer. Set the panel altitude to 7000 ft to follow it down.', function (u) { return u.vnav.state === 'ACTIVE'; }]
      ]
    },
    {
      title: 'Moving map',
      intro: 'NAV 5 on both sides makes the map fill the screen (Super NAV 5).',
      setup: function (u) {
        ready(u); place(u, 'KDEN', 'FQF'); setPlan(u, ['KDEN', 'FQF', 'KCOS']);
        var m = KLN.pages.map.settings(u);
        m.range = 10; m.auto = false; m.vor = 'OFF'; m.declutter = false;
        pages(u, 'NAV', 5, 'NAV', 1);
      },
      steps: [
        ['Turn the right outer knob to NAV and the right inner knob to NAV 5. The map now uses the whole screen, with the navigation data down the left edge.', function (u) { return u.superNav5(); }],
        ['Press the left CRSR button: the cursor is on the map scale. Turn the left inner knob counter-clockwise until it reads AUTO.', function (u) { return u.map && u.map.auto; }],
        ['Press the left CRSR button again, then the right CRSR button: a menu opens. Turn the right inner knob to show VORs, then press the right CRSR button to close the menu.', function (u) { return u.map && u.map.vor !== 'OFF' && !u.right.cursor; }],
        ['Pull the right inner knob (right-click it): a window at the lower right steps through the flight plan as you turn the knob. Choose KCOS.', function (u) {
          var r = u.fpl.plans[0], i = KLN.pages.map.scanIndex(u);
          return u.scan && r[i] && r[i].ident === 'KCOS';
        }],
        ['Press D->: KCOS is offered. Press ENT to fly direct to it.', function (u) { return u.nav.dct && u.nav.to && u.nav.to.ident === 'KCOS'; }]
      ]
    },
    {
      title: 'User waypoint',
      intro: 'Store your present position as a waypoint called HOME.',
      setup: function (u) {
        ready(u); place(u, 'KAPA');
        // Start without a HOME left over from an earlier run of this lesson.
        u.db.lookup('HOME', NavDB.SUP).forEach(function (w) { if (w.user && !u.fpl.usedIn(w).length && !u.nav.isActive(w)) u.db.removeUser(w); });
        u.saveUser();
        if (u.wp && u.wp[NavDB.SUP]) u.wp[NavDB.SUP].create = null;
        pages(u, 'NAV', 2, 'SUP', 1);
      },
      steps: [
        ['Press the right CRSR button and dial HOME with the right knobs. The page offers to create a new waypoint.', function (u) {
          var st = u.wp && u.wp[NavDB.SUP], e = u.right.edit;
          return (e && e.buf.replace(/\s+$/, '') === 'HOME') || (st && st.create && st.create.ident === 'HOME') || !!u.db.lookup('HOME', NavDB.SUP).length;
        }],
        ['Turn the right outer knob clockwise until the cursor is on PRES POS? and press ENT.', function (u) { return !!u.db.lookup('HOME', NavDB.SUP).length; }],
        ['Turn the left outer knob to OTH and the left inner knob to OTH 3: the list of user waypoints shows HOME.', function (u) { return u.left.group().id === 'OTH' && u.left.sub() === 3; }]
      ]
    }
  ];

  function Lessons(root, unit) {
    this.unit = unit; this.cur = null; this.done = [];
    var self = this;
    root.innerHTML = '<h2>Lessons</h2><div class="lesson-list"></div><div class="lesson-body"></div>';
    this.list = root.querySelector('.lesson-list');
    this.body = root.querySelector('.lesson-body');
    LESSONS.forEach(function (l, i) {
      var b = document.createElement('button');
      b.textContent = (i + 1) + '. ' + l.title;
      b.onclick = function () { self.start(i); };
      self.list.appendChild(b);
    });
    this.body.innerHTML = '<p class="quiet">Pick a lesson. Each one sets the unit up and ticks off the steps as you do them.</p>';
  }
  Lessons.prototype.start = function (i) {
    var l = LESSONS[i], u = this.unit;
    this.cur = i; this.done = l.steps.map(function () { return false; });
    l.setup(u);
    var html = '<p><b>' + l.title + '</b>: ' + l.intro + '</p><ol>';
    // A step text may be a function, for wording that depends on the database or the plan.
    l.steps.forEach(function (s, k) { html += '<li data-k="' + k + '">' + (typeof s[0] === 'function' ? s[0](u) : s[0]) + '</li>'; });
    this.body.innerHTML = html + '</ol><p class="lesson-done"></p>';
    Array.prototype.forEach.call(this.list.children, function (b, k) { b.className = k === i ? 'on' : ''; });
  };
  Lessons.prototype.update = function () {
    if (this.cur === null) return;
    var l = LESSONS[this.cur], u = this.unit, self = this;
    // Steps are checked in order: a step counts once the ones before it are done.
    for (var k = 0; k < l.steps.length; k++) {
      if (this.done[k]) continue;
      var ok = false;
      try { ok = !!l.steps[k][1](u); } catch (e) { ok = false; }
      if (ok) this.done[k] = true;
      break;
    }
    var items = this.body.querySelectorAll('li');
    Array.prototype.forEach.call(items, function (li, i) {
      var cls = self.done[i] ? 'ok' : (i === self.done.indexOf(false) ? 'now' : '');
      if (li.className !== cls) li.className = cls;
    });
    var all = this.done.every(Boolean), msg = this.body.querySelector('.lesson-done');
    if (msg) msg.textContent = all ? 'Lesson complete.' : '';
  };

  KLN.Lessons = Lessons;
  KLN.LESSONS = LESSONS;
})();
