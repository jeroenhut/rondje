/* Trainingsrondje · js/hoogte.js
   Hoogtes uit open hoogtetegels van Mapterhorn (https://mapterhorn.com). Voor Nederland zit daar het AHN in: de echte hoogte van
   het maaiveld, zonder bomen en gebouwen. Elke tegel is een plaatje van 512×512 punten, met de hoogte verstopt in de kleuren
   ('terrarium'). Eén tegel vervangt zo honderden losse vragen. Lukt het niet, dan valt de app terug op Open-Meteo.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */
const demMem = new Map();
async function demLoad(z, x, y) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch('https://tiles.mapterhorn.com/' + z + '/' + x + '/' + y + '.webp', { signal: ctrl.signal });
    if (!res.ok) throw new Error('Mapterhorn ' + res.status);
    // Kleuren niet laten 'verbeteren' door de browser: dan kloppen de hoogtes niet meer
    const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0);
    const px = cx.getImageData(0, 0, bmp.width, bmp.height).data, h = new Float32Array(bmp.width * bmp.height);
    for (let i = 0; i < h.length; i++) h[i] = px[i * 4] * 256 + px[i * 4 + 1] + px[i * 4 + 2] / 256 - 32768;
    return { w: bmp.width, h };
  } finally { clearTimeout(timer); }
}
function demTile(z, x, y) {
  const k = z + '/' + x + '/' + y;
  if (!demMem.has(k)) {
    if (demMem.size >= 60) demMem.delete(demMem.keys().next().value);       // geheugen van een telefoon is niet oneindig
    demMem.set(k, demLoad(z, x, y).catch((e) => { demMem.delete(k); throw e; }));
  }
  return demMem.get(k);
}
const demPos = (z, lng, lat) => {
  const n = 2 ** z, s = Math.sin(lat * Math.PI / 180);
  return [(lng + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
};
// Hoogtes voor een lijst punten [lng, lat]. Kiest zelf hoe fijn: zo fijn als kan met hooguit maxTiles tegels.
async function demHeights(pts, maxTiles = 16, zMax = 12) {
  let z = zMax, pos, keys;
  for (; z >= 8; z--) {
    pos = pts.map((p) => demPos(z, p[0], p[1])); keys = new Set(pos.map((p) => Math.floor(p[0]) + '/' + Math.floor(p[1])));
    if (keys.size <= maxTiles) break;
  }
  const tiles = new Map(await Promise.all([...keys].map(async (k) => { const [x, y] = k.split('/').map(Number); return [k, await demTile(z, x, y)]; })));
  return pos.map(([x, y]) => {
    const T = tiles.get(Math.floor(x) + '/' + Math.floor(y)), W = T.w;
    const px = Math.max(0, Math.min(W - 1.001, (x - Math.floor(x)) * W - 0.5)), py = Math.max(0, Math.min(W - 1.001, (y - Math.floor(y)) * W - 0.5));
    const i = Math.floor(px), j = Math.floor(py), u = px - i, v = py - j, H = T.h, o = j * W + i;
    const e = H[o] * (1 - u) * (1 - v) + H[o + 1] * u * (1 - v) + H[o + W] * (1 - u) * v + H[o + W + 1] * u * v;
    if (!(e > -500 && e < 9000)) throw new Error('Hoogtetegel onleesbaar');
    return e;
  });
}
// Punten { lat, lng } van een hoogte 'e' voorzien. Geeft terug of het uit de fijne tegels kwam.
async function elevations(pts) {
  try { (await demHeights(pts.map((p) => [p.lng, p.lat]), 12)).forEach((e, k) => { pts[k].e = e; }); return true; } catch {}
  const parts = []; for (let k = 0; k < pts.length; k += 100) parts.push(pts.slice(k, k + 100));
  const got = await Promise.all(parts.map(async (part) => {
    const res = await fetch('https://api.open-meteo.com/v1/elevation?latitude=' + part.map((p) => p.lat.toFixed(4)).join(',') + '&longitude=' + part.map((p) => p.lng.toFixed(4)).join(','));
    if (!res.ok) throw new Error('hoogtekaart');
    return (await res.json()).elevation;
  }));
  got.flat().forEach((e, k) => { pts[k].e = e; });
  return false;
}
// Betere hoogtes voor deze routes, binnen een paar seconden; lukt dat niet, dan blijven de hoogtes van de routeplanner staan.
async function betterElevation(routes, ms = 7000) {
  const late = new Promise((r) => setTimeout(() => r(null), ms));
  await Promise.all(routes.filter((r) => !r.dtm).map(async (r) => {
    const total = r.cum[r.cum.length - 1], n = Math.min(4000, Math.max(40, Math.round(total / 25)));
    const d = Array.from({ length: n + 1 }, (_, k) => total * k / n);
    const got = await Promise.race([demHeights(d.map((x) => pointAt(r, x))).catch(() => null), late]);
    if (got) { r.rawProfile = d.map((x, k) => [x, got[k]]); r.dtm = true; }
  }));
}
