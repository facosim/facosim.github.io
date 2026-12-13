#!/usr/bin/env node
// Builds the trainer's US database from free public data downloaded from the internet:
//
//   OurAirports (public domain, updated daily)        airports, runways, frequencies, VOR, NDB
//     https://davidmegginson.github.io/ourairports-data/
//   FAA CIFP (public domain, 28-day AIRAC cycle)      intersections, SID, STAR, approaches
//     https://aeronav.faa.gov/Upload_313-d/cifp/CIFP_YYMMDD.zip
//
// Writes learning/kln_trainer/data/navdb_us.js (window.KLN_NAVDB) and navdb_us_proc.js (window.KLN_NAVDB_PROC).
//
//   node tools/build-kln-navdb.js                  download (or reuse today's cached files) and build
//   node tools/build-kln-navdb.js --offline        build from tools/.cache/kln only, no downloads
//   node tools/build-kln-navdb.js --no-procs       skip procedures
//   node tools/build-kln-navdb.js --cifp FILE      use a CIFP zip (or the FAACIFP18 file) you downloaded
//   node tools/build-kln-navdb.js --ourairports DIR  use OurAirports CSV files you downloaded
//   node tools/build-kln-navdb.js --out FILE       output file (default learning/kln_trainer/data/navdb_us.js)
//
// No dependencies (Node 16 or later). Downloads are kept in tools/.cache/kln (ignored by git).
'use strict';
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');

const args = process.argv.slice(2);
function opt(name, dflt) {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const v = args[i + 1]; args.splice(i, 2); return v;
}
function flag(name) { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; }
const OUT = opt('--out', path.join(__dirname, '..', 'learning', 'kln_trainer', 'data', 'navdb_us.js'));
const PROC_OUT = OUT.replace(/\.js$/, '_proc.js');
const CACHE = opt('--cache', path.join(__dirname, '.cache', 'kln'));
const CIFP_FILE = opt('--cifp', null);
const OA_DIR = opt('--ourairports', null);
const OFFLINE = flag('--offline');
const NO_PROCS = flag('--no-procs');
const COUNTRY = 'US';

const OA_URL = 'https://davidmegginson.github.io/ourairports-data/';
const OA_FILES = ['airports.csv', 'runways.csv', 'airport-frequencies.csv', 'navaids.csv'];
const CIFP_URL = 'https://aeronav.faa.gov/Upload_313-d/cifp/';

const r5 = (v) => Math.round(v * 1e5) / 1e5;

// ----- AIRAC cycles ---------------------------------------------------------------------------
// Cycle 2001 began on 2 Jan 2020; every cycle is 28 days. Returns { date, ident 'YYNN' }.
function airacCycles() {
  const out = [];
  let t = Date.UTC(2020, 0, 2), year = 2020, n = 0;
  while (t < Date.now() + 400 * 864e5) {
    const y = new Date(t).getUTCFullYear();
    if (y !== year) { year = y; n = 0; }
    n++;
    out.push({ date: new Date(t), ident: String(y % 100).padStart(2, '0') + String(n).padStart(2, '0') });
    t += 28 * 864e5;
  }
  return out;
}
function currentCycles() {
  // The cycle in effect today first, then the one before it (in case the new file is late).
  const all = airacCycles().filter(c => c.date.getTime() <= Date.now());
  return all.slice(-2).reverse();
}
function yymmdd(d) {
  return String(d.getUTCFullYear() % 100).padStart(2, '0') + String(d.getUTCMonth() + 1).padStart(2, '0') + String(d.getUTCDate()).padStart(2, '0');
}

// ----- downloads ----------------------------------------------------------------------------
function download(url, file, redirects) {
  redirects = redirects || 0;
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'kln-trainer-navdb-builder' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) {
        res.resume();
        resolve(download(new URL(res.headers.location, url).toString(), file, redirects + 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode + ' for ' + url)); return; }
      const total = +res.headers['content-length'] || 0;
      let got = 0, lastPct = -1;
      const tmp = file + '.part';
      const ws = fs.createWriteStream(tmp);
      res.on('data', (c) => {
        got += c.length;
        const pct = total ? Math.floor(got / total * 10) * 10 : -1;
        if (pct !== lastPct && pct >= 0) { lastPct = pct; process.stdout.write('\r  ' + path.basename(file) + ' ' + pct + '%   '); }
      });
      res.pipe(ws);
      ws.on('finish', () => { ws.close(() => { fs.renameSync(tmp, file); process.stdout.write('\r  ' + path.basename(file) + ' ' + (got / 1048576).toFixed(1) + ' MB\n'); resolve(file); }); });
      ws.on('error', reject);
      res.on('error', reject);
    });
    req.setTimeout(120000, () => req.destroy(new Error('timeout downloading ' + url)));
    req.on('error', reject);
  });
}
// A cached copy younger than maxAgeDays is reused.
async function cached(url, name, maxAgeDays) {
  const file = path.join(CACHE, name);
  if (fs.existsSync(file) && (OFFLINE || Date.now() - fs.statSync(file).mtimeMs < maxAgeDays * 864e5)) return file;
  if (OFFLINE) throw new Error('--offline: ' + file + ' is not in the cache');
  fs.mkdirSync(CACHE, { recursive: true });
  console.log('downloading ' + url);
  return download(url, file);
}

// ----- zip (stored or deflated entries; enough for the FAA CIFP zip) ----------------------------
function unzipEntries(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString('latin1');
    out.push({ name, read: () => {
      const ln = buf.readUInt16LE(local + 26), lx = buf.readUInt16LE(local + 28);
      const data = buf.slice(local + 30 + ln + lx, local + 30 + ln + lx + csize);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error('zip method ' + method + ' not supported');
    } });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

// ----- CSV ------------------------------------------------------------------------------------
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift() || [];
  return rows.filter(r => r.length > 1).map(r => { const o = {}; head.forEach((h, k) => { o[h] = r[k] === undefined ? '' : r[k]; }); return o; });
}
function readCsv(file) { return parseCsv(fs.readFileSync(file, 'utf8')); }

// ----- OurAirports: airports, runways, frequencies, navaids -----------------------------------
// Runway surface text to the trainer's letters: A asphalt, C concrete, T turf/grass, D dirt,
// G gravel, W water, S snow/ice, O other.
function surface(s) {
  s = (s || '').toUpperCase();
  if (/ASP|ASPH|BIT|TAR|PEM/.test(s)) return 'A';
  if (/CON|PEM|PCC/.test(s)) return 'C';
  if (/TURF|GRS|GRASS|SOD/.test(s)) return 'T';
  if (/DIRT|SOIL|CLAY|SAND|LOAM/.test(s)) return 'D';
  if (/GRE|GRV|GRAVEL|CINDER|CORAL|SHALE|ROCK/.test(s)) return 'G';
  if (/WATER/.test(s)) return 'W';
  if (/SNOW|ICE/.test(s)) return 'S';
  return 'O';
}
function freqKind(t, desc) {
  t = (t || '').toUpperCase(); desc = (desc || '').toUpperCase();
  // The labels of the Pilot's Guide APT 4 page.
  if (/ATIS/.test(t)) return 'ATIS';
  if (/ASOS/.test(t)) return 'ASOS';
  if (/AWOS/.test(t)) return 'AWOS';
  if (/PRE.?TAXI|PTAX/.test(t + ' ' + desc)) return 'PTAX';
  if (/^(CD|CLD|DEL|CLNC)/.test(t) || /CLEARANCE|CLNC/.test(desc)) return 'CLR';
  if (/GND|GRND/.test(t)) return 'GRND';
  if (/RAMP/.test(t)) return 'RAMP';
  if (/TWR|TOWER/.test(t)) return 'TWR';
  if (/UNIC/.test(t)) return 'UNIC';
  if (/MULTI|MCOM/.test(t)) return 'MCOM';
  if (/CTAF/.test(t)) return 'CTAF';
  if (/FSS|RDO|RADIO/.test(t)) return 'RDO';
  if (/AFIS/.test(t)) return 'AFIS';
  if (/TRSA/.test(t)) return 'TRSA';
  if (/ARR|ARVL/.test(t)) return 'ARVL';
  if (/APP|A\/D/.test(t)) return 'APR';
  if (/DEP/.test(t)) return 'DEP';
  if (/CNTR|CTR/.test(t)) return 'CTR';
  if (/RADAR|RDR/.test(t)) return 'RDR';
  return t.slice(0, 4) || 'MCOM';
}
function navName(n) {
  return (n || '').toUpperCase().replace(/\s+(VORTAC|VOR-DME|VOR\/DME|VORDME|VOR|TACAN|NDB|NDB-DME|NDB\/DME)$/i, '').slice(0, 20);
}

function readOurAirports(dir) {
  const ap = readCsv(path.join(dir, 'airports.csv')).filter(a => a.iso_country === COUNTRY);
  const kinds = { large_airport: 'A', medium_airport: 'A', small_airport: 'A', heliport: 'H', seaplane_base: 'S' };
  const byIdent = new Map(), out = [], alias = new Map();
  ap.forEach(a => {
    const kind = kinds[a.type];
    if (!kind) return;
    const lat = +a.latitude_deg, lon = +a.longitude_deg;
    if (!isFinite(lat) || !isFinite(lon)) return;
    const ident = (a.ident || '').toUpperCase();
    if (!/^[A-Z0-9]{2,5}$/.test(ident)) return;
    const row = [ident, (a.name || '').toUpperCase().slice(0, 30), r5(lat), r5(lon), Math.round(+a.elevation_ft || 0), kind, [], [],
      (a.municipality || '').toUpperCase().slice(0, 20), (a.iso_region || '').replace(/^US-/, '').slice(0, 2)];
    byIdent.set(ident, row);
    out.push(row);
    // Other codes that name this airport (the FAA CIFP may use the FAA identifier).
    [a.gps_code, a.icao_code, a.local_code].forEach(c => { c = (c || '').toUpperCase(); if (c && !alias.has(c)) alias.set(c, ident); });
  });
  readCsv(path.join(dir, 'runways.csv')).forEach(r => {
    const a = byIdent.get((r.airport_ident || '').toUpperCase());
    if (!a || r.closed === '1') return;
    const len = Math.round(+r.length_ft || 0);
    let lat1 = +r.le_latitude_deg, lon1 = +r.le_longitude_deg, lat2 = +r.he_latitude_deg, lon2 = +r.he_longitude_deg;
    if (!r.le_latitude_deg || !isFinite(lat1)) { lat1 = a[2]; lon1 = a[3]; }
    if (!r.he_latitude_deg || !isFinite(lat2)) { lat2 = a[2]; lon2 = a[3]; }
    const sfc = a[5] === 'S' ? 'W' : surface(r.surface);
    a[6].push([(r.le_ident || '').toUpperCase(), (r.he_ident || '').toUpperCase(), len, sfc, r.lighted === '1' ? 1 : 0, r5(lat1), r5(lon1), r5(lat2), r5(lon2)]);
  });
  readCsv(path.join(dir, 'airport-frequencies.csv')).forEach(f => {
    const a = byIdent.get((f.airport_ident || '').toUpperCase());
    const mhz = +f.frequency_mhz;
    if (!a || !isFinite(mhz) || mhz < 100) return;
    const kind = freqKind(f.type, f.description);
    if (!a[7].some(x => x[0] === kind && Math.abs(x[1] - mhz) < 1e-6)) a[7].push([kind, Math.round(mhz * 1000) / 1000]);
  });
  const vor = [], ndb = [];
  readCsv(path.join(dir, 'navaids.csv')).forEach(n => {
    if (n.iso_country !== COUNTRY) return;
    const lat = +n.latitude_deg, lon = +n.longitude_deg, ident = (n.ident || '').toUpperCase();
    if (!isFinite(lat) || !isFinite(lon) || !ident) return;
    const khz = +n.frequency_khz;
    if (/^(VOR|VOR-DME|VORTAC)$/.test(n.type)) {
      const mv = n.slaved_variation_deg !== '' ? +n.slaved_variation_deg : +n.magnetic_variation_deg;
      const use = (n.usageType || '').toUpperCase();
      const cls = use === 'TERMINAL' ? 'T' : use === 'LO' ? 'L' : 'H';
      vor.push([ident, navName(n.name), Math.round(khz / 10) / 100, r5(lat), r5(lon), Math.round(+n.elevation_ft || 0),
        isFinite(mv) ? Math.round(mv * 10) / 10 : null, n.type === 'VOR' ? 0 : 1, cls]);
    } else if (/^(NDB|NDB-DME)$/.test(n.type)) {
      ndb.push([ident, navName(n.name), Math.round(khz), r5(lat), r5(lon)]);
    }
  });
  return { apt: out, vor, ndb, alias };
}

// ----- FAA CIFP (ARINC 424, 132-column records) ---------------------------------------------
// Columns are 1-based in the ARINC 424 specification; col(l, a, b) takes columns a..b.
function col(l, a, b) { return l.slice(a - 1, b); }
function arincLat(s) {
  const m = /^([NS])(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(s);
  return m ? (+m[2] + +m[3] / 60 + (+m[4] + +m[5] / 100) / 3600) * (m[1] === 'S' ? -1 : 1) : NaN;
}
function arincLon(s) {
  const m = /^([EW])(\d\d\d)(\d\d)(\d\d)(\d\d)$/.exec(s);
  return m ? (+m[2] + +m[3] / 60 + (+m[4] + +m[5] / 100) / 3600) * (m[1] === 'W' ? -1 : 1) : NaN;
}
const US_REGIONS = new Set(['K1', 'K2', 'K3', 'K4', 'K5', 'K6', 'K7', 'PA', 'PH']);
// Approach route types the KLN 90B cannot fly (ILS, LOC, back course, LDA, IGS, GLS, MLS).
const PRECISION = new Set(['I', 'L', 'X', 'B', 'G', 'J', 'M', 'W', 'Y']);
// RNAV (RNP) approaches (route type H) need equipment the KLN 90B does not have: left out.
const RNP = 'H';

function cifpAlt(desc, a1, a2) {
  const n = (v) => { v = (v || '').trim(); if (!v) return ''; if (/^FL/.test(v)) return String(+v.slice(2) * 100); return /^\d+$/.test(v) ? String(+v) : ''; };
  const x = n(a1), y = n(a2);
  if (!x) return '';
  desc = (desc || ' ').trim();
  if (desc === '+') return '+' + x;
  if (desc === '-') return '-' + x;
  if (desc === 'B') return 'B' + x + '/' + y;
  return '@' + x;
}

function readCifp(text) {
  const lines = text.split(/\r?\n/);
  const fixes = [], seen = new Set();
  const nav = new Map(), fix = new Map(), rwy = new Map(), procLines = new Map();
  for (const l of lines) {
    if (l.length < 100 || l.charAt(0) !== 'S') continue;
    const sec = l.charAt(4);
    if (sec === 'D') {
      // VHF navaid (subsection blank) or NDB (subsection B): ident 14-17, ICAO 20-21, lat/lon 33-51.
      const sub = l.charAt(5), id = col(l, 14, 17).trim(), icao = col(l, 20, 21);
      let lat = arincLat(col(l, 33, 41)), lon = arincLon(col(l, 42, 51));
      if (!isFinite(lat)) { lat = arincLat(col(l, 56, 64)); lon = arincLon(col(l, 65, 74)); }   // DME-only position
      if (id && isFinite(lat)) nav.set(id + '|' + icao + '|' + (sub === 'B' ? 'B' : ' '), [lat, lon]);
    } else if (sec === 'E' && l.charAt(5) === 'A') {
      // Enroute waypoint: ident 14-18, ICAO 20-21, lat/lon 33-51.
      if (l.charAt(21) !== '0' && l.charAt(21) !== '1') continue;
      const id = col(l, 14, 18).trim(), icao = col(l, 20, 21), lat = arincLat(col(l, 33, 41)), lon = arincLon(col(l, 42, 51));
      if (!id || !isFinite(lat)) continue;
      fix.set(id + '|' + icao + '|ENRT', [lat, lon]);
      const key = id + '|' + lat.toFixed(4) + '|' + lon.toFixed(4);
      if (US_REGIONS.has(icao) && !seen.has(key)) { seen.add(key); fixes.push([id, r5(lat), r5(lon), icao]); }
    } else if (sec === 'P') {
      const apt = col(l, 7, 10).trim(), sub = l.charAt(12);
      if (sub === 'C') {
        // Terminal waypoint.
        const lat = arincLat(col(l, 33, 41)), lon = arincLon(col(l, 42, 51));
        if (isFinite(lat)) fix.set(col(l, 14, 18).trim() + '|' + col(l, 20, 21) + '|' + apt, [lat, lon]);
      } else if (sub === 'N') {
        const lat = arincLat(col(l, 33, 41)), lon = arincLon(col(l, 42, 51));
        if (isFinite(lat)) nav.set(col(l, 14, 17).trim() + '|' + col(l, 20, 21) + '|B', [lat, lon]);
      } else if (sub === 'G') {
        const lat = arincLat(col(l, 33, 41)), lon = arincLon(col(l, 42, 51));
        if (isFinite(lat)) rwy.set(apt + '|' + col(l, 14, 18).trim(), [lat, lon]);
      } else if (sub === 'D' || sub === 'E' || sub === 'F') {
        const cont = l.charAt(38);
        if (cont !== '0' && cont !== '1') continue;       // continuation records
        if (!procLines.has(apt)) procLines.set(apt, []);
        procLines.get(apt).push(l);
      }
    }
  }
  return { fixes, nav, fix, rwy, procLines };
}

// Build { sid, star, app, ils } for one airport from its procedure records.
function buildProcs(apt, recs, db) {
  const out = { sid: {}, star: {}, app: {} };
  const missed = new Map();
  let ils = false;
  for (const l of recs) {
    const sub = l.charAt(12);
    const proc = col(l, 14, 19).trim(), rtype = l.charAt(19), trans = col(l, 21, 25).trim();
    const fixId = col(l, 30, 34).trim(), icao = col(l, 35, 36), fsec = l.charAt(36), fsub = l.charAt(37);
    const desc = col(l, 40, 43), pt = col(l, 48, 49);
    if (sub === 'F' && rtype !== 'A' && PRECISION.has(rtype)) { ils = true; continue; }
    if (sub === 'F' && rtype === 'A' && PRECISION.has(proc.charAt(0))) continue;
    if (sub === 'F' && proc.charAt(0) === RNP) continue;
    if (!fixId || !proc) continue;
    let ll = null;
    if (fsec === 'P' && fsub === 'G') ll = db.rwy.get(apt + '|' + fixId);
    else if (fsec === 'D') ll = db.nav.get(fixId + '|' + icao + '|' + (fsub === 'B' ? 'B' : ' '));
    else if (fsec === 'P' && fsub === 'N') ll = db.nav.get(fixId + '|' + icao + '|B');
    else if (fsec === 'P') ll = db.fix.get(fixId + '|' + icao + '|' + apt);
    else ll = db.fix.get(fixId + '|' + icao + '|ENRT');
    if (!ll) ll = db.fix.get(fixId + '|' + icao + '|' + apt) || db.fix.get(fixId + '|' + icao + '|ENRT');
    if (!ll) continue;
    let flags = '';
    const d4 = desc.charAt(3), d2 = desc.charAt(1);
    if ('ACD'.indexOf(d4) >= 0) flags += 'I';
    if (d4 === 'F') flags += 'F';
    if (d4 === 'M') flags += 'M';
    if (d2 === 'Y' || d2 === 'B') flags += 'Y';
    if (sub === 'F' && rtype !== 'A') {
      if (missed.get(proc)) flags += 'X';
      if (d4 === 'M') missed.set(proc, true);
      if (missed.get(proc) && /^H[AFM]$/.test(pt)) flags += 'H';
    }
    const alt = cifpAlt(l.charAt(82), col(l, 84, 88), col(l, 89, 93));
    const leg = [fixId, r5(ll[0]), r5(ll[1]), flags, alt];
    let target;
    if (sub === 'F') {
      const a = out.app[proc] = out.app[proc] || { tr: {}, f: [] };
      target = rtype === 'A' ? (a.tr[trans] = a.tr[trans] || []) : a.f;
    } else {
      const kind = sub === 'D' ? 'sid' : 'star';
      const p = out[kind][proc] = out[kind][proc] || { rw: {}, c: [], tr: {} };
      // SID: 1/4/F runway transition, 2/5/M common, 3/6/S enroute transition. STAR: the reverse.
      const t = { '1': 1, '4': 1, 'F': 1, '2': 2, '5': 2, 'M': 2, '3': 3, '6': 3, 'S': 3 }[rtype] || 2;
      if (t === 2) target = p.c;
      else if ((kind === 'sid') === (t === 1)) target = p.rw[trans || 'ALL'] = p.rw[trans || 'ALL'] || [];
      else target = p.tr[trans || 'ALL'] = p.tr[trans || 'ALL'] || [];
    }
    const last = target[target.length - 1];
    if (last && last[0] === leg[0]) { for (const c of leg[3]) if (last[3].indexOf(c) < 0) last[3] += c; if (!last[4]) last[4] = leg[4]; }
    else target.push(leg);
  }
  Object.keys(out.app).forEach(k => { if (!out.app[k].f.length) delete out.app[k]; });
  if (ils) out.ils = 1;
  const empty = !Object.keys(out.sid).length && !Object.keys(out.star).length && !Object.keys(out.app).length && !ils;
  return empty ? null : out;
}

// ----- sources ----------------------------------------------------------------------------------
async function getOurAirports() {
  if (OA_DIR) return OA_DIR;
  for (const f of OA_FILES) await cached(OA_URL + f, f, 7);
  return CACHE;
}
async function getCifp() {
  let file = CIFP_FILE, cycle = null;
  if (!file) {
    let lastErr = null;
    for (const c of currentCycles()) {
      const name = 'CIFP_' + yymmdd(c.date) + '.zip';
      try { file = await cached(CIFP_URL + name, name, 3650); cycle = c.ident; break; }
      catch (e) { lastErr = e; console.log('  ' + e.message); }
    }
    if (!file) throw lastErr || new Error('no CIFP file');
  }
  let text;
  if (/\.zip$/i.test(file)) {
    const entries = unzipEntries(fs.readFileSync(file));
    const e = entries.find(x => /FAACIFP/i.test(path.basename(x.name))) || entries.sort((a, b) => b.read().length - a.read().length)[0];
    console.log('CIFP: ' + path.basename(file) + ' -> ' + e.name);
    text = e.read().toString('latin1');
  } else {
    console.log('CIFP: ' + file);
    text = fs.readFileSync(file, 'latin1');
  }
  if (!cycle) {
    // From the file name (CIFP_YYMMDD.zip), else today's cycle.
    const m = /CIFP_(\d\d)(\d\d)(\d\d)/i.exec(path.basename(file));
    const c = m && airacCycles().find(x => yymmdd(x.date) === m[1] + m[2] + m[3]);
    cycle = c ? c.ident : currentCycles()[0].ident;
  }
  return { text, cycle };
}

async function main() {
  const t0 = Date.now();
  const oaDir = await getOurAirports();
  const oa = readOurAirports(oaDir);
  const cifp = await getCifp();
  const db = readCifp(cifp.text);
  const meta = { cycle: cifp.cycle, built: new Date().toISOString().slice(0, 10), region: 'US', source: 'OurAirports + FAA CIFP' };
  const parts = ['// Generated by tools/build-kln-navdb.js from OurAirports and FAA CIFP data. Do not edit.\n',
    'window.KLN_NAVDB = {\n"meta": ' + JSON.stringify(meta) + ',\n'];
  function block(name, rows, last) {
    parts.push('"' + name + '": [\n');
    rows.forEach((r, i) => parts.push(JSON.stringify(r) + (i < rows.length - 1 ? ',\n' : '\n')));
    parts.push(']' + (last ? '\n' : ',\n'));
  }
  block('apt', oa.apt); block('vor', oa.vor); block('ndb', oa.ndb); block('fix', db.fixes, true);
  parts.push('};\n');
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, parts.join(''));
  console.log(`airports ${oa.apt.length}, VOR ${oa.vor.length}, NDB ${oa.ndb.length}, intersections ${db.fixes.length}`);
  console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1048576).toFixed(1)} MB), cycle ${cifp.cycle}`);
  if (!NO_PROCS) {
    const pp = ['// Generated by tools/build-kln-navdb.js from FAA CIFP data. Do not edit.\n', 'window.KLN_NAVDB_PROC = {\n'];
    let n = 0;
    const idents = new Set(oa.apt.map(a => a[0]));
    db.procLines.forEach((recs, cifpIdent) => {
      // Key procedures by the airport ident the trainer uses.
      const ident = idents.has(cifpIdent) ? cifpIdent : (oa.alias.get(cifpIdent) || (idents.has('K' + cifpIdent) ? 'K' + cifpIdent : null));
      if (!ident) return;
      const p = buildProcs(cifpIdent, recs, db);
      if (!p) return;
      pp.push((n ? ',\n' : '') + JSON.stringify(ident) + ':' + JSON.stringify(p));
      n++;
    });
    pp.push('\n};\n');
    fs.writeFileSync(PROC_OUT, pp.join(''));
    console.log(`procedures for ${n} airports: wrote ${PROC_OUT} (${(fs.statSync(PROC_OUT).size / 1048576).toFixed(1)} MB)`);
  }
  console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
if (require.main === module) main().catch(e => {
  console.error('\n' + (e && e.message || e));
  console.error('If the download is blocked, download the files yourself and use --cifp FILE and --ourairports DIR.');
  process.exit(3);
});

module.exports = { parseCsv, readCifp, buildProcs, arincLat, arincLon, unzipEntries, airacCycles };
