"""Run with python tests/contracts.py (Playwright and Chromium). No network or real data."""
import base64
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
        hook = "window.exportTest=()=>({S,xDeviz,xFactura,docDeviz,docFactura,devCalc,fcTot,fcXml,fcLines,dvContract,go,put,newDof,pdfBlob,xlsBook,current:PV?.fct,feFromDof,dofContractSource,dofInvoiceRefs});"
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
    def export(label):
        if not os.getenv('PRINT_FOLDER'):
            return
        files=p.evaluate("""async()=>{
            const {S,pdfBlob,xlsBook,xFactura,current}=exportTest();
            const f=S.fct.find(x=>x.id===current);
            const read=b=>new Promise(resolve=>{const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.readAsDataURL(b)});
            return [await read(await pdfBlob()),await read(await xlsBook([xFactura(f)]))];
        }""")
        for ext,data in zip(['pdf','xlsx'],files):
            (Path(os.environ['PRINT_FOLDER'])/(label+'.'+ext)).write_bytes(base64.b64decode(data))
    export('total')
    go('facturi')
    p.click('[data-a=fc-from-total]')
    p.click('[data-m=ex-luc-4]')
    p.wait_for_selector('#mbox:has-text("deja factura")')
    p.click('#mbox [data-m="0"]')
    assert p.evaluate("exportTest().S.fct.filter(f=>f.lucId==='ex-luc-4').length")==1
    def emit():
        p.wait_for_selector('#mbox [data-m="1"]:visible,[data-a=pv-pdf]')
        if p.get_by_text('Emite oricum',exact=True).count():
            p.get_by_text('Emite oricum',exact=True).click()
        p.wait_for_selector('[data-a=pv-pdf]')
    p.evaluate("""async()=>{
        const {S,put,newDof}=exportTest();
        const L=S.luc.find(l=>l.id==='ex-luc-5');
        const ct=S.ctr.find(c=>c.lucId===L.id&&c.tip!=='aa');
        await put({...ct,serie:'PRESTARI',nr:'2026-123456789-ABCDEF',data:'2026-02-01'});
        await put({...L,deviz:{...L.deviz,serie:'DV-EXEMPLU-2026',nr:123456,data:'2026-02-10'}});
        const d={...newDof(),id:'test-offer',serie:'OFERTA-2026',nr:987654,data:'2026-03-01',
            clientId:L.clientId,client:S.cli.find(c=>c.id===L.clientId),lucId:L.id,
            linii:[{den:'Radiator din oțel',um:'buc',cant:4,pu:280,tva:21}],valTot:2500};
        await put(d);
    }""")
    go('facturi')
    p.click('[data-a=fc-from-dev]')
    p.click('[data-m=ex-luc-5]')
    p.click('#mbox [data-m="1"]')
    emit()
    def verify(dev,ct):
        p.evaluate("""([dev,ct])=>{
            const {S,current,xFactura,fcXml,docFactura}=exportTest();
            const f=S.fct.find(x=>x.id===current);
            for(const out of [docFactura(f),fcXml(f),JSON.stringify(xFactura(f))])
                if(!out.includes(ct)||!out.includes(dev))throw Error(out.slice(-450));
        }""",[dev,ct])
    contract='nr. PRESTARI 2026-123456789-ABCDEF din 01.02.2026'
    verify('DV-EXEMPLU-2026 123456',contract)
    export('detaliata')
    go('facturi')
    p.click('[data-a=fc-from-dof]')
    p.click('[data-m=test-offer]')
    assert contract in p.inner_text('#dv-contract-info')
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth")
    p.click('[data-a=fe-emit]')
    emit()
    verify('OFERTA-2026 987654',contract)
    assert p.evaluate("exportTest().fcTot(exportTest().S.fct.find(f=>f.dofId==='test-offer')).tot")==2500
    export('oferta')
    # Standalone offer, materials only. Never assign a contract by client name alone.
    p.evaluate("""()=>{
        const {S,feFromDof,dofContractSource,dofInvoiceRefs,dvContract,xFactura,docFactura,fcXml}=exportTest();
        const d={...S.dof.find(d=>d.id==='test-offer'),id:'standalone',lucId:null,valTot:0};
        S.dof.push(d);
        const f=feFromDof(d),link=dvContract(dofContractSource(f));
        if(!link.contracts.length||link.ref||!link.error)throw Error('Ambiguous contract');
        for(const key of ['none','manual',link.contracts[0].id]){
            const bill=structuredClone(f);
            Object.assign(bill.deviz,{contractId:key,contractNr:'EXT-12',contractData:'2026-03-04'});
            const {ref,error}=dvContract(dofContractSource(bill));
            if(error||!!ref!==(key!=='none'))throw Error(key);
            dofInvoiceRefs(bill);
            bill.furn=S.fct[0].furn;bill.nr=100;
            if(bill.linii[0].den!=='Radiator din oțel'||bill.linii.length!==1)throw Error('Item changed');
            for(const out of [docFactura(bill),JSON.stringify(xFactura(bill)),fcXml(bill)]){
                if(!out.includes('987654')||(ref&&!out.includes(ref)))throw Error('Missing document');
                if(!ref&&out.includes('Contract nr.'))throw Error('Unexpected contract');
            }
        }
        S.dof.pop();
    }""")
    browser.close()
