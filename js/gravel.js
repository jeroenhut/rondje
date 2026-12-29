/* Trainingsrondje · js/gravel.js
   Gravelzoeker, in drie stappen, zodat ook een groot gebied weinig data kost:
   1. OpenStreetMap (Overpass) geeft alleen de kansrijke stroken; het filteren gebeurt op de server.
   2. Daaruit worden routes geregen. Stroken met een onzekere ondergrond die in zo'n route zitten, worden stuk voor stuk
      nagekeken in de TOP10NL-kaart van het Kadaster (alleen in Nederland), waarna de routes opnieuw worden gelegd.
   3. De routeplanner maakt er een echte route van. Stroken die hij niet kan rijden vallen af, en zo nodig gaat het nog eens.
   Voor de racefiets werkt het net zo, maar dan met lange, rustige asfaltwegen en fietsroutes (zie STRIP.road); stap 2 is daar niet nodig.
   Werkt Overpass niet, dan komen de stroken in Nederland rechtstreeks uit TOP10NL, in een kleiner gebied.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

// Hoe zwaar een meter meetelt: gravel vol, zand en gras een beetje, asfalt niet.
// 'u' = onverhard, maar nog niet nagekeken of het gravel is.
const GRAVEL_W = { g: 1, u: 0.6, s: 0.35 };
const GRAVEL_MAX_R = 28000, TOP10_MAX_R = 12500;    // zoekstraal in meters; alle wegen uit TOP10NL halen kan alleen in een klein gebied
const G_DX = 0.06, G_DY = 0.04;                     // kaartvakje van ongeveer 4 × 4,5 km
// Zoekgebied: een cirkel rond de start, of van A naar B een ellips om A en B. Die ellips is precies het gebied waar je
// kunt komen: voor elk punt daarin past A → punt → B binnen de gevraagde afstand (de weg is ±1,3× zo lang als hemelsbreed).
function gravelArea(start, end, km, key) {
  if (!end) { const R = Math.min(GRAVEL_MAX_R, Math.max(5000, km * 1000 / (key === 'road' ? 4 : 3.2))); return { lat: start.lat, lng: start.lng, a: R, b: R, th: 0 }; }
  const lat = (start.lat + end.lat) / 2, lng = (start.lng + end.lng) / 2, kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110540;
  const x = (end.lng - start.lng) * kx, y = (end.lat - start.lat) * ky, c = Math.hypot(x, y) / 2;
  let a = Math.max(km * 1000 / 1.3 / 2, c + 1500), b = Math.min(Math.sqrt(a * a - c * c), GRAVEL_MAX_R);
  a = Math.min(a, c + GRAVEL_MAX_R / 2);
  b = Math.max(3000, Math.min(b, GRAVEL_MAX_R ** 2 / a));           // even groot oppervlak als de grootste cirkel, dus lang = smaller
  return { lat, lng, a, b, th: Math.atan2(y, x) };
}
const areaXY = (g, p) => {                            // punt [lng, lat] in assen langs en dwars op het gebied, in meters
  const x = (p[0] - g.lng) * 111320 * Math.cos(g.lat * Math.PI / 180), y = (p[1] - g.lat) * 110540;
  return [x * Math.cos(g.th) + y * Math.sin(g.th), y * Math.cos(g.th) - x * Math.sin(g.th)];
};
const inArea = (g, p, extra = 0) => { const [u, v] = areaXY(g, p); return (u / (g.a + extra)) ** 2 + (v / (g.b + extra)) ** 2 <= 1; };
const areaRing = (g, n = 24) => Array.from({ length: n }, (_, i) => {
  const u = g.a * Math.cos(i / n * 2 * Math.PI), v = g.b * Math.sin(i / n * 2 * Math.PI);
  return [g.lng + (u * Math.cos(g.th) - v * Math.sin(g.th)) / (111320 * Math.cos(g.lat * Math.PI / 180)), g.lat + (u * Math.sin(g.th) + v * Math.cos(g.th)) / 110540];
});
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
async function top10Strips(g) {
  // Alleen de vakjes die het gebied raken, het dichtst bij het midden of de lijn A→B eerst, en niet meer dan 45
  const ring = areaRing(g), lo = [0, 1].map((k) => Math.min(...ring.map((p) => p[k]))), hi = [0, 1].map((k) => Math.max(...ring.map((p) => p[k])));
  let tiles = [];
  for (let i = Math.floor(lo[0] / G_DX); i * G_DX < hi[0]; i++) for (let j = Math.floor(lo[1] / G_DY); j * G_DY < hi[1]; j++) {
    const m = [(i + 0.5) * G_DX, (j + 0.5) * G_DY]; if (!inArea(g, m, 3000)) continue;
    const [u, v] = areaXY(g, m); tiles.push([i, j, g.a === g.b ? Math.hypot(u, v) : Math.abs(v)]);
  }
  tiles = tiles.sort((x, y) => x[2] - y[2]).slice(0, 45);
  const got = new Set();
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
        ok++; got.add(i + ':' + j);
      } catch { if (ctrl.signal.aborted) return; }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker)); clearTimeout(timer);
  if (!ok) throw new Error('PDOK niet bereikbaar');
  // Stroken die buiten het opgehaalde gebied eindigen weglaten: daarvan weten we niet of ze doodlopen
  const near = (c) => got.has(Math.floor(c[0] / G_DX) + ':' + Math.floor(c[1] / G_DY));
  return [...byId.values()].filter((x) => near(x.c[0]) && near(x.c[x.c.length - 1]));
}
const OSM_GRAVEL = /^(compacted|fine_gravel|gravel|pebblestone|shells|grit)$/, OSM_SOFT = /^(dirt|ground|sand|grass|earth|mud|woodchips)$/;
function osmKind(t) {
  if (OSM_GRAVEL.test(t.surface || '')) return 'g';
  if (OSM_SOFT.test(t.surface || '') || /grade[45]/.test(t.tracktype || '')) return 's';
  return 'u';
}
// Racefiets: soort weg en kwaliteit. 't' = doorgaande lokale weg, 'q' = rustige weg, 'c' = fietspad of fietsstraat.
function roadKind(t) { return t.highway === 'cycleway' || t.bicycle_road === 'yes' || t.cyclestreet === 'yes' ? 'c' : t.highway === 'tertiary' ? 't' : 'q'; }
function roadQuality(t) {
  const v = parseInt(t.maxspeed, 10); let q = 1;
  if (t.highway !== 'cycleway') q = v <= 30 ? 0.45 : v <= 50 ? 0.7 : v >= 70 ? 0.6 : !v && t.lit === 'yes' ? 0.75 : 1;   // bebouwde kom of juist druk en snel: minder fijn
  if (!t.surface) q *= 0.85;
  return q * (/^(excellent|good)$/.test(t.smoothness || '') ? 1.1 : t.smoothness === 'intermediate' ? 0.9 : 1);
}
// Hoe fijn elke soort is, hangt af van de gekozen soort route
const ROAD_W = { fast: { t: 1, q: 0.9, c: 0.65 }, scenic: { t: 0.6, q: 1, c: 0.9 }, quiet: { t: 0.4, q: 1, c: 1 } };

// Alles waarin gravel en racefiets verschillen
const STRIP = {
  gravel: {
    min: 350, merge: 5000, maxN: (L) => Math.max(6, Math.min(70, Math.round(L / 2200))),
    w: (s) => GRAVEL_W[s.k], part: (t) => ({ k: osmKind(t), q: 1 }),
    query(poly, g) {
      const may = '["access"!~"^(private|no)$"]["bicycle"!~"^(no|use_sidepath)$"](if:length()>80)';
      // Gravel en onbekende veldwegen in het hele gebied; zand en gras tellen minder en zijn er veel, dus alleen dichterbij
      return 'way["highway"~"^(track|unclassified|service|cycleway|path|residential|tertiary)$"]["surface"~"^(compacted|fine_gravel|gravel|pebblestone|shells|grit)$"]' + may + poly(g) + ';' +
        'way["highway"~"^(track|unclassified|service)$"]["surface"="unpaved"]' + may + poly(g) + ';' +
        'way["highway"="track"][!"surface"]["tracktype"!~"^grade[145]$"]' + may + poly(g) + ';' +
        'way["highway"="track"]["surface"~"^(dirt|ground|sand|grass|earth)$"]' + may + poly(Object.assign({}, g, g.a === g.b ? { a: Math.min(g.a, 10000), b: Math.min(g.b, 10000) } : { b: Math.min(g.b, 6000) })) + ';';
    }
  },
  road: {
    min: 800, merge: 8000, maxN: (L) => Math.max(4, Math.min(20, Math.round(L / 6000))),
    // Lange stukken zijn het fijnst: daar kun je doorrijden
    w: (s, t) => ROAD_W[charOf(t)][s.k] * s.q * Math.min(1.4, 0.6 + s.len / 5000), part: (t) => ({ k: roadKind(t), q: roadQuality(t) }),
    // Licht houden: een rechthoek is voor de server veel goedkoper dan een veelhoek. De rest filteren we zelf ('ok').
    box: true, ok: (t) => !/^(private|no)$/.test(t.access || '') && !/^(no|use_sidepath)$/.test(t.bicycle || '') && !/bad|horrible|impassable/.test(t.smoothness || ''),
    query(poly, g) {
      const big = g.a * g.b > 15000 ** 2, may = (L) => '(if:length()>' + L + ')' + poly(g) + ';';
      return ['tertiary', 'unclassified'].map((h) => 'way["highway"="' + h + '"]["surface"="asphalt"]' + may(big ? 500 : 350) + 'way["highway"="' + h + '"]["surface"="concrete"]' + may(big ? 500 : 350) +
          'way["highway"="' + h + '"][!"surface"]' + may(big ? 900 : 600)).join('') +
        ['cycleway', 'track', 'service', 'residential'].map((h) => 'way["highway"="' + h + '"]["surface"="asphalt"]' + may(big ? 800 : 500)).join('');
    },
    // Los en klein verzoek: welke wegen horen bij een regionale of landelijke fietsroute (in Nederland o.a. de knooppunten)?
    routes: (poly, g) => '[out:json][timeout:15];rel["type"="route"]["route"="bicycle"]["network"~"^(icn|ncn|rcn)$"]' + poly(g) + '->.r;' +
      'way(r.r)["surface"="asphalt"](if:length()>350)' + poly(g) + ';out ids;'
  }
};
// Waarde per meter. Een klim ('h') telt per hoogtemeter: 1 m omhoog is ongeveer 70 m goede weg waard.
const stripW = (s, t) => s.k === 'h' ? s.gain * 70 / s.len : STRIP[stripKey(t)].w(s, t);
const stripKey = (t) => t && t.sport === 'road' ? 'road' : 'gravel';
async function osmStrips(g, key = 'gravel') {
  const mode = STRIP[key], poly = (x) => {
    const ring = areaRing(x); if (!mode.box) return '(poly:"' + ring.map((p) => p[1].toFixed(3) + ' ' + p[0].toFixed(3)).join(' ') + '")';
    const lo = [0, 1].map((k) => Math.min(...ring.map((p) => p[k]))), hi = [0, 1].map((k) => Math.max(...ring.map((p) => p[k])));
    return '(' + [lo[1], lo[0], hi[1], hi[0]].map((v) => v.toFixed(3)).join(',') + ')';
  };
  const q = '[out:json][timeout:25];(' + mode.query(poly, g) + ');out tags geom qt;';
  const ck = 'https://gravel.local/' + (key === 'gravel' ? '' : key + '/') + encodeURIComponent(poly(g));
  const cache = window.caches ? await caches.open('gravel-data').catch(() => null) : null;
  const hit = cache && await cache.match(ck).then((r) => r && r.json()).catch(() => null);
  if (hit && Date.now() - hit.t < 60 * 864e5) return hit.s;
  // Tweede server erbij als de eerste na 4 seconden nog niets heeft gegeven; de snelste wint
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), key === 'road' ? 28000 : 18000);
  const ask = async (server, wait) => {
    await new Promise((r) => setTimeout(r, wait));
    const res = await fetch(server + '?data=' + encodeURIComponent(q), { signal: ctrl.signal }); if (!res.ok) throw new Error('Overpass ' + res.status);
    const j = await res.json(); if (!Array.isArray(j.elements) || !j.elements.length) throw new Error('Overpass gaf geen data');
    return j.elements;
  };
  // Fietsroutes zijn een extraatje: lukt dat verzoek niet, dan gaat het zoeken gewoon door
  const onRoute = mode.routes ? fetch('https://overpass.private.coffee/api/interpreter?data=' + encodeURIComponent(mode.routes(poly, g)), { signal: ctrl.signal })
    .then((x) => x.json()).then((j) => new Set(j.elements.map((e) => e.id))).catch(() => null) : null;
  let els, ids = null;
  try { els = await Promise.any([ask('https://overpass-api.de/api/interpreter', 0), ask('https://overpass.private.coffee/api/interpreter', 4000)]);
    if (onRoute) ids = await Promise.race([onRoute, new Promise((r) => setTimeout(() => r(null), 3000))]); }
  finally { clearTimeout(timer); ctrl.abort(); }
  const s = els.filter((e) => e.geometry && e.geometry.length > 1 && (!mode.ok || (mode.ok(e.tags || {}) && inArea(g, [e.geometry[0].lon, e.geometry[0].lat], 500)))).map((e) => {
    const { k, q: qual } = mode.part(e.tags || {});
    return { id: 'o' + e.id, k, q: +(qual * (ids && ids.has(e.id) ? 1.3 : 1)).toFixed(2), n: (e.tags || {}).name || '', c: e.geometry.map((p) => [+p.lon.toFixed(5), +p.lat.toFixed(5)]), a: 0, b: 0 };
  });
  if (cache) cache.put(ck, new Response(JSON.stringify({ t: Date.now() - (mode.routes && !ids ? 57 * 864e5 : 0), s }))).catch(() => {});
  return s;
}

/* ---------- Onzekere stroken nakijken bij het Kadaster ---------- */
// Vraagt alleen de paar wegen rond het midden van de strook op, in plaats van alle wegen in het gebied.
const segDist = (p, a, b) => {
  const kx = 111320 * Math.cos(p[1] * Math.PI / 180), ky = 110540, ux = (b[0] - a[0]) * kx, uy = (b[1] - a[1]) * ky, px = (p[0] - a[0]) * kx, py = (p[1] - a[1]) * ky;
  const t = Math.max(0, Math.min(1, (px * ux + py * uy) / (ux * ux + uy * uy || 1))); return Math.hypot(px - ux * t, py - uy * t);
};
const lineDist = (p, c) => { let m = Infinity; for (let i = 1; i < c.length; i++) m = Math.min(m, segDist(p, c[i - 1], c[i])); return m; };
function stripPoint(s, f) {                            // punt op deel f van de strook
  let want = s.len * f, i = 1;
  for (; i < s.c.length - 1; i++) { const d = haversine(s.c[i - 1], s.c[i]); if (d >= want) break; want -= d; }
  const g = Math.max(0, Math.min(1, want / (haversine(s.c[i - 1], s.c[i]) || 1)));
  return [s.c[i - 1][0] + (s.c[i][0] - s.c[i - 1][0]) * g, s.c[i - 1][1] + (s.c[i][1] - s.c[i - 1][1]) * g];
}
async function checkStrips(list) {
  const todo = list.filter((s) => s.k === 'u' && !s.checked && inNL({ lng: s.c[0][0], lat: s.c[0][1] })).sort((a, b) => b.len - a.len).slice(0, 48);
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 12000); let n = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (todo.length && !ctrl.signal.aborted) {
      const s = todo.shift(), p = stripPoint(s, 0.5);
      try {
        const res = await fetch('https://api.pdok.nl/brt/top10nl/ogc/v1/collections/wegdeel_hartlijn/items?f=json&limit=50&bbox=' +
          [p[0] - 0.0004, p[1] - 0.00025, p[0] + 0.0004, p[1] + 0.00025].map((x) => x.toFixed(5)).join(','), { signal: ctrl.signal });
        if (!res.ok) continue;
        let best = null, bd = 18;
        for (const f of (await res.json()).features || []) { const d = lineDist(p, f.geometry.coordinates); if (d < bd) { bd = d; best = f.properties.verhardingstype; } }
        s.checked = true; n++;
        if (best) s.k = { 'half verhard': 'g', onverhard: 's', verhard: 'p' }[best] || 'u';     // 'p': toch verhard, doet niet meer mee
      } catch {}
    }
  }));
  clearTimeout(timer);
  return n;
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
    let { c, a, b, n } = parts[i], L = parts[i].len, Q = L * (parts[i].q || 1); const k = parts[i].k;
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
        c = c.concat((best.fwd ? p.c : p.c.slice().reverse()).slice(1)); b = best.fwd ? p.b : p.a; L += p.len; Q += p.len * (p.q || 1); n = n || p.n;
      }
      c = c.slice().reverse(); [a, b] = [b, a];
    }
    out.push({ k, c, n, len: L, q: Q / (L || 1), a, b });
  }
  return out;
}

// Alle stroken in de buurt; het resultaat blijft bewaard voor een volgende zoekactie op dezelfde plek.
const stripMem = {}, stripErr = {};                    // per soort: { want, list, grid }, en waarom ophalen mislukte
const sameArea = (m, g) => m && Math.abs(m.a - g.a) < 1500 && Math.abs(m.b - g.b) < 1500 && Math.abs(m.th - g.th) < 0.05 && haversine([m.lng, m.lat], [g.lng, g.lat]) < 300;
const stripWait = {};                                  // per soort: { want, p } van een verzoek dat nog loopt
function gravelStrips(g, key = 'gravel') {
  if (stripMem[key] && sameArea(stripMem[key].want, g)) return Promise.resolve(stripMem[key].list);
  if (stripWait[key] && sameArea(stripWait[key].want, g)) return stripWait[key].p;
  const w = { want: g }; stripWait[key] = w;
  w.p = loadStrips(g, key).finally(() => { if (stripWait[key] === w) delete stripWait[key]; });
  return w.p;
}
// Alvast ophalen zodra start en sport bekend zijn. Hapert de server, dan nog één keer na 15 seconden.
let stripTimer = null;
async function preStrips(again) {
  const t = state.training; clearTimeout(stripTimer);
  if (t.sport === 'run' || !state.start || (t.trip === 'ab' && !state.end)) return null;
  const key = stripKey(t), ab = t.trip === 'ab', d = ab ? haversine([state.start.lng, state.start.lat], [state.end.lng, state.end.lat]) * 1.3 * 1.15 / 1000 : 0;
  if (ab && key === 'road' && t.distanceKm < d) return null;                                    // geen omweg gewenst: niet nodig
  const list = await gravelStrips(gravelArea(state.start, ab ? state.end : null, Math.max(t.distanceKm, d), key), key).catch(() => []);
  if (!list.length && !again) stripTimer = setTimeout(() => preStrips(true), 15000);
  return list.length;
}
async function loadStrips(g, key) {
  stripErr[key] = '';
  let parts = await osmStrips(g, key).catch((e) => {
    const m = [...new Set((e.errors || [e]).map((x) => x.name === 'AbortError' ? 'geen antwoord op tijd' : x.message))].join(', ');
    stripErr[key] = m || 'onbekende fout'; console.warn('Stroken ophalen (' + key + '):', m); return [];
  });
  if (key === 'gravel' && parts.length < 10 && inNL(g)) {
    const small = g.a === g.b ? Object.assign({}, g, { a: Math.min(g.a, TOP10_MAX_R), b: Math.min(g.b, TOP10_MAX_R) }) : g;
    parts = await top10Strips(small).catch(() => parts);
  }
  const list = mergeStrips(parts, STRIP[key].merge);
  if (list.length) stripMem[key] = { want: g, list, grid: null };
  return list;
}
const enoughStrips = (list, key) => list.filter((s) => s.len >= STRIP[key].min).length >= (key === 'road' ? 6 : 3);
// Soort strook op een punt van de route ('g', 's' of ''), voor wegen waar OpenStreetMap geen precieze ondergrond heeft
function stripAt(p) {
  const gravelMem = stripMem.gravel; if (!gravelMem) return '';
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
  return best === 'u' || best === 'p' ? '' : best;
}

/* ---------- Stroken aan elkaar rijgen ---------- */
// Racefietsrondje: een open ronde, zonder heen en weer slingeren. Leg een cirkel aan de gekozen kant van de start, verdeel die in
// sectoren en kies per sector hooguit één weg die dicht bij de cirkel ligt en in de rijrichting loopt. Welke reeks het beste is
// (veel goede weg, weinig verbindingsstukken) volgt uit dynamisch programmeren. De straal wordt zo gekozen dat de lengte klopt.
function roadRing(pool, budget, dir, D) {
  const M = Math.max(5, Math.min(16, Math.round(budget / 7000))), S = [0, 0], a0 = dir + Math.PI;    // de start ligt op de cirkel, tegenover 'dir'
  let best = [], bestV = -Infinity;
  for (let f = 0.7; f <= 1.35; f += 0.05) {
    const rr = budget / (2 * Math.PI) / 1.2 * f, cx = rr * Math.cos(dir), cy = rr * Math.sin(dir), sec = Array.from({ length: M }, () => []);
    for (const q of pool) {
      const x = (q.A[0] + q.B[0]) / 2 - cx, y = (q.A[1] + q.B[1]) / 2 - cy, d = Math.hypot(x, y) || 1, L = Math.hypot(q.B[0] - q.A[0], q.B[1] - q.A[1]) || 1, hill = q.s.k === 'h';
      const off = (d - rr) / (0.28 * rr); if (Math.abs(off) > 1.6) continue;
      const along = ((q.B[0] - q.A[0]) * -y + (q.B[1] - q.A[1]) * x) / d / L; if (!hill && Math.abs(along) < 0.5) continue;
      const k = Math.floor((((Math.atan2(y, x) - a0) / (2 * Math.PI)) % 1 + 1) % 1 * M);
      sec[k].push(hill ? { q, rev: false, v: q.w * Math.exp(-off * off * 0.6) } : { q, rev: along < 0, v: q.w * Math.exp(-off * off) * along * along });     // een klim altijd omhoog
    }
    // Beste reeks: opbrengst van de wegen min de helft van de verbindingsstukken
    let row = [{ v: 0, L: 0, p: S, path: [] }];
    for (const list of sec) {
      const next = row.slice();
      for (const c of list.sort((x, y) => y.v - x.v).slice(0, 14)) {
        const from = c.rev ? c.q.B : c.q.A, to = c.rev ? c.q.A : c.q.B; let m = null;
        for (const o of row) { const d = D(o.p, from), v = o.v + c.v - 0.5 * d; if (!m || v > m.v) m = { v, L: o.L + d + c.q.s.len, p: to, path: o.path.concat(c) }; }
        next.push(m);
      }
      row = next.sort((x, y) => y.v - x.v).slice(0, 40);
    }
    for (const o of row) {
      if (o.path.length < 3) continue;
      const d = D(o.p, S), L = o.L + d, v = o.v - 0.5 * d - 6 * Math.max(0, Math.abs(L / budget - 1) - 0.04) * budget;
      if (v > bestV) { bestV = v; best = o.path; }
    }
  }
  return best.map((c) => ({ q: c.q, rev: c.rev }));
}
// Steeds de strook toevoegen die het meeste gravel oplevert per extra kilometer omrijden, tot de lengte vol is.
// 'variant' geeft elke route een andere voorkeursrichting; 'taken' maakt stroken uit eerdere routes minder aantrekkelijk.
// Even varianten blijven compact, oneven varianten zoeken het verder weg: bij een rondje ver van de start,
// van A naar B ver opzij van de directe lijn (afwisselend links en rechts).
// Racefiets (t.sport 'road'): minder en langere stroken, altijd ruim om je heen, en nooit twee wegen vlak naast elkaar.
function gravelTour(start, end, strips, budget, variant, taken, t) {
  const key = stripKey(t), mode = STRIP[key], road = key === 'road';
  const kx = 111320 * Math.cos(start.lat * Math.PI / 180), ky = 110540, ROAD = 1.3;      // weg is ±1,3× zo lang als hemelsbreed
  const xy = (p) => [(p[0] - start.lng) * kx, (p[1] - start.lat) * ky], D = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * ROAD;
  const S = [0, 0], E = end ? xy([end.lng, end.lat]) : S, 
    // Voorkeursrichting: met wind rond de gewenste kant, anders goed verdeeld (gulden hoek)
    dir = planWind != null && !end ? (90 - planWind + SPREAD[variant % SPREAD.length]) * Math.PI / 180 : variant * 2.399;
  const rides = rideCells(), cellAt = (x, y) => Math.round(y * 700) + ':' + Math.round(x * 420);     // liever wegen die je nog niet had
  const far = road || variant % 2, g = gravelArea(start, end, budget / 1000, key), side = variant % 4 < 2 ? 1 : -1;
  const lean1 = road && !end;                         // een racefietsrondje kiest zijn plek via de cirkel, niet via richting en afstand
  let pool = strips.filter((s) => (s.k === 'h' || s.len >= mode.min) && !s.a && !s.b && !s.bad && stripW(s, t)).map((s) => {
    const A = xy(s.c[0]), B = xy(s.c[s.c.length - 1]), mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2;
    const across = end ? areaXY(g, [start.lng + mx / kx, start.lat + my / ky])[1] / g.b : 0;
    const lean = end ? Math.max(-1, Math.min(1, across * side)) : Math.cos(Math.atan2(my, mx) - dir), out = Math.min(1, end ? Math.abs(across) : Math.hypot(mx, my) / g.a);
    return { s, A, B, cell: Math.floor(mx / 2000) + ':' + Math.floor(my / 2000),
      w: stripW(s, t) * s.len * (rides.size && rides.has(cellAt((s.c[0][0] + s.c[s.c.length - 1][0]) / 2, (s.c[0][1] + s.c[s.c.length - 1][1]) / 2)) ? 0.5 : 1) * (lean1 ? 1 : (1 + (far ? 0.8 : 0.4) * lean) * (far ? 0.4 + 1.6 * out : 1)) * (taken.has(s) ? 0.35 : 1) };
  }).filter((q) => D(S, q.A) + q.s.len + D(q.B, E) < budget);
  // Per vakje van 2 km alleen de beste stroken houden: scheelt rekenwerk en houdt de keuze gespreid
  const cells = new Map();
  pool = pool.sort((a, b) => b.w - a.w).filter((q) => { const n = cells.get(q.cell) || 0; cells.set(q.cell, n + 1); return n < 5; }).slice(0, 700);
  let tour = road && !end ? roadRing(pool, budget, dir, D) : [];      // { q, rev }
  const inn = (x) => x.rev ? x.q.B : x.q.A, outt = (x) => x.rev ? x.q.A : x.q.B;
  const total = (T) => { let L = 0, p = S; for (const x of T) { L += D(p, inn(x)) + x.q.s.len; p = outt(x); } return L + D(p, E); };
  const maxN = mode.maxN(budget), blocked = new Set();
  // Een fietspad naast een weg telt als dezelfde weg: anders rijd je heen over de een en terug over de ander
  const block = (x) => { if (!road) return; const m = stripPoint(x.s, 0.5); for (const q of pool) if (q !== x && !blocked.has(q) && (lineDist(stripPoint(q.s, 0.5), x.s.c) < 300 || lineDist(m, q.s.c) < 300)) blocked.add(q); };
  const fill = () => {
    let L = total(tour);
    while (tour.length < maxN && L < budget * 0.97) {
      // Aantal stroken is begrensd: zijn er weinig plekken over en nog veel kilometers, dan mag een strook verder weg liggen
      let best = null, bs = 0; const share = 0.9 * (budget - L) / (maxN - tour.length);
      for (const q of pool) {
        if (blocked.has(q) || tour.some((x) => x.q === q)) continue;
        for (let i = 0; i <= tour.length; i++) {
          const p = i ? outt(tour[i - 1]) : S, n = i < tour.length ? inn(tour[i]) : E, base = D(p, n);
          for (const rev of q.s.k === 'h' ? [false] : [false, true]) {
            const extra = D(p, rev ? q.B : q.A) + D(rev ? q.A : q.B, n) - base;
            if (L + extra + q.s.len > budget * 1.04) continue;
            const sc = q.w / Math.max(Math.max(0, extra) + 0.3 * q.s.len + 200, share);
            if (sc > bs) { bs = sc; best = { q, rev, i }; }
          }
        }
      }
      if (!best) break;
      tour.splice(best.i, 0, { q: best.q, rev: best.rev }); block(best.q); L = total(tour);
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
  if (!road || end) { fill(); untangle(); fill(); untangle(); }
  if (!tour.length) return null;
  // Per strook twee tussenpunten, net binnen de uiteinden, zodat de routeplanner echt over de strook gaat.
  // Bij lange routes met veel stroken krijgen korte stroken er één, anders wordt het verzoek te groot.
  const via = [];
  for (const x of tour) {
    if (x.q.s.k === 'h') { for (const p of x.q.s.c) via.push({ lat: p[1], lng: p[0] }); continue; }     // voet en top
    const c = x.rev ? x.q.s.c.slice().reverse() : x.q.s.c, L = x.q.s.len, inset = Math.min(60, L * 0.15);
    for (const want of road ? (L < 2500 ? [L / 2] : [L / 4, L * 3 / 4]) : tour.length > 24 && L < 1200 ? [L / 2] : [inset, L - inset]) {
      let acc = 0, i = 1; for (; i < c.length - 1; i++) { const d = haversine(c[i - 1], c[i]); if (acc + d >= want) break; acc += d; }
      const f = Math.max(0, Math.min(1, (want - acc) / (haversine(c[i - 1], c[i]) || 1)));
      via.push({ lat: +(c[i - 1][1] + (c[i][1] - c[i - 1][1]) * f).toFixed(5), lng: +(c[i - 1][0] + (c[i][0] - c[i - 1][0]) * f).toFixed(5) });
    }
  }
  return { via, strips: tour.map((x) => x.q.s), est: total(tour) };
}

// Rijdt de route echt over deze strook? Zo niet, dan loopt hij dood of mag je er niet fietsen.
function covers(r, s) {
  if (s.k === 'h') return r.coords.some((c) => haversine(c, s.c[1]) < 200);
  const p = stripPoint(s, 0.5), dy = 0.001, dx = 0.0016;
  for (let i = 1; i < r.coords.length; i++) {
    const a = r.coords[i - 1], b = r.coords[i];
    if (Math.max(a[0], b[0]) < p[0] - dx || Math.min(a[0], b[0]) > p[0] + dx || Math.max(a[1], b[1]) < p[1] - dy || Math.min(a[1], b[1]) > p[1] + dy) continue;
    if (segDist(p, a, b) < 30) return true;
  }
  return false;
}
// Gravelroutes plannen: stroken kiezen, onzekere stroken nakijken, echte route opvragen en de lengte zo nodig bijstellen
// 'climbs': klimmen (hillStrips) die meedoen als er veel hoogtemeters gewenst zijn
async function gravelRoutes(start, end, t, count, onDone, climbs = []) {
  const key = stripKey(t), mode = STRIP[key], mem = stripMem[key], target = t.distanceKm * 1000, list = (mem ? mem.list : []).concat(climbs), out = [];
  const prefer = routerOf() === 'ors' ? 'ors' : 'brouter';     // GraphHopper staat gratis maar vijf punten toe
  const planAll = () => {
    const taken = new Set();
    return Array.from({ length: count }, (_, k) => { const x = gravelTour(start, end, list, target, k, taken, t); if (x) x.strips.forEach((s) => taken.add(s)); return x; });
  };
  let tours = planAll();
  for (let n = 0; n < 2; n++) {
    if (!await checkStrips([...new Set(tours.flatMap((x) => x ? x.strips : []))])) break;
    if (mem) mem.grid = null;
    tours = planAll();
  }
  await Promise.all(tours.map(async (first, k) => {
    let best = null, bestS = -1, budget = target;
    const others = new Set(tours.flatMap((x, i) => x && i !== k ? x.strips : []));
    await new Promise((r) => setTimeout(r, k * 500));
    for (let n = 0, tour = first; tour && n < 3; n++) {
      try {
        const r = await planOne(start, t.sport, target, (key === 'road' ? 'f' : 'g') + (k + 1), tour.via, prefer, end);
        const done = tour.strips.filter((s) => covers(r, s)), off = Math.abs(r.distance / target - 1);
        tour.strips.forEach((s) => { if (!done.includes(s)) s.bad = true; });
        const ways = done.filter((s) => s.k !== 'h');
        r[key === 'road' ? 'roadFinder' : 'gravelFinder'] = ways.length; r.hillFinder = ways.length < done.length;
        r.stripM = ways.reduce((a, s) => a + s.len, 0);
        const g = end ? gravelArea(start, end, t.distanceKm) : null;     // van A naar B: hoe ver opzij van de directe lijn
        r.farthest = Math.max(...r.coords.map((c) => g ? Math.abs(areaXY(g, c)[1]) : haversine(c, [start.lng, start.lat])));
        // Beste poging: goede lengte én veel strook
        const sc = done.reduce((a, s) => a + stripW(s, t) * s.len, 0) / target - 3 * Math.max(0, off - 0.05);
        if (!best || sc > bestS) { best = r; bestS = sc; }
        if (off <= 0.08 && done.length >= tour.strips.length * 0.85) break;
        budget *= Math.max(0.6, Math.min(1.5, target / r.distance));
      } catch { break; }
      tour = gravelTour(start, end, list, budget, k, others, t);
    }
    if (best) out.push(best);
    onDone(best);
  }));
  return out;
}
