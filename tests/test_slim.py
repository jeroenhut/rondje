"""Slimmer zoeken: wind vooraf, eerste routes alvast tonen, heuvels in twee stappen, stoplichten alleen langs de route."""
import re, urllib.parse
from conftest import open_app, search

HAREN = "{lat: 53.17, lng: 6.60}"


def test_rondjes_gaan_de_goede_kant_op(desktop):
    urls = []
    desktop.on('request', lambda q: urls.append(q.url) if 'engineMode=4' in q.url else None)
    open_app(desktop)
    search(desktop, '50 km racefiets rustig')           # nepwind: 240 graden
    dirs = [int(re.search(r'direction=(\d+)', u).group(1)) for u in urls]
    off = [abs((d - 240 + 180) % 360 - 180) for d in dirs]
    assert min(off) <= 2 and max(off) <= 75, dirs
    r = desktop.evaluate("() => { planWind = null; return [windSeeds(5), (planWind = 90, windSeeds(5).map(s => (s * 137.5) % 360))]; }")
    assert r[0] is None
    assert [abs(a - b) <= 1.3 for a, b in zip(r[1], [90, 125, 55, 160, 20])] == [True] * 5, r


def test_windrondje_hardlopen_ligt_aan_de_windkant(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const S = %s, v = windLoop(S, 10000, 240), c = [S.lng, S.lat], p = v.map(q => [q.lng, q.lat]);
      return { mid: bearing(c, p[1]), len: [c, ...p, c].slice(1).reduce((t, q, i) => t + haversine([c, ...p, c][i], q), 0) }; }""" % HAREN)
    assert abs(r['mid'] - 240) < 2 and 6000 < r['len'] < 8500, r


def test_lengtefactor_wordt_onthouden(desktop):
    open_app(desktop)
    search(desktop, '50 km racefiets rustig')
    assert desktop.evaluate("() => Object.keys(localStorage).some(k => k.startsWith('rondje.len.'))")


def test_eerste_routes_alvast_en_niets_verwisselen_onder_je_vingers(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = %s, real = planOne, wait = (ms) => new Promise(r => setTimeout(r, ms)); let n = 0, open;
      const gate = new Promise(r => { open = r; });
      state.start = S; Object.assign(state.training, { sport: 'road', distanceKm: 50, type: 'easy' }); document.querySelector('#distance').value = 50;
      window.planOne = planOne = async (...a) => { if (++n > 9) await gate; return real(...a); };
      const done = go(); let k = 0;
      while (!document.querySelector('.rcard') && k++ < 100) await wait(100);
      const early = document.querySelectorAll('.rcard').length, bar = document.querySelector('#moreBar').textContent, busy = document.querySelector('#btnGo').disabled;
      document.querySelector('#results').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const before = state.routes.slice(); open(); await done;
      const same = before.every((q, i) => q === state.routes[i]), btn = document.querySelector('#moreBar button');
      if (btn) { btn.click(); await wait(300); }
      return { early, bar, busy, same, offered: !!btn, changed: !before.every(q => state.routes.includes(q)), hidden: document.querySelector('#moreBar').hidden };
    }""" % HAREN)
    assert r['early'] == 3 and 'Ik zoek nog even door' in r['bar'] and r['busy'], r
    assert r['same'] and r['hidden'], r
    assert r['offered'] == r['changed'], r


def test_nieuw_startpunt_stopt_lopende_zoekactie(desktop):
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      setStart(%s, 'Test'); const p = go(); setStart({lat: 53.0, lng: 6.5}, 'Anders'); await p;
      return state.routes.length; }""" % HAREN)
    assert r == 0


def test_heuvels_in_twee_stappen(desktop):
    """Een vals plat plateau en losse heuvels: de punten moeten van voet naar top van echte heuvels gaan."""
    open_app(desktop)
    r = desktop.evaluate("""async () => {
      const S = {lat: 52.28, lng: 8.05}, kx = 111320 * Math.cos(S.lat * Math.PI / 180), H = [];
      for (let i = 0; i < 9; i++) { const a = i * 0.7, d = 5000 + (i %% 3) * 2500; H.push([d * Math.cos(a), d * Math.sin(a)]); }
      const ele = (la, lo) => 60 + H.reduce((t, h) => t + 120 * Math.exp(-(((lo - S.lng) * kx - h[0]) ** 2 + ((la - S.lat) * 110540 - h[1]) ** 2) / (2 * 700 ** 2)), 0);
      const dem = demHeights; demHeights = async () => null;            // geen hoogtetegels: dan de grovere hoogtedienst
      const old = window.fetch; let calls = 0;
      window.fetch = async (u, o) => { if (!String(u).includes('v1/elevation')) return old(u, o); calls++;
        const q = new URL(u).searchParams, A = q.get('latitude').split(',').map(Number), B = q.get('longitude').split(',').map(Number);
        if (A.length > 100) throw new Error('te veel'); return new Response(JSON.stringify({ elevation: A.map((x, i) => ele(x, B[i])) })); };
      const spots = await hillSpots(S, 60000), c = hillCombos(spots, 60000)[0]; window.fetch = old; demHeights = dem;
      return { calls, rise: spots.map(x => x.rise), via: hillVia(c.c).length, len: c.len, sum: c.c.reduce((t, x) => t + ele(x.hi.lat, x.hi.lng) - ele(x.lo.lat, x.lo.lng), 0), n: c.c.length };
    }""".replace('%%', '%'))
    print(r)
    assert r['calls'] <= 5 and r['via'] == 2 * r['n'], r
    assert sum(r['rise']) / len(r['rise']) > 50 and r['sum'] / r['n'] > 60, r
    assert 42000 <= r['len'] <= 72000, r


def test_gravel_geen_asfaltroute_als_derde(desktop):
    """De route Haren-Assen uit de praktijk: 31,8 en 24,4 km gravel, plus een asfaltboog met 2,4 km."""
    open_app(desktop)
    r = desktop.evaluate("""() => {
      const mk = (id, g, s, x0, same) => { const c = []; for (let i = 0; i < 400; i++) c.push([x0 + (i < 400 * same ? 0 : 0.1 * id) + i * 1e-3, 53]); return { id, gravelM: g, softM: s, distance: 78000, ascent: 100, coords: c, surface: { unpaved: .3, paved: .7 }, repeatShare: 0, stretch: { len: 5000 }, turnsPerKm: g > 9000 ? 2 : 1, street: 0, mainRoad: 0, cycleway: .5, offroad: .3, bigRoad: 0 }; };
      const t = { sport: 'gravel', distanceKm: 78, type: 'long', hills: 'any' }, all = () => [mk(1, 31800, 5000, 6, 0), mk(2, 24400, 6100, 6, 0), mk(3, 2400, 140, 9, 0), mk(4, 30000, 4000, 6, 0.8)];
      return [scoreAndPick(all(), t).map(q => q.id).sort(), scoreAndPick([mk(5, 1000, 0, 6, 0), mk(6, 900, 0, 7, 0), mk(7, 0, 0, 8, 0)], t).length];
    }""")
    assert r[0] == [1, 2, 4], r
    assert r[1] == 3, r


def test_stoplichten_alleen_langs_de_routes(desktop):
    urls = []
    desktop.on('request', lambda q: urls.append(urllib.parse.unquote_plus(q.url)) if 'interpreter' in q.url else None)
    open_app(desktop)
    desktop.evaluate("() => setPref('signals', true)")
    search(desktop, '50 km racefiets rustig')
    desktop.wait_for_function("() => state.routes.every(r => r.signals && r.signals.length)", timeout=15000)
    sig = [u for u in urls if 'traffic_signals' in u]
    assert len(sig) == 3 and all('around:' in u and len(u) < 9000 for u in sig), [len(u) for u in sig]
    assert 'stoplicht' in desktop.locator('.rcard').first.inner_text()


def test_namen_bij_a_naar_b(desktop):
    open_app(desktop)
    desktop.evaluate("""async () => { state.training.trip = 'ab'; state.training.sport = 'gravel'; state.training.distanceKm = 50; renderForm();
      setStart(%s, 'A'); setEnd({lat: 53.0, lng: 6.55}, 'B'); await go(); }""" % HAREN)
    txt = desktop.locator('.rcard').first.inner_text()
    assert 'Deel route' in txt and 'terug met' not in txt and 'terug tegenwind' not in txt, txt
    with desktop.expect_download() as d:
        desktop.locator('[data-gpx="0"]').click()
    assert d.value.suggested_filename.startswith('route-')
    assert '<name>Route gravel' in open(d.value.path()).read()


def test_vlak_land_heeft_geen_hoogtemeters_maar_heuvels_wel(desktop):
    """Uit de praktijk: rondje door Groningen gaf 85 m klimmen door ruis in het hoogtemodel."""
    open_app(desktop)
    r = desktop.evaluate("""() => { let x = 7; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, N = Array.from({ length: 2100 }, () => rnd());
      const mk = (f) => { const raw = []; for (let i = 0; i < 2000; i++) { const h = N[i >> 2] > .93 ? 4 : 0; raw.push([i * 40, f(i * 40) + h + N[i]]); } return smoothProfile(raw).ascent; };
      return [mk(() => 1), mk(d => 30 * (1 - Math.cos(d / 6000 * 2 * Math.PI))), mk(d => 75 * (1 - Math.cos(d / 9000 * 2 * Math.PI)))]; }""")
    assert r[0] < 15, r                                   # vlak
    assert 760 < r[1] < 960 and 1250 < r[2] < 1500, r     # 13 heuvels van 60 m; 9 van 150 m


def test_racefietsrondje_is_een_open_ronde(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => { const S = {lat: 53.17, lng: 6.6}, t = { sport: 'road', distanceKm: 80, type: 'long', character: 'auto' }, res = []; planWind = null;
      for (let land = 1; land <= 4; land++) { let x = land * 7919; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, parts = [], N = 26, st = .024;
        const P = (i, j) => { let h = Math.sin(i * 127.1 * land + j * 311.7) * 43758.5; h -= Math.floor(h); return [+(S.lng + (i - N / 2 + h * .7) * st).toFixed(5), +(S.lat + (j - N / 2 + h * .5) * st * .6).toFixed(5)]; };
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (const e of [[1, 0], [0, 1]]) if (rnd() < .6) parts.push({ id: parts.length, k: rnd() < .4 ? 't' : 'q', q: .45 + rnd() * .7, c: [P(i, j), P(i + e[0], j + e[1])], a: 0, b: 0 });
        const list = mergeStrips(parts, 8000);
        for (let v = 0; v < 5; v++) { const o = gravelTour(S, null, list, 80000, v, new Set(), t), p = [S, ...o.via, S].map(q => [q.lng * 66900, q.lat * 110540]); let A = 0, L = 0;
          for (let i = 1; i < p.length; i++) { A += p[i - 1][0] * p[i][1] - p[i][0] * p[i - 1][1]; L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); } res.push([2 * Math.PI * Math.abs(A) / L / L, o.est / 1000]); } }
      return { rond: res.reduce((a, q) => a + q[0], 0) / res.length, len: res.map(q => q[1]) }; }""")
    print(r)
    assert r['rond'] > 0.55 and all(68 < x < 92 for x in r['len']), r
