"""Gemeenschappelijke opzet voor de tests.

De app draait op een nep-adres (http://app.test/). Bestanden uit de repository worden direct
geserveerd en alle externe API's krijgen nepdata uit mocks.py. Leaflet komt van de CDN, of uit
de map in de omgevingsvariabele LEAFLET_DIR als je zonder internet test.
"""
import os, mimetypes, pathlib
import pytest
from playwright.sync_api import sync_playwright
from mocks import handle_external

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE = 'http://app.test/'
LEAFLET_DIR = os.environ.get('LEAFLET_DIR')


def _handler(route):
    u = route.request.url
    if LEAFLET_DIR and 'leaflet.min.js' in u:
        return route.fulfill(path=os.path.join(LEAFLET_DIR, 'leaflet.js'), content_type='application/javascript')
    if LEAFLET_DIR and 'leaflet.min.css' in u:
        return route.fulfill(path=os.path.join(LEAFLET_DIR, 'leaflet.css'), content_type='text/css')
    if u.startswith(BASE):
        path = u[len(BASE):].split('?')[0].split('#')[0] or 'index.html'
        f = ROOT / path
        if f.is_file():
            return route.fulfill(path=str(f), content_type=mimetypes.guess_type(str(f))[0] or 'text/plain')
        return route.fulfill(status=404, body='niet gevonden')
    if handle_external(route, u):
        return
    if 'cdnjs.cloudflare.com' in u or 'fonts.g' in u:
        return route.continue_() if not LEAFLET_DIR else route.abort()
    return route.abort()


@pytest.fixture(scope='session')
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch()
        yield b
        b.close()


def _page(browser, width, height):
    ctx = browser.new_context(viewport={'width': width, 'height': height}, accept_downloads=True, service_workers='block')
    pg = ctx.new_page()
    pg.errors = []
    pg.on('pageerror', lambda e: pg.errors.append(str(e)))
    pg.route('**/*', _handler)
    return ctx, pg


@pytest.fixture
def phone(browser):
    ctx, pg = _page(browser, 390, 844)
    yield pg
    ctx.close()


@pytest.fixture
def desktop(browser):
    ctx, pg = _page(browser, 1500, 950)
    yield pg
    ctx.close()


def open_app(pg, query=''):
    pg.goto(BASE + query)
    pg.wait_for_function('() => window.Rondje && document.querySelector("#map .leaflet-pane")')


def search(pg, text='8 km hardlopen, 3x5 min interval'):
    """Startpunt op de kaart kiezen, training invullen en rondjes zoeken."""
    pg.fill('#freeText', text)
    pg.click('#btnParse')
    pg.locator('#map').scroll_into_view_if_needed()
    box = pg.locator('#map').bounding_box()
    pg.mouse.click(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
    pg.click('#btnGo')
    pg.wait_for_function('() => document.querySelectorAll(".rcard").length === 3 && !document.querySelector("#btnGo").disabled', timeout=30000)
