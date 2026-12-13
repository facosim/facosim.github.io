// Great-circle navigation maths on a spherical earth.
// Distances in nautical miles, angles in degrees, courses TRUE unless noted.
// Longitudes are east-positive. Magnetic variation is east-positive: MAG = TRUE - VAR.
(function () {
  'use strict';
  window.KLN = window.KLN || {};

  var D2R = Math.PI / 180, R2D = 180 / Math.PI;
  var NM_PER_RAD = 10800 / Math.PI;   // 1 minute of arc = 1 NM

  function norm360(a) { a = a % 360; return a < 0 ? a + 360 : a; }
  function norm180(a) { a = norm360(a); return a > 180 ? a - 360 : a; }

  function valid(v) { return typeof v === 'number' && isFinite(v); }

  // Haversine distance in NM.
  function distance(lat1, lon1, lat2, lon2) {
    if (!valid(lat1) || !valid(lon1) || !valid(lat2) || !valid(lon2)) return NaN;
    var p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lon2 - lon1) * D2R;
    var a = Math.sin((p2 - p1) / 2), b = Math.sin(dl / 2);
    var h = a * a + Math.cos(p1) * Math.cos(p2) * b * b;
    return 2 * Math.asin(Math.min(1, Math.sqrt(h))) * NM_PER_RAD;
  }

  // Initial true course from point 1 to point 2.
  function course(lat1, lon1, lat2, lon2) {
    if (!valid(lat1) || !valid(lon1) || !valid(lat2) || !valid(lon2)) return NaN;
    var p1 = lat1 * D2R, p2 = lat2 * D2R, dl = (lon2 - lon1) * D2R;
    var y = Math.sin(dl) * Math.cos(p2);
    var x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return norm360(Math.atan2(y, x) * R2D);
  }

  // Point reached from (lat, lon) on true course crs after dist NM.
  function destination(lat, lon, crs, dist) {
    var p1 = lat * D2R, l1 = lon * D2R, t = crs * D2R, d = dist / NM_PER_RAD;
    var p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t));
    var l2 = l1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    return { lat: p2 * R2D, lon: norm180(l2 * R2D) };
  }

  // Point a fraction f (0..1, may be outside) of the way along the great circle from 1 to 2.
  function intermediate(lat1, lon1, lat2, lon2, f) {
    var d = distance(lat1, lon1, lat2, lon2) / NM_PER_RAD;
    if (d < 1e-12) return { lat: lat1, lon: lon1 };
    var p1 = lat1 * D2R, l1 = lon1 * D2R, p2 = lat2 * D2R, l2 = lon2 * D2R;
    var A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    var x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    var y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    var z = A * Math.sin(p1) + B * Math.sin(p2);
    return { lat: Math.atan2(z, Math.sqrt(x * x + y * y)) * R2D, lon: Math.atan2(y, x) * R2D };
  }

  // Cross-track distance (NM) of point P from the great circle 1->2. Positive = right of course.
  function crossTrack(lat1, lon1, lat2, lon2, plat, plon) {
    var d13 = distance(lat1, lon1, plat, plon) / NM_PER_RAD;
    var t13 = course(lat1, lon1, plat, plon) * D2R;
    var t12 = course(lat1, lon1, lat2, lon2) * D2R;
    return Math.asin(Math.sin(d13) * Math.sin(t13 - t12)) * NM_PER_RAD;
  }

  // Along-track distance (NM) from point 1 to the point abeam P on the great circle 1->2.
  function alongTrack(lat1, lon1, lat2, lon2, plat, plon) {
    var d13 = distance(lat1, lon1, plat, plon) / NM_PER_RAD;
    var xt = crossTrack(lat1, lon1, lat2, lon2, plat, plon) / NM_PER_RAD;
    var c = Math.cos(d13) / Math.cos(xt);
    var at = Math.acos(Math.max(-1, Math.min(1, c))) * NM_PER_RAD;
    var t13 = course(lat1, lon1, plat, plon), t12 = course(lat1, lon1, lat2, lon2);
    return Math.abs(norm180(t13 - t12)) > 90 ? -at : at;
  }

  // True to magnetic and back. variation: east-positive degrees.
  function toMag(trueDeg, variation) { return norm360(trueDeg - (variation || 0)); }
  function toTrue(magDeg, variation) { return norm360(magDeg + (variation || 0)); }

  // Variation at a point: from the waypoint if it carries one, else the grid.
  function variationAt(lat, lon, own) {
    if (valid(own)) return own;
    var v = KLN.magvar ? KLN.magvar.variation(lat, lon) : null;
    return v === null ? 0 : v;
  }

  // Formatting helpers used by many pages.
  // "N 39*51.70'" style latitude / "W104*40.38'" longitude, as the KLN shows them.
  function fmtLat(lat) {
    var h = lat < 0 ? 'S' : 'N';
    var a = Math.abs(lat), d = Math.floor(a), m = (a - d) * 60;
    if (m >= 59.995) { d += 1; m = 0; }
    return h + ' ' + pad2(d) + '*' + m.toFixed(2).padStart(5, '0') + "'";
  }
  function fmtLon(lon) {
    var h = lon < 0 ? 'W' : 'E';
    var a = Math.abs(lon), d = Math.floor(a), m = (a - d) * 60;
    if (m >= 59.995) { d += 1; m = 0; }
    return h + String(d).padStart(3, '0') + '*' + m.toFixed(2).padStart(5, '0') + "'";
  }
  function pad2(n) { return String(n).padStart(2, '0'); }

  KLN.geo = {
    D2R: D2R, R2D: R2D,
    norm360: norm360, norm180: norm180,
    distance: distance, course: course, destination: destination, intermediate: intermediate,
    crossTrack: crossTrack, alongTrack: alongTrack,
    toMag: toMag, toTrue: toTrue, variationAt: variationAt,
    fmtLat: fmtLat, fmtLon: fmtLon
  };
})();
