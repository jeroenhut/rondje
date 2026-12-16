from conftest import open_app


def test_easter_egg(desktop):
    open_app(desktop)
    desktop.evaluate("() => document.querySelectorAll('.mover').forEach(m => m.getAnimations().forEach(a => a.pause()))")
    for k in range(6):
        desktop.locator('.runner' if k % 2 else '.biker').click(force=True)
        assert desktop.locator('.bubble').count() >= 1
    assert desktop.locator('.egg-finish').count() == 0
    desktop.locator('.runner').click(force=True)
    assert desktop.locator('.egg-finish').count() == 1


def test_pagina_wordt_niet_breder_dan_scherm(phone):
    open_app(phone)
    phone.evaluate("() => document.querySelectorAll('.mover').forEach(m => { m.getAnimations().forEach(a => a.cancel()); m.style.transform = 'translateX(380px)'; })")
    phone.locator('.runner').click(force=True)
    phone.wait_for_timeout(300)
    w = phone.evaluate("() => [document.documentElement.scrollWidth, innerWidth]")
    assert w[0] <= w[1], w
