/* Trainingsrondje · js/data.js
   Data rond de route: stoplichten (Overpass, optioneel), vooraf ophalen, weer (Open-Meteo / MET Norway), kleding en waarschuwingen.
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

/* ---------- 5a. Context: data die voor alle routes geldt ---------- */
// Eén keer ophalen per zoekactie: stoplichten in het gebied (Overpass) en het weer (Open-Meteo).
async function loadContext(cands, start) {
  const ctx = { signals: null, wind: null, weather: null, failed: [] };
  let s = 90, w = 180, n = -90, e = -180;
  for (const r of cands) for (const c of r.coords) { s = Math.min(s, c[1]); n = Math.max(n, c[1]); w = Math.min(w, c[0]); e = Math.max(e, c[0]); }
  const box = { s, w, n, e };
  const wk = start.lat.toFixed(2) + ',' + start.lng.toFixed(2) + '@' + Math.round(startMoment() / 3600000);
  // Stoplichten zijn optioneel en mogen het zoeken nooit ophouden: hooguit 6 seconden wachten, daarna gaan ze op de achtergrond door.
  const wantSig = prefs().signals;
  const sigBase = !wantSig ? Promise.resolve(null) : (boxCovers(pre.sigBox, box) && pre.sig ? pre.sig.then((v) => v || fetchSignals(box)) : fetchSignals(box));
  const sigP = Promise.race([sigBase, new Promise((r) => setTimeout(() => r('later'), 6000))]).then((v) => { if (v === 'later') { sigBase.then((x) => lateSignals(x, box)).catch(() => {}); throw new Error('later'); } return v; });
  const wxP = pre.wxKey === wk && pre.wx ? pre.wx.then((v) => v || fetchWeather(start, startMoment())) : fetchWeather(start, startMoment());
  await Promise.all([
    sigP.then((v) => { ctx.signals = v; }).catch(() => { if (wantSig) ctx.failed.push('stoplichten'); }),
    wxP.then((v) => { ctx.wind = v.wind; ctx.weather = v.weather; }).catch(() => ctx.failed.push('weer'))
  ]);
  return ctx;
}

// Stoplichten veranderen zelden: bewaar ze 60 dagen op dit apparaat, per gebied.
const SIG_CACHE = 'sigcache';
function sigFromCache(b) {
  const hit = (Store.get(SIG_CACHE, []) || []).find((e) => boxCovers(e.box, b) && Date.now() - e.t < 60 * 864e5);
  return hit ? hit.pts.filter((p) => p[1] >= b.s && p[1] <= b.n && p[0] >= b.w && p[0] <= b.e) : null;
}
function sigToCache(b, pts) {
  const c = (Store.get(SIG_CACHE, []) || []).filter((e) => !boxCovers(b, e.box));
  c.unshift({ box: b, t: Date.now(), pts: pts.map((p) => [+p[0].toFixed(5), +p[1].toFixed(5)]) });
  Store.set(SIG_CACHE, c.slice(0, 6));
}
async function fetchSignals(b) {
  const cached = sigFromCache(b);
  if (cached) return cached;
  const pad = 0.002;
  const bb = [b.s - pad, b.w - pad, b.n + pad, b.e + pad].map((x) => x.toFixed(5)).join(',');
  const q = '[out:json][timeout:25];(node["highway"="traffic_signals"](' + bb + ');node["crossing"="traffic_signals"](' + bb + '););out skel;';
  // Gratis Overpass-servers zijn soms vol of in storing: een paar rondes proberen, met pauzes ertussen.
  const servers = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  let lastErr = null;
  for (let round = 0; round < 4; round++) {
    for (const url of servers) {
      try {
        const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 25000);
        const res = await fetch(url + '?data=' + encodeURIComponent(q), { signal: ctrl.signal }); // GET: werkt op alle servers
        clearTimeout(timer);
        if (!res.ok) throw new Error('Overpass ' + res.status);
        const j = JSON.parse(await res.text());
        if (!j || !Array.isArray(j.elements)) throw new Error('Overpass gaf geen data');
        const pts = clusterPoints(j.elements.filter((x) => x.lat != null).map((x) => [x.lon, x.lat]), 40);
        sigToCache(b, pts);
        return pts;
      } catch (e) { lastErr = e; }
    }
    await new Promise((r) => setTimeout(r, 3000 * (round + 1)));
  }
  throw lastErr || new Error('Overpass niet bereikbaar');
}

/* ---------- 5a'. Alvast ophalen zodra er een startpunt is ---------- */
// Stoplichten in een vierkant rond de start dat groot genoeg is voor de gekozen afstand, en het weer.
const pre = { sig: null, sigBox: null, sigKey: '', wx: null, wxKey: '' };
function preBox(start, km) {
  const R = Math.max(1500, km * 1000 * 0.45) + 300;
  const dLat = R / 110540, dLng = R / (111320 * Math.cos(start.lat * Math.PI / 180));
  return { s: start.lat - dLat, n: start.lat + dLat, w: start.lng - dLng, e: start.lng + dLng };
}
const boxCovers = (a, b) => a && b && a.s <= b.s && a.n >= b.n && a.w <= b.w && a.e >= b.e;
let preTimer = null;
function prefetch(delay = 400) {
  clearTimeout(preTimer);
  preTimer = setTimeout(() => {
    if (!state.start) return;
    const box = preBox(state.start, state.training.distanceKm);
    const el = $('#prefetch');
    let busy = 0; const done = () => { if (--busy === 0) el.textContent = preText(); };
    if (prefs().signals && !boxCovers(pre.sigBox, box)) {
      // iets ruimer ophalen, zodat een iets langere afstand niet meteen opnieuw hoeft
      const big = preBox(state.start, state.training.distanceKm * 1.3);
      pre.sigBox = big; busy++;
      pre.sig = fetchSignals(big).then((v) => { pre.sigN = v.length; lateSignals(v, big); return v; }).catch(() => { pre.sigBox = null; pre.sigN = null; return null; });
      pre.sig.then(done);
    }
    const wk = state.start.lat.toFixed(2) + ',' + state.start.lng.toFixed(2) + '@' + Math.round(startMoment() / 3600000);
    if (pre.wxKey !== wk) {
      pre.wxKey = wk; busy++;
      pre.wx = fetchWeather(state.start, startMoment()).catch(() => { pre.wxKey = ''; return null; });
      pre.wx.then(done);
    }
    if (busy) el.textContent = prefs().signals ? 'Stoplichten en weer worden alvast opgehaald…' : 'Weer wordt alvast opgehaald…';
  }, delay);
}
// Stoplichten die pas na het zoeken binnenkomen, alsnog verwerken (zonder de volgorde te veranderen)
function lateSignals(v, box) {
  const c = state.ctx;
  if (!v || !c || c.signals || !state.routes.length) return;
  let s = 90, w = 180, n = -90, e = -180;
  for (const r of state.routes) for (const p of r.coords) { s = Math.min(s, p[1]); n = Math.max(n, p[1]); w = Math.min(w, p[0]); e = Math.max(e, p[0]); }
  if (!boxCovers(box, { s, w, n, e })) return;
  c.signals = v; c.failed = c.failed.filter((x) => x !== 'stoplichten');
  const names = ['signals', 'straightStretch'];
  state.routes.forEach((r) => { Enrichers.filter((f) => names.includes(f.name)).forEach((f) => f(r, state.training, c)); r.advice = advise(r, state.routes, state.training, c); r.plan = buildPlan(r, state.training, c); });
  renderResults();
  setStatus('Stoplichten zijn alsnog binnen en verwerkt.');
}
function preText() {
  const parts = [];
  if (prefs().signals) {
    if (pre.sigN != null) parts.push(pre.sigN + ' kruispunten met stoplichten in de buurt');
    else parts.push('stoplichten nog niet binnen');
  }
  parts.push(pre.wxKey ? 'weer geladen' : 'weer nu niet bereikbaar');
  return 'Klaar: ' + parts.join(', ') + '.';
}

// Stoplichten op één kruispunt (vaak 4–8 palen) tellen als één kruispunt.
function clusterPoints(pts, radiusM) {
  const cell = 0.001, grid = new Map(), out = [];
  const key = (x, y) => x + ',' + y;
  for (const p of pts) {
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell);
    let found = null;
    for (let dx = -1; dx <= 1 && !found; dx++) for (let dy = -1; dy <= 1 && !found; dy++) {
      for (const c of grid.get(key(cx + dx, cy + dy)) || []) if (haversine(c.p, p) < radiusM) { found = c; break; }
    }
    if (found) { found.n++; continue; }
    const c = { p, n: 1 };
    out.push(c);
    const k = key(cx, cy); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(c);
  }
  return out.map((c) => c.p);
}

/* ---------- 5c. Weer (Open-Meteo): wind voor de route, kleding en waarschuwingen ---------- */
// Vertrekmoment uit de geavanceerde opties (leeg = nu). Een tijd die al voorbij is, wordt morgen.
function startMoment() {
  const v = prefs().startTime;
  const now = Date.now();
  if (!v) return now;
  const [h, m] = v.split(':').map(Number), d = new Date();
  d.setHours(h, m, 0, 0);
  if (d.getTime() < now - 15 * 60000) d.setDate(d.getDate() + 1);
  return d.getTime();
}

async function fetchWeather(p, startMs) {
  const u = 'https://api.open-meteo.com/v1/forecast?latitude=' + p.lat.toFixed(3) + '&longitude=' + p.lng.toFixed(3) +
    '&current=temperature_2m,apparent_temperature,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,weather_code' +
    '&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,dew_point_2m,snowfall' +
    '&daily=sunrise,sunset&past_hours=6&forecast_hours=48&past_days=1&forecast_days=3&wind_speed_unit=kmh&timezone=auto&timeformat=unixtime';
  let j;
  if (src().weather === 'metno') { try { j = await fetchMetNo(p); } catch {} }
  if (!j) try {
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(u, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error('Open-Meteo ' + res.status);
    j = await res.json();
    if (!j.hourly) throw new Error('Open-Meteo leeg');
  } catch (e) {
    j = await fetchMetNo(p); // reserve: MET Norway, wereldwijd
  }
  const H = j.hourly, start = startMs / 1000;
  // Wind en temperatuur op het vertrekmoment (nu: actuele waarden)
  let w;
  if (Math.abs(start - Date.now() / 1000) < 1800) {
    const c = j.current;
    w = { speed: c.wind_speed_10m, from: c.wind_direction_10m, gust: c.wind_gusts_10m, temp: c.temperature_2m, feel: c.apparent_temperature };
  } else {
    let k = 0; for (let i = 0; i < H.time.length; i++) if (Math.abs(H.time[i] - start) < Math.abs(H.time[k] - start)) k = i;
    w = { speed: H.wind_speed_10m[k], from: H.wind_direction_10m[k], gust: H.wind_gusts_10m[k], temp: H.temperature_2m[k], feel: H.apparent_temperature[k] };
  }
  return { wind: w, weather: { hourly: H, daily: j.daily, offset: j.utc_offset_seconds || 0, start } };
}

// Reserve-weerbron: MET Norway (het Noorse weerinstituut), omgezet naar dezelfde vorm als Open-Meteo.
async function fetchMetNo(p) {
  const lat = p.lat.toFixed(3), lon = p.lng.toFixed(3);
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 10000);
  const res = await fetch('https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=' + lat + '&lon=' + lon, { signal: ctrl.signal });
  clearTimeout(timer);
  if (!res.ok) throw new Error('MET Norway ' + res.status);
  const ts = (await res.json()).properties.timeseries.slice(0, 48);
  const CODE = (sym) => {
    sym = (sym || '').replace(/_(day|night|polartwilight)$/, '');
    if (/thunder/.test(sym)) return 95; if (/fog/.test(sym)) return 45;
    if (/snow/.test(sym)) return /heavy/.test(sym) ? 75 : /light/.test(sym) ? 71 : 73;
    if (/sleet/.test(sym)) return 61;
    if (/rain/.test(sym)) return /heavy/.test(sym) ? 65 : /showers/.test(sym) ? 80 : /light/.test(sym) ? 61 : 63;
    return { clearsky: 0, fair: 1, partlycloudy: 2, cloudy: 3 }[sym] ?? 3;
  };
  // Gevoelstemperatuur: windchill bij kou, anders de gewone temperatuur
  const feel = (t, v) => t <= 10 && v > 4.8 ? 13.12 + 0.6215 * t - 11.37 * v ** 0.16 + 0.3965 * t * v ** 0.16 : t;
  const H = { time: [], temperature_2m: [], apparent_temperature: [], precipitation_probability: [], precipitation: [], weather_code: [], wind_speed_10m: [], wind_direction_10m: [], wind_gusts_10m: [], dew_point_2m: [], snowfall: [] };
  for (const x of ts) {
    const d = x.data.instant.details, n1 = (x.data.next_1_hours || x.data.next_6_hours || {}), nd = n1.details || {};
    const v = (d.wind_speed || 0) * 3.6, mm = nd.precipitation_amount ?? 0, code = CODE(n1.summary && n1.summary.symbol_code);
    H.time.push(Date.parse(x.time) / 1000); H.temperature_2m.push(d.air_temperature); H.apparent_temperature.push(feel(d.air_temperature, v));
    H.precipitation_probability.push(nd.probability_of_precipitation ?? (mm > 0.5 ? 70 : mm > 0.1 ? 50 : 10));
    H.precipitation.push(mm); H.weather_code.push(code); H.wind_speed_10m.push(v); H.wind_direction_10m.push(d.wind_from_direction);
    H.wind_gusts_10m.push((d.wind_speed_of_gust ?? d.wind_speed * 1.5) * 3.6); H.dew_point_2m.push(d.dew_point_temperature ?? d.air_temperature - 3);
    H.snowfall.push(code >= 71 && code <= 77 ? mm : 0);
  }
  // Zonsopkomst en -ondergang voor vandaag en morgen
  const daily = { sunrise: [], sunset: [] };
  for (let k = 0; k < 2; k++) {
    try {
      const d = new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
      const sj = await (await fetch('https://api.met.no/weatherapi/sunrise/3.0/sun?lat=' + lat + '&lon=' + lon + '&date=' + d)).json();
      daily.sunrise.push(Date.parse(sj.properties.sunrise.time) / 1000); daily.sunset.push(Date.parse(sj.properties.sunset.time) / 1000);
    } catch {}
  }
  const i0 = 0;
  return {
    hourly: H, daily: daily.sunrise.length ? daily : null, utc_offset_seconds: -new Date().getTimezoneOffset() * 60, source: 'MET Norway',
    current: { temperature_2m: H.temperature_2m[i0], apparent_temperature: H.apparent_temperature[i0], wind_speed_10m: H.wind_speed_10m[i0], wind_direction_10m: H.wind_direction_10m[i0], wind_gusts_10m: H.wind_gusts_10m[i0] }
  };
}

// Klok van de plek zelf (handig in het buitenland)
const localClock = (unix, offset) => new Date((unix + offset) * 1000).toISOString().slice(11, 16);

const CODE_TXT = { 0: 'helder', 1: 'vrijwel helder', 2: 'half bewolkt', 3: 'bewolkt', 45: 'mist', 48: 'mist met rijp', 51: 'lichte motregen', 53: 'motregen', 55: 'flinke motregen',
  56: 'ijzel', 57: 'ijzel', 61: 'lichte regen', 63: 'regen', 65: 'zware regen', 66: 'ijzel', 67: 'ijzel', 71: 'lichte sneeuw', 73: 'sneeuw', 75: 'zware sneeuw', 77: 'motsneeuw',
  80: 'buien', 81: 'buien', 82: 'zware buien', 85: 'sneeuwbuien', 86: 'zware sneeuwbuien', 95: 'onweer', 96: 'onweer met hagel', 99: 'onweer met hagel' };

// Duur van de training (seconden), grof
function estDuration(t, r) {
  const a = athlete(), km = r ? r.distance / 1000 : t.distanceKm;
  return t.sport === 'run' ? km * (a.thr || 300) * 1.2 : km / (t.sport === 'gravel' ? 21 : 26) * 3600;
}

function weatherAdvice(ctx, t, durSec) {
  const W = ctx.weather; if (!W) return null;
  const H = W.hourly, s = W.start, e = s + durSec;
  const idx = [], past = [];
  for (let i = 0; i < H.time.length; i++) {
    if (H.time[i] >= s - 3599 && H.time[i] <= e) idx.push(i);
    if (H.time[i] >= s - 6 * 3600 && H.time[i] < s) past.push(i);
  }
  if (!idx.length) return null;
  const v = (k) => idx.map((i) => H[k][i]).filter((x) => x != null);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const temps = v('temperature_2m'), feels = v('apparent_temperature'), probs = v('precipitation_probability'), prec = v('precipitation'),
        gusts = v('wind_gusts_10m'), dews = v('dew_point_2m'), snow = v('snowfall'), codes = new Set(v('weather_code'));
  const tMin = Math.min(...temps), tMax = Math.max(...temps), fMin = Math.min(...feels), fMax = Math.max(...feels);
  const pMax = probs.length ? Math.max(...probs) : 0, mm = sum(prec), gMax = Math.max(...gusts);
  const pastMm = sum(past.map((i) => H.precipitation[i] || 0));
  const run = t.sport === 'run', p = prefs();
  const warnings = [], clothes = [];
  const has = (...c) => c.some((x) => codes.has(x));

  // Waarschuwingen
  if (has(56, 57, 66, 67)) warnings.push({ lvl: 'red', txt: 'IJzel verwacht: wegen en paden worden spiegelglad. Overweeg om binnen te trainen.' });
  else if (tMin <= 1 && (pastMm > 0.1 || mm > 0 || Math.min(...dews) >= tMin - 1)) warnings.push({ lvl: 'red', txt: 'Kans op gladheid: temperatuur rond of onder nul' + (pastMm > 0.1 || mm > 0 ? ' en natte wegen' : ' en kans op rijp') + '. Pas op in bochten, op bruggen en fietspaden.' });
  if (has(71, 73, 75, 77, 85, 86) || sum(snow) > 0) warnings.push({ lvl: 'orange', txt: 'Sneeuw verwacht (' + sum(snow).toFixed(1).replace('.', ',') + ' cm). Kies verharde, gestrooide wegen.' });
  if (has(95, 96, 99)) warnings.push({ lvl: 'red', txt: 'Onweer verwacht tijdens je training. Blijf niet in het open veld; stel liever uit.' });
  if (pMax >= 60 || mm >= 1) {
    const first = idx.find((i) => (H.precipitation[i] || 0) > 0.1 || (H.precipitation_probability[i] || 0) >= 60);
    warnings.push({ lvl: 'orange', txt: 'Regen waarschijnlijk (' + pMax + '% kans, ±' + mm.toFixed(1).replace('.', ',') + ' mm)' + (first != null ? ', vanaf ongeveer ' + localClock(H.time[first], W.offset) : '') + '.' });
  } else if (pMax >= 30) warnings.push({ lvl: 'info', txt: 'Kleine kans op een bui (' + pMax + '%).' });
  if (has(45, 48)) warnings.push({ lvl: 'orange', txt: 'Mist: slecht zicht. Draag iets opvallends' + (run ? '' : ' en zet je verlichting aan') + '.' });
  if (fMax >= 27) warnings.push({ lvl: 'orange', txt: 'Warm (voelt als ' + Math.round(fMax) + ' °C): neem genoeg drinken mee en houd het tempo wat lager.' });
  if (gMax >= (run ? 65 : 50)) warnings.push({ lvl: 'orange', txt: 'Harde windstoten tot ' + Math.round(gMax) + ' km/u.' + (run ? '' : ' Let op bij open stukken en bij het passeren van bomen.') });
  // Donker
  const D = W.daily;
  if (D && D.sunset) {
    const sets = D.sunset, rises = D.sunrise;
    const dark = (x) => { for (let i = 0; i < sets.length; i++) if (x >= rises[i] && x <= sets[i]) return false; return true; };
    if (dark(s) || dark(e) || dark((s + e) / 2)) {
      const nextSet = sets.find((x) => x > s);
      warnings.push({ lvl: 'info', txt: (dark(s) ? 'Het is donker bij vertrek' : 'Het wordt donker tijdens je training' + (nextSet ? ' (zon onder om ' + localClock(nextSet, W.offset) + ')' : '')) + '. ' + (run ? 'Draag reflecterende kleding of een lampje.' : 'Neem voor- en achterlicht mee.') });
    }
  }

  // Kleding: gevoelstemperatuur, op de fiets kouder door je eigen snelheid, plus persoonlijke voorkeur
  const offset = { cold: -3, normal: 0, warm: 3 }[p.feel] || 0;
  const eff = fMin + offset - (run ? 0 : 4);
  if (run) {
    if (eff >= 18) clothes.push('Singlet of luchtig shirt', 'Korte broek', 'Pet en zonnebrand als de zon schijnt');
    else if (eff >= 12) clothes.push('Shirt met korte mouwen', 'Korte broek');
    else if (eff >= 7) clothes.push('Longsleeve', 'Korte broek of 3/4-tight');
    else if (eff >= 2) clothes.push('Longsleeve met dun jack', 'Lange tight', 'Dunne handschoenen');
    else if (eff >= -3) clothes.push('Thermoshirt met windjack', 'Lange tight', 'Handschoenen', 'Muts of buff');
    else clothes.push('Thermoshirt, middenlaag en windjack', 'Winter-tight', 'Warme handschoenen', 'Muts en buff over je mond');
  } else {
    if (eff >= 20) clothes.push('Zomertenue: shirt met korte mouwen en koersbroek', 'Zonnebril en zonnebrand');
    else if (eff >= 15) clothes.push('Korte mouwen en koersbroek', 'Armstukken in je achterzak');
    else if (eff >= 10) clothes.push('Shirt met lange mouwen of armstukken', 'Knie- of beenstukken', 'Windvest');
    else if (eff >= 5) clothes.push('Thermoshirt en windjack', 'Lange koersbroek', 'Lichte winterhandschoenen', 'Buff');
    else if (eff >= 0) clothes.push('Winterjack met thermo-ondershirt', 'Lange thermo-koersbroek', 'Winterhandschoenen', 'Overschoenen', 'Muts onder je helm');
    else clothes.push('Volledige winteruitrusting met extra laag', 'Dikke winterhandschoenen of lobsterhandschoenen', 'Overschoenen en muts', 'Overweeg binnen te trainen');
  }
  if (pMax >= 50 || mm >= 0.5) clothes.push(run ? 'Licht regenjack' : 'Regenjack en spatbord of overschoenen');
  else if ((ctx.wind && ctx.wind.speed >= 25) && eff < 15 && !clothes.some((c) => /jack|vest/i.test(c))) clothes.push('Windvest of windjack');
  if (tMax - tMin >= 6) clothes.push('Kleed je in laagjes: het wordt ' + (temps[temps.length - 1] > temps[0] ? 'warmer' : 'kouder') + ' tijdens je training');

  const codeNow = H.weather_code[idx[0]];
  return {
    when: localClock(s, W.offset), temp: temps[0], feel: feels[0], tMin, tMax, pMax, mm, sky: CODE_TXT[codeNow] || '',
    warnings, clothes, eff
  };
}
