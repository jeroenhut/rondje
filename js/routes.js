/* Trainingsrondje · js/routes.js
   Routes: rondjes opvragen bij OpenRouteService, heen-en-weertjes eruit knippen, kandidaten verzamelen.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

/* ---------- 4. Router (OpenRouteService) ---------- */
const ORS = 'https://api.heigit.org/openrouteservice/v2/directions/';
const BUILTIN_CARTO_KEY = 'cb1_5rab_1_0a1716a2b2df9a5dda938f39'; // vul hier een gratis CARTO-sleutel in (carto.com/basemaps/apikey) voor de CARTO-kaartstijl
const BUILTIN_ORS_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImNjMDJjZjdjNDUyMjRmYzQ5MDBhYWM5ZmNlYTU2ZjU3IiwiaCI6Im11cm11cjY0In0='; // ingebouwde sleutel; een eigen sleutel in Instellingen gaat voor
const orsKey = () => Store.get('orsKey', '') || BUILTIN_ORS_KEY;
async function orsRoundTrip(start, sport, lengthM, seed, via) {
  const key = orsKey();
  // Gravel: afwisselend het fiets- en het mountainbikeprofiel, voor meer variatie in onverharde paden
  const profile = sport === 'gravel' && seed % 2 ? 'cycling-mountain' : SPORTS[sport].profile;
  const res = await fetch(ORS + profile + '/geojson', {
    method: 'POST',
    headers: { 'Authorization': key, 'Content-Type': 'application/json', 'Accept': 'application/geo+json' },
    body: JSON.stringify({
      // Rondje: één startpunt met round_trip, óf een route langs tussenpunten terug naar de start (heuvelzoeker)
      coordinates: via ? [[start.lng, start.lat], ...via.map((v) => [v.lng, v.lat]), [start.lng, start.lat]] : [[start.lng, start.lat]],
      ...(via ? {} : { options: { round_trip: { length: Math.round(lengthM), points: SPORTS[sport].points, seed } } }),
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
    seed, ask: Math.round(lengthM), sport, via: via || null, src: 'ors',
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
function trimSpurs(r) {
  const LIMIT = 300, key = (c) => c[0].toFixed(6) + ',' + c[1].toFixed(6);
  const kept = [], keptCum = [], keptIdx = [], seen = new Map();
  let removed = 0;
  r.coords.forEach((c, i) => {
    const k = key(c), d = kept.length ? keptCum[keptCum.length - 1] + haversine(kept[kept.length - 1], c) : 0;
    const p = seen.get(k);
    if (p != null && p < kept.length && d - keptCum[p] > 0 && d - keptCum[p] <= LIMIT && i < r.coords.length - 1) {
      removed += d - keptCum[p];
      for (let q = p + 1; q < kept.length; q++) seen.delete(key(kept[q]));
      kept.length = keptCum.length = keptIdx.length = p + 1;
      keptIdx[p] = keptIdx[p]; // zelfde punt blijft
      return;
    }
    seen.set(k, kept.length); kept.push(c); keptCum.push(d); keptIdx.push(i);
  });
  if (!removed) { r.spurs = 0; return r; }
  // Oude puntnummers omzetten naar nieuwe (voor ondergrond, wegtype en afslagen)
  const map = new Array(r.coords.length).fill(-1);
  keptIdx.forEach((old, n) => { map[old] = n; });
  const fwd = (i) => { for (let j = i; j < map.length; j++) if (map[j] >= 0) return map[j]; return kept.length - 1; };
  for (const ex of Object.values(r.extras)) if (ex && ex.values) {
    ex.values = ex.values.map(([a, b, v]) => [fwd(a), fwd(b), v]).filter(([a, b]) => b > a);
  }
  r.steps = (r.steps || []).filter((st) => map[st.i] >= 0).map((st) => Object.assign({}, st, { i: map[st.i] }));
  const ratio = keptCum[keptCum.length - 1] / (r.distance || 1);
  r.spurs = Math.round(removed);
  r.coords = kept; r.distance = keptCum[keptCum.length - 1]; r.duration *= ratio;
  return r;
}

// Vraagt meerdere kandidaten op en stelt de lengte één keer bij als die te veel afwijkt.
/* ---------- 4b. GraphHopper: tweede routeplanner (meer keus, en reserve als openrouteservice faalt) ---------- */
const BUILTIN_GH_KEY = 'bf6a1848-3396-402a-9c34-a845b3e33454'; // gratis sleutel; een eigen sleutel in Instellingen gaat voor
const ghKey = () => Store.get('ghKey', '') || BUILTIN_GH_KEY;
const GH_PROFILE = { run: 'foot', road: 'bike', gravel: 'bike' };   // het gratis abonnement kent alleen car, bike en foot
// GraphHopper-teksten omzetten naar de codes die de rest van de app (van openrouteservice) gebruikt
const GH_SURFACE = { asphalt: 3, paved: 1, concrete: 4, paving_stones: 14, sett: 5, cobblestone: 5, unhewn_cobblestone: 5, metal: 6, wood: 7,
  unpaved: 2, compacted: 8, fine_gravel: 9, gravel: 10, pebblestone: 10, dirt: 11, ground: 12, earth: 12, mud: 12, sand: 15, grass: 17, grass_paver: 18 };
const GH_WAYTYPE = { motorway: 1, trunk: 1, primary: 1, secondary: 2, tertiary: 2, unclassified: 2, road: 2, residential: 3, living_street: 3, service: 3,
  path: 4, bridleway: 4, track: 5, cycleway: 6, footway: 7, pedestrian: 7, steps: 7 };
const GH_SIGN = { '-3': 2, '-2': 0, '-1': 4, 0: 6, 1: 5, 2: 1, 3: 3, 4: 10, 5: 10, 6: 7, 7: 13, '-7': 12, 8: 1, '-8': 0 };

async function ghRoute(start, sport, lengthM, seed, via) {
  const body = {
    points: via ? [[start.lng, start.lat], ...via.map((v) => [v.lng, v.lat]), [start.lng, start.lat]] : [[start.lng, start.lat]],
    profile: GH_PROFILE[sport], elevation: true, points_encoded: false, instructions: true, locale: 'nl',
    details: ['surface', 'road_class']
  };
  if (!via) Object.assign(body, { algorithm: 'round_trip', 'round_trip.distance': Math.round(lengthM), 'round_trip.seed': seed });
  const res = await fetch('https://graphhopper.com/api/1/route?key=' + encodeURIComponent(ghKey()), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.paths) throw new Error(res.status === 429 ? 'Even te veel verzoeken bij GraphHopper.' : 'GraphHopper: ' + (j.message || res.status));
  const p = j.paths[0], d = p.details || {};
  const vals = (arr, map) => (arr || []).map(([a, b, v]) => [a, b, map[String(v).toLowerCase()] ?? 0]);
  return trimSpurs({
    seed, ask: Math.round(lengthM), sport, via: via || null, src: 'gh',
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
async function brouterRoute(start, sport, lengthM, seed, via) {
  const prof = BROUTER_PROFILE[sport];
  if (!prof) throw new Error('BRouter: alleen voor fietsen');
  const pts = [[start.lng, start.lat], ...(via || []).map((v) => [v.lng, v.lat])];
  if (via) pts.push([start.lng, start.lat]);
  let url = 'https://brouter.de/brouter?lonlats=' + pts.map((p) => p[0].toFixed(6) + ',' + p[1].toFixed(6)).join('|') + '&profile=' + prof + '&alternativeidx=0&format=geojson&timode=2';
  const dir = Math.round(((typeof seed === 'number' ? seed : 1) * 137.5) % 360);
  if (!via) url += '&engineMode=4&roundTripDistance=' + Math.round(lengthM / 5.2) + '&direction=' + dir;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 25000);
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
    if (!sf && hw === 'track' && tt === 'grade1') sc = 1;
    if (ci > prev) { surf.push([prev, ci, sc]); way.push([prev, ci, GH_WAYTYPE[hw] ?? 0]); prev = ci; }
  }
  const steps = (p.voicehints || []).filter((v) => BR_TURN[v[1]]).map((v) => {
    const [type, text] = BR_TURN[v[1]];
    return { type, i: v[0], text: v[1] >= 14 && v[2] ? text + ', afslag ' + v[2] : text };
  });
  return trimSpurs({
    seed, ask: Math.round(lengthM), sport, via: via || null, src: 'brouter',
    coords, distance: +p['track-length'], duration: +p['total-time'], ascent: +p['filtered ascend'] || 0, descent: 0,
    extras: { surface: { values: surf }, waytype: { values: way } }, steps
  });
}

// Welke planner(s) gebruiken we? (Instellingen › Bronnen) 'auto': fietsen via BRouter, lopen via openrouteservice, met de andere erbij.
const routerOf = () => { const r = src().router || 'auto'; return r === 'both' ? 'auto' : r; };
const PLANNERS = { brouter: brouterRoute, ors: orsRoundTrip, gh: ghRoute };
async function planOne(start, sport, lengthM, seed, via, prefer) {
  // Volgorde: de gevraagde of standaardplanner eerst, daarna de andere als reserve. BRouter alleen voor fietsen.
  const bike = sport !== 'run', mode = routerOf();
  const first = prefer || (mode !== 'auto' ? mode : bike ? 'brouter' : 'ors');
  const allowed = [first, 'brouter', 'ors', 'gh'].filter((k, i, a) => a.indexOf(k) === i && (bike || k !== 'brouter')).map((k) => PLANNERS[k]);
  let err;
  for (const fn of allowed) { try { return await fn(start, sport, lengthM, seed, via); } catch (e) { err = e; } }
  throw err;
}

/* ---------- 4c. Heuvelzoeker: rondjes langs de hoogste en steilste plekken in de buurt ---------- */
// De routeplanners zoeken zelf geen hellingen op. Daarom: hoogtekaart van de omgeving (10×10 punten, Open-Meteo),
// de heuvelachtigste plekken kiezen, en een rondje plannen langs 2–3 van die plekken.
async function hillWaypoints(start, lengthM, count) {
  const R = lengthM / (2 * Math.PI) * 1.05;                         // straal van een rond rondje van deze lengte
  const kx = 111320 * Math.cos(start.lat * Math.PI / 180), ky = 110540, N = 14, span = R * 2.6;   // 14×14 punten, in twee verzoeken
  const pts = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const dx = (j - (N - 1) / 2) / (N - 1) * span, dy = (i - (N - 1) / 2) / (N - 1) * span;
    pts.push({ i, j, dx, dy, lat: start.lat + dy / ky, lng: start.lng + dx / kx });
  }
  const ele = [];
  for (let k = 0; k < pts.length; k += 100) {
    const part = pts.slice(k, k + 100);
    const res = await fetch('https://api.open-meteo.com/v1/elevation?latitude=' + part.map((p) => p.lat.toFixed(4)).join(',') + '&longitude=' + part.map((p) => p.lng.toFixed(4)).join(','));
    if (!res.ok) throw new Error('hoogtekaart');
    ele.push(...(await res.json()).elevation);
  }
  pts.forEach((p, k) => { p.e = ele[k]; });
  const at = (i, j) => pts[i * N + j];
  const lo = Math.min(...ele), hi = Math.max(...ele);
  if (hi - lo < 25) return [];                                       // vlak land: niets te halen
  for (const p of pts) {
    // heuvelachtig = hoog én veel verschil met de buren
    let diff = 0, n = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const q = (a || b) && at(p.i + a, p.j + b); if (q) { diff += Math.abs(p.e - q.e); n++; } }
    p.dist = Math.hypot(p.dx, p.dy); p.ang = Math.atan2(p.dy, p.dx);
    p.score = 0.45 * (p.e - lo) / (hi - lo) + 0.55 * Math.min(1, (diff / Math.max(1, n)) / 20);   // steilte telt iets zwaarder dan hoogte
  }
  const ring = pts.filter((p) => p.dist > R * 0.4 && p.dist < R * 1.5).sort((a, b) => b.score - a.score).slice(0, 16);
  // combinaties van 2 of 3 plekken, op volgorde rond de start, met een omtrek die past bij de gevraagde lengte
  const combos = [];
  const per = (c) => { const s = [{ dx: 0, dy: 0 }, ...c, { dx: 0, dy: 0 }]; let L = 0; for (let k = 1; k < s.length; k++) L += Math.hypot(s[k].dx - s[k - 1].dx, s[k].dy - s[k - 1].dy); return L * 1.3; };
  for (let a = 0; a < ring.length; a++) for (let b = a + 1; b < ring.length; b++) {
    combos.push([ring[a], ring[b]]);
    for (let c = b + 1; c < ring.length; c++) {
      combos.push([ring[a], ring[b], ring[c]]);
      for (let d = c + 1; d < ring.length; d++) combos.push([ring[a], ring[b], ring[c], ring[d]]);   // tot 4 heuvels per rondje
    }
  }
  const ok = combos.map((c) => c.slice().sort((x, y) => x.ang - y.ang)).map((c) => ({ c, L: per(c), s: c.reduce((t, p) => t + p.score, 0) / c.length }))
    .filter((x) => x.L > lengthM * 0.7 && x.L < lengthM * 1.3)
    .sort((x, y) => (y.s - Math.abs(y.L / lengthM - 1)) - (x.s - Math.abs(x.L / lengthM - 1)));
  const out = [], used = new Set();
  for (const x of ok) {
    if (x.c.some((p) => used.has(p))) continue;                     // verschillende heuvels per rondje
    out.push(x.c.map((p) => ({ lat: +p.lat.toFixed(5), lng: +p.lng.toFixed(5) })));
    x.c.forEach((p) => used.add(p));
    if (out.length >= count) break;
  }
  return out;
}

// Vraagt rondjes op bij openrouteservice en GraphHopper, plus heuvelrondjes als je veel hoogtemeters wilt.
async function getCandidates(start, t, onProgress) {
  const target = t.distanceKm * 1000;
  const n = t.sport === 'gravel' ? Math.max(8, prefs().candidates) : prefs().candidates; // gravel: altijd ruimer zoeken
  const router = routerOf();
  const wantHills = t.hills === 'hilly' || t.type === 'hills';
  const out = [];
  let done = 0, total = n + (router === 'auto' ? 3 : 0) + (wantHills ? 4 : 0);
  // Eén kandidaat: maximaal twee keer bijsturen op lengte (de routeplanner schiet er vaak naast).
  const one = async (seed, delay, prefer) => {
    await new Promise((r) => setTimeout(r, delay));
    try {
      let r = await planOne(start, t.sport, target, seed, null, prefer), ask = target;
      for (let k = 0; k < 2; k++) {
        const ratio = r.distance / target;
        if (ratio >= 0.9 && ratio <= 1.1) break;
        ask = Math.max(500, ask / ratio);
        try { const r2 = await planOne(start, t.sport, ask, seed, null, r.src); if (Math.abs(r2.distance / target - 1) < Math.abs(r.distance / target - 1)) r = r2; } catch { break; }
      }
      out.push(r);
    } catch (e) { out.push({ error: e.message }); }
    onProgress(++done, total);
  };
  // Heuvelrondje: langs gekozen heuvels; bij een verkeerde lengte de punten één keer dichterbij of verder weg leggen
  const hill = async (via, k) => {
    try {
      let r = await planOne(start, t.sport, target, 'h' + k, via);
      const ratio = r.distance / target;
      if (ratio < 0.85 || ratio > 1.15) {
        const f = 1 / ratio, v2 = via.map((p) => ({ lat: +(start.lat + (p.lat - start.lat) * f).toFixed(5), lng: +(start.lng + (p.lng - start.lng) * f).toFixed(5) }));
        try { const r2 = await planOne(start, t.sport, target, 'h' + k, v2); if (Math.abs(r2.distance / target - 1) < Math.abs(ratio - 1)) r = r2; } catch {}
      }
      r.hillFinder = true;
      out.push(r);
    } catch (e) { out.push({ error: e.message }); }
    onProgress(++done, total);
  };
  const bike = t.sport !== 'run';
  const main = router === 'auto' ? (bike ? 'brouter' : 'ors') : router;
  const jobs = Array.from({ length: n }, (_, i) => one(i + 1, i * 350, main));
  // Ter vergelijking een paar rondjes van de andere planners (alleen bij 'auto')
  if (router === 'auto') {
    const extra = bike ? ['ors', 'gh', 'ors'] : ['gh', 'gh', 'gh'];
    jobs.push(...extra.map((pl, i) => one(100 + i + 1, 200 + i * 400, pl)));
  }
  if (wantHills) jobs.push(hillWaypoints(start, target, 4).then((sets) => {
    total -= 4 - sets.length;
    return Promise.all(sets.map((via, k) => hill(via, k)));
  }).catch(() => { total -= 4; }));
  await Promise.all(jobs);
  const okFn = () => out.filter((r) => !r.error);
  const good = () => okFn().filter((r) => Math.abs(r.distance / target - 1) <= 0.15);
  // Te weinig rondjes die qua afstand kloppen? Nog drie extra proberen.
  if (good().length < 3 && okFn().length) {
    total += 3;
    await Promise.all([n + 1, n + 2, n + 3].map((seed, i) => one(seed, i * 350)));
  }
  const ok = okFn();
  if (!ok.length) throw new Error((out.find((r) => r.error) || {}).error || 'Geen routes gevonden.');
  // Rondjes die meer dan 25% afwijken alleen houden als er anders geen drie overblijven.
  const close = ok.filter((r) => Math.abs(r.distance / target - 1) <= 0.25);
  return close.length >= 3 ? close : ok.sort((a, b) => Math.abs(a.distance / target - 1) - Math.abs(b.distance / target - 1)).slice(0, Math.max(3, close.length));
}
