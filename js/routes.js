/* Trainingsrondje · js/routes.js
   Routes: rondjes opvragen bij OpenRouteService, heen-en-weertjes eruit knippen, kandidaten verzamelen.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

/* ---------- 4. Router (OpenRouteService) ---------- */
const ORS = 'https://api.heigit.org/openrouteservice/v2/directions/';
const BUILTIN_CARTO_KEY = 'cb1_5rab_1_0a1716a2b2df9a5dda938f39'; // vul hier een gratis CARTO-sleutel in (carto.com/basemaps/apikey) voor de CARTO-kaartstijl
const BUILTIN_ORS_KEY = 'eyJvcmciOiI1YjNjZTM1OTc4NTExMTAwMDFjZjYyNDgiLCJpZCI6ImNjMDJjZjdjNDUyMjRmYzQ5MDBhYWM5ZmNlYTU2ZjU3IiwiaCI6Im11cm11cjY0In0='; // ingebouwde sleutel; een eigen sleutel in Instellingen gaat voor
const orsKey = () => Store.get('orsKey', '') || BUILTIN_ORS_KEY;
async function orsRoundTrip(start, sport, lengthM, seed) {
  const key = orsKey();
  // Gravel: afwisselend het fiets- en het mountainbikeprofiel, voor meer variatie in onverharde paden
  const profile = sport === 'gravel' && seed % 2 ? 'cycling-mountain' : SPORTS[sport].profile;
  const res = await fetch(ORS + profile + '/geojson', {
    method: 'POST',
    headers: { 'Authorization': key, 'Content-Type': 'application/json', 'Accept': 'application/geo+json' },
    body: JSON.stringify({
      coordinates: [[start.lng, start.lat]],
      options: { round_trip: { length: Math.round(lengthM), points: SPORTS[sport].points, seed } },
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
    seed, ask: Math.round(lengthM), sport,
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
async function getCandidates(start, t, onProgress) {
  const target = t.distanceKm * 1000;
  const n = t.sport === 'gravel' ? Math.max(8, prefs().candidates) : prefs().candidates; // gravel: altijd ruimer zoeken
  const out = [];
  let done = 0, total = n;
  // Eén kandidaat: maximaal twee keer bijsturen op lengte (de routeplanner schiet er vaak naast).
  const one = async (seed, delay) => {
    await new Promise((r) => setTimeout(r, delay));
    try {
      let r = await orsRoundTrip(start, t.sport, target, seed), ask = target;
      for (let k = 0; k < 2; k++) {
        const ratio = r.distance / target;
        if (ratio >= 0.9 && ratio <= 1.1) break;
        ask = Math.max(500, ask / ratio);
        try { const r2 = await orsRoundTrip(start, t.sport, ask, seed); if (Math.abs(r2.distance / target - 1) < Math.abs(r.distance / target - 1)) r = r2; } catch { break; }
      }
      out.push(r);
    } catch (e) { out.push({ error: e.message }); }
    onProgress(++done, total);
  };
  await Promise.all(Array.from({ length: n }, (_, i) => one(i + 1, i * 350)));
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
