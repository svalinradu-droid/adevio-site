"""Run with python tests/help_button.py (Playwright and Chromium). No network or real data."""
import os
from pathlib import Path
from shutil import which
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1] / "public"
origin = "https://local.test/"

def serve(route):
    url = route.request.url.split('?')[0]
    path = (root / url.removeprefix(origin)).resolve()
    if not url.startswith(origin) or not path.is_relative_to(root) or not path.is_file():
        return route.abort()
    if path == root / "app/index.html":
        # Expose only in this isolated test page, inside the app's closure.
        hook = "window.exportTest=()=>({S,HELP,V,go});"
        return route.fulfill(content_type="text/html", body=path.read_text().replace(
            "const tvaOn=", hook + "const tvaOn=", 1))
    route.fulfill(path=path)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'))
    p = browser.new_page(viewport={"width":390,"height":844},service_workers='block', locale='ro-RO')
    p.set_default_timeout(4000)
    p.route("**/*", serve)
    p.goto(origin + "app/index.html")
    p.wait_for_function("window.exportTest && exportTest().S.fct.length && exportTest().S.luc.length")
    p.evaluate("""()=>{const {S,HELP}=exportTest();S.set.help=Object.fromEntries(Object.keys(HELP).map(k=>[k,true]))}""")
    def check_position():
        return p.evaluate("""()=>{
          const b=document.querySelector('.topbar .backtop').getBoundingClientRect();
          const h=document.querySelector('#hi').getBoundingClientRect();
          const bar=document.querySelector('.topbar').getBoundingClientRect();
          return [Math.abs(h.right-bar.right), Math.abs(h.y+h.height/2-b.y-b.height/2), h.height, h.left-b.right,bar.y,document.querySelector('header').getBoundingClientRect().bottom]
        }""")
    assert p.evaluate("Object.keys(exportTest().V).filter(k=>!exportTest().HELP[k])")==['acasa']
    for w in [320,360,390,768,1280]:
        p.set_viewport_size(dict(width=w,height=700))
        for key in ['lucrari','facturi','materiale','electric','debitare','clienti','spv']:
            p.evaluate('k=>exportTest().go(k)',key)
            right,dy,height,gap,_,_=check_position()
            assert right<1 and dy<1 and height>=44 and gap>=0,(w,key,check_position())
            assert not p.locator('header #hi').count()
            if key=='lucrari':
                p.evaluate("window.scrollTo(0,document.documentElement.scrollHeight)")
                p.wait_for_timeout(250)
                right,dy,_,_,top,header=check_position()
                assert abs(top-header)<1 and right<1 and dy<1,(w,check_position())
                p.click('#hi')
                assert p.locator('#hb .hbub b').inner_text()=='Lucrări'
                p.click('#hb .hok')
                p.wait_for_selector('.hbub',state='hidden')
            if w==390 and key=='facturi' and os.getenv('SHOT'):
                p.wait_for_timeout(3500)
                p.screenshot(path='/workspace/Ajutor.png')
    p.set_viewport_size(dict(width=360,height=560))
    p.click('[data-a=theme]')
    p.click('#hi')
    assert p.locator('#hb .hbub b').inner_text()=='Facturi primite din SPV'
    p.keyboard.press('Escape')
    p.wait_for_selector('.hbub',state='hidden')
    assert p.evaluate("document.activeElement.id==='hi'")
    browser.close()
