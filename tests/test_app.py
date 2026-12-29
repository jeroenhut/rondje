"""Tests voor Trainingsrondje. Draaien: pip install -r tests/requirements.txt && playwright install chromium && pytest tests"""
import json
from conftest import open_app, search, BASE


def test_tekst_naar_training(phone):
    open_app(phone)
    r = phone.evaluate("""() => [
      Rondje.parseTrainingText('8 km hardlopen, 3x5 min interval'),
      Rondje.parseTrainingText('100 km racefiets heuvelachtig'),
      Rondje.parseTrainingText('5 × 1 km tempo, totaal 10 km'),
      Rondje.parseTrainingText('gravelrit 60km onverhard')]""")
    assert r[0]['sport'] == 'run' and r[0]['distanceKm'] == 8 and r[0]['intervals']['reps'] == 3
    assert r[1]['sport'] == 'road' and r[1]['type'] == 'hills'
    assert r[2]['distanceKm'] == 10 and r[2]['intervals']['unit'] == 'km'
    assert r[3]['sport'] == 'gravel' and r[3]['distanceKm'] == 60


def test_hoogtemeters_worden_gefilterd(phone):
    open_app(phone)
    # twee echte heuveltjes van 10 m met ruis erop: ruw telt dat veel te veel
    filtered, raw = phone.evaluate("""() => {
      const raw = []; for (let d = 0; d <= 8000; d += 30) raw.push([d, 5 + 10 * Math.max(0, Math.sin(d / 800)) + Math.sin(d * 7.3) * 1.5]);
      let r = 0; for (let i = 1; i < raw.length; i++) r += Math.max(0, raw[i][1] - raw[i - 1][1]);
      return [Rondje.smoothProfile(raw).ascent, r]; }""")
    assert 14 <= filtered <= 26, filtered
    assert raw > filtered * 2


def test_zoeken_op_telefoon(phone):
    open_app(phone)
    search(phone)
    routes = phone.evaluate("() => Rondje.state.routes.map(r => ({spurs: r.spurs, turns: r.turns, plan: r.plan.title}))")
    assert len(routes) == 3
    assert all(r['spurs'] > 0 for r in routes), 'heen-en-weertjes moeten eruit geknipt zijn'
    assert all('3×' in r['plan'] for r in routes)
    # telefoon: formulier ingeklapt, routeknoppen zichtbaar, routebeschrijving aanwezig
    assert phone.evaluate("() => document.querySelector('#formCard').classList.contains('collapsed')")
    assert phone.locator('[data-chip]').count() == 3
    assert phone.locator('.desc li').count() > 0
    assert phone.errors == []


def test_gpx_download(desktop):
    open_app(desktop)
    search(desktop)
    with desktop.expect_download() as d:
        desktop.locator('[data-gpx="0"]').click()
    gpx = open(d.value.path()).read()
    assert gpx.startswith('<?xml') and '<trkpt' in gpx and '<wpt' in gpx


def test_hoogteprofiel_hover_toont_plek(desktop):
    open_app(desktop)
    search(desktop)
    box = desktop.locator('.prof').nth(1).bounding_box()
    desktop.mouse.move(box['x'] + box['width'] * 0.3, box['y'] + 20)
    desktop.mouse.move(box['x'] + box['width'] * 0.4, box['y'] + 20)
    assert desktop.locator('.pread').nth(1).text_content().startswith('km ')


def test_meer_opties_klapt_open_en_dicht(phone):
    open_app(phone)
    assert not phone.is_visible('#advBox')
    phone.click('#advFold')
    assert phone.is_visible('#advBox')
    phone.click('#advFold')
    assert not phone.is_visible('#advBox')


def test_ondergrond_alleen_bij_hardlopen(desktop):
    open_app(desktop)
    assert desktop.is_visible('#surfBox')
    desktop.locator('[data-key=sport] [data-v=gravel]').click()
    assert not desktop.is_visible('#surfBox') and 'onverhard' in desktop.text_content('#surfNote')


def test_gedeeld_rondje(desktop):
    open_app(desktop, '?r=53.17800,6.62780,run,8000,2,easy,8')
    desktop.wait_for_function('() => document.querySelectorAll(".rcard").length === 1', timeout=20000)
    assert desktop.evaluate("() => Rondje.state.routes[0].seed") == 2


def test_profiel_blijft_bewaard(desktop):
    open_app(desktop)
    desktop.click('#btnSettings'); desktop.fill('#thrPace', '4:20')
    desktop.click('#tab-bike'); desktop.fill('#ftp', '270'); desktop.fill('#kg', '77'); desktop.click('#btnSave')
    desktop.evaluate('() => localStorage.clear()')   # alleen de cookie blijft over
    open_app(desktop)
    desktop.click('#btnSettings')
    assert desktop.input_value('#thrPace') == '4:20'
    desktop.click('#tab-bike')
    assert desktop.input_value('#ftp') == '270' and desktop.input_value('#kg') == '77'


def test_profiel_link(desktop):
    desktop.goto(BASE + '#profiel=4%3A10,280,76')
    desktop.wait_for_function('() => window.Rondje')
    desktop.click('#btnSettings')
    assert desktop.input_value('#thrPace') == '4:10'


def test_zoveel_mogelijk_hoogtemeters_gebruikt_heuvelzoeker(desktop):
    open_app(desktop)
    desktop.locator('[data-key=hills] [data-v=hilly]').click()
    # het neplandschap is overal even heuvelachtig, dus gewone rondjes kunnen ook winnen: kijk naar alle kandidaten
    desktop.evaluate("() => { const o = scoreAndPick; window.__c = []; scoreAndPick = function (c, t) { window.__c = c; return o.apply(this, arguments); }; }")
    search(desktop, '20 km hardlopen duurloop')
    info = desktop.evaluate("() => ({ heuvel: window.__c.filter(r => r.hillFinder).length, hm: Rondje.state.routes.map(r => Math.round(r.ascent)), alle: window.__c.map(r => Math.round(r.ascent)) })")
    assert info['heuvel'] >= 3 and min(info['hm']) > 200, info


def test_tijd_met_wind(desktop):
    open_app(desktop)
    search(desktop, '50 km racefiets rustig')
    est = desktop.evaluate("() => Rondje.state.routes[0].est")
    assert est['time'] > 3600 and est['vHead'] and est['vTail'] and est['vHead'] < est['vTail']
    assert 'tegen de wind' in desktop.text_content('.windline')


def test_kaartklik_wist_rondjes_niet(desktop):
    open_app(desktop)
    search(desktop)
    start = desktop.evaluate("() => Rondje.state.start")
    box = desktop.locator('#map').bounding_box()
    desktop.mouse.click(box['x'] + 80, box['y'] + 120)
    assert desktop.locator('.rcard').count() == 3
    assert desktop.evaluate("() => Rondje.state.start") == start
    desktop.click('#btnPick')
    desktop.mouse.click(box['x'] + 80, box['y'] + 120)
    assert desktop.evaluate("() => Rondje.state.start") != start


def test_fietsen_via_brouter(desktop):
    open_app(desktop)
    search(desktop, '50 km racefiets rustig')
    srcs = desktop.evaluate("() => Rondje.state.routes.map(r => r.src)")
    assert 'brouter' in srcs, srcs
    r = desktop.evaluate("() => { const r = Rondje.state.routes.find(x => x.src === 'brouter'); return { steps: r.steps.length, way: r.extras.waytype.values.length, unp: r.surface.unpaved } }")
    assert r['steps'] > 0 and r['way'] > 0


def test_keerpunt_met_verschoven_punten(desktop):
    open_app(desktop)
    r = desktop.evaluate("""() => {
      const c = [];
      for (let i = 0; i <= 100; i++) c.push([6.5 + i * 0.0005, 53.0]);            // 3,3 km oost
      for (let i = 1; i <= 20; i++) c.push([6.55, 53.0 + i * 0.0002]);              // 450 m noord
      for (let i = 19; i >= 0; i--) c.push([6.55 + 0.00012, 53.0 + i * 0.0002 + 0.0001]); // terug, 8-12 m ernaast
      for (let i = 1; i <= 100; i++) c.push([6.55, 53.0 - i * 0.0004]);             // verder zuid
      const r = { coords: c, distance: 0, duration: 1000, extras: {}, steps: [] };
      trimSpurs(r);
      return { spurs: r.spurs, n: r.coords.length, maxLat: Math.max(...r.coords.map(p => p[1])) };
    }""")
    assert 800 < r['spurs'] < 1000, r
    assert r['maxLat'] < 53.0005, r


def test_van_a_naar_b_met_omweg(desktop):
    open_app(desktop)
    desktop.click('.seg[data-key="trip"] button[data-v="ab"]')
    assert desktop.locator('#endBox').is_visible()
    assert desktop.locator('#goTxt').inner_text() == 'Zoek routes'
    desktop.evaluate("() => { Rondje.state.start = {lat: 53.17, lng: 6.60}; }")
    desktop.evaluate("() => setEnd({lat: 53.17, lng: 6.80}, 'Test')")   # ±13 km verderop
    assert 'omweg' in desktop.locator('#abHint').inner_text() or 'hemelsbreed' in desktop.locator('#abHint').inner_text()
    desktop.fill('#distance', '50')
    desktop.click('#btnGo')
    desktop.wait_for_selector('.rcard', timeout=20000)
    r = desktop.evaluate("() => Rondje.state.routes.map(r => ({ end: r.end, via: r.via && r.via.length, km: r.distance / 1000 }))")
    assert all(x['end'] for x in r), r
    assert any(x['via'] for x in r), r
    assert 'Route A' in desktop.locator('.rcard h3').first.inner_text()
