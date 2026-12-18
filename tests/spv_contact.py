"""Local Chromium regression tests. All network requests are intercepted."""
from pathlib import Path
from shutil import which
from io import BytesIO
from zipfile import ZipFile
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1] / 'public'
origin = 'https://local.test/'
messages = []

def serve(route):
    url = route.request.url.split('?')[0]
    if url == origin + 'api/feedback':
        messages.append(route.request.post_data_json)
        return route.fulfill(json={'ok': True})
    path = (root / url.removeprefix(origin)).resolve()
    if not url.startswith(origin) or not path.is_relative_to(root) or not path.is_file():
        return route.abort()
    if path == root / 'app/index.html':
        hook = 'window.demoTest=()=>({S,fcXml,go});'
        return route.fulfill(content_type='text/html', body=path.read_text().replace(
            'const tvaOn=', hook + 'const tvaOn=', 1))
    route.fulfill(path=path)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'), args=['--no-sandbox'])
    p = browser.new_page()
    p.set_default_timeout(4000)
    p.route('**/*', serve)
    p.goto(origin+'index.html')
    p.locator('footer a[href="mailto:contact@adevio.ro"]').click()
    p.fill('dialog [name=email]', 'ana@example.com')
    p.fill('dialog textarea', 'Mesaj de probă')
    p.click('dialog button[type=submit]')
    expect(p.locator('dialog [role=status]')).to_contain_text('Mulțumim')
    assert messages[0]['mesaj'] == 'Mesaj de probă'
    p.goto(origin+'app/index.html')
    p.click('[data-a=tile][data-k=spv]')
    p.click('#hb .hok')
    with p.expect_file_chooser() as picker:
        p.click('[data-a=fpr-up]')
    xml = p.evaluate("""() => {
        const {S,fcXml}=demoTest(), f=structuredClone(S.fct[0]);
        f.nr=248; f.furn.nume='Termo Exemplu SRL'; f.furn.cif='RO12345678';
        f.linii=[{den:'Calorifer din oțel',um:'buc',cant:4,pu:420,tva:21}];
        return fcXml(f);
    }""")
    buf = BytesIO()
    with ZipFile(buf,'w') as archive:
        archive.writestr('123456.xml',xml)
        archive.writestr('semnatura_123456.xml','signature')
    picker.value.set_files([dict(name='test.zip',mimeType='application/zip',buffer=buf.getvalue()),
                            dict(name='test.xml',mimeType='application/xml',buffer=xml.encode())])
    expect(p.locator('[data-a=fpr-open]')).to_have_count(1)
    assert p.evaluate("demoTest().S.fpr[0].anaf") == '123456'
    p.click('[data-a=fpr-open]')
    p.click('#mbox [data-a=fpr-put]')
    p.select_option('#fp-l','+')
    p.fill('#fp-t','Montaj calorifere')
    p.click('[data-a=fpr-go]')
    p.wait_for_function("demoTest().S.doc.some(d=>d.fpr && d.linii[0].cant==4)")
    p.evaluate("demoTest().go('materiale')")
    if p.locator('.hbub [data-a=help-x]').count():
        p.locator('.hbub [data-a=help-x]').last.click()
    for width in [360,390,768,1280]:
        p.set_viewport_size(dict(width=width,height=720))
        rects=[]
        for key in ['gresie','sapa']:
            p.click(f'.mcb[data-k={key}]')
            rects.append(p.locator('.mcb[data-k=vopsea]').bounding_box())
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert rects[0]==rects[1], rects
    browser.close()
