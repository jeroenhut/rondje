"""Achtergrondkaart: OpenFreeMap als standaard, met CARTO en OpenStreetMap als reserve."""
import json, math, os, re
import mapbox_vector_tile as mvt
from conftest import open_app, search, BASE

NPM = os.environ.get('MAPLIBRE_DIR')                   # map node_modules; leeg = van de CDN
LAYERS = [
    {'id': 'background', 'type': 'background', 'paint': {'background-color': '#f8f4f0'}},
    {'id': 'landcover_wood', 'type': 'fill', 'source': 'openmaptiles', 'source-layer': 'landcover', 'paint': {'fill-color': '#b5dd95'}},
    {'id': 'road_trunk_primary', 'type': 'line', 'source': 'openmaptiles', 'source-layer': 'transportation', 'filter': ['==', ['get', 'class'], 'primary'], 'paint': {'line-color': '#fea', 'line-width': 5}},
    {'id': 'poi_r1', 'type': 'symbol', 'source': 'openmaptiles', 'source-layer': 'poi'}]


def tile():
    def ln(a, b, **p): return {'geometry': f'LINESTRING({a[0]} {a[1]}, {b[0]} {b[1]})', 'properties': p}
    return mvt.encode([
        {'name': 'landcover', 'features': [{'geometry': 'POLYGON((300 300,1900 400,1700 1800,400 1500,300 300))', 'properties': {'class': 'wood', 'subclass': 'wood'}}]},
        {'name': 'transportation', 'features': [ln((0, 2048), (4096, 2048), **{'class': 'primary'}), ln((2048, 0), (2048, 4096), **{'class': 'minor'}), *[ln((0, y), (4096, y), **{'class': 'path', 'subclass': 'cycleway', 'surface': 'paved'}) for y in range(150, 4096, 500)], ln((0, 900), (4096, 1100), **{'class': 'track', 'surface': 'unpaved'})]}])


def ofm(pg, tiles_ok=True, layers=LAYERS):
    seen, data = [], tile()

    def h(route):
        u = route.request.url; seen.append(u)
        cors = {'Access-Control-Allow-Origin': '*'}
        if 'cdn.jsdelivr.net' in u:
            if not NPM: return route.continue_()
            return route.fulfill(path=os.path.join(NPM, re.sub(r'(?<=\w)@[\d.]+', '', u.split('/npm/')[1])), content_type='application/javascript', headers=cors)
        if '/styles/' in u:
            ls = layers(u) if callable(layers) else layers
            return route.fulfill(json={'version': 8, 'sources': {'openmaptiles': {'type': 'vector', 'url': 'https://tiles.openfreemap.org/planet'}}, 'glyphs': 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', 'layers': ls}, headers=cors)
        if u.endswith('/planet'):
            return route.fulfill(json={'tilejson': '3.0.0', 'tiles': ['https://tiles.openfreemap.org/planet/x/{z}/{x}/{y}.pbf'], 'minzoom': 0, 'maxzoom': 14}, headers=cors)
        if u.endswith('.pbf') and '/planet/' in u and tiles_ok:
            return route.fulfill(body=data, content_type='application/x-protobuf', headers=cors)
        return route.abort()
    pg.route(re.compile(r'https://(cdn\.jsdelivr\.net|tiles\.openfreemap\.org)/'), h)
    return seen


def test_openfreemap_is_standaard(phone):
    seen = ofm(phone); carto = []
    phone.on('request', lambda q: carto.append(q.url) if 'cartocdn' in q.url else None)
    open_app(phone)
    phone.wait_for_selector('.leaflet-gl-layer canvas')
    phone.evaluate('() => { map.setZoom(14, { animate: false }); }')   # fietspaden verschijnen vanaf zoom 13
    phone.wait_for_function("() => { let g; map.eachLayer(l => { if (l.getMaplibreMap) g = l.getMaplibreMap(); }); return g && g.loaded() && g.queryRenderedFeatures({ layers: ['tr-fietspad'] }).length > 0; }", timeout=20000)
    ids = phone.evaluate("() => { let g; map.eachLayer(l => { if (l.getMaplibreMap) g = l.getMaplibreMap(); }); return g.getStyle().layers.map(l => l.id); }")
    assert 'tr-onverhard' in ids and 'poi_r1' not in ids
    assert not carto and any('.pbf' in u for u in seen)
    assert 'OpenFreeMap' in phone.text_content('.leaflet-control-attribution') and 'OpenMapTiles' in phone.text_content('.leaflet-control-attribution')
    search(phone)
    # na zoomen en het tonen van routes liggen de lijnen nog precies op de kaart
    d = phone.evaluate("""async () => { map.setZoom(map.getZoom() + 1.25, { animate: false }); await new Promise(r => setTimeout(r, 600)); let g; map.eachLayer(l => { if (l.getMaplibreMap) g = l.getMaplibreMap(); });
      const p = map.getCenter(), q = L.latLng(p.lat + 0.004, p.lng + 0.004), a = map.latLngToContainerPoint(q), b = g.project([q.lng, q.lat]), m = document.querySelector('#map').getBoundingClientRect(), c = g.getCanvas().getBoundingClientRect();
      return Math.hypot(a.x + m.left + 1 - (b.x + c.left), a.y + m.top + 1 - (b.y + c.top)); }""")
    assert d < 2.5, d
    assert phone.evaluate("() => document.documentElement.scrollWidth <= innerWidth") and not phone.errors


def test_reserve_als_openfreemap_uitvalt(desktop):
    ofm(desktop, tiles_ok=False)
    open_app(desktop)
    desktop.wait_for_selector('.leaflet-tile[src*=cartocdn]', timeout=25000)
    assert desktop.locator('.leaflet-gl-layer').count() == 0 and not desktop.errors


def test_oude_keuze_wordt_een_keer_omgezet(desktop):
    ofm(desktop)
    open_app(desktop)
    desktop.evaluate("() => { Store.set('mapOfm', false); Store.set('src', { map: 'carto', weather: 'metno' }); }")
    desktop.goto(BASE); assert desktop.evaluate("() => [src().map, src().weather]") == ['ofm', 'metno']
    desktop.wait_for_selector('.leaflet-gl-layer canvas')
    desktop.click('#btnSettings'); desktop.click('#tab-src'); desktop.select_option('#srcMap', 'carto'); desktop.click('#btnSave')
    desktop.wait_for_selector('.leaflet-tile[src*=cartocdn]')
    assert desktop.locator('.leaflet-gl-layer').count() == 0
    desktop.goto(BASE); assert desktop.evaluate("() => src().map") == 'carto'
