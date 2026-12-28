/* Trainingsrondje · js/gravel.js
   Gravelzoeker: haalt echte gravelstroken op en rijgt ze aan elkaar tot een route van de gevraagde lengte.
   Nederland: TOP10NL van het Kadaster (PDOK), waar elke weg als lijn in staat met 'half verhard' of 'onverhard'.
   Daarbuiten, of als PDOK niet werkt: OpenStreetMap via Overpass.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

// Hoe zwaar een meter meetelt: gravel vol, zand en gras een beetje, asfalt niet.
const GRAVEL_W = { g: 1, s: 0.35 };
const GRAVEL_MAX_R = 12500;                         // zoekstraal: ook een wedstrijd van 150 km past binnen zo'n gebied
const G_DX = 0.06, G_DY = 0.04;                     // kaartvakje van ongeveer 4 × 4,5 km
const inNL = (p) => p.lat > 50.7 && p.lat < 53.6 && p.lng > 3.3 && p.lng < 7.25;
const gKey = (c) => c[0].toFixed(5) + ',' + c[1].toFixed(5);

/* ---------- Stroken ophalen ---------- */
// Een kaartvakje van TOP10NL. PDOK kan hier niet op ondergrond filteren, dus we halen alle wegen op en bewaren
// alleen de stroken. Uit alle wegen samen volgt ook welke stroken doodlopen.
async function top10Tile(i, j, signal) {
  const ck = 'gravel1.' + i + '.' + j, hit = Store.get(ck, null);
  if (hit && Date.now() - hit.t < 120 * 864e5) return hit.s;
  let url = 'https://api.pdok.nl/brt/top10nl/ogc/v1/collections/wegdeel_hartlijn/items?f=json&limit=1000&bbox=' +
    [i * G_DX, j * G_DY, (i + 1) * G_DX, (j + 1) * G_DY].map((x) => x.toFixed(3)).join(',');
  const roads = [];
  for (let page = 0; url && page < 12; page++) {
    const res = await fetch(url, { signal }); if (!res.ok) throw new Error('PDOK ' + res.status);
    const d = await res.json();
    roads.push(...d.features);
    url = ((d.links || []).find((l) => l.rel === 'next') || {}).href;
  }
  const deg = new Map();
  for (const f of roads) { const c = f.geometry.coordinates; for (const e of [c[0], c[c.length - 1]]) deg.set(gKey(e), (deg.get(gKey(e)) || 0) + 1); }
  const inside = (c) => c[0] > i * G_DX && c[0] < (i + 1) * G_DX && c[1] > j * G_DY && c[1] < (j + 1) * G_DY;
  const dead = (c) => inside(c) && deg.get(gKey(c)) === 1 ? 1 : 0;
  const s = [];
  for (const f of roads) {
    const p = f.properties, k = p.verhardingstype === 'half verhard' ? 'g' : p.verhardingstype === 'onverhard' ? 's' : '';
    if (!k || /voetganger|ruiter|vliegverkeer/.test(p.hoofdverkeersgebruik || '') || (p.status && p.status !== 'in gebruik')) continue;
    const c = f.geometry.coordinates.map((q) => [+q[0].toFixed(5), +q[1].toFixed(5)]);
    s.push({ id: p.lokaal_id, k, n: p.naam || '', c, a: dead(f.geometry.coordinates[0]), b: dead(f.geometry.coordinates[f.geometry.coordinates.length - 1]) });
  }
  Store.set(ck, { t: Date.now(), s });
  return s;
}
async function top10Strips(center, R) {
  const kx = 111320 * Math.cos(center.lat * Math.PI / 180), ky = 110540, tiles = [];
  for (let i = Math.floor((center.lng - R / kx) / G_DX); i * G_DX < center.lng + R / kx; i++)
    for (let j = Math.floor((center.lat - R / ky) / G_DY); j * G_DY < center.lat + R / ky; j++) {
      const dx = Math.max(0, i * G_DX - center.lng, center.lng - (i + 1) * G_DX) * kx, dy = Math.max(0, j * G_DY - center.lat, center.lat - (j + 1) * G_DY) * ky;
      if (Math.hypot(dx, dy) < R) tiles.push([i, j, Math.hypot(dx, dy)]);
    }
  tiles.sort((a, b) => a[2] - b[2]);                 // dichtbij eerst: bij een trage verbinding heb je dan het belangrijkste al
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 30000), byId = new Map();
  let ok = 0;
  const worker = async () => {
    while (tiles.length) {
      const [i, j] = tiles.shift();
      try {
        for (const x of await top10Tile(i, j, ctrl.signal)) {
          const y = byId.get(x.id);
          if (y) { y.a = y.a || x.a; y.b = y.b || x.b; } else byId.set(x.id, Object.assign({}, x));
        }
        ok++;
      } catch { if (ctrl.signal.aborted) return; }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker)); clearTimeout(timer);
  if (!ok) throw new Error('PDOK niet bereikbaar');
  // Stroken die buiten het opgehaalde gebied eindigen weglaten: daarvan weten we niet of ze doodlopen
  const near = (c) => haversine(c, [center.lng, center.lat]) < R;
  return [...byId.values()].filter((x) => near(x.c[0]) && near(x.c[x.c.length - 1]));
}
const OSM_GRAVEL = /^(compacted|fine_gravel|gravel|pebblestone|shells)$/;
async function osmStrips(center, R) {
  const q = '[out:json][timeout:25];way(around:' + Math.round(R) + ',' + center.lat.toFixed(4) + ',' + center.lng.toFixed(4) + ')' +
    '["highway"~"^(track|unclassified|service|cycleway|path|residential|tertiary)$"]["surface"~"^(compacted|fine_gravel|gravel|pebblestone|shells|dirt|ground|sand|grass|earth)$"]' +
    '["access"!~"^(private|no)$"]["bicycle"!~"^(no|use_sidepath)$"];out tags geom 6000;';
  for (const s of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']) {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const res = await fetch(s + '?data=' + encodeURIComponent(q), { signal: ctrl.signal }); if (!res.ok) continue;
      return ((await res.json()).elements || []).filter((e) => e.geometry && e.geometry.length > 1).map((e) => ({
        id: 'o' + e.id, k: OSM_GRAVEL.test(e.tags.surface) ? 'g' : 's', n: e.tags.name || '', c: e.geometry.map((p) => [+p.lon.toFixed(5), +p.lat.toFixed(5)]), a: 0, b: 0 }));
    } catch {} finally { clearTimeout(timer); }
  }
  throw new Error('Overpass niet bereikbaar');
}

/* ---------- Losse stukjes samenvoegen tot stroken ---------- */
// Kaartdata knipt wegen bij elk kruispunt. Stukjes van dezelfde soort die in elkaars verlengde liggen worden één strook.
function mergeStrips(parts, maxLen = 5000) {
  const len = (c) => { let L = 0; for (let i = 1; i < c.length; i++) L += haversine(c[i - 1], c[i]); return L; };
  const at = new Map(), used = new Set(), out = [];
  parts.forEach((p, i) => { p.len = len(p.c); for (const e of [p.c[0], p.c[p.c.length - 1]]) { const k = p.k + gKey(e); if (!at.has(k)) at.set(k, []); at.get(k).push(i); } });
  const order = parts.map((_, i) => i).sort((a, b) => parts[b].len - parts[a].len);
  for (const i of order) {
    if (used.has(i)) continue; used.add(i);
    let { c, a, b, n } = parts[i], L = parts[i].len; const k = parts[i].k;
    for (let side = 0; side < 2; side++) {            // eerst aan het eind verlengen, dan omkeren en aan het begin
      while (L < maxLen) {
        const e = c[c.length - 1], dir = bearing(c[c.length - 2], e); let best = null, bd = 60;
        for (const q of at.get(k + gKey(e)) || []) {
          if (used.has(q)) continue;
          const pc = parts[q].c, fwd = gKey(pc[0]) === gKey(e), d2 = fwd ? bearing(pc[0], pc[1]) : bearing(pc[pc.length - 1], pc[pc.length - 2]);
          if (fwd ? parts[q].b : parts[q].a) continue;     // niet verlengen met een doodlopend stuk
          const diff = Math.abs((d2 - dir + 540) % 360 - 180);
          if (diff < bd) { bd = diff; best = { q, fwd }; }
        }
        if (!best) break;
        const p = parts[best.q]; used.add(best.q);
        c = c.concat((best.fwd ? p.c : p.c.slice().reverse()).slice(1)); b = best.fwd ? p.b : p.a; L += p.len; n = n || p.n;
      }
      c = c.slice().reverse(); [a, b] = [b, a];
    }
    out.push({ k, c, n, len: L, a, b });
  }
  return out;
}

// Alle stroken in de buurt; het resultaat blijft bewaard voor een volgende zoekactie op dezelfde plek.
let gravelMem = null;
async function gravelStrips(center, R) {
  if (gravelMem && gravelMem.R >= R && haversine([center.lng, center.lat], [gravelMem.p.lng, gravelMem.p.lat]) < 300) return gravelMem.list;
  let parts = [];
  if (inNL(center)) parts = await top10Strips(center, R).catch(() => []);
  if (parts.length < 10) parts = await osmStrips(center, R).catch(() => parts);
  const list = mergeStrips(parts);
  if (list.length) { gravelMem = { p: center, R, list, grid: null }; }
  return list;
}
// Soort strook op een punt van de route ('g', 's' of ''), voor wegen waar OpenStreetMap geen precieze ondergrond heeft
function stripAt(p) {
  if (!gravelMem) return '';
  const S = 2000, cell = (x, y) => Math.floor(x * S * 0.6) + ':' + Math.floor(y * S);
  if (!gravelMem.grid) {
    const g = gravelMem.grid = new Map();
    for (const s of gravelMem.list) for (let i = 1; i < s.c.length; i++) {
      const a = s.c[i - 1], b = s.c[i], n = Math.ceil(haversine(a, b) / 25) || 1;
      for (let k = 0; k <= n; k++) { const c = cell(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n); if (!g.has(c)) g.set(c, new Set()); g.get(c).add([a, b, s.k].join('|')); }
    }
  }
  const kx = 111320 * Math.cos(p[1] * Math.PI / 180), ky = 110540; let best = '', bd = 15;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of gravelMem.grid.get(cell(p[0] + dx / S / 0.6, p[1] + dy / S)) || []) {
    const [a, b, k] = q.split('|'), [ax, ay] = a.split(',').map(Number), [bx, by] = b.split(',').map(Number);
    const ux = (bx - ax) * kx, uy = (by - ay) * ky, px = (p[0] - ax) * kx, py = (p[1] - ay) * ky, t = Math.max(0, Math.min(1, (px * ux + py * uy) / (ux * ux + uy * uy || 1)));
    const d = Math.hypot(px - ux * t, py - uy * t); if (d < bd) { bd = d; best = k; }
  }
  return best;
}

/* ---------- Stroken aan elkaar rijgen ---------- */
// Steeds de strook toevoegen die het meeste gravel oplevert per extra kilometer omrijden, tot de lengte vol is.
// 'variant' geeft elke route een andere voorkeursrichting; 'taken' maakt stroken uit eerdere routes minder aantrekkelijk.
function gravelTour(start, end, strips, budget, variant, taken) {
  const kx = 111320 * Math.cos(start.lat * Math.PI / 180), ky = 110540, ROAD = 1.3;      // weg is ±1,3× zo lang als hemelsbreed
  const xy = (p) => [(p[0] - start.lng) * kx, (p[1] - start.lat) * ky], D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * ROAD;
  const S = [0, 0], E = end ? xy([end.lng, end.lat]) : S, dir = variant * 2.399;           // gulden hoek: goed verdeelde richtingen
  const pool = strips.filter((s) => s.len >= 350 && !s.a && !s.b).map((s) => {
    const A = xy(s.c[0]), B = xy(s.c[s.c.length - 1]), ang = Math.atan2(A[1] + B[1], A[0] + B[0]);
    return { s, A, B, w: GRAVEL_W[s.k] * s.len * (1 + 0.5 * Math.cos(ang - dir)) * (taken.has(s) ? 0.35 : 1) };
  }).filter((q) => D(S, q.A) + q.s.len + D(q.B, E) < budget);
  let tour = [];                                      // { q, rev }
  const inn = (x) => x.rev ? x.q.B : x.q.A, outt = (x) => x.rev ? x.q.A : x.q.B;
  const total = (T) => { let L = 0, p = S; for (const x of T) { L += D(p, inn(x)) + x.q.s.len; p = outt(x); } return L + D(p, E); };
  const maxN = Math.max(6, Math.min(70, Math.round(budget / 2200)));
  const fill = () => {
    let L = total(tour);
    while (tour.length < maxN && L < budget * 0.97) {
      // Aantal stroken is begrensd: zijn er weinig plekken over en nog veel kilometers, dan mag een strook verder weg liggen
      let best = null, bs = 0; const share = 0.9 * (budget - L) / (maxN - tour.length);
      for (const q of pool) {
        if (tour.some((x) => x.q === q)) continue;
        for (let i = 0; i <= tour.length; i++) {
          const p = i ? outt(tour[i - 1]) : S, n = i < tour.length ? inn(tour[i]) : E, base = D(p, n);
          for (const rev of [false, true]) {
            const extra = D(p, rev ? q.B : q.A) + D(rev ? q.A : q.B, n) - base;
            if (L + extra + q.s.len > budget * 1.04) continue;
            const sc = q.w / Math.max(Math.max(0, extra) + 0.3 * q.s.len + 200, share);
            if (sc > bs) { bs = sc; best = { q, rev, i }; }
          }
        }
      }
      if (!best) break;
      tour.splice(best.i, 0, { q: best.q, rev: best.rev }); L = total(tour);
    }
  };
  const untangle = () => {                             // kruisingen eruit: een deel van de volgorde omdraaien als dat korter is
    for (let go = true, n = 0; go && n < 30; n++) {
      go = false;
      for (let i = 0; i < tour.length; i++) for (let j = i; j < tour.length; j++) {
        const T = tour.slice(0, i).concat(tour.slice(i, j + 1).reverse().map((x) => ({ q: x.q, rev: !x.rev })), tour.slice(j + 1));
        if (total(T) < total(tour) - 1) { tour = T; go = true; }
      }
    }
  };
  fill(); untangle(); fill(); untangle();
  if (!tour.length) return null;
  // Per strook twee tussenpunten, net binnen de uiteinden, zodat de routeplanner echt over de strook gaat.
  // Bij lange routes met veel stroken krijgen korte stroken er één, anders wordt het verzoek te groot.
  const via = [];
  for (const x of tour) {
    const c = x.rev ? x.q.s.c.slice().reverse() : x.q.s.c, L = x.q.s.len, inset = Math.min(60, L * 0.15);
    for (const want of tour.length > 24 && L < 1200 ? [L / 2] : [inset, L - inset]) {
      let acc = 0, i = 1; for (; i < c.length - 1; i++) { const d = haversine(c[i - 1], c[i]); if (acc + d >= want) break; acc += d; }
      const f = Math.max(0, Math.min(1, (want - acc) / (haversine(c[i - 1], c[i]) || 1)));
      via.push({ lat: +(c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f).toFixed(5), lng: +(c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f).toFixed(5) });
    }
  }
  return { via, strips: tour.map((x) => x.q.s), est: total(tour) };
}

// Gravelroutes plannen: stroken kiezen, echte route opvragen en de lengte zo nodig bijstellen
async function gravelRoutes(start, end, t, count, onDone) {
  const target = t.distanceKm * 1000, list = gravelMem ? gravelMem.list : [], taken = new Set(), out = [];
  const prefer = routerOf() === 'ors' ? 'ors' : 'brouter';     // GraphHopper staat gratis maar vijf punten toe
  await Promise.all(Array.from({ length: count }, async (_, k) => {
    let best = null, budget = target;
    const first = gravelTour(start, end, list, budget, k, taken);
    if (first) first.strips.forEach((s) => taken.add(s));
    const mine = new Set([...taken].filter((s) => !first || !first.strips.includes(s)));
    await new Promise((r) => setTimeout(r, k * 500));
    for (let n = 0, tour = first; tour && n < 3; n++) {
      try {
        const r = await planOne(start, t.sport, target, 'g' + (k + 1), tour.via, prefer, end);
        r.gravelFinder = tour.strips.length;
        const off = Math.abs(r.distance / target - 1);
        if (!best || off < Math.abs(best.distance / target - 1)) best = r;
        if (off <= 0.08) break;
        budget *= Math.max(0.6, Math.min(1.5, target / r.distance));
      } catch { break; }
      tour = gravelTour(start, end, list, budget, k, mine);
    }
    if (best) out.push(best);
    onDone();
  }));
  return out;
}
const gravelRadius = (km) => Math.min(GRAVEL_MAX_R, Math.max(4000, km * 1000 / 5));
