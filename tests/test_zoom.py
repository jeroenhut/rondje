from test_app import open_app, search


def test_kaart_zoomt_niet_steeds_verder_uit(phone):
    open_app(phone)
    search(phone, '60 km racefiets rustig')
    zooms = []
    for k in range(6):
        phone.evaluate("(i) => document.querySelectorAll('[data-chip]')[i].click()", k % 3)
        phone.wait_for_timeout(120)          # snel achter elkaar, terwijl de animatie nog loopt
    phone.wait_for_timeout(800)
    for k in range(3):
        phone.evaluate("() => document.querySelectorAll('[data-chip]')[0].click()")
        phone.wait_for_timeout(700)
        zooms.append(phone.evaluate("() => Rondje.map ? Rondje.map.getZoom() : window.__z"))
    phone.set_viewport_size({'width': 390, 'height': 700}); phone.wait_for_timeout(400)
    phone.set_viewport_size({'width': 390, 'height': 760}); phone.wait_for_timeout(400)
    zooms.append(phone.evaluate("() => Rondje.map.getZoom()"))
    assert max(zooms) - min(zooms) < 0.3, zooms
