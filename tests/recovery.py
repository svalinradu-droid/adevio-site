"""Test the public and in-app recovery forms locally, with no external requests."""
from pathlib import Path
from shutil import which
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1] / 'public'
origin = 'https://adevio.ro'
email = 'fictiv@example.invalid'
code = 'ADV-TEST-TEST-TEST'
requests = []
errors = []

def route(r):
    path = urlsplit(r.request.url).path
    if not r.request.url.startswith(origin + '/'):
        return r.abort()
    if path == '/api/plata/stare':
        return r.fulfill(json={'proba': True, 'configurat': {'email': True}})
    if path == '/api/licenta':
        return r.fulfill(json={'ok': True, 'plan': 'gratuit', 'email': email, 'citiri': {}})
    if path == '/api/proba':
        body = r.request.post_data_json
        requests.append(body)
        if body.get('email') == 'limita@example.invalid':
            return r.fulfill(status=429, json={'error': 'asteapta', 'sec': 48})
        return r.fulfill(json={'ok': True, 'trimis': True})
    f = root / path.lstrip('/')
    if f.is_dir():
        f = f / 'index.html'
    elif not f.suffix:
        f = f.with_suffix('.html')
    if f.is_file() and f.resolve().is_relative_to(root):
        return r.fulfill(path=f)
    r.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'))
    for width in [375, 1366]:
        p = browser.new_page(viewport={'width': width, 'height': 820}, service_workers='block')
        p.route('**/*', route)
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.set_default_timeout(4000)
        loc = p.locator
        p.goto(origin + '/')
        p.get_by_text('Recuperare cod Adevio', exact=True).first.click()
        expect(loc('#title')).to_have_text('Recuperează codul gratuit')
        loc('[name=email]').fill(email)
        loc('#f button').click()
        expect(loc('#msg')).to_contain_text('Dacă există')
        assert requests[-1] == {'mod':'recuperare','email':email}
        assert p.evaluate('document.documentElement.scrollWidth') <= width
        loc('#retry').click()
        loc('[name=email]').fill('limita@example.invalid')
        loc('#f button').click()
        expect(loc('#msg')).to_contain_text('48 sec')
        loc('#switch').click()
        loc('[name=email]').fill(email)
        loc('#f button').click()
        expect(loc('#msg')).to_contain_text('același cod')
        assert 'mod' not in requests[-1]
        loc('#done .b').click()
        p.get_by_text('Am înțeles', exact=True).first.click()
        loc('#cn-email').wait_for()
        loc('#modal [data-a=rec-form]').click()
        loc('#rec-email').fill(email)
        loc('#rec-email').press('Enter')
        expect(loc('#modal')).to_contain_text('Dacă există')
        assert requests[-1] == {'mod':'recuperare','email':email}
        loc('#modal [data-a=go-set]').click()
        loc('#lic-in').fill(code)
        loc('[data-a=lic-act]').click()
        loc('[data-a=rec-active]').click()
        expect(loc('#rec-status')).to_contain_text(email)
        assert requests[-1] == {'mod':'activ','code':code}
        assert p.evaluate("localStorage.getItem('adevio.cod')") == code
        expect(loc('#codg')).to_be_hidden()
        assert p.evaluate('document.documentElement.scrollWidth') <= width
        print(width, 'OK')
        p.close()
    assert not errors, errors
    browser.close()
