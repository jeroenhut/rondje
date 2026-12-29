/* Trainingsrondje · js/kenmerken.js
   Kenmerken per route ("enrichers"): wegtype, ondergrond, hoogte (gladgestreken), wind, stoplichten, rechte stukken, klimmen.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

/* ---------- 5b. Enrichers ---------- */
// Elke enricher krijgt (route, training, context) en zet nieuwe velden op de route.
const PAVED = new Set([1, 3, 4, 5, 6, 7, 14]);
const UNPAVED = new Set([2, 8, 9, 10, 11, 12, 15, 16, 17, 18]);

function bearing(a, b) {
  const toR = Math.PI / 180, y = Math.sin((b[0] - a[0]) * toR) * Math.cos(b[1] * toR);
  const x = Math.cos(a[1] * toR) * Math.sin(b[1] * toR) - Math.sin(a[1] * toR) * Math.cos(b[1] * toR) * Math.cos((b[0] - a[0]) * toR);
  return (Math.atan2(y, x) / toR + 360) % 360;
}
function headwindHalves(coords, wind) {
  let tot = 0; const seg = [];
  for (let i = 1; i < coords.length; i++) { const d = haversine(coords[i - 1], coords[i]); seg.push(d); tot += d; }
  let acc = 0, h1 = 0, d1 = 0, h2 = 0, d2 = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = seg[i - 1]; if (!d) continue;
    const hw = wind.speed * Math.cos((bearing(coords[i - 1], coords[i]) - wind.from) * Math.PI / 180);
    if (acc + d / 2 < tot / 2) { h1 += hw * d; d1 += d; } else { h2 += hw * d; d2 += d; }
    acc += d;
  }
  return { first: d1 ? h1 / d1 : 0, second: d2 ? h2 / d2 : 0 };
}

const Enrichers = [
  function character(r) {
    // Aandelen per wegtype (ORS waytype): 1 rijksweg, 2 weg, 3 straat (woonwijk), 4 pad, 5 veldweg, 6 fietspad, 7 voetpad
    if (!r.cum) { r.cum = [0]; for (let i = 1; i < r.coords.length; i++) r.cum.push(r.cum[i - 1] + haversine(r.coords[i - 1], r.coords[i])); }
    const len = (ex, pred) => { let a = 0, tot = 0; for (const [i0, i1, v] of (ex && ex.values) || []) { const d = r.cum[Math.min(i1, r.cum.length - 1)] - r.cum[i0]; tot += d; if (pred(v)) a += d; } return tot ? a / tot : 0; };
    const avg = (ex) => { let a = 0, tot = 0; for (const [i0, i1, v] of (ex && ex.values) || []) { const d = r.cum[Math.min(i1, r.cum.length - 1)] - r.cum[i0]; a += v * d; tot += d; } return tot ? a / tot : null; };
    const wt = r.extras.waytype;
    r.street = len(wt, (v) => v === 3);
    r.mainRoad = len(wt, (v) => v === 1 || v === 2);
    r.bigRoad = len(wt, (v) => v === 1);
    r.cycleway = len(wt, (v) => v === 6);
    r.offroad = len(wt, (v) => v === 4 || v === 5 || v === 7);
    r.green = avg(r.extras.green);        // 0–10, alleen bij hardlopen/wandelen bekend
    r.noise = avg(r.extras.noise);        // 0–10
    r.suit = avg(r.extras.suitability);   // 0–10
    // Afslagen: links/rechts (ook scherp), rotondes en 'houd links/rechts'
    const turnTypes = new Set([0, 1, 2, 3, 7, 12, 13]);
    r.turns = (r.steps || []).filter((st) => turnTypes.has(st.type)).length;
    r.turnsPerKm = r.turns / Math.max(0.5, r.distance / 1000);
  },
  function windHalves(r, t, ctx) {
    // Gemiddelde tegenwind op de heen- en terugweg. Omdraaien helpt bij een rondje niet
    // (dezelfde helft blijft het verst tegen de wind in), dus de score kiest rondjes die eerst tegen de wind in gaan.
    r.wind = ctx.wind ? headwindHalves(r.coords, ctx.wind) : null;
  },
  function base(r) {
    // Cumulatieve afstand en lokale x/y in meters, voor de berekeningen hierna.
    const lat0 = r.coords[0][1] * Math.PI / 180;
    r.cum = [0]; r.xy = [];
    for (let i = 0; i < r.coords.length; i++) {
      const c = r.coords[i];
      r.xy.push([c[0] * 111320 * Math.cos(lat0), c[1] * 110540]);
      if (i) r.cum.push(r.cum[i - 1] + haversine(r.coords[i - 1], c));
    }
  },
  function surface(r, t) {
    // Ondergrond per stuk, op afstand gemeten. Veldwegen en paden zonder bekende ondergrond tellen bij gravel
    // als 'waarschijnlijk onverhard': in OpenStreetMap staat de ondergrond daar vaak niet ingevuld.
    const wt = new Array(r.coords.length).fill(0);
    for (const [i0, i1, v] of (r.extras.waytype && r.extras.waytype.values) || []) for (let i = i0; i < i1 && i < wt.length; i++) wt[i] = v;
    const guess = t && t.sport === 'gravel';
    let paved = 0, unpaved = 0, unknown = 0, gravel = 0;
    r.surfSegs = [];
    for (const [i0, i1, v] of (r.extras.surface && r.extras.surface.values) || []) {
      let k = PAVED.has(v) ? 'p' : UNPAVED.has(v) ? 'u' : 'x';
      if (k === 'x' && guess && (wt[i0] === 4 || wt[i0] === 5)) k = 'u';
      // Echt gravel of zand/gras? Eerst OpenStreetMap; is die niet precies, dan de opgehaalde stroken.
      let g = v === 8 || v === 9 || v === 10;
      if (guess && (v === 0 || v === 2)) { const s = stripAt(r.coords[(i0 + Math.min(i1, r.coords.length - 1)) >> 1]); if (s) { k = 'u'; g = s === 'g'; } }
      const d = r.cum[Math.min(i1, r.cum.length - 1)] - r.cum[i0];
      if (k === 'u' && g) gravel += d;
      if (k === 'p') paved += d; else if (k === 'u') unpaved += d; else unknown += d;
      r.surfSegs.push({ i0, i1, k, g: k === 'u' && g });
    }
    const tot = paved + unpaved + unknown || 1, known = paved + unpaved;
    // Aandelen van het bekende deel; 'unknown' zegt hoeveel van de route geen ondergrond in OpenStreetMap heeft.
    r.surface = known ? { paved: paved / known, unpaved: unpaved / known, unknown: unknown / tot } : { paved: 0.5, unpaved: 0.5, unknown: 1 };
    r.gravelM = gravel; r.softM = unpaved - gravel;
  },

  function elevation(r) {
    // Ruwe hoogtedata (90 m-raster) zit vol ruis: elk schokje telde als klimmen. Daarom gladstrijken en alleen echte stijgingen tellen.
    const raw = r.rawProfile || r.coords.map((c, i) => [r.cum[i], c[2] ?? 0]);
    r.rawProfile = raw;
    const sm = smoothProfile(raw, r.dtm);
    r.profile = sm.profile; r.ascent = sm.ascent; r.descent = sm.descent;
    r.eleMin = Math.min(...sm.profile.map((p) => p[1])); r.eleMax = Math.max(...sm.profile.map((p) => p[1]));
  },
  function known(r) {
    // Hoeveel van dit rondje ken je al van rondjes die je eerder downloadde of deelde? Het stuk rond de start telt niet mee.
    const seen = rideCells(); r.known = null; if (!seen.size) return;
    const free = Math.min(1500, r.distance * 0.1); let n = 0, hit = 0;
    for (const c of cellsOf(r)) if (haversine(c.p, r.coords[0]) > free) { n++; if (seen.has(c.k)) hit++; }
    r.known = n ? hit / n : null;
  },
  function shape(r) {
    // Hoeveel van de route twee keer wordt gelopen (heen-en-terug-stukken).
    const seen = new Set(); let dup = 0;
    const k = (c) => c[0].toFixed(4) + ',' + c[1].toFixed(4);
    for (let i = 1; i < r.coords.length; i++) {
      const a = k(r.coords[i - 1]), b = k(r.coords[i]);
      if (seen.has(a + '|' + b) || seen.has(b + '|' + a)) dup += r.cum[i] - r.cum[i - 1];
      seen.add(a + '|' + b);
    }
    r.repeatShare = dup / (r.distance || 1);
  },
  function signals(r, t, ctx) {
    // Welke kruispunten met stoplichten liggen binnen 20 m van de route, en waar (afstand vanaf start).
    r.signals = null;
    if (!ctx.signals) return;
    const lat0 = r.coords[0][1] * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110540;
    const cell = 60, grid = new Map();
    for (let i = 1; i < r.xy.length; i++) {
      const a = r.xy[i - 1], b = r.xy[i];
      const x0 = Math.floor((Math.min(a[0], b[0]) - 25) / cell), x1 = Math.floor((Math.max(a[0], b[0]) + 25) / cell);
      const y0 = Math.floor((Math.min(a[1], b[1]) - 25) / cell), y1 = Math.floor((Math.max(a[1], b[1]) + 25) / cell);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 4000) continue;
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) { const k = x + ',' + y; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); }
    }
    const hits = [];
    for (const p of ctx.signals) {
      const px = p[0] * kx, py = p[1] * ky;
      const segs = grid.get(Math.floor(px / cell) + ',' + Math.floor(py / cell)); if (!segs) continue;
      let best = Infinity, bestD = 0;
      for (const i of segs) {
        const a = r.xy[i - 1], b = r.xy[i], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
        const u = L2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / L2)) : 0;
        const ex = a[0] + u * dx - px, ey = a[1] + u * dy - py, dist = Math.hypot(ex, ey);
        if (dist < best) { best = dist; bestD = r.cum[i - 1] + u * (r.cum[i] - r.cum[i - 1]); }
      }
      if (best <= 20) hits.push({ d: bestD, p });
    }
    r.signals = hits.sort((a, b) => a.d - b.d);
  },
  function straightStretch(r) {
    // Langste stuk zonder stoplicht en zonder scharpe bocht (> 50°): de plek voor intervallen.
    const step = 20, pts = [];
    let j = 1;
    for (let d = 0; d <= r.cum[r.cum.length - 1]; d += step) {
      while (j < r.cum.length - 1 && r.cum[j] < d) j++;
      const a = r.xy[j - 1], b = r.xy[j], seg = r.cum[j] - r.cum[j - 1] || 1, u = Math.max(0, Math.min(1, (d - r.cum[j - 1]) / seg));
      pts.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, d]);
    }
    const head = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI;
    const breaks = new Set();
    for (let i = 2; i < pts.length - 2; i++) {
      let diff = Math.abs(head(pts[i - 2], pts[i]) - head(pts[i], pts[i + 2]));
      if (diff > 180) diff = 360 - diff;
      if (diff > 50) breaks.add(pts[i][2]);
    }
    for (const s of r.signals || []) breaks.add(s.d);
    const cuts = [0, ...[...breaks].sort((a, b) => a - b), r.cum[r.cum.length - 1]];
    let best = { from: 0, to: 0, len: 0 };
    for (let i = 1; i < cuts.length; i++) if (cuts[i] - cuts[i - 1] > best.len) best = { from: cuts[i - 1], to: cuts[i], len: cuts[i] - cuts[i - 1] };
    r.stretch = best;
    r.segments = cuts.slice(1).map((c, i) => ({ from: cuts[i], to: c })).filter((x) => x.to - x.from > 50);
    // Doorrijden: welk deel ligt op stukken van minstens 1,5 km zonder scherpe bocht (of stoplicht)?
    r.flow = r.segments.reduce((a, x) => a + (x.to - x.from >= 1500 ? x.to - x.from : 0), 0) / (r.distance || 1);
  },
  function longestClimb(r) {
    // Grootste aaneengesloten klim (kleine dipjes tot 3 m mogen).
    const p = r.profile; let best = null, s = 0, m = 0;
    for (let i = 1; i < p.length; i++) {
      if (p[i][1] > p[m][1]) m = i;
      if (p[i][1] < p[m][1] - 3 || i === p.length - 1) {
        const gain = p[m][1] - p[s][1], len = p[m][0] - p[s][0];
        if (len >= 150 && gain > 0 && (!best || gain > best.gain)) best = { from: p[s][0], to: p[m][0], gain, len, grade: gain / len * 100 };
        s = i; m = i;
      }
      if (p[i][1] < p[s][1]) { s = i; m = i; }
    }
    r.climb = best;
  }
];

// Profiel elke 20 m herbemonsteren, met een voortschrijdend gemiddelde van ±40 m gladstrijken,
// en stijgen pas tellen als het meer dan 2 m oploopt t.o.v. het laatste dal (zoals Garmin en Strava ook filteren).
// Getest: ruis op vlak land valt weg (20 m echt → 22 m), en in heuvels blijft het meeste klimwerk staan.
function movingAvg(E, k) {
  const P = [0]; for (const e of E) P.push(P[P.length - 1] + e);
  return E.map((_, i) => { const a = Math.max(0, i - k), b = Math.min(E.length - 1, i + k); return (P[b + 1] - P[a]) / (b - a + 1); });
}
const movingMedian = (E, k) => E.map((_, i) => { const s = E.slice(Math.max(0, i - k), i + k + 1).sort((x, y) => x - y); return s[s.length >> 1]; });
// Hoe heuvelachtig is het hier? Hoogteverschil binnen 2 km voor en na dit punt: onder 12 m = vlak (0), boven 35 m = heuvels (1)
function hilliness(E) {
  const M = movingAvg(E, 10), out = []; let w = 0;
  for (let i = 0; i < E.length; i++) {
    if (i % 25 === 0) {
      const s = []; for (let j = Math.max(0, i - 100); j <= Math.min(E.length - 1, i + 100); j += 5) s.push(M[j]);
      s.sort((x, y) => x - y); w = Math.max(0, Math.min(1, (s[Math.floor(s.length * 0.93)] - s[Math.floor(s.length * 0.07)] - 12) / 23));
    }
    out.push(w);
  }
  return out;
}
// 'dtm' = echte maaiveldhoogtes: daar zit nauwelijks ruis in, dus ook in vlak land mag een dijk of viaduct meetellen
function smoothProfile(raw, dtm) {
  const total = raw[raw.length - 1][0], step = 20, E = [];
  let j = 1;
  for (let d = 0; d <= total; d += step) {
    while (j < raw.length - 1 && raw[j][0] < d) j++;
    const a = raw[j - 1], b = raw[j] || a, u = b[0] > a[0] ? Math.max(0, Math.min(1, (d - a[0]) / (b[0] - a[0]))) : 0;
    E.push([d, a[1] + (b[1] - a[1]) * u]);
  }
  const e0 = E.map((p) => p[1]), fine = movingAvg(e0, 2), flat = movingAvg(movingMedian(e0, 12), 12), hilly = hilliness(e0).map((w) => dtm ? Math.max(0.6, w) : w);
  // Heuvels: licht gladstrijken (±40 m). Vlak land: stevig (±240 m, met mediaan), want daar zijn alle hobbels bomen, bruggen en
  // gebouwen in het hoogtemodel. 'hilly' (0..1) schuift per plek tussen die twee, en ook de drempel gaat dan mee (2 tot 3,5 m).
  const S = E.map((p, i) => [p[0], hilly[i] * fine[i] + (1 - hilly[i]) * flat[i]]);
  let ref = S[0][1], asc = 0, desc = 0;
  for (let i = 0; i < S.length; i++) {
    const e = S[i][1], th = 3.5 - 1.5 * hilly[i];
    if (e - ref >= th) { asc += e - ref; ref = e; }
    else if (ref - e >= th) { desc += ref - e; ref = e; }
  }
  return { profile: S, ascent: asc, descent: desc };
}

// Optioneel: hoogtes opnieuw ophalen bij Open-Meteo (Copernicus DEM), alleen voor de gekozen rondjes.
/* ---------- Eerder gebruikte wegen ---------- */
// Van elk gedownload of gedeeld rondje onthoudt de app, alleen op dit apparaat, door welke vakjes van ±160 m het gaat.
function cellsOf(r) {
  const out = [], seen = new Set();
  const add = (p) => { const k = Math.round(p[1] * 700) + ':' + Math.round(p[0] * 420); if (!seen.has(k)) { seen.add(k); out.push({ k, p }); } };
  for (let i = 1; i < r.coords.length; i++) {
    const a = r.coords[i - 1], b = r.coords[i], n = Math.max(1, Math.ceil(haversine(a, b) / 80));
    for (let j = 0; j <= n; j++) add([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
  }
  return out;
}
const rideCells = () => prefs().variety ? new Set(Store.get('rides', []).flatMap((x) => x.c)) : new Set();
function rememberRide(r) {
  if (!prefs().variety) return;
  const c = cellsOf(r).map((x) => x.k), rides = Store.get('rides', []), id = c.length + '|' + c[c.length >> 1] + '|' + c[c.length >> 2];
  if (rides.some((x) => x.id === id)) return;
  Store.set('rides', [...rides, { id, c }].slice(-15));
}

async function refineElevation(r) {
  const total = r.cum[r.cum.length - 1], n = Math.min(400, Math.max(40, Math.round(total / 40)));
  const pts = Array.from({ length: n + 1 }, (_, k) => { const d = total * k / n; return [d, pointAt(r, d)]; });
  const out = [];
  for (let i = 0; i < pts.length; i += 100) {
    const part = pts.slice(i, i + 100);
    const u = 'https://api.open-meteo.com/v1/elevation?latitude=' + part.map((p) => p[1][1].toFixed(5)).join(',') + '&longitude=' + part.map((p) => p[1][0].toFixed(5)).join(',');
    const res = await fetch(u); if (!res.ok) throw new Error('Open-Meteo hoogte ' + res.status);
    const ele = (await res.json()).elevation;
    part.forEach((p, k) => out.push([p[0], ele[k]]));
  }
  r.rawProfile = out;
}

function haversine(a, b) {
  const R = 6371000, toR = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toR, dLng = (b[0] - a[0]) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * toR) * Math.cos(b[1] * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
