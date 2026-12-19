// Adevio: site static + /api/plata, /api/licenta, /api/proba (abonamente, vezi plata.js) + /api/ai (citire bonuri cu Claude) + /api/anaf (date firmă după CUI, validare XML e-Factura). Cheia stă doar în secretul ANTHROPIC_API_KEY.
import*as P from './plata.js';
import {rezultatAdevio} from './statistici.js';
import*as S from './sync.js';import*as A from './arhiva.js';import*as R from './reamintiri.js';export {ContSync} from './cont-do.js';import {oblio,zilnic as oblioZilnic} from './oblio.js';import {curs,zilnic as cursZilnic} from './curs.js';import * as SPV from './spv.js';import {SARCINI} from './prompts.js';
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const MODEL='claude-sonnet-5-5',MODEL_IEFTIN='claude-haiku-5-5';
// preț în dolari pe milion de tokeni (intrare, ieșire), pentru costul afișat la comparare
const PRET={'claude-sonnet-5-5':[2,10],'claude-haiku-5-5':[0.1,0.5]};
async function apel(env,model,content,maxT=8000){const t0=Date.now();let r;
 try{r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify({model,max_tokens:maxT,messages:[{role:'user',content}]})})}catch(e){return{ok:false,status:0,detail:String(e),text:'',ms:Date.now()-t0,cost:0}}
 let d={};try{d=await r.json()}catch(e){}
 const u=d.usage||{},p=PRET[model]||[0,0],usd=((u.input_tokens||0)*p[0]+(u.output_tokens||0)*p[1])/1e6;
 return{ok:r.ok,status:r.status,detail:d?.error?.message||'',text:(d.content||[]).filter(c=>c.type==='text').map(c=>c.text).join(''),ms:Date.now()-t0,cost:{usd:+usd.toFixed(5),intrare:u.input_tokens||0,iesire:u.output_tokens||0}}}
// paginile unui PDF: obiectele /Page sau /Count din arborele de pagini, care e mai mare (PDF-urile comprimate le pot ascunde pe amândouă; atunci numărăm 1)
function paginiPdf(b64){try{const t=atob(String(b64||''));const m=t.match(/\/Type\s*\/Page(?!s)/g);const c=[...t.matchAll(/\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)|\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g)].map(x=>+(x[1]||x[2])||0);return Math.max(1,m?m.length:0,...c)}catch(e){return 1}}
// verificarea automată a unui bon citit: suma produselor trebuie să iasă cât totalul de pe document
function verificaBon(text){let o=null;try{const t=String(text||'').replace(/```json|```/g,'');o=JSON.parse(t.slice(t.indexOf('{'),t.lastIndexOf('}')+1))}catch(e){return{bun:false,motiv:'format'}}
 const L=Array.isArray(o?.linii)?o.linii:[];if(!L.length)return{bun:false,motiv:'fara_produse'};
 const suspect={bun:false,motiv:'nesigur',linii:L.length};
 if(typeof o.preturi_cu_tva!=='boolean'||L.some(l=>!l||!(l.cantitate>0)||l.cota_tva==null||l.sigur===false))return suspect;
 const tot=Number(o.total);if(!isFinite(tot)||tot<=0)return{bun:false,motiv:'fara_total',linii:L.length};
 const gr=new Map(),add=(rate,v)=>gr.set(+rate,(gr.get(+rate)||0)+Math.round(v*100));
 const delta=a=>a?.suma!=null&&a.suma>=0&&['reducere','majorare'].includes(a.tip)?(a.tip==='reducere'?-1:1)*a.suma:NaN;
 for(const l of L){
  if(l.ajustari&&!Array.isArray(l.ajustari))return suspect;
  const calc=l.pret_unitar==null?null:l.cantitate*l.pret_unitar+(l.ajustari||[]).reduce((s,a)=>s+delta(a),0);
  const v=l.valoare??calc;
  if(v==null||!(v>=0)||calc!=null&&Math.round(calc*100)!==Math.round(v*100))return suspect;
  add(l.cota_tva,v)
 }
 if(o.ajustari&&!Array.isArray(o.ajustari))return suspect;
 for(const a of o.ajustari||[]){
  if(a?.cota_tva==null||!isFinite(delta(a)))return suspect;
  add(a.cota_tva,delta(a))
 }
 let cents=0,vat=0;
 for(const [t,v] of gr){
  if(!(t>=0&&t<=100&&v>=0))return suspect;
  const tax=o.preturi_cu_tva?v-Math.round(v*100/(100+t)):Math.round(v*t/100);
  cents+=o.preturi_cu_tva?v:v+tax;vat+=tax
 }
 const dif=Math.abs(cents-Math.round(tot*100))/100;
 return{bun:dif===0&&(o.tva_total==null||Math.round(o.tva_total*100)===vat),motiv:'total',linii:L.length,suma:cents/100,total:tot,dif}}
export default{
 // fiecare rulare zilnică are cron-ul ei: o rulare = o limită de cereri externe (50 pe planul gratuit); vezi cron.js
 async scheduled(ev,env,ctx){const L=(n,p)=>ctx.waitUntil(p.catch(e=>console.log('cron '+n,String(e))));
  switch(ev.cron){
   case'*/15 * * * *':return L('lansare',P.reiaLansare(env));
   case'27 7 * * *':return L('rem',R.zilnic(env));
   case'37 7 * * *':return L('spv',SPV.zilnic(env));
   case'47 7 * * *':return L('oblio',oblioZilnic(env));
   default:L('curs',Promise.resolve(cursZilnic(env)));L('arhiva',A.zilnic(env));L('brevo',P.brevoViu(env))}},
 async email(message,env){try{await P.emailPrimit(message,env)}catch(e){console.log('email',String(e))}},
 async fetch(req,env,ctx){
  const url=new URL(req.url);
  // o singură adresă pentru Google: https://adevio.ro (fără www, fără workers.dev, fără .html)
  if(!url.pathname.startsWith('/api/')&&(req.method==='GET'||req.method==='HEAD')){
   // aplicația (/app/) nu se mută de pe www: datele din browser sunt legate de adresă și s-ar pierde; oricum nu e indexată
   const gazda=url.hostname,ok=gazda==='adevio.ro'||gazda==='localhost'||gazda==='127.0.0.1'||url.pathname.startsWith('/app/')||url.pathname==='/app'||url.pathname.startsWith('/fonts/')||url.pathname==='/feedback.js'; // fonturile și feedback.js le folosește și aplicația de pe www (fonturile nu se încarcă după o redirecționare pe alt domeniu)
   let cale=url.pathname;
   if(cale==='/index.html')cale='/';
   else if(cale==='/app/index.html')cale='/app/';
   else if(/^\/(?:ghid\/)?[a-z0-9-]+\.html$/.test(cale)&&!/^\/(404|admin)\.html$/.test(cale))cale=cale.slice(0,-5);
   if(!ok||cale!==url.pathname||(gazda==='adevio.ro'&&url.protocol==='http:')){const dest=(ok?url.origin.replace(/^http:/,'https:'):'https://adevio.ro')+cale+url.search;return Response.redirect(dest,301)}
  }
  if(url.pathname==='/api/ai/stare'){if(!env.COD_TEST||String(url.searchParams.get('cod')||'').trim()!==String(env.COD_TEST).trim())return J({error:'cod'},401);return J({server:true,cod_test_setat:!!env.COD_TEST,cheie_setata:!!env.ANTHROPIC_API_KEY,model:MODEL,ieftin:MODEL_IEFTIN,mod:String(env.AI_MOD||'sonnet')})}
  if(url.pathname==='/api/ai/test'){
   if(!env.COD_TEST||String(url.searchParams.get('cod')||'').trim()!==String(env.COD_TEST).trim())return J({ok:false,pas:'cod',mesaj:'Codul din adresă nu se potrivește cu COD_TEST.'},401);
   try{const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY||'','anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify({model:MODEL,max_tokens:10,messages:[{role:'user',content:'Răspunde doar: OK'}]})});
    let d={};try{d=await r.json()}catch(e){}
    return J({ok:r.ok,pas:'claude',status:r.status,raspuns:r.ok?(d.content||[]).map(c=>c.text||'').join(''):'',eroare:d?.error?.type||'',mesaj:d?.error?.message||''},r.ok?200:502)}
   catch(e){return J({ok:false,pas:'retea',mesaj:String(e)},502)}
  }
  if(url.pathname==='/api/sync'||url.pathname==='/api/sync/sterge'||url.pathname==='/api/problema'||url.pathname==='/api/cont'||url.pathname==='/api/oblio'){
   if(req.method!=='POST')return J({error:'metoda'},405);
   try{if(url.pathname==='/api/sync')return await S.sync(req,env);if(url.pathname==='/api/sync/sterge')return await S.sterge(req,env);if(url.pathname==='/api/cont')return await S.cont(req,env);if(url.pathname==='/api/oblio')return await oblio(req,env);return await S.problema(req,env)}catch(e){console.log('sync',String(e));return J({error:'server',detail:String(e.message||e).slice(0,200)},502)}
  }
  if(url.pathname.startsWith('/api/backup/')&&(req.method==='GET'||req.method==='HEAD'))return await P.descarcaBackup(env,url.pathname.slice(12));
  if(url.pathname.startsWith('/api/plata/')||url.pathname==='/api/licenta'||url.pathname==='/api/licenta/muta'||url.pathname==='/api/licenta/confirma'||url.pathname==='/api/proba'||url.pathname.startsWith('/api/feedback')||url.pathname==='/api/anunta'){
   const r=url.pathname;
   try{
    if(r==='/api/plata/stare')return P.stare(env);
    if(r==='/api/feedback/lista'){let b={};try{b=await req.json()}catch(e){}if(!env.COD_TEST||String(b.code||'').trim()!==String(env.COD_TEST).trim()||!env.LIC)return J({error:'cod'},401);const out=[];for(const k of await P.ultimele(env,'fb',100))out.push(JSON.parse(await env.LIC.get(k.name)||'{}'));return J({feedback:out})}
    if(r==='/api/licenta/confirma')return await P.confirma(req,env,url);
    if(req.method!=='POST'&&r!=='/api/plata/sesiune')return J({error:'metoda'},405);
    if(r==='/api/plata/webhook')return await P.webhook(req,env);
    if(r==='/api/plata/checkout')return await P.checkout(req,env);
    if(r==='/api/plata/sesiune')return await P.sesiune(url,env);
    if(r==='/api/plata/portal')return await P.portal(req,env);
    if(r==='/api/plata/opreste')return await P.opreste(req,env,false);
    if(r==='/api/plata/reporneste')return await P.opreste(req,env,true);
    if(r==='/api/plata/admin')return await P.admin(req,env);
    if(r==='/api/plata/retragere')return await P.retragere(req,env);if(r==='/api/plata/backup')return await P.backupEmail(req,env);
    if(r==='/api/licenta')return rezultatAdevio(env,ctx,r,await P.licenta(req,env));
    if(r==='/api/licenta/muta')return await P.muta(req,env);
    if(r==='/api/proba')return rezultatAdevio(env,ctx,r,await P.proba(req,env,ctx));
    if(r==='/api/feedback')return await P.feedback(req,env);
    if(r==='/api/anunta')return rezultatAdevio(env,ctx,r,await P.anunta(req,env));
   }catch(e){console.log('plata',r,String(e));return J({error:'server',detail:String(e.message||e).slice(0,200)},502)}
   return J({error:'necunoscut'},404);
  }
  if(url.pathname==='/api/curs'&&req.method==='GET')return await curs(req,env);
  if(url.pathname==='/api/spv'||url.pathname==='/api/spv/callback'){try{return await SPV.spv(req,env)}catch(e){console.log('spv',String(e));return J({error:'server'},502)}}
  if(url.pathname==='/api/anaf/cui'||url.pathname==='/api/anaf/valid'){
   if(req.method!=='POST')return J({error:'metoda'},405);
   let b;try{b=await req.json()}catch(e){return J({error:'cerere'},400)}
   if(!(await P.auth(env,b.code)).ok)return J({error:'cod'},401);
   const H={'user-agent':'Adevio/1.0 (+https://adevio.ro)','accept':'application/json'};
   if(url.pathname==='/api/anaf/cui'){
    const cui=String(b.cui||'').replace(/\D/g,'');if(!cui||cui.length>10)return J({error:'cui'},400);
    let r;try{r=await fetch('https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva',{method:'POST',headers:{...H,'content-type':'application/json'},body:JSON.stringify([{cui:+cui,data:new Date().toISOString().slice(0,10)}])})}catch(e){return J({error:'retea',detail:String(e)},502)}
    const t=await r.text();let d=null;try{d=JSON.parse(t)}catch(e){}
    console.log('anaf cui',r.status);
    if(!r.ok||!d)return J({error:'anaf',status:r.status,detail:t.slice(0,200)},502);
    const f=(d.found||[])[0];if(!f)return J({found:false});
    const g=f.date_generale||{},a=f.adresa_sediu_social||{},v=f.inregistrare_scop_Tva||{};
    const strada=[a.sdenumire_Strada,a.snumar_Strada?('nr. '+a.snumar_Strada):'',a.sdetalii_Adresa].filter(x=>String(x||'').trim()).join(', ');
    return J({found:true,cui:String(g.cui||cui),nume:g.denumire||'',regcom:g.nrRegCom||'',adresa:g.adresa||'',strada,localitate:a.sdenumire_Localitate||'',judet:a.sdenumire_Judet||'',judetCod:a.scod_JudetAuto||'',codPostal:a.scod_Postal||g.codPostal||'',tel:g.telefon||'',tva:!!v.scpTVA,efactura:!!g.statusRO_e_Factura,stare:g.stare_inregistrare||''});
   }
   const xml=String(b.xml||'');if(!xml||xml.length>2e6)return J({error:'xml'},400);
   let r;try{r=await fetch('https://webservicesp.anaf.ro/prod/FCTEL/rest/validare/FACT1',{method:'POST',headers:{...H,'content-type':'text/plain'},body:xml})}catch(e){return J({error:'retea',detail:String(e)},502)}
   const t=await r.text();let d=null;try{d=JSON.parse(t)}catch(e){}
   console.log('anaf valid',r.status);
   if(!r.ok||!d)return J({error:'anaf',status:r.status,detail:t.slice(0,300)},502);
   return J({stare:d.stare||'',mesaje:(d.Messages||d.messages||[]).map(m=>m.message||m.mesaj||JSON.stringify(m)),trace:d.trace_id||''});
  }
  if(url.pathname==='/api/ai'){
   if(req.method!=='POST')return J({error:'metoda'},405);
   let b;try{b=await req.json()}catch(e){return J({error:'cerere'},400)}
   if(!env.COD_TEST&&!env.LIC)return J({error:'lipsa_cod_server'},500);
   if(!env.ANTHROPIC_API_KEY)return J({error:'lipsa_cheie_server'},500);
   const A=await P.auth(env,b.code);
   if(!A.ok)return J({error:A.motiv==='expirat'?'expirat':'cod'},A.motiv==='expirat'?402:401);
   const U=await P.citiri(env,A);
   const imgs=Array.isArray(b.images)?b.images.slice(0,4):[];
   // o citire = o poză sau un PDF de până la 3 pagini (un PDF mai lung numără câte o citire la fiecare 3 pagini)
   const nCit=Math.max(1,imgs.reduce((s,i)=>s+(i.media_type==='application/pdf'?Math.max(1,Math.ceil(paginiPdf(i.data)/3)):1),0));
   const size=imgs.reduce((s,i)=>s+String(i.data||'').length,0);
   if(size>9e6)return J({error:'mare'},413);
   // textul pentru AI îl alege serverul după „sarcina” (prompts.js); aplicația nu mai poate trimite orice text
   const SC=SARCINI[b.sarcina];let prompt,maxT;
   if(SC){prompt=SC.prompt(b);maxT=SC.max;if(!prompt||(SC.img&&!imgs.length))return J({error:'cerere'},400)}
   else return J({error:'versiune'},400) // fără sarcină cunoscută nu trimitem nimic la AI (versiunile vechi ale aplicației primesc „reîncarcă”)
   const content=[...imgs.map(i=>i.media_type==='application/pdf'?({type:'document',source:{type:'base64',media_type:'application/pdf',data:String(i.data||'')}}):({type:'image',source:{type:'base64',media_type:/^image\/(jpeg|png|webp|gif)$/.test(i.media_type)?i.media_type:'image/jpeg',data:String(i.data||'')}})),{type:'text',text:prompt}];
   const bon=b.sarcina==='bon_v2';
   const R=await P.rezerva(env,A,U,nCit);
   if(!R.ok)return J({error:'limita',citiri:{...U,folosite:R.cur},plan:A.plan,necesare:nCit},429);
   // comparare Sonnet / Haiku pe același document: doar cu codul de test (pentru verificarea calității)
   if(bon&&b.compara&&A.plan==='test'){
    const[x,y]=await Promise.all([apel(env,MODEL,content,maxT),apel(env,MODEL_IEFTIN,content,maxT)]);
    if(!x.ok&&!y.ok){await P.elibereaza(R,nCit);return J({error:'ai',status:x.status,detail:x.detail},502)}
    const vx=verificaBon(x.text),vy=verificaBon(y.text);
    try{await P.dupaApel(env,A,R,nCit)}catch(e){}
    return J({text:x.ok?x.text:y.text,model:x.ok?MODEL:MODEL_IEFTIN,comparatie:[{model:MODEL,nume:'Sonnet (acum)',ok:x.ok,text:x.text,ms:x.ms,cost:x.cost,verif:vx},{model:MODEL_IEFTIN,nume:'Haiku (mai ieftin)',ok:y.ok,text:y.text,ms:y.ms,cost:y.cost,verif:vy,arTrimiteLaSonnet:!vy.bun}]});
   }
   // AI_MOD: „sonnet” (implicit, ca până acum) sau „auto” = bonurile le citește întâi Haiku; dacă totalul nu se potrivește, recitește automat Sonnet
   const auto=String(env.AI_MOD||'sonnet')==='auto'&&bon;
   let r=await apel(env,auto?MODEL_IEFTIN:MODEL,content,maxT),folosit=auto?MODEL_IEFTIN:MODEL,recitit=false;
   if(auto&&(!r.ok||!verificaBon(r.text).bun)){const r2=await apel(env,MODEL,content,maxT);if(r2.ok||!r.ok){r=r2;folosit=MODEL;recitit=true}}
   console.log('ai',folosit,recitit?'recitit':'',r.status,size,r.cost);
   if(!r.ok){await P.elibereaza(R,nCit);return J({error:'ai',status:r.status,detail:r.detail},502)}
   const text=r.text;
   try{await P.dupaApel(env,A,R,nCit)}catch(e){console.log("numara",String(e))}
   return J({text,model:folosit,recitit,citiri:A.limita!=null?{...U,folosite:R.rez?R.cur:U.folosite+nCit}:null});
  }
  return env.ASSETS.fetch(req);
 }
};
