/* Trainingsrondje · js/routes.js
   Routes: rondjes opvragen bij OpenRouteService, heen-en-weertjes eruit knippen, kandidaten verzamelen.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

/* ---------- 4. Router (OpenRouteService) ---------- */
const ORS = 'https://api.heigit.org/openrouteservice/v2/directions/';
const BUILTIN_CARTO_KEY = 'cb1_5rab_1_0a1716a2b2df9a5dda938f39'; // vul hier een gratis CARTO-sleutel in (carto.com/basemaps/apikey) voor de CARTO-kaartstijl
const BUILTIN_ORS_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImNjMDJjZjdjNDUyMjRmYzQ5MDBhYWM5ZmNlYTU2ZjU3IiwiaCI6Im11cm11cjY0In0='; // ingebouwde sleutel; een eigen sleutel in Instellingen gaat voor
const orsKey = () => Store.get('orsKey', '') || BUILTIN_ORS_KEY;
async function orsRoundTrip(start, sport, lengthM, seed, via, end) {
  const p2p = !!(via || end), fin = end || start;
  const key = orsKey();
  // Gravel: afwisselend het fiets- en het mountainbikeprofiel, voor meer variatie in onverharde paden
  const profile = sport === 'gravel' && seed % 2 ? 'cycling-mountain' : SPORTS[sport].profile;
  const res = await fetch(ORS + profile + '/geojson', {
    method: 'POST',
    headers: { 'Authorization': key, 'Content-Type': 'application/json', 'Accept': 'application/geo+json' },
    body: JSON.stringify({
      // Rondje: één startpunt met round_trip, óf een route langs tussenpunten terug naar de start (heuvelzoeker)
      coordinates: p2p ? [[start.lng, start.lat], ...(via || []).map((v) => [v.lng, v.lat]), [fin.lng, fin.lat]] : [[start.lng, start.lat]],
      ...(p2p ? {} : { options: { round_trip: { length: Math.round(lengthM), points: SPORTS[sport].points, seed } } }),
      elevation: true,
      instructions: true,
      instructions_format: 'text',
      language: 'nl',
      extra_info: ['surface', 'waytype', 'steepness', 'suitability', 'green', 'noise']
    })
  });
  if (!res.ok) {
    let msg = 'Fout ' + res.status;
    try { const j = await res.json(); msg = (j.error && (j.error.message || j.error)) || msg; } catch {}
    if (res.status === 401 || res.status === 403) msg = 'De OpenRouteService-sleutel klopt niet. Kijk bij Instellingen.';
    if (res.status === 429) msg = 'Even te veel verzoeken bij OpenRouteService. Probeer het over een minuut opnieuw.';
    throw new Error(msg);
  }
  const fc = await res.json();
  const f = fc.features[0];
  const steps = (f.properties.segments || []).flatMap((sg) => sg.steps || []).map((st) => ({ type: st.type, i: st.way_points[0], text: st.instruction }));
  return trimSpurs({
    seed, ask: Math.round(lengthM), sport, via: via || null, end: end || null, src: 'ors',
    coords: f.geometry.coordinates,           // [lng, lat, ele]
    distance: f.properties.summary.distance,  // m
    duration: f.properties.summary.duration,
    ascent: f.properties.ascent || 0,
    descent: f.properties.descent || 0,
    extras: f.properties.extras || {},
    steps
  });
}

// Rondjes van de routeplanner bevatten soms een doodlopend heen-en-weertje of een mini-lusje
// (bijvoorbeeld 50 m een straatje in en weer terug). Die knippen we eruit: komt de route binnen
// 300 m terug op exact hetzelfde punt, dan valt alles daartussen weg.
// Haalt keerpunten uit een rondje: stukken waar de route omkeert en over dezelfde weg terugkomt.
// Werkt op afstand (niet op precies dezelfde punten), zodat ook keerpunten met wat verschoven punten of een
// gescheiden rijbaan eruit gaan. Een echt heen-en-terugrondje (meer dan 40% van de lengte) blijft staan.
function trimSpurs(r) {
  let removed = 0;
  for (let pass = 0; pass < 4; pass++) {
    const c = r.coords, n = c.length;
    if (n < 5) break;
    const cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + haversine(c[i - 1], c[i]));
    const total = cum[n - 1];
    const at = (d) => { // punt op afstand d langs de route
      d = Math.max(0, Math.min(total, d));
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
      const f = cum[hi] > cum[lo] ? (d - cum[lo]) / (cum[hi] - cum[lo]) : 0;
      return [c[lo][0] + (c[hi][0] - c[lo][0]) * f, c[lo][1] + (c[hi][1] - c[lo][1]) * f];
    };
    const bear = (p, q) => Math.atan2((q[0] - p[0]) * Math.cos(p[1] * Math.PI / 180), q[1] - p[1]);
    const cuts = [];
    let i = 1;
    while (i < n - 1) {
      const d = cum[i];
      if (d < 25 || total - d < 25) { i++; continue; }
      let turn = Math.abs(bear(at(d - 25), c[i]) - bear(c[i], at(d + 25)));
      if (turn > Math.PI) turn = 2 * Math.PI - turn;
      if (turn < 2.6) { i++; continue; }           // minder dan ~150 graden: gewone bocht
      let sMax = 25;                                 // hoe ver loopt het terug over dezelfde weg?
      for (let s2 = 35; d - s2 > 0 && d + s2 < total; s2 += 10) {
        if (haversine(at(d - s2), at(d + s2)) > 40) break;
        sMax = s2;
      }
      if (2 * sMax > 0.4 * total) { i++; continue; }
      cuts.push([d - sMax, d + sMax]);
      while (i < n - 1 && cum[i] <= d + sMax) i++;
    }
    if (!cuts.length) break;
    // Punten binnen de stukken weghalen; begin en eind van elk stuk worden aan elkaar geknoopt
    const keep = c.map((_, k) => !cuts.some(([x, y]) => cum[k] > x && cum[k] < y));
    const map = new Array(n).fill(-1), kept = [];
    c.forEach((p, k) => { if (keep[k]) { map[k] = kept.length; kept.push(p); } });
    const fwd = (k) => { for (let j = k; j < n; j++) if (map[j] >= 0) return map[j]; return kept.length - 1; };
    for (const ex of Object.values(r.extras || {})) if (ex && ex.values) {
      ex.values = ex.values.map(([x, y, v]) => [fwd(x), fwd(y), v]).filter(([x, y]) => y > x);
    }
    r.steps = (r.steps || []).filter((st) => map[st.i] >= 0 && !/^Keer om/.test(st.text || '')).map((st) => Object.assign({}, st, { i: map[st.i] }));
    let nt = 0; for (let k = 1; k < kept.length; k++) nt += haversine(kept[k - 1], kept[k]);
    removed += total - nt;
    r.duration = (r.duration || 0) * nt / (total || 1);
    r.coords = kept; r.distance = nt;
  }
  r.spurs = Math.round(removed);
  return r;
}

// Vraagt meerdere kandidaten op en stelt de lengte één keer bij als die te veel afwijkt.
/* ---------- 4b. GraphHopper: tweede routeplanner (meer keus, en reserve als openrouteservice faalt) ---------- */
const BUILTIN_GH_KEY = 'bf6a1848-3396-402a-9c34-a845b3e33454'; // gratis sleutel; een eigen sleutel in Instellingen gaat voor
const ghKey = () => Store.get('ghKey', '') || BUILTIN_GH_KEY;
const GH_PROFILE = { run: 'foot', road: 'bike', gravel: 'bike' };   // het gratis abonnement kent alleen car, bike en foot
// GraphHopper-teksten omzetten naar de codes die de rest van de app (van openrouteservice) gebruikt
const GH_SURFACE = { asphalt: 3, paved: 1, concrete: 4, paving_stones: 14, sett: 5, cobblestone: 5, unhewn_cobblestone: 5, metal: 6, wood: 7,
  unpaved: 2, compacted: 8, fine_gravel: 9, gravel: 10, pebblestone: 10, shells: 9, grit: 9, chipseal: 3, dirt: 11, ground: 12, earth: 12, mud: 12, sand: 15, grass: 17, grass_paver: 18 };
const GH_WAYTYPE = { motorway: 1, trunk: 1, primary: 1, secondary: 2, tertiary: 2, unclassified: 2, road: 2, residential: 3, living_street: 3, service: 3,
  path: 4, bridleway: 4, track: 5, cycleway: 6, footway: 7, pedestrian: 7, steps: 7 };
const GH_SIGN = { '-3': 2, '-2': 0, '-1': 4, 0: 6, 1: 5, 2: 1, 3: 3, 4: 10, 5: 10, 6: 7, 7: 13, '-7': 12, 8: 1, '-8': 0 };

async function ghRoute(start, sport, lengthM, seed, via, end) {
  const p2p = !!(via || end), fin = end || start;
  const body = {
    points: p2p ? [[start.lng, start.lat], ...(via || []).map((v) => [v.lng, v.lat]), [fin.lng, fin.lat]] : [[start.lng, start.lat]],
    profile: GH_PROFILE[sport], elevation: true, points_encoded: false, instructions: true, locale: 'nl',
    details: ['surface', 'road_class']
  };
  if (!p2p) Object.assign(body, { algorithm: 'round_trip', 'round_trip.distance': Math.round(lengthM), 'round_trip.seed': seed });
  const res = await fetch('https://graphhopper.com/api/1/route?key=' + encodeURIComponent(ghKey()), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.paths) throw new Error(res.status === 429 ? 'Even te veel verzoeken bij GraphHopper.' : 'GraphHopper: ' + (j.message || res.status));
  const p = j.paths[0], d = p.details || {};
  const vals = (arr, map) => (arr || []).map(([a, b, v]) => [a, b, map[String(v).toLowerCase()] ?? 0]);
  return trimSpurs({
    seed, ask: Math.round(lengthM), sport, via: via || null, end: end || null, src: 'gh',
    coords: p.points.coordinates, distance: p.distance, duration: p.time / 1000, ascent: p.ascend || 0, descent: p.descend || 0,
    extras: { surface: { values: vals(d.surface, GH_SURFACE) }, waytype: { values: vals(d.road_class, GH_WAYTYPE) } },
    steps: (p.instructions || []).map((ins) => ({ type: GH_SIGN[ins.sign] ?? 6, i: ins.interval[0], text: ins.text }))
  });
}

/* ---------- 4d. BRouter: hoofdplanner voor fietsen (profielen voor racefiets en gravel) ---------- */
// Openbare server van brouter.de, geen sleutel nodig. Rondjes via engineMode=4; de lengte is ongeveer 5,2 × roundTripDistance.
const BROUTER_PROFILE = { road: 'fastbike', gravel: 'gravel' };
const BR_TURN = { 2: [0, 'Sla linksaf'], 3: [4, 'Flauwe bocht naar links'], 4: [2, 'Scherp linksaf'], 5: [1, 'Sla rechtsaf'], 6: [5, 'Flauwe bocht naar rechts'],
  7: [3, 'Scherp rechtsaf'], 8: [12, 'Houd links aan'], 9: [13, 'Houd rechts aan'], 10: [2, 'Keer om'], 11: [2, 'Keer om'], 12: [3, 'Keer om'], 14: [7, 'Neem de rotonde'], 15: [7, 'Neem de rotonde'] };
async function brouterRoute(start, sport, lengthM, seed, via, end) {
  const p2p = !!(via || end), fin = end || start;
  const prof = BROUTER_PROFILE[sport];
  if (!prof) throw new Error('BRouter: alleen voor fietsen');
  const pts = [[start.lng, start.lat], ...(via || []).map((v) => [v.lng, v.lat])];
  if (p2p) pts.push([fin.lng, fin.lat]);
  let url = 'https://brouter.de/brouter?lonlats=' + pts.map((p) => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join('|') + '&profile=' + prof + '&alternativeidx=0&format=geojson&timode=2';
  const dir = Math.round(((typeof seed === 'number' ? seed : 1) * 137.5) % 360);
  if (!p2p) url += '&engineMode=4&roundTripDistance=' + Math.round(lengthM / 5.2) + '&direction=' + dir;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), pts.length > 12 ? 50000 : 25000);
  const res = await fetch(url, { signal: ctrl.signal }).finally(() => clearTimeout(timer));
  const txt = await res.text();
  let j; try { j = JSON.parse(txt); } catch { throw new Error('BRouter: ' + txt.slice(0, 80)); }
  const f = j.features[0], p = f.properties, coords = f.geometry.coordinates;
  // WayTags per stukje weg omzetten naar ondergrond- en wegtypecodes (zelfde codes als openrouteservice)
  const hdr = p.messages[0], iLon = hdr.indexOf('Longitude'), iLat = hdr.indexOf('Latitude'), iTags = hdr.indexOf('WayTags');
  const surf = [], way = [];
  let ci = 0, prev = 0;
  for (const m of p.messages.slice(1)) {
    const lon = +m[iLon] / 1e6, lat = +m[iLat] / 1e6;
    while (ci < coords.length - 1 && (Math.abs(coords[ci][0] - lon) > 2e-6 || Math.abs(coords[ci][1] - lat) > 2e-6)) ci++;
    const tags = m[iTags] || '', hw = (tags.match(/highway=(\w+)/) || [])[1] || '', sf = (tags.match(/surface=(\w+)/) || [])[1] || '';
    const tt = (tags.match(/tracktype=(\w+)/) || [])[1];
    let sc = GH_SURFACE[sf] ?? 0;
    if (!sf && hw === 'track') sc = { grade1: 1, grade2: 8, grade3: 2, grade4: 12, grade5: 12 }[tt] || 0;
    if (ci > prev) { surf.push([prev, ci, sc]); way.push([prev, ci, GH_WAYTYPE[hw] ?? 0]); prev = ci; }
  }
  const steps = (p.voicehints || []).filter((v) => BR_TURN[v[1]]).map((v) => {
    const [type, text] = BR_TURN[v[1]];
    return { type, i: v[0], text: v[1] >= 14 && v[2] ? text + ', afslag ' + v[2] : text };
  });
  return trimSpurs({
    seed, ask: Math.round(lengthM), sport, via: via || null, end: end || null, src: 'brouter',
    coords, distance: +p['track-length'], duration: +p['total-time'], ascent: +p['filtered ascend'] || 0, descent: 0,
    extras: { surface: { values: surf }, waytype: { values: way } }, steps
  });
}

// Welke planner(s) gebruiken we? (Instellingen › Bronnen) 'auto': fietsen via BRouter, lopen via openrouteservice, met de andere erbij.
const routerOf = () => { const r = src().router || 'auto'; return r === 'both' ? 'auto' : r; };
const PLANNERS = { brouter: brouterRoute, ors: orsRoundTrip, gh: ghRoute };
async function planOne(start, sport, lengthM, seed, via, prefer, end) {
  // Volgorde: de gevraagde of standaardplanner eerst, daarna de andere als reserve. BRouter alleen voor fietsen.
  const bike = sport !== 'run', mode = routerOf();
  const first = prefer || (mode !== 'auto' ? mode : bike ? 'brouter' : 'ors');
  const allowed = [first, 'brouter', 'ors', 'gh'].filter((k, i, a) => a.indexOf(k) === i && (bike || k !== 'brouter')).map((k) => PLANNERS[k]);
  let err;
  for (const fn of allowed) { try { return await fn(start, sport, lengthM, seed, via, end); } catch (e) { err = e; } }
  throw err;
}

/* ---------- 4c. Heuvelzoeker: rondjes over de beste klimmen in de buurt ---------- */
// De routeplanners zoeken zelf geen hellingen op. Daarom in twee stappen: een grove hoogtekaart van het hele gebied
// (14×14 punten, Open-Meteo) wijst de heuvelachtigste plekken aan, en alleen dáár wordt fijn gemeten. Dat levert per plek een
// echte klim op, van een laag naar een hoog punt. Het rondje gaat eerst langs de voet en dan langs de top.
async function elevations(pts) {
  const parts = []; for (let k = 0; k < pts.length; k += 100) parts.push(pts.slice(k, k + 100));
  const got = await Promise.all(parts.map(async (part) => {
    const res = await fetch('https://api.open-meteo.com/v1/elevation?latitude=' + part.map((p) => p.lat.toFixed(4)).join(',') + '&longitude=' + part.map((p) => p.lng.toFixed(4)).join(','));
    if (!res.ok) throw new Error('hoogtekaart');
    return (await res.json()).elevation;
  }));
  got.flat().forEach((e, k) => { pts[k].e = e; });
  return pts;
}
async function hillSpots(start, lengthM) {
  const R = lengthM / (2 * Math.PI) * 1.05, kx = 111320 * Math.cos(start.lat * Math.PI / 180), ky = 110540, N = 14, span = R * 2.6, cell = span / (N - 1);
  const P = (dx, dy) => ({ dx, dy, lat: start.lat + dy / ky, lng: start.lng + dx / kx }), dist = (a, b) => Math.hypot(a.dx - b.dx, a.dy - b.dy);
  const pts = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) pts.push(Object.assign(P(j * cell - span / 2, i * cell - span / 2), { i, j }));
  await elevations(pts);
  const lo = Math.min(...pts.map((p) => p.e)), hi = Math.max(...pts.map((p) => p.e));
  if (hi - lo < 40) return [];                                       // vlak land: niets te halen
  for (const p of pts) {                                             // heuvelachtig = hoog én veel verschil met de buren
    let diff = 0, n = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const q = (a || b) && p.i + a >= 0 && p.i + a < N && p.j + b >= 0 && p.j + b < N && pts[(p.i + a) * N + p.j + b]; if (q) { diff += Math.abs(p.e - q.e); n++; } }
    p.score = 0.3 * (p.e - lo) / (hi - lo) + 0.7 * Math.min(1, diff / n / (hi - lo) * 2.5);
  }
  const spots = [], home = P(0, 0);
  for (const p of pts.filter((q) => dist(q, home) > R * 0.2 && dist(q, home) < R * 1.4).sort((a, b) => b.score - a.score)) {
    if (spots.every((q) => dist(p, q) > cell * 1.2)) spots.push(p);
    if (spots.length === 12) break;
  }
  // Fijn meten: 5×5 punten rond elke plek, en daarin de beste klim zoeken
  const half = Math.max(400, cell / 2), fine = [];
  spots.forEach((p, k) => { for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) fine.push(Object.assign(P(p.dx + a * half / 2, p.dy + b * half / 2), { k })); });
  const ok = await elevations(fine).then(() => true).catch(() => false);
  return spots.map((p, k) => {
    let best = { lo: p, hi: p, gain: 1 + 30 * p.score, v: 0 };
    if (ok) for (const a of fine) if (a.k === k) for (const b of fine) {
      if (b.k !== k || b.e - a.e < 8) continue;
      const g = b.e - a.e, steep = g / dist(a, b), v = g * Math.min(1, steep / 0.03) * (steep > 0.15 ? 0.5 : 1);   // te flauw of onrijdbaar steil telt minder
      if (v > best.v) best = { lo: a, hi: b, gain: g, v };
    }
    const mx = (best.lo.dx + best.hi.dx) / 2, my = (best.lo.dy + best.hi.dy) / 2;
    return { lo: best.lo, hi: best.hi, rise: ok ? best.gain : 0, gain: best.v || (ok ? 0 : best.gain), ang: Math.atan2(my, mx) };
  }).filter((x) => x.gain > 0);
}
// Combinaties van 2 tot 6 klimmen, rond de start gelegd, met een lengte die past. Beste eerst.
function hillCombos(spots, lengthM) {
  const d = (a, b) => Math.hypot(a.dx - b.dx, a.dy - b.dy), home = { dx: 0, dy: 0 }, out = [];
  const L = (c) => { let t = 0, p = home; for (const x of c) { t += d(p, x.lo) + d(x.lo, x.hi); p = x.hi; } return (t + d(p, home)) * 1.3; };
  const srt = spots.slice().sort((a, b) => a.ang - b.ang), n = srt.length;
  for (let m = 1; m < 1 << n; m++) {
    const c = srt.filter((_, i) => m >> i & 1); if (c.length < 2 || c.length > 6) continue;
    const back = c.slice().reverse(), l1 = L(c), l2 = L(back), len = Math.min(l1, l2);
    if (len < lengthM * 0.7 || len > lengthM * 1.2) continue;
    out.push({ c: l1 <= l2 ? c : back, len, s: c.reduce((t, x) => t + x.gain, 0) * (1 - Math.abs(len / lengthM - 1)) });
  }
  return out.sort((a, b) => b.s - a.s);
}
const hillVia = (c) => c.flatMap((x) => x.lo === x.hi ? [x.hi] : [x.lo, x.hi]).map((p) => ({ lat: +p.lat.toFixed(5), lng: +p.lng.toFixed(5) }));

/* ---------- 4d'. Richting en lengte van een rondje vooraf goed kiezen ---------- */
// BRouter legt een rondje aan de kant van 'direction', en die volgt uit het nummer (seed) van het rondje. Is er wind, dan
// kiezen we de nummers die rond de gewenste kant uitkomen, in plaats van willekeurige richtingen. Deellinks blijven zo werken.
const SPREAD = [0, 35, -35, 70, -70, 110, -110, 180, 145, -145, 20, -20];
function windSeeds(count) {
  if (planWind == null) return null;
  const used = new Set();
  return SPREAD.slice(0, count).map((o) => {
    let best = 1, bd = 999;
    for (let q = 1; q <= 144; q++) { const x = Math.abs(((q * 137.5 - planWind - o) % 360 + 900) % 360 - 180); if (!used.has(q) && x < bd) { bd = x; best = q; } }
    used.add(best); return best;
  });
}
// Hardlopen: openrouteservice kent geen richting, dus zelf drie punten op een cirkel leggen die aan de gewenste kant ligt
function windLoop(start, lengthM, deg) {
  const r = lengthM / (2 * Math.PI) / 1.25, a = deg * Math.PI / 180, kx = 111320 * Math.cos(start.lat * Math.PI / 180);
  return [-90, 0, 90].map((o) => { const b = a + o * Math.PI / 180, x = r * (Math.sin(a) + Math.sin(b)), y = r * (Math.cos(a) + Math.cos(b));
    return { lat: +(start.lat + y / 110540).toFixed(5), lng: +(start.lng + x / kx).toFixed(5) }; });
}
// Hoeveel een planner er in deze omgeving naast zit met de lengte. Onthouden scheelt de volgende keer dubbele verzoeken.
const lenKey = (start, sport, planner, km) => 'len.' + [start.lat.toFixed(1), start.lng.toFixed(1), sport, planner, Math.round(Math.log2(km) * 2)].join('.');
const lenFactor = (k) => Math.max(0.7, Math.min(1.5, Store.get(k, 1) || 1));

/* ---------- 4e. Van A naar B, met een omweg als je verder wilt dan de directe route ---------- */
// Tussenpunten links en rechts van de lijn A→B. De breedte van de omweg wordt zo gekozen dat de route ongeveer
// de gevraagde lengte krijgt; na de eerste poging wordt die breedte één keer bijgesteld op de echte lengte.
const AB_SHAPES = [
  [[0.5, 1]], [[0.5, -1]],                         // één boog links of rechts
  [[0.15, 0.9], [0.85, 0.9]], [[0.15, -0.9], [0.85, -0.9]],   // breed om links of rechts
  [[0.3, 0.8], [0.7, -0.8]], [[0.3, -0.8], [0.7, 0.8]]       // slinger
];
async function getABCandidates(start, end, t, onProgress, onPartial) {
  const target = t.distanceKm * 1000, bike = t.sport !== 'run';
  const kx = 111320 * Math.cos(start.lat * Math.PI / 180), ky = 110540;
  const ax = 0, ay = 0, bx = (end.lng - start.lng) * kx, by = (end.lat - start.lat) * ky, d = Math.hypot(bx, by);
  const ux = bx / d, uy = by / d, vx = -uy, vy = ux;      // langs en dwars op de lijn A→B
  const toLL = (x, y) => ({ lat: +(start.lat + y / ky).toFixed(5), lng: +(start.lng + x / kx).toFixed(5) });
  const out = [];
  let total = 1 + AB_SHAPES.length, done = 0, nGravel = 0;
  const tick = () => { onProgress(++done, total); partialCheck(out, target, 0.2, nGravel, total - done, onPartial); };
  // 1. De directe route: zegt hoe kronkelig de wegen hier zijn, en is zelf een kandidaat als je niet verder wilt
  const direct = await planOne(start, t.sport, d, 'ab0', null, undefined, end);
  out.push(direct);
  // Gravel: stroken zoeken in het hele gebied tussen A en B dat binnen de afstand haalbaar is. Vraag je minder kilometers
  // dan de directe route, dan mag er toch 15% bij, anders is er geen ruimte om een strook mee te pakken.
  const tg = Object.assign({}, t, { distanceKm: Math.max(t.distanceKm, direct.distance * 1.15 / 1000) });
  if (t.sport === 'gravel' || (t.sport === 'road' && target > direct.distance * 1.1)) {   // racefiets: alleen als er ruimte is voor een omweg
    const key = stripKey(t), strips = await gravelStrips(gravelArea(start, end, tg.distanceKm), key).catch(() => []);
    if (enoughStrips(strips, key)) nGravel = key === 'road' ? 5 : 6;
  }
  const gravelJob = () => nGravel ? gravelRoutes(start, end, tg, nGravel, (x) => { if (x) out.push(x); tick(); }) : null;
  tick();
  if (target <= direct.distance * 1.1) {
    // Niet (veel) verder dan direct: twee kleine varianten met een lichte boog
    total = 3 + nGravel;
    const gj = gravelJob();
    for (const side of [1, -1]) {
      try { const k = 0.18, p = [[0.5, side]]; out.push(await planOne(start, t.sport, target, 'ab' + side, p.map(([f, s]) => toLL(ux * d * f + vx * d * k * s, uy * d * f + vy * d * k * s)), undefined, end)); } catch {}
      tick();
    }
    await gj;
    return out;
  }
  const rf0 = Math.max(1.05, Math.min(1.8, direct.distance / d));   // hoeveel langer de weg is dan hemelsbreed
  const pathLen = (pts) => { let L = 0, px = ax, py = ay; for (const [x, y] of [...pts, [bx, by]]) { L += Math.hypot(x - px, y - py); px = x; py = y; } return L; };
  const place = (shape, k) => shape.map(([f, s]) => [ux * d * f + vx * d * k * s, uy * d * f + vy * d * k * s]);
  const widthFor = (shape, straight) => {      // breedte k zodat de rechte lijnen samen 'straight' meter zijn
    let lo = 0, hi = 0.5;
    while (pathLen(place(shape, hi)) < straight && hi < 200) hi *= 2;
    for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (pathLen(place(shape, m)) < straight) lo = m; else hi = m; }
    return (lo + hi) / 2;
  };
  const shapes = nGravel ? AB_SHAPES.slice(0, 2) : AB_SHAPES;       // genoeg gravelroutes: dan zijn twee gewone bogen ter vergelijking genoeg
  total = 1 + shapes.length + nGravel;
  const jobs = shapes.map(async (shape, i) => {
    await new Promise((r) => setTimeout(r, i * 250));
    try {
      let rf = rf0, k = widthFor(shape, target / rf);
      let r = await planOne(start, t.sport, target, 'ab' + (i + 1), place(shape, k).map(([x, y]) => toLL(x, y)), bike ? 'brouter' : undefined, end);
      const ratio = r.distance / target;
      if (ratio < 0.9 || ratio > 1.1) {
        rf = Math.max(1, rf * ratio); k = widthFor(shape, target / rf);
        try { const r2 = await planOne(start, t.sport, target, 'ab' + (i + 1), place(shape, k).map(([x, y]) => toLL(x, y)), r.src, end); if (Math.abs(r2.distance / target - 1) < Math.abs(ratio - 1)) r = r2; } catch {}
      }
      out.push(r);
    } catch (e) { out.push({ error: e.message }); }
    tick();
  });
  await Promise.all([...jobs, gravelJob()]);
  const ok = out.filter((r) => !r.error);
  const close = ok.filter((r) => Math.abs(r.distance / target - 1) <= 0.2);
  return close.length >= 3 ? close : ok.sort((a, b) => Math.abs(a.distance / target - 1) - Math.abs(b.distance / target - 1)).slice(0, Math.max(3, close.length));
}

// Vraagt rondjes op bij openrouteservice en GraphHopper, plus heuvelrondjes als je veel hoogtemeters wilt.
// Zijn er al genoeg goede routes, terwijl er nog kandidaten onderweg zijn? Geef die dan alvast door om te tonen.
function partialCheck(out, target, tol, special, left, onPartial) {
  if (!onPartial || left < 1) return;
  const good = out.filter((r) => !r.error && Math.abs(r.distance / target - 1) <= tol);
  if (good.length >= 4 && (!special || good.filter((r) => r.gravelFinder || r.hillFinder).length >= 2)) onPartial(good);
}
async function getCandidates(start, t, onProgress, onPartial) {
  const target = t.distanceKm * 1000;
  // Gravel: eerst de echte gravelstroken in de buurt ophalen; daarlangs komen de meeste kandidaten
  let nGravel = 0;
  if (t.sport === 'gravel') {
    onProgress(0, 0);
    const strips = await gravelStrips(gravelArea(start, null, t.distanceKm)).catch(() => []);
    if (enoughStrips(strips, 'gravel')) nGravel = 6;
  }
  const wantHills = t.hills === 'hilly' || t.type === 'hills';
  // Racefiets: vijf rondjes langs lange, rustige wegen. Het opzoeken daarvan loopt mee, zodat je er niet op hoeft te wachten.
  const nRoad = t.sport === 'road' ? (wantHills ? 3 : 5) : 0;
  const n = nGravel || nRoad ? 3 : t.sport === 'gravel' ? Math.max(8, prefs().candidates) : prefs().candidates;
  const router = routerOf();
  const out = [];
  const bike = t.sport !== 'run', main = router === 'auto' ? (bike ? 'brouter' : 'ors') : router;
  const seeds = main === 'brouter' && bike ? windSeeds(n + 5) : null, seedOf = (i) => seeds ? seeds[i] : i + 1;
  const nWind = !bike && planWind != null && target >= 3000 && n > 3 ? 2 : 0;          // hardlopen: twee rondjes gericht op de wind
  let done = 0, total = n + (router === 'auto' ? 3 : 0) + (wantHills ? 4 : 0) + nGravel + nRoad;
  const tick = () => { onProgress(++done, total); partialCheck(out, target, 0.15, wantHills || nGravel, total - done, onPartial); };
  // Eén kandidaat: maximaal twee keer bijsturen op lengte (de routeplanner schiet er vaak naast).
  const one = async (seed, delay, prefer) => {
    await new Promise((r) => setTimeout(r, delay));
    try {
      const key = lenKey(start, t.sport, prefer || main, t.distanceKm);
      let ask = target / lenFactor(key), r = await planOne(start, t.sport, ask, seed, null, prefer);
      if (r.src === (prefer || main)) Store.set(key, +(0.5 * lenFactor(key) + 0.5 * r.distance / ask).toFixed(3));
      for (let k = 0; k < 2; k++) {
        const ratio = r.distance / target;
        if (ratio >= 0.9 && ratio <= 1.1) break;
        ask = Math.max(500, ask / ratio);
        try { const r2 = await planOne(start, t.sport, ask, seed, null, r.src); if (Math.abs(r2.distance / target - 1) < Math.abs(r.distance / target - 1)) r = r2; } catch { break; }
      }
      out.push(r);
    } catch (e) { out.push({ error: e.message }); }
    tick();
  };
  // Racefiets: tussenpunten die op een onverhard stuk uitkomen weglaten en opnieuw plannen
  const pavedVia = async (r, name) => {
    if (t.sport !== 'road' || !r.via) return r;
    const bad = [], pts = r.coords; let m = 0;
    for (const [i0, i1, v] of (r.extras.surface && r.extras.surface.values) || []) if (UNPAVED.has(v)) for (let i = i0; i < i1 && i + 1 < pts.length; i++) { m += haversine(pts[i], pts[i + 1]); bad.push(pts[i]); }
    if (m < 500) return r;
    const via = r.via.filter((p) => !bad.some((b) => haversine([p.lng, p.lat], b) < 700));
    if (via.length < 2 || via.length === r.via.length) return r;
    try { const r2 = await planOne(start, t.sport, target, name, via); return Math.abs(r2.distance / target - 1) <= 0.25 ? r2 : r; } catch { return r; }
  };
  // Rondje langs tussenpunten; klopt de lengte niet, dan één keer opnieuw met 'again(factor)' als nieuwe punten
  const viaLoop = async (name, via, again, flag) => {
    try {
      let r = await planOne(start, t.sport, target, name, via);
      const ratio = r.distance / target;
      if (ratio < 0.88 || ratio > 1.12) {
        const v2 = again(1 / ratio);
        if (v2) try { const r2 = await planOne(start, t.sport, target, name, v2); if (Math.abs(r2.distance / target - 1) < Math.abs(ratio - 1)) r = r2; } catch {}
      }
      r = await pavedVia(r, name);
      if (flag) r[flag] = true;
      out.push(r);
    } catch (e) { out.push({ error: e.message }); }
    tick();
  };
  const jobs = Array.from({ length: n - nWind }, (_, i) => one(seedOf(i), i * 350, main));
  for (let k = 0; k < nWind; k++) { const deg = planWind + [20, -40][k]; jobs.push(viaLoop('w' + (k + 1), windLoop(start, target, deg), (f) => windLoop(start, target * f, deg))); }
  // Ter vergelijking een paar rondjes van de andere planners (alleen bij 'auto')
  if (router === 'auto') {
    const extra = bike ? ['ors', 'gh', 'ors'] : ['gh', 'gh', 'gh'];
    jobs.push(...extra.map((pl, i) => one(100 + i + 1, 200 + i * 400, pl)));
  }
  if (nGravel) jobs.push(gravelRoutes(start, null, t, nGravel, (x) => { if (x) out.push(x); tick(); }));
  if (nRoad) jobs.push(gravelStrips(gravelArea(start, null, t.distanceKm, 'road'), 'road').catch(() => []).then((list) => {
    if (enoughStrips(list, 'road')) return gravelRoutes(start, null, t, nRoad, (x) => { if (x) out.push(x); tick(); });
    total += 2 - nRoad;                              // geen wegen gevonden: dan twee gewone rondjes extra
    return Promise.all([one(seedOf(n + 3), 0, main), one(seedOf(n + 4), 350, main)]);
  }));
  if (wantHills) jobs.push(hillSpots(start, target).then((spots) => {
    // Vier rondjes die hooguit de helft van hun klimmen delen
    const sets = [];
    for (const x of hillCombos(spots, target)) {
      if (sets.every((y) => x.c.filter((q) => y.c.includes(q)).length <= Math.min(x.c.length, y.c.length) / 2)) sets.push(x);
      if (sets.length === 4) break;
    }
    total -= 4 - sets.length;
    // Te lang of te kort: de beste combinatie nemen die wél past en het meest op de eerste lijkt
    return Promise.all(sets.map((x, k) => viaLoop('h' + k, hillVia(x.c), (f) => {
      const alt = hillCombos(spots, target * f).slice(0, 60).map((y) => ({ y, v: y.s * (1 + y.c.filter((q) => x.c.includes(q)).length / x.c.length) })).sort((p, q) => q.v - p.v)[0];
      return alt && hillVia(alt.y.c);
    }, 'hillFinder')));
  }).catch(() => { total -= 4; }));
  await Promise.all(jobs);
  const okFn = () => out.filter((r) => !r.error);
  const good = () => okFn().filter((r) => Math.abs(r.distance / target - 1) <= 0.15);
  // Te weinig rondjes die qua afstand kloppen? Nog drie extra proberen.
  if (good().length < 3 && okFn().length) {
    total += 3;
    await Promise.all([n, n + 1, n + 2].map((k, i) => one(seedOf(k), i * 350)));
  }
  const ok = okFn();
  if (!ok.length) throw new Error((out.find((r) => r.error) || {}).error || 'Geen routes gevonden.');
  // Rondjes die meer dan 25% afwijken alleen houden als er anders geen drie overblijven.
  const close = ok.filter((r) => Math.abs(r.distance / target - 1) <= 0.25);
  return close.length >= 3 ? close : ok.sort((a, b) => Math.abs(a.distance / target - 1) - Math.abs(b.distance / target - 1)).slice(0, Math.max(3, close.length));
}
