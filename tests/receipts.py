"""Run with python tests/receipts.py (Playwright and Chromium). No network or real data."""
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
        hook = """window.exportTest=()=>({S,newLuc,newFc,fcCli,fcFurn,docDeviz,xDeviz,xFactura,xlsBook,docFactura,fcXml,fcLines,fcTot,devCalc,bonImport,bonControl,saveDoc,read:async(data,id)=>{AI={json:async()=>data};DD={...newDoc(id),file:new File(["test"],"test.jpg"),manual:true};view="documente";await readAI();return DD}});"""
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
    print(p.evaluate("""async()=>{
      const {S,newLuc,newFc,fcCli,fcFurn,docDeviz,xDeviz,xFactura,xlsBook,docFactura,fcXml,fcLines,fcTot,devCalc,bonImport,bonControl,saveDoc,read}=exportTest();
      const check=(v,m)=>{if(!v)throw Error(JSON.stringify(m))};
      const line=(t,p,q=1)=>({denumire:'Cablu '+t,cantitate:q,um:'m',pret_unitar:p,cota_tva:t});
      const red=(t,s)=>({tip:'reducere',cota_tva:t,suma:s});
      const fee=(t,s)=>({tip:'majorare',motiv:'Transport',cota_tva:t,suma:s});
      const base={moneda:'RON',tip:'factura',nr:'T1',furnizor:'Exemplu',preturi_cu_tva:false,linii:[line(21,100),line(11,100)],ajustari:[red(21,20)],total:207.80,tva_total:27.80};
      let id=0;
      async function run(data,payer=true){
        S.set.tvaOn=payer;
        const L=newLuc();L.id='test'+(++id);L.deviz.adaos=0;L.deviz.opt={mat:true,man:false,depl:false};
        const d=await read(data,L.id);
        const ctrl=bonControl(d);
        check(!ctrl.errors.length&&!ctrl.warnings.length,ctrl);
        check(document.querySelector('#bon-control'),document.body.innerText.slice(0,200));
        check(await saveDoc(),'save');
        const c=devCalc(L);
        check(c.val===data.total&&c.totT===(payer?data.tva_total:0),c);
        for(const mode of ['det','rand']){
          const f={...newFc(L),furn:fcFurn(),cli:fcCli(L),linii:fcLines(L,mode)};
          const t=fcTot(f);
          check(t.tot===c.val&&t.T===c.totT,t);
          const xml=new DOMParser().parseFromString(fcXml(f),'application/xml');
          check(!xml.querySelector('parsererror')&&+xml.querySelector('PayableAmount').textContent===t.tot,fcXml(f));
          if(mode==='det'&&id===1){
            check(t.grp.some(g=>g.cota===21&&g.baza===80&&g.tva===16.8),t);
            for(const out of [docDeviz(L),docFactura(f),JSON.stringify(xDeviz(L)),JSON.stringify(xFactura(f)),fcXml(f)])check(out.includes('preț cu reducere 20,00 lei'),out.slice(0,120));
          }
          if(mode==='det'&&id===3)check(f.linii[0].den.includes('24,20 lei cu TVA'),f.linii);
          if(mode==='det'&&id===4){
            const blob=await xlsBook([xDeviz(L),xFactura(f)]);
            const wb=XLSX.read(await blob.arrayBuffer(),{type:'array'});
            for(const sheet of Object.values(wb.Sheets))check(Object.values(sheet).some(c=>c.v===33.33333333),'Excel file');
            check(+xml.querySelector('PriceAmount').textContent===33.33333333,'price');
            for(const out of [xDeviz(L),xFactura(f)])check(JSON.stringify(out).includes('33.33333333'),'Excel');
          }
        }
      }
      await run(base);
      await run({...base,linii:[{...line(21,120),valoare:100,ajustari:[red(21,10),red(21,11),fee(21,1)]},line(11,100)],ajustari:[fee(21,10),red(11,5)],total_fara_tva:205,total:238.55,tva_total:33.55,avans:50,rotunjire:-0.05,de_plata:188.50});
      await run({...base,preturi_cu_tva:true,linii:[line(21,121),line(11,111)],ajustari:[red(21,24.2)]});
      await run({...base,linii:[line(21,34,3)],ajustari:[red(21,2)],total:121,tva_total:21});
      await run(base,false);
      await run({...base,linii:[line(0,100),line(21,50),line(21,50)],total:196.8,tva_total:16.8});
      await run({...base,linii:[line(21,100,1.235)],ajustari:[],total:149.44,tva_total:25.94});
      for(const data of [{moneda:'EUR'},{linii:[line(null,100)]},{linii:[line(21,-10)]}]){
        const d=await read({...base,...data},'bad');
        check(bonControl(d).errors.length&&!(await saveDoc()),data)
      }
      for(const data of [{total:200},{tva_total:32},{ajustari:[red(null,20)]},{tva_pe_cote:[{cota_tva:21,baza:90,tva:18.9}]}]){
        check(bonControl(bonImport({...base,...data})).warnings.length,data)
      }
      return 'OK: 7 imports, detailed and grouped invoices, 7 invalid or uncertain inputs';
    }"""))
    browser.close()
