"""Run with python tests/financial.py (Playwright and Chromium). No network or real data."""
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
        hook = """window.financeTest = () => ({
            S, newLuc, devCalc, fcLines, fcTot, fcRest, feTot, fcXml, xFactura,
            xDeviz, fcFurn, fcCli, incForm, put, nid, ofCalc, ctLucVal,
            evalc, scaraCalc, CV, docOfertaBody, fcAjust, ajSig, feLines, feFromFct, fcAvLine, docFactura, docContract, ctTrHtml, acCalc, AC, svOut
        });"""
        return route.fulfill(content_type="text/html", body=path.read_text().replace(
            "const tvaOn=", hook + "const tvaOn=", 1))
    route.fulfill(path=path)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=which('chromium'))
    p = browser.new_page(service_workers='block', locale='ro-RO')
    p.set_default_timeout(4000)
    p.route("**/*", serve)
    p.goto(origin + "app/index.html")
    p.wait_for_function("window.financeTest && financeTest().S.fct.length > 0")
    p.evaluate("""async () => {
        const {S,newLuc,devCalc,fcLines,fcTot,feTot,fcXml,xFactura,xDeviz,
               fcFurn,fcCli,incForm,put,nid,fcRest}=financeTest();
        const eq=(x,y)=>{if(x!==y)throw Error(x+' != '+y)};
        const job=newLuc();
        job.id=nid('luc');job.client.nume='Client fictiv';
        Object.assign(job.deviz,{opt:{manMod:'suma'},manSuma:0,adaos:15,nr:417,
            manual:[{den:'Cablu',um:'m',cant:100,pu:2.33,tva:21}]});
        const bill={...S.fct[0],id:nid('fct'),nr:417,tip:'normal',inc:[],
            cli:fcCli(job),furn:fcFurn(),linii:fcLines(job,'det'),lucId:job.id};
        eq(devCalc(job).val,324.28);
        eq(fcTot(bill).tot,324.28);
        eq(xDeviz(job)[1].at(-1)[5].v,324.28);
        const row={den:'Piesă',um:'buc',cant:1,pu:10.02,tva:21};
        for(const [n,total] of [[2,24.25],[10,121.24],[100,1212.42]]){
            const f={...bill,linii:Array(n).fill(row)};
            eq(feTot(f).tot,total);
            eq(fcTot(f).tot,total);
            eq(xFactura(f)[1].at(-1)[5].v,total);
            const xml=new DOMParser().parseFromString(fcXml(f),'application/xml');
            eq(Number(xml.getElementsByTagNameNS('*','PayableAmount')[0].textContent),total);
        }
        eq(feTot({linii:[{...row,pu:'10,02'}, {...row,tva:11}]}).tot,23.24);
        for(const on of [false,true]){
            S.set.tvaOn=on;
            for(const adaos of [0,15,20]){
                Object.assign(job.deviz,{adaos,manual:[row,row,{...row,tva:11}],manSuma:10.02});
                const f={furn:fcFurn(),linii:fcLines(job,'det')};
                eq(devCalc(job).val,fcTot(f).tot);
            }
        }
        Object.assign(job.deviz,{adaos:0,manSuma:250,manual:[{...row,cant:2.5,pu:40}]});
        bill.linii=fcLines(job,'det');
        eq(fcTot(bill).tot,423.5);
        await put(job);await put(bill);
        const credit={...bill,tip:'storno',id:nid('fct'),nr:418,stOf:{id:bill.id},
                      linii:[{...row,cant:-1,pu:40}]};
        await put(credit);
        eq(fcRest(bill),375.10);
        eq(fcRest({...bill,inc:[{suma:100}]}),275.10);
        window.testBill=bill;
        void incForm(bill);
    }""")
    amount = p.locator('#in-s')
    assert amount.input_value() == '375,1'
    amount.fill("423,50")
    p.locator('#mbox [data-m=ok]').click()
    assert amount.is_visible() and p.evaluate('testBill.inc.length') == 0
    amount.fill('100')
    p.locator('#mbox').get_by_text('Bancă', exact=True).click()
    p.locator('#mbox [data-m=ok]').click()
    p.wait_for_function('financeTest().fcRest(testBill)===275.1')
    p.evaluate('void financeTest().incForm(testBill)')
    assert amount.input_value() == '275,1'
    p.locator('#mbox').get_by_text('Bancă', exact=True).click()
    p.locator('#mbox [data-m=ok]').click()
    p.wait_for_function('financeTest().fcRest(testBill)===0')
    print("OK: deviz, TVA, Excel, XML, storno, încasări")
    # Factura trebuie să aibă exact totalul devizului, și când totalul nu se poate obține dintr-o bază cu 2 zecimale.
    adjusted = p.evaluate("""() => {
        const {S,newLuc,devCalc,fcLines,fcTot,fcXml,xFactura,fcFurn,fcCli,feLines,feFromFct,
               fcAjust,ajSig,fcAvLine,docFactura}=financeTest();
        const eq=(x,y,m)=>{if(x!==y)throw Error(m+': '+x+' != '+y)},r2=n=>Math.round(n*100)/100;
        S.set.tvaOn=true;
        const job=newLuc();job.client.nume='Client fictiv';let n=0;
        const manual=[{den:'Gresie',um:'mp',cant:8,pu:65.29,tva:21},{den:'Faianță',um:'mp',cant:22,pu:49.17,tva:21},
            {den:'Adeziv',um:'sac',cant:8,pu:38.02,tva:21},{den:'Chit',um:'buc',cant:3,pu:33.74,tva:21}];
        for(const rows of [manual,[...manual,{den:'Carte',um:'buc',cant:3,pu:10.02,tva:11}],[]])
        for(let val=3000;val<=9000;val+=rows.length?7:13)for(const b of [0,.37]){
            const v=r2(val+b);Object.assign(job.deviz,{opt:{man:true,manMod:'dif'},val:v,nr:1,manual:rows});
            const c=devCalc(job);eq(c.val,v,'deviz');
            for(const mod of ['det','rand']){
                const f={...S.fct[0],nr:1,tip:'normal',cli:fcCli(job),furn:fcFurn(),linii:fcLines(job,mod)},t=fcTot(f);
                eq(t.tot,v,'factura '+mod);
                const aj=f.linii.filter(l=>l.tvaAj);if(aj.length)n++;
                // TVA-ul pe cotă rămâne la cel mult 2 bani de baza × cota
                for(const g of t.grp)if(Math.abs(g.tva-g.baza*g.cota/100)>.0251)throw Error('TVA prea departe '+v);
                const X=new DOMParser().parseFromString(fcXml(f),'application/xml'),q=k=>[...X.getElementsByTagNameNS('*',k)].map(e=>Number(e.textContent));
                eq(q('PayableAmount')[0],v,'XML');eq(q('TaxAmount')[0],r2(q('TaxAmount').slice(1).reduce((a,x)=>a+x,0)),'XML TVA');
                eq(r2(q('TaxExclusiveAmount')[0]+q('TaxAmount')[0]),v,'XML sumă');
                const R=xFactura(f)[1];eq(R.at(-1)[5].v,v,'Excel');
                eq(r2(R.filter(x=>x[7]&&x[7].f).reduce((a,x)=>a+x[7].v,0)),t.T,'Excel TVA pe rânduri');
                // stornare completă, în oglindă, și duplicat
                const st={...f,tip:'storno',linii:fcAjust(f.linii.map(l=>({...l,cant:-l.cant})),true,-t.tot)};eq(fcTot(st).tot,r2(-v),'storno');
                const d=feFromFct(f);eq(fcTot({...f,linii:feLines(d,true)}).tot,v,'duplicat');
                d.linii[0].pu=r2(d.linii[0].pu+10);if(feLines(d,true).some(l=>l.tvaAj))throw Error('ajustare rămasă după modificare');
            }
            const av=fcAvLine(job,{avNr:1},String(v).replace('.',','));eq(fcTot({furn:fcFurn(),linii:av}).tot,v,'avans');
        }
        return n}""")
    assert adjusted > 0
    print("OK: factura = devizul la ban;", adjusted, "cazuri cu ajustare de TVA")
    extra = p.evaluate("""async () => {
        const {S,evalc,scaraCalc,CV,docOfertaBody,docContract,ctTrHtml,acCalc,
               AC,svOut,ofCalc,ctLucVal,devCalc,put}=financeTest();
        const job=structuredClone(S.luc.find(j=>j.id===testBill.lucId));
        Object.assign(job.oferta,{model:'det',linii:[{den:'Cablu',cant:5,pu:50}],
            opt:{man:true,manMod:'ore',depl:true,deplMod:'km'},
            tarifOra:75,ore:3,deplKm:10,deplTarif:2.5});
        await put(job);
        const contract={lucId:job.id,client:job.client,nr:123,
            text:'Contract [[Nume client]] [[Valoare totală]]\\n[[Tabel tranșe]]',
            transe:[{den:'Avans',proc:50},{den:'Sold',proc:50}]};
        const plain=html=>new DOMParser().parseFromString(html,'text/html').body.innerText;
        const summary={offer:ofCalc(job).tot,offerDoc:plain(docOfertaBody(job,false)).includes('500,00'),
            contract:plain(docContract(contract)).slice(0,200),instalments:plain(ctTrHtml(contract))};
        const table=(total,parts)=>plain(ctTrHtml({...contract,vals:{'Valoare totală':total},
            transe:parts.map((proc,i)=>({den:'Tranșa '+i,proc}))}));
        summary.custom=table('1.234,56',[25,75]);
        summary.odd=table('100,01',[50,50]);
        summary.fixed=plain(ctTrHtml({...contract,transe:[{den:'Fix',suma:'50,00'}]}));
        summary.fallback=ctLucVal({...job,deviz:{},id:'offer-only'});
        job.deviz.manual[0].tva=11;
        summary.mixed=[devCalc(job).totF,devCalc(job).val,ctLucVal(job)];
        Object.assign(CV,{H:280,L:420,h:17.5,t:20});
        const r=scaraCalc().best;
        summary.stairs=[r.n,r.h,r.g,r.bl];
        Object.assign(CV,{sh:'camera',u:'cm',a:500,b:400,c:250,d:3});
        summary.room=plain(svOut());
        Object.assign(AC,{tip:'2',L:10,l:8,s:0,h:3,pier:10});
        const roof=acCalc();
        summary.roof=[roof.area,roof.ar,roof.raf];
        summary.math=['2+3*4','(2+3)*4','100+21%','2,5*4','1/0','1,2,3+1','1..2','2,3.4','1 2','2 + 3','0,5 + ,5','-1,2*5'].map(evalc);
        return summary;
    }""")
    assert extra["offer"] == 500 and extra["offerDoc"]
    assert extra["stairs"] == [16, 17.5, 28, 63]
    assert all(x in extra["room"] for x in ["20 m²", "18 m", "42 m²", "50 m³"])
    assert [round(v, 2) for v in extra["roof"]] == [100, 110, 5]
    assert extra["math"][:5] == [14, 20, 121, 10, None]
    print("OK: ofertă, scară, cameră, acoperiș, operații de bază")
    assert "423,50" in extra["contract"]
    assert extra["instalments"].count("211,75") == 2 and "423,50" in extra["instalments"]
    assert "308,64" in extra["custom"] and "925,92" in extra["custom"]
    assert "50,01" in extra["odd"] and "50,00" in extra["odd"] and "100,01" in extra["odd"]
    assert "50,00" in extra["fixed"]
    assert extra["fallback"]["tot"] == "500,00"
    assert extra["mixed"] == [350, 413.5, {"tot": "413,50", "fara": "350,00"}]
    assert extra["math"][5:] == [None, None, None, None, 5, 1, -6]
    print("OK: tranșe procentuale și fixe, cote mixte, expresii invalide")
    p.goto(origin + "app/index.html#calc")
    p.reload()
    p.get_by_text("Am înțeles", exact=True).first.click()
    field = p.locator("#cx")
    field.fill("1,2,3+1")
    field.press("Enter")
    assert p.locator("#cr").inner_text() == "Expresie invalidă"
    field.fill("12+")
    p.locator('[data-ck="="]').click()
    assert p.locator("#cr").inner_text() == "Expresie invalidă"
    field.fill("2,5*4")
    field.press("Enter")
    assert field.input_value() == "10"
    browser.close()
