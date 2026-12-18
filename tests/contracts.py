"""Run with python tests/contracts.py (Playwright and Chromium). No network or real data."""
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
        hook = "window.exportTest=()=>({S,xDeviz,xFactura,docDeviz,docFactura,devCalc,fcTot,fcXml,fcLines,dvContract,go});"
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
    def go(view):
        p.evaluate("v=>exportTest().go(v)",view)
        help_close()
    def help_close():
        helper=p.locator('.hbub [data-a=help-x]')
        if helper.count():
            helper.last.click()
    p.evaluate("""() => {
        const {S,dvContract,docDeviz,xDeviz,fcLines,fcTot,devCalc}=exportTest();
        const L=structuredClone(S.luc.find(l=>l.id==='ex-luc-4'));
        const ct=S.ctr.find(c=>c.lucId===L.id);
        const ref=dvContract(L).ref;
        if(!ref || !docDeviz(L).includes(ref) || !JSON.stringify(xDeviz(L)).includes(ref))throw Error('automatic');
        if(!fcLines(L,'det').some(l=>l.den.includes(ref)&&l.devRef?.includes('Deviz nr.')))throw Error('detailed');
        S.ctr.push({...ct,id:'extra',nr:99,tip:'aa'});
        if(dvContract(L).ref!==ref)throw Error('addendum');
        S.ctr.push({...ct,id:'extra2',nr:88});
        if(!dvContract(L).error)throw Error('multiple');
        L.deviz.contractId='extra2';
        if(!dvContract(L).ref.includes('88'))throw Error('choice');
        S.ctr.splice(-2);
        L.deviz.contractId='manual';
        if(!dvContract(L).error)throw Error('missing manual contract');
        Object.assign(L.deviz,{contractNr:'12',contractData:'2026-03-01',val:2500,
            opt:{mat:true,man:true,manMod:'dif'},manual:[{den:'Material',um:'buc',cant:1,pu:100,tva:11}],tvaMan:21});
        L.id='mixed-test';
        const mixed=fcLines(L,'rand');
        if(mixed.length!==2||!mixed.every(l=>l.devRef&&l.den.includes('nr. 12 din 01.03.2026'))
           ||fcTot({furn:{tvaOn:true},linii:mixed}).tot!==devCalc(L).val)throw Error('mixed rates');
        L.deviz.contractId='none';
        if(!fcLines(L,'rand')[0].den.includes('devizului'))throw Error('fallback');
    }""")
    go('lucrari')
    p.click('[data-a=open-luc][data-i=ex-luc-4]')
    p.wait_for_selector('[data-a=lt]')
    help_close()
    p.click('[data-a=lt][data-k=deviz]')
    help_close()
    p.fill('[data-f="deviz.serie"]','DV')
    p.fill('[data-f="deviz.data"]','2026-06-11')
    p.select_option('[data-f="deviz.contractId"]','manual')
    p.fill('[data-f="deviz.contractNr"]','CT 15')
    p.fill('[data-f="deviz.contractData"]','2026-06-10')
    ref='nr. CT 15 din 10.06.2026'
    assert ref in p.inner_text('#dv-contract-info')
    p.click('[data-a=dv-fin]')
    if p.locator('#hs-v').count():
        p.get_by_text('Mai departe',exact=True).click()
    p.wait_for_selector('[data-a=pv-pdf]')
    assert ref in p.inner_text('#view')
    go('facturi')
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    for action,mode in [('fc-from-dev','det'),('fc-from-total','rand')]:
        p.click(f'[data-a={action}]')
        p.click('[data-m=ex-luc-4]')
        assert p.input_value('#fc-mo')==mode
        assert ref in p.inner_text('#mbox')
        if mode=='det':
            p.click('#mbox [data-m="0"]')
    p.click('#mbox [data-m="1"]')
    if p.get_by_text('Emite oricum',exact=True).count():
        p.get_by_text('Emite oricum',exact=True).click()
    p.wait_for_selector('[data-a=pv-pdf]')
    p.evaluate("""ref=>{
        const {S,fcTot,fcXml,docFactura,xFactura,devCalc,xDeviz}=exportTest();
        const L=S.luc.find(l=>l.id==='ex-luc-4'),f=S.fct.find(x=>x.lucId===L.id);
        if(f.mod!=='rand'||f.linii.length!==1||fcTot(f).tot!==devCalc(L).val)throw Error(JSON.stringify(f.linii));
        const dev='Deviz nr. DV '+L.deviz.nr+' din 11.06.2026';
        const xml=new DOMParser().parseFromString(fcXml(f),'application/xml');
        if(xml.getElementsByTagNameNS('*','Description')[0]?.textContent!==dev)throw Error('XML');
        const html=new DOMParser().parseFromString(docFactura(f),'text/html');
        if(![...html.querySelectorAll('td')].some(td=>td.textContent.includes(ref)&&td.querySelector('br + span')?.textContent===dev))throw Error('PDF');
        const rows=xFactura(f)[1],i=rows.findIndex(r=>String(r[1]).includes(ref));
        if(i<0||rows[i+1][1]!==dev||rows[i+1].length!==2)throw Error('Excel');
        for(const out of [fcXml(f),docFactura(f),JSON.stringify(xFactura(f)),JSON.stringify(xDeviz(L))])
            if(!out.includes(ref))throw Error('missing reference');
    }""",ref)
    go('facturi')
    p.click('[data-a=fc-from-total]')
    p.click('[data-m=ex-luc-4]')
    p.wait_for_selector('#mbox:has-text("deja factura")')
    p.click('#mbox [data-m="0"]')
    assert p.evaluate("exportTest().S.fct.filter(f=>f.lucId==='ex-luc-4').length")==1
    browser.close()
