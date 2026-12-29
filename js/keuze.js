/* Trainingsrondje · js/keuze.js
   Keuze en advies: scores per training, de beste drie kiezen, voor- en nadelen, en het trainingsplan (tempo/vermogen, intervallen).
   Licentie: GPL-3.0-or-later. Alle bestanden delen één globale scope en worden in vaste volgorde geladen (zie index.html). */

/* ---------- 6. Scorers ---------- */
// Elke scorer geeft 0..1 en een gewicht dat van de training afhangt.
const rel = (all, f, r) => { const v = all.map(f), lo = Math.min(...v), hi = Math.max(...v); return hi > lo ? (f(r) - lo) / (hi - lo) : 0.5; };
// Groen en lawaai op één schaal (0–10). BRouter meet het per weg; van andere planners schatten we het uit het soort weg.
const greenOf = (x) => x.src === 'brouter' && x.green != null ? x.green : Math.min(10, x.offroad * 7 + x.cycleway * 3);
const noiseOf = (x) => x.src === 'brouter' && x.noise != null ? x.noise : Math.min(10, x.bigRoad * 15 + x.mainRoad * 4);
const Scorers = [
  { name: 'afstand', weight: () => 5, score: (r, t) => Math.max(0, 1 - Math.abs(r.distance / (t.distanceKm * 1000) - 1) * 4) },
  { name: 'hoogte', weight: (t) => t.hills === 'any' ? (t.type === 'hills' ? 2 : 0) : t.hills === 'hilly' ? 5 : 2, score: (r, t, all) => {
      const n = rel(all, (x) => x.ascent / (x.distance / 1000), r);
      return t.hills === 'hilly' ? n : 1 - n; } },
  { name: 'ondergrond', weight: (t) => effSurface(t) === 'any' ? 0.5 : (t.sport === 'road' ? 3 : t.sport === 'gravel' ? 9 : 2), score: (r, t) => {
      const e = effSurface(t);
      // gravelfiets: echt gravel telt vol, zand en gras een beetje, asfalt niet (tot ±70% van de route)
      if (t.sport === 'gravel') return Math.min(1, (GRAVEL_W.g * r.gravelM + GRAVEL_W.s * r.softM) / (r.distance || 1) / 0.7);
      return e === 'unpaved' ? r.surface.unpaved : e === 'paved' ? r.surface.paved : 0.5;
    } },
  { name: 'herhaling', weight: (t) => prefs().avoidRepeat ? 3 : (t.type === 'long' ? 1.5 : 0.5), score: (r) => 1 - Math.min(1, r.repeatShare * 2) },
  { name: 'stoplichten', weight: (t) => ({ interval: 3, easy: 1, long: 0.8, hills: 1 }[t.type]) * (t.sport === 'run' ? 1 : 1.3),
    score: (r, t, all) => r.signals ? 1 - rel(all, (x) => (x.signals ? x.signals.length : 0) / (x.distance / 1000), r) : 0.5 },
  { name: 'recht stuk', weight: (t) => t.type === 'interval' ? 2.5 : 0, score: (r, t, all) => rel(all, (x) => x.stretch.len, r) },
  { name: 'doorrijden', weight: (t) => t.sport === 'road' ? (charOf(t) === 'fast' ? 3.5 : 2.5) : 0, score: (r, t, all) => rel(all, (x) => x.flow || 0, r) },
  { name: 'intervalpast', weight: (t) => t.type === 'interval' ? 4 : 0, score: (r, t) => repsThatFit(r, t) },
  { name: 'variatie', weight: (t) => 2, score: (r) => r.known == null ? 0.5 : 1 - r.known },
  { name: 'klim', weight: (t) => t.type === 'hills' ? 2.5 : 0, score: (r, t, all) => rel(all, (x) => x.climb ? x.climb.gain : 0, r) },
  { name: 'afslagen', weight: (t) => ({ fast: 3, scenic: 0.8, quiet: 1.2 }[charOf(t)]) * (t.sport === 'gravel' ? 0.3 : 1) + (t.sport === 'road' ? 0.5 : 0),
    score: (r, t, all) => 1 - rel(all, (x) => x.turnsPerKm, r) },
  { name: 'woonwijk', weight: (t) => (t.sport === 'run' ? 1 : 2.5) * (charOf(t) === 'fast' ? 1.4 : 1),
    score: (r) => 1 - Math.min(1, r.street * 2) },
  { name: 'doorgaand', weight: (t) => t.sport !== 'run' && charOf(t) === 'fast' ? 1.5 : 0,
    score: (r) => Math.min(1, (r.mainRoad + r.cycleway) / 0.8) },
  { name: 'groen', weight: (t) => charOf(t) === 'scenic' ? 3 : t.sport === 'run' && charOf(t) !== 'fast' ? 1.5 : 0.3,
    score: (r, t, all) => rel(all, greenOf, r) },
  { name: 'rust', weight: (t) => charOf(t) === 'quiet' ? 3 : 0.3,
    score: (r, t, all) => 1 - rel(all, noiseOf, r) },
  { name: 'wind', weight: (t) => prefs().windStart === 'any' ? 0 : (t.sport === 'run' ? 0.7 : (t.type === 'long' ? 1.5 : 1)),
    score: (r, t, all) => {
      if (!r.wind) return 0.5;
      const sign = prefs().windStart === 'tail' ? -1 : 1; // 'head' = eerst tegenwind, 'tail' = eerst wind mee
      return rel(all, (x) => x.wind ? sign * (x.wind.first - x.wind.second) : 0, r);
    } }
];

function scoreAndPick(routes, t) {
  for (const r of routes) {
    let s = 0, w = 0;
    for (const sc of Scorers) { const wt = sc.weight(t); if (!wt) continue; s += wt * sc.score(r, t, routes); w += wt; }
    r.score = w ? s / w : 0;
  }
  routes.sort((a, b) => b.score - a.score);
  // Kies 3 die genoeg van elkaar verschillen
  const picked = [];
  const take = (list, max) => { for (const r of list) { if (picked.length >= 3) return; if (!picked.includes(r) && picked.every((p) => overlap(p, r) < max)) picked.push(r); } };
  if (t.sport === 'gravel') {
    // Op de gravelfiets hoort er geen asfaltroute tussen omdat die toevallig 'anders' is: eerst alles met minstens
    // de helft van het gravelaandeel van de beste route, en liever twee routes die wat op elkaar lijken dan asfalt.
    const v = (r) => (GRAVEL_W.g * (r.gravelM || 0) + GRAVEL_W.s * (r.softM || 0)) / (r.distance || 1), top = Math.max(...routes.map(v));
    const good = routes.filter((r) => v(r) >= 0.5 * top);
    take(good, 0.7); take(good, 0.92);
  }
  if (t.sport === 'road') {
    // Racefiets: rondjes met een onverhard stuk alleen als er te weinig andere zijn
    const good = routes.filter((r) => (r.gravelM || 0) + (r.softM || 0) <= Math.max(300, 0.01 * r.distance));
    take(good, 0.7); take(good, 0.92);
  }
  take(routes, 0.7);
  for (const r of routes) { if (picked.length >= 3) break; if (!picked.includes(r)) picked.push(r); }
  return picked;
}
function overlap(a, b) {
  const cell = (c) => (c[0] * 2000 | 0) + ',' + (c[1] * 2000 | 0);
  const A = new Set(a.coords.map(cell)); let hit = 0;
  const B = new Set(b.coords.map(cell)); for (const k of B) if (A.has(k)) hit++;
  return hit / Math.max(1, Math.min(A.size, B.size));
}

/* ---------- 7. Advisors ---------- */
const fmtKm = (m) => m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' km' : Math.round(m / 10) * 10 + ' m';
function advise(r, all, t, ctx) {
  const pros = [], cons = [];
  const avg = (f) => all.reduce((s, x) => s + f(x), 0) / all.length;
  const perKm = r.ascent / (r.distance / 1000);
  const avgPerKm = avg((x) => x.ascent / (x.distance / 1000));

  // Stoplichten
  if (r.signals) {
    const n = r.signals.length, minN = Math.min(...all.map((x) => x.signals.length));
    if (n === 0) pros.push('Geen stoplichten');
    else if (n === minN && all.some((x) => x.signals.length > n)) pros.push('Minste stoplichten (' + n + ')');
    else if (n >= 3 || (t.type === 'interval' && n > 0)) cons.push(n + (n === 1 ? ' kruispunt' : ' kruispunten') + ' met stoplichten');
  }
  // Rechte stukken (vooral voor intervallen)
  if (r.stretch && r.stretch.len >= 300) {
    const line = 'Langste stuk zonder ' + (r.signals ? 'stoplicht of ' : '') + 'scherpe bocht: ' + fmtKm(r.stretch.len) + ' (na ' + fmtKm(r.stretch.from) + ')';
    if (t.type === 'interval') (r.stretch.len >= 800 ? pros : cons).push(line);
    else if (r.stretch.len >= 2000) pros.push('Lange ononderbroken stukken (' + fmtKm(r.stretch.len) + ')');
  }
  if (r.roadFinder) pros.push('Gepland langs ' + r.roadFinder + ' rustige of doorgaande wegen (' + Math.round(r.stripM / 1000) + ' km)');
  if (t.sport === 'road' && r.flow >= 0.5) pros.push(Math.round(r.flow * 100) + '% op stukken van minstens 1,5 km zonder scherpe bocht');
  if (r.gravelFinder) pros.push('Gepland langs ' + r.gravelFinder + ' gravel- en zandstroken' + (r.farthest ? ', tot ' + Math.round(r.farthest / 1000) + (r.end ? ' km naast de directe lijn' : ' km van de start') : ''));
  if (r.hillFinder && perKm >= 3) pros.push('Gepland langs de heuvels in de buurt');
  // Klim
  if (r.climb && (t.type === 'hills' || t.hills === 'hilly') && r.climb.gain >= 8 && r.climb.grade >= 1.5)
    pros.push('Klim van ' + fmtKm(r.climb.len) + ', +' + Math.round(r.climb.gain) + ' m (' + r.climb.grade.toFixed(1).replace('.', ',') + '%) na ' + fmtKm(r.climb.from));
  // Karakter
  const minTurns = Math.min(...all.map((x) => x.turnsPerKm));
  if (r.turnsPerKm === minTurns && all.some((x) => x.turnsPerKm > r.turnsPerKm + 0.3)) pros.push('Minste afslagen (' + r.turnsPerKm.toFixed(1).replace('.', ',') + ' per km)');
  else if (r.turnsPerKm >= 3 && charOf(t) === 'fast') cons.push('Veel afslagen (' + r.turnsPerKm.toFixed(1).replace('.', ',') + ' per km)');
  if (r.street > 0.35) cons.push(Math.round(r.street * 100) + '% door woonstraten');
  else if (r.street < 0.1 && t.sport !== 'run') pros.push('Nauwelijks door woonwijken');
  if (t.sport !== 'run' && r.cycleway > 0.4) pros.push(Math.round(r.cycleway * 100) + '% over fietspaden');
  if (r.src === 'brouter' && r.green != null && r.green >= 5) pros.push(r.green >= 6.5 ? 'Veel groen of water onderweg' : 'Groene route');
  if (r.src === 'brouter' && r.noise != null && r.noise <= 0.8) pros.push('Rustig: weinig verkeerslawaai');
  if (planDark && t.sport === 'run' && r.offroad > 0.35) cons.push('Donker: veel paden zonder straatverlichting');
  if (r.intervalFinder && repsThatFit(r, t) >= 1) pros.push('Rondje gelegd om een goed stuk voor je intervallen');
  if (r.known != null) { if (r.known >= 0.6) cons.push('Vooral wegen van een eerder rondje'); else if (r.known <= 0.15) pros.push('Bijna allemaal andere wegen dan je vorige rondjes'); }
  // Hoogtemeters
  if (perKm <= avgPerKm * 0.8 || r.ascent < 15) (t.hills === 'hilly' ? cons : pros).push('Vlakste van de drie');
  else if (perKm >= avgPerKm * 1.2) (t.hills === 'flat' ? cons : pros).push('Meeste hoogtemeters (' + Math.round(r.ascent) + ' m)');
  // Wind (fiets)
  const wp = prefs().windStart;
  if (r.wind && ctx.wind && ctx.wind.speed >= 10 && (t.sport !== 'run' || wp !== 'any')) {
    const d = r.wind.first - r.wind.second;
    if (d > 3) (wp === 'tail' ? cons : pros).push('Eerst tegenwind, ' + (r.end ? 'daarna' : 'terug') + ' met de wind mee');
    else if (d < -3) (wp === 'head' ? cons : pros).push('Eerst wind mee, ' + (r.end ? 'daarna' : 'terug') + ' tegenwind');
    else pros.push(r.end ? 'Wind in beide helften ongeveer gelijk' : 'Wind vooral van opzij, heen en terug ongeveer gelijk');
  }
  // Ondergrond
  if (r.surface.unknown < 0.6 && r.surface.paved > 0.9) (t.sport === 'gravel' ? cons : pros).push('Vrijwel alles verhard');
  if (r.surface.unknown < 0.6 && r.surface.unpaved > 0.3) (effSurface(t) === 'paved' ? cons : pros).push(Math.round(r.surface.unpaved * 100) + '% onverhard');
  if (t.sport === 'road' && r.surface.unknown < 0.6 && r.surface.unpaved > 0.05 && r.surface.unpaved <= 0.3) cons.push('Check de onverharde stukjes voor je racefiets');
  // Vorm
  if (r.repeatShare > 0.25) (t.type === 'interval' ? pros : cons).push('Deels heen en terug over hetzelfde stuk');
  const dev = r.distance / (t.distanceKm * 1000) - 1;
  if (Math.abs(dev) > 0.1) cons.push('Wijkt ' + Math.round(Math.abs(dev) * 100) + '% af van je afstand');
  return { pros: [...new Set(pros)].slice(0, 5), cons: [...new Set(cons)].slice(0, 3) };
}

/* ---------- 7b. Planner (fase 3): wat doe je waar, en hoe hard ---------- */
const paceToSec = (s) => { const m = String(s || '').trim().match(/^(\d{1,2})[:.](\d{1,2})$/); return m ? +m[1] * 60 + +m[2] : null; };
const secToPace = (x) => { x = Math.round(x); return Math.floor(x / 60) + ':' + String(x % 60).padStart(2, '0'); };
const fmtTime = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? h + 'u' + String(m).padStart(2, '0') : (x && m < 10 ? m + ':' + String(x).padStart(2, '0') : m + ' min'); };
function athlete() {
  return { thr: paceToSec(Store.get('thrPace', '')), ftp: parseFloat(Store.get('ftp', '')) || null, kg: parseFloat(Store.get('kg', '')) || 75 };
}
const DEFAULT_IV = {
  run: { reps: 5, value: 3, unit: 'min', rest: 2, warm: 12, cool: 10, target: '', recovery: '' },
  road: { reps: 4, value: 8, unit: 'min', rest: 4, warm: 15, cool: 10, target: '', recovery: '' },
  gravel: { reps: 4, value: 6, unit: 'min', rest: 4, warm: 15, cool: 10, target: '', recovery: '' }
};

// Zones: hardlopen als factor op drempeltempo (hoger = langzamer), fietsen als deel van FTP.
function zone(type, repSec) {
  if (type === 'easy') return { run: [1.25, 1.35], bike: [0.56, 0.70], name: 'rustig (zone 2)' };
  if (type === 'long') return { run: [1.17, 1.27], bike: [0.65, 0.78], name: 'duurtempo' };
  if (type === 'hills') return { run: [0.97, 1.02], bike: [0.95, 1.05], name: 'rond drempel, op gevoel' };
  if (repSec >= 480) return { run: [0.99, 1.03], bike: [0.95, 1.02], name: 'drempel' };
  if (repSec >= 180) return { run: [0.94, 0.97], bike: [1.06, 1.18], name: 'VO2max' };
  return { run: [0.88, 0.93], bike: [1.20, 1.50], name: 'kort en snel' };
}

// Fietssnelheid bij een vermogen, helling (%) en tegenwind (km/u, negatief = mee).
function bikeSpeed(P, grade, hw, sport, kg) {
  const m = kg + (sport === 'gravel' ? 10 : 8), g = 9.81, crr = sport === 'gravel' ? 0.007 : 0.004, cda = sport === 'gravel' ? 0.38 : 0.32, rho = 1.2, eta = 0.97;
  const th = Math.atan(grade / 100), w = hw / 3.6;
  const f = (v) => (crr * m * g * Math.cos(th) + m * g * Math.sin(th)) * v + 0.5 * rho * cda * Math.abs(v + w) * (v + w) * v - P * eta;
  let lo = 0.3, hi = 30;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) hi = mid; else lo = mid; }
  return lo * 3.6;
}
// Hardlooptempo bij gelijke inspanning: bergop langzamer, tegenwind langzamer (grove vuistregels).
function runPace(base, grade, hw) {
  const gf = grade > 0 ? 1 + 0.033 * grade : 1 + 0.018 * grade;
  const wf = hw > 0 ? 1 + 0.00025 * hw * hw : 1 - 0.000125 * hw * hw;
  return base * gf * wf;
}

// Helling en tegenwind voor een stuk van de route.
function segInfo(r, from, to, wind) {
  const at = (d) => { let k = r.profile.findIndex((p) => p[0] >= d); if (k < 1) k = k === 0 ? 1 : r.profile.length - 1; const a = r.profile[k - 1], b = r.profile[k] || a; const u = b[0] > a[0] ? (d - a[0]) / (b[0] - a[0]) : 0; return a[1] + (b[1] - a[1]) * u; };
  const grade = to > from ? (at(to) - at(from)) / (to - from) * 100 : 0;
  let hw = 0, L = 0;
  if (wind) for (let i = 1; i < r.coords.length; i++) {
    if (r.cum[i] < from || r.cum[i - 1] > to) continue;
    const d = r.cum[i] - r.cum[i - 1];
    hw += wind.speed * Math.cos((bearing(r.coords[i - 1], r.coords[i]) - wind.from) * Math.PI / 180) * d; L += d;
  }
  return { grade, hw: L ? hw / L : 0 };
}
const windWord = (hw) => hw > 4 ? 'tegenwind' : hw < -4 ? 'wind mee' : 'zijwind';

// Wat heeft het intervalschema nodig, in meters? rep = één herhaling, block = alle herhalingen met herstel, warm = inlopen
function intervalNeeds(t) {
  const a = athlete(), run = t.sport === 'run', thr = a.thr || 300, ftp = a.ftp || 200, iv = Object.assign({}, DEFAULT_IV[t.sport]);
  for (const [k, v] of Object.entries(t.intervals || {})) if (v != null && v !== '') iv[k] = v;
  const fast = run ? (paceToSec(iv.target) || thr * 0.97) / 1000 : 3.6 / bikeSpeed(parseFloat(iv.target) || ftp, 0, 0, t.sport, a.kg);       // seconden per meter
  const slow = run ? (paceToSec(iv.recovery) || thr * 1.3) / 1000 : 3.6 / bikeSpeed(parseFloat(iv.recovery) || ftp * 0.55, 0, 0, t.sport, a.kg);
  const rep = iv.unit === 'km' ? iv.value * 1000 : iv.unit === 'm' ? +iv.value : iv.value * (iv.unit === 'sec' ? 1 : 60) / fast, rest = (iv.rest || 0) * 60 / slow;
  return { rep, rest, reps: iv.reps, block: iv.reps * rep + Math.max(0, iv.reps - 1) * rest, warm: (iv.warm || 0) * 60 / slow };
}
// Welk deel van de herhalingen past na het inlopen op stukken zonder scherpe bocht (0..1)?
function repsThatFit(r, t) {
  const n = intervalNeeds(t); let cur = Math.min(n.warm, r.distance * 0.4), k = 0;
  for (; k < n.reps; k++) {
    const s = (r.segments || []).find((x) => x.to - Math.max(x.from, cur) >= n.rep); if (!s) break;
    cur = Math.max(s.from, cur) + n.rep + n.rest; if (cur - n.rest > r.distance - 300) break;
  }
  return k / (n.reps || 1);
}
function buildPlan(r, t, ctx) {
  const a = athlete(), run = t.sport === 'run', wind = ctx && ctx.wind;
  const total = r.cum[r.cum.length - 1];
  const thr = a.thr || 300, ftp = a.ftp || 200;
  const notes = [];
  if (run && !a.thr) notes.push('Vul je drempeltempo in bij Instellingen voor tempo’s op maat; nu gerekend met 5:00/km.');
  if (!run && !a.ftp) notes.push('Vul je FTP in bij Instellingen voor wattages; nu gerekend met 200 W.');

  // Doel op een stuk route: hardlopen tempo, fietsen vermogen + verwachte snelheid
  const target = (z, info) => {
    if (run) {
      const lo = runPace(thr * z.run[0], info.grade, info.hw), hi = runPace(thr * z.run[1], info.grade, info.hw);
      return { text: secToPace(lo) + '–' + secToPace(hi) + '/km', secPerM: (lo + hi) / 2000 };
    }
    const P = ftp * (z.bike[0] + z.bike[1]) / 2;
    const v = bikeSpeed(P, info.grade, info.hw, t.sport, a.kg);
    return { text: Math.round(ftp * z.bike[0]) + '–' + Math.round(ftp * z.bike[1]) + ' W (±' + Math.round(v) + ' km/u)', secPerM: 3.6 / v };
  };
  const easyZ = zone('easy');
  const easySpeed = run ? thr * 1.3 / 1000 : 3.6 / bikeSpeed(ftp * 0.6, 0, 0, t.sport, a.kg); // seconden per meter

  /* Rustig / duur: één doel, per helft van de route (wind) */
  if (t.type === 'easy' || t.type === 'long') {
    const z = zone(t.type), half = total / 2;
    const i1 = segInfo(r, 0, half, wind), i2 = segInfo(r, half, total, wind);
    const t1 = target(z, i1), t2 = target(z, i2);
    const time = half * t1.secPerM + half * t2.secPerM;
    const steps = [
      { label: 'Eerste helft', detail: t1.text + (wind ? ' · ' + windWord(i1.hw) : '') },
      { label: 'Tweede helft', detail: t2.text + (wind ? ' · ' + windWord(i2.hw) : '') }
    ];
    if (!run && wind && i1.hw - i2.hw > 4) notes.push('Houd je vermogen gelijk: tegen de wind in ga je langzamer, dat is de bedoeling.');
    return { title: z.name[0].toUpperCase() + z.name.slice(1), summary: 'Geschatte tijd ' + fmtTime(time), steps, notes, marks: [] };
  }

  /* Klimmen: herhalingen op de grootste klim */
  if (t.type === 'hills') {
    const c = r.climb;
    if (!c || c.gain < 8 || c.grade < 1.5) return { title: 'Heuvelherhalingen', summary: 'Geen bruikbare klim op dit rondje.', steps: [], notes: ['Kies een ander rondje of zet Hoogtemeters op "Zoveel mogelijk".'], marks: [] };
    const reps = (t.intervals && t.intervals.reps) || (c.len < 400 ? 8 : c.len < 1000 ? 5 : c.len < 3000 ? 3 : 1);
    const z = zone('hills'), info = segInfo(r, c.from, c.to, wind), tg = target(z, info);
    const upTime = c.len * tg.secPerM;
    const steps = [
      { label: 'Heen', detail: fmtKm(c.from) + ' rustig naar de voet van de klim' },
      { label: reps + '× omhoog', detail: fmtKm(c.len) + ', +' + Math.round(c.gain) + ' m (' + c.grade.toFixed(1).replace('.', ',') + '%), ' + tg.text + ', ±' + fmtTime(upTime) + ' per keer' },
      { label: 'Tussendoor', detail: 'Rustig terug naar beneden, dat is je herstel' },
      { label: 'Daarna', detail: 'Rondje rustig afmaken (' + fmtKm(total - c.to) + ')' }
    ];
    if (run) notes.push('Bergop loop je op inspanning, niet op tempo: het tempo hierboven is al gecorrigeerd voor de helling.');
    return { title: reps + ' heuvelherhalingen', summary: 'Op de gele klim, na ' + fmtKm(c.from), steps, notes, marks: [{ from: c.from, to: c.to, label: 'Klim' }] };
  }

  /* Interval */
  const iv = Object.assign({}, DEFAULT_IV[t.sport]);
  for (const [k, v] of Object.entries(t.intervals || {})) if (v != null && v !== '') iv[k] = v;
  if (!t.intervals) notes.push('Geen schema opgegeven; voorbeeld: ' + iv.reps + '× ' + iv.value + ' ' + iv.unit + '. Pas het aan onder Training.');
  const restSec = (iv.rest || 0) * 60;

  // Eigen doel (tempo of vermogen) gaat voor de automatische zone; wind en helling worden erop toegepast.
  const ownPace = run ? paceToSec(iv.target) : null, ownWatt = !run ? parseFloat(iv.target) || null : null;
  const custom = (info) => {
    if (ownPace) { const adj = runPace(ownPace, info.grade, info.hw); return { text: secToPace(adj) + '/km' + (Math.abs(adj - ownPace) >= 3 ? ' (vlak, windstil ' + secToPace(ownPace) + ')' : ''), secPerM: adj / 1000 }; }
    if (ownWatt) { const v = bikeSpeed(ownWatt, info.grade, info.hw, t.sport, a.kg); return { text: Math.round(ownWatt) + ' W (±' + Math.round(v) + ' km/u)', secPerM: 3.6 / v }; }
    return null;
  };
  // Herstel- en inloopsnelheid (seconden per meter)
  const recPace = run ? paceToSec(iv.recovery) : null, recWatt = !run ? parseFloat(iv.recovery) || null : null;
  const recSpeed = run ? (recPace || thr * 1.3) / 1000 : 3.6 / bikeSpeed(recWatt || ftp * 0.55, 0, 0, t.sport, a.kg);
  const recText = run ? secToPace(recPace || thr * 1.3) + '/km' : Math.round(recWatt || ftp * 0.55) + ' W';
  const easyText = run ? secToPace(thr * easyZ.run[0]) + '–' + secToPace(thr * easyZ.run[1]) + '/km' : Math.round(ftp * 0.56) + '–' + Math.round(ftp * 0.70) + ' W';

  // Lengte van één herhaling
  let repDist, repSec;
  const flat = { grade: 0, hw: 0 };
  if (iv.unit === 'km' || iv.unit === 'm') {
    repDist = iv.value * (iv.unit === 'km' ? 1000 : 1);
    const z0 = zone('interval', repDist * (run ? (ownPace || thr * 0.95) / 1000 : 0.09));
    repSec = repDist * (custom(flat) || target(z0, flat)).secPerM;
  } else {
    repSec = iv.value * (iv.unit === 'sec' ? 1 : 60);
    repDist = repSec / (custom(flat) || target(zone('interval', repSec), flat)).secPerM;
  }
  const z = zone('interval', repSec);
  const repTarget = (info) => custom(info) || target(z, info);
  const restDist = restSec / recSpeed;
  const warmDist = (iv.warm || 0) * 60 / easySpeed, coolDist = (iv.cool || 0) * 60 / easySpeed;
  const needed = warmDist + iv.reps * repDist + Math.max(0, iv.reps - 1) * restDist + coolDist;
  if (needed > total * 1.05) notes.push('Je schema heeft ±' + (needed / 1000).toFixed(1).replace('.', ',') + ' km nodig; dit rondje is ' + (total / 1000).toFixed(1).replace('.', ',') + ' km. Zet de afstand op ' + Math.ceil(needed / 1000) + ' km voor alles inclusief cooling-down.');

  // Poging 1: herhalingen achter elkaar op de route, elk op een stuk zonder stoplicht of scherpe bocht.
  const place = (segs, endLimit) => {
    const out = []; let cur = Math.min(warmDist, total * 0.4);
    for (let k = 0; k < iv.reps; k++) {
      const s = segs.find((x) => x.to - Math.max(x.from, cur) >= repDist);
      if (!s) return null;
      const from = Math.max(s.from, cur), to = from + repDist;
      if (to > endLimit) return null;
      out.push({ from, to }); cur = to + restDist;
    }
    return out;
  };
  const sigSegs = (() => { const cuts = [0, ...(r.signals || []).map((s) => s.d), total]; const o = []; for (let i = 1; i < cuts.length; i++) o.push({ from: cuts[i - 1], to: cuts[i] }); return o; })();
  const endLimit = total - Math.max(300, Math.min(coolDist, total * 0.3));
  let mode = 'route', reps = place(r.segments || [], endLimit);
  if (!reps) { reps = place(sigSegs, endLimit); if (reps) notes.push('Sommige herhalingen gaan door een bocht; er zit geen stoplicht in.'); }

  const steps = [], marks = [];
  const warmLine = (d) => fmtKm(d) + (iv.warm ? ' (±' + fmtTime(d * easySpeed) + ')' : '') + ' op ' + easyText;
  if (reps) {
    steps.push({ label: 'Warming-up', detail: warmLine(reps[0].from) });
    reps.forEach((p, k) => {
      const info = segInfo(r, p.from, p.to, wind), tg = repTarget(info);
      steps.push({ label: (k + 1) + '. km ' + (p.from / 1000).toFixed(1).replace('.', ','), detail: tg.text + (wind ? ' · ' + windWord(info.hw) : '') + (Math.abs(info.grade) >= 1 ? ' · ' + (info.grade > 0 ? '+' : '') + info.grade.toFixed(1).replace('.', ',') + '%' : '') });
      marks.push({ from: p.from, to: p.to, label: 'Interval ' + (k + 1) });
    });
    if (iv.reps > 1) steps.push({ label: 'Herstel', detail: fmtTime(restSec) + ' op ' + recText + ' (±' + fmtKm(restDist) + ')' });
    const rest = total - reps[reps.length - 1].to;
    steps.push({ label: 'Cooling-down', detail: fmtKm(rest) + ' (±' + fmtTime(rest * easySpeed) + ') op ' + easyText + (iv.cool && rest < coolDist * 0.8 ? ' · korter dan je ' + iv.cool + ' min' : '') });
  } else {
    // Poging 2: alles op het langste rechte stuk, heen en terug.
    mode = 'strook';
    const s = r.stretch, info = segInfo(r, s.from, s.to, wind);
    const there = repTarget(info), back = repTarget({ grade: -info.grade, hw: -info.hw });
    const fits = s.len >= repDist * 0.9;
    steps.push({ label: 'Warming-up', detail: warmLine(s.from) + ', naar het gele stuk' + (iv.warm && s.from < warmDist * 0.8 ? '; loop eerst nog wat extra in' : '') });
    steps.push({ label: iv.reps + '× heen en weer', detail: (fits ? 'Elke herhaling ' + fmtKm(repDist) + '. ' : 'Herhaling past niet helemaal (' + fmtKm(repDist) + ' nodig, ' + fmtKm(s.len) + ' beschikbaar); keer kort om. ') + 'Even herhalingen terug.' });
    steps.push({ label: 'Heen', detail: there.text + (wind ? ' · ' + windWord(info.hw) : '') });
    steps.push({ label: 'Terug', detail: back.text + (wind ? ' · ' + windWord(-info.hw) : '') });
    if (iv.reps > 1) steps.push({ label: 'Herstel', detail: fmtTime(restSec) + ' op ' + recText + ', keer om' });
    steps.push({ label: 'Cooling-down', detail: 'Rondje afmaken: ' + fmtKm(total - s.to) + ' op ' + easyText });
    marks.push({ from: s.from, to: s.to, label: 'Intervalstrook' });
  }
  if (wind && wind.speed >= 12) notes.push(run ? 'Loop op gevoel: tegen de wind in is een tragere tijd prima.' : 'Stuur op wattage, niet op snelheid: de km/u verschilt per richting.');
  const label = iv.reps + '× ' + iv.value + ' ' + iv.unit + (ownPace || ownWatt ? ' op eigen doel' : ' ' + z.name);
  const time = needed > 0 ? Math.max(total, needed) : total;
  return { title: label, summary: (mode === 'route' ? 'Elke herhaling op een ' + (r.signals ? 'stuk zonder stoplicht' : 'recht stuk zonder scherpe bocht') : 'Alles op het gele stuk, heen en terug'), steps, notes, marks };
}


/* ---------- 7c. Tijd met wind en hellingen ---------- */
// Per stuk van 250 m: hoe hard ga je bij gelijke inspanning, met en zonder wind? Fietsen: vermogensmodel;
// hardlopen: vuistregels. Levert de geschatte tijd, wat de wind kost of oplevert, en je snelheid tegen/met de wind.
function routeTime(r, t, ctx) {
  const a = athlete(), run = t.sport === 'run', wind = ctx && ctx.wind;
  const ftp = a.ftp || 200, P = ftp * (t.type === 'easy' ? 0.62 : t.type === 'long' ? 0.7 : 0.75);
  const base = (a.thr || 300) * (t.type === 'easy' ? 1.3 : t.type === 'long' ? 1.22 : 1.15);   // s/km
  const total = r.cum[r.cum.length - 1], step = 250;
  let tw = 0, t0 = 0, head = { s: 0, d: 0 }, tail = { s: 0, d: 0 };
  for (let d = 0; d < total; d += step) {
    const e = Math.min(total, d + step), len = e - d, info = segInfo(r, d, e, wind), flat = { grade: info.grade, hw: 0 };
    const v = run ? 3600 / runPace(base, info.grade, info.hw) : bikeSpeed(P, info.grade, info.hw, t.sport, a.kg);        // km/u
    const v0 = run ? 3600 / runPace(base, flat.grade, 0) : bikeSpeed(P, flat.grade, 0, t.sport, a.kg);
    tw += len / 1000 / v * 3600; t0 += len / 1000 / v0 * 3600;
    if (info.hw > 6) { head.s += v * len; head.d += len; } else if (info.hw < -6) { tail.s += v * len; tail.d += len; }
  }
  return { time: tw, calm: t0, windCost: tw - t0, vHead: head.d > 500 ? head.s / head.d : null, vTail: tail.d > 500 ? tail.s / tail.d : null };
}
