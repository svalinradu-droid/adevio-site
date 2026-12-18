"""Run with python tests/print_navigation.py (Playwright and Chromium). No network or real data."""
import base64
from io import BytesIO
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import sys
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
        hook = "window.exportTest=()=>({S,xlsBook,xls,xFactura,xDeviz});"
        return route.fulfill(content_type="text/html", body=path.read_text().replace(
            "const tvaOn=", hook + "const tvaOn=", 1))
    route.fulfill(path=path)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'))
    p = browser.new_page(service_workers='block', locale='ro-RO')
    p.set_default_timeout(4000)
    p.route("**/*", serve)
    p.goto(origin + "app/index.html")
    p.wait_for_function("window.exportTest && exportTest().S.fct.length && exportTest().S.luc.length")
    books = p.evaluate("""async () => {
        const {S,xlsBook,xls,xFactura,xDeviz}=exportTest();
        const invoice=xFactura(S.fct[0]), dev=xDeviz(S.luc.find(l=>l.deviz?.nr));
        const report=Object.fromEntries(Array.from({length:19},(_,i)=>['Col'+i,i+1]));
        const out={};
        for(const [name,blob] of Object.entries({
            invoice:await xlsBook([invoice]), deviz:await xlsBook([dev]),
            multi:await xlsBook([invoice,dev]), report:await xls([['Raport',[report]]])
        })) out[name]=btoa(String.fromCharCode(...new Uint8Array(await blob.arrayBuffer())));
        return out;
    }""")
    for name,data in books.items():
        raw=base64.b64decode(data)
        if len(sys.argv)>1:
            (Path(sys.argv[1])/(name+'.xlsx')).write_bytes(raw)
        with ZipFile(BytesIO(raw)) as archive:
            sheets=[f for f in archive.namelist() if f.startswith('xl/worksheets/sheet') and f.endswith('.xml')]
            assert len(sheets)==(2 if name=='multi' else 1)
            for sheet in sheets:
                root_xml=ET.fromstring(archive.read(sheet))
                assert root_xml.find('{*}sheetPr/{*}pageSetUpPr').get('fitToPage')=='1'
                setup=root_xml.find('{*}pageSetup')
                assert setup.get('paperSize')=='9'
                assert setup.get('fitToHeight')==setup.get('fitToWidth')=='1'
                if name=='invoice':
                    assert setup.get('orientation')=='landscape'
                    assert root_xml.findall('.//{*}f')
    nav='#nav [data-v=lucrari]'
    p.click(nav)
    p.wait_for_selector("[data-a=new-luc]")
    def close_help():
        help_button=p.locator('.hbub [data-a=help-x]')
        if help_button.count():
            help_button.last.click()
    close_help()
    p.click('[data-a=open-luc][data-i=ex-luc-1]')
    p.wait_for_selector("[data-a=lt]")
    close_help()
    p.click('[data-a=lt][data-k=deviz]')
    close_help()
    p.click('[data-a=dv-fin]')
    if p.locator('#hs-v').count():
        p.get_by_text('Mai departe',exact=True).click()
    p.wait_for_selector('[data-a=pv-pdf]')
    p.click(nav)
    p.wait_for_selector("[data-a=new-luc]")
    assert not p.locator('[data-a=pv-pdf]').count()
    browser.close()
