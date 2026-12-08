// Adevio: site static + /api/plata, /api/licenta, /api/proba (abonamente, vezi plata.js) + /api/ai (citire bonuri cu Claude) + /api/anaf (date firmă după CUI, validare XML e-Factura). Cheia stă doar în secretul ANTHROPIC_API_KEY.
import*as P from './plata.js';
import*as S from './sync.js';import {oblio} from './oblio.js';
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const MODEL='claude-sonnet-5-5';
export default{
 async email(message,env){try{await P.emailPrimit(message,env)}catch(e){console.log('email',String(e))}},
 async fetch(req,env){
  const url=new URL(req.url);
  // o singură adresă pentru Google: https://adevio.ro (fără www, fără workers.dev, fără .html)
  if(!url.pathname.startsWith('/api/')&&(req.method==='GET'||req.method==='HEAD')){
   // aplicația (/app/) nu se mută de pe www: datele din browser sunt legate de adresă și s-ar pierde; oricum nu e indexată
   const gazda=url.hostname,ok=gazda==='adevio.ro'||gazda==='localhost'||gazda==='127.0.0.1'||url.pathname.startsWith('/app/')||url.pathname==='/app';
   let cale=url.pathname;
   if(cale==='/index.html')cale='/';
   else if(cale==='/app/index.html')cale='/app/';
   else if(/^\/(?:ghid\/)?[a-z0-9-]+\.html$/.test(cale)&&!/^\/(404|admin)\.html$/.test(cale))cale=cale.slice(0,-5);
   if(!ok||cale!==url.pathname||(gazda==='adevio.ro'&&url.protocol==='http:')){const dest=(ok?url.origin.replace(/^http:/,'https:'):'https://adevio.ro')+cale+url.search;return Response.redirect(dest,301)}
  }
  if(url.pathname==='/api/ai/stare')return J({server:true,cod_test_setat:!!env.COD_TEST,cheie_setata:!!env.ANTHROPIC_API_KEY,model:MODEL});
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
  if(url.pathname.startsWith('/api/plata/')||url.pathname==='/api/licenta'||url.pathname==='/api/proba'||url.pathname.startsWith('/api/feedback')){
   const r=url.pathname;
   try{
    if(r==='/api/plata/stare')return P.stare(env);
    if(r==='/api/feedback/lista'){let b={};try{b=await req.json()}catch(e){}if(!env.COD_TEST||String(b.code||'').trim()!==String(env.COD_TEST).trim()||!env.LIC)return J({error:'cod'},401);const l=await env.LIC.list({prefix:'fb:',limit:200});const out=[];for(const k of l.keys.slice(-100))out.push(JSON.parse(await env.LIC.get(k.name)||'{}'));return J({feedback:out.reverse()})}
    if(req.method!=='POST'&&r!=='/api/plata/sesiune')return J({error:'metoda'},405);
    if(r==='/api/plata/webhook')return await P.webhook(req,env);
    if(r==='/api/plata/checkout')return await P.checkout(req,env);
    if(r==='/api/plata/sesiune')return await P.sesiune(url,env);
    if(r==='/api/plata/portal')return await P.portal(req,env);
    if(r==='/api/plata/opreste')return await P.opreste(req,env,false);
    if(r==='/api/plata/reporneste')return await P.opreste(req,env,true);
    if(r==='/api/plata/admin')return await P.admin(req,env);
    if(r==='/api/licenta')return await P.licenta(req,env);
    if(r==='/api/proba')return await P.proba(req,env);
    if(r==='/api/feedback')return await P.feedback(req,env);
   }catch(e){console.log('plata',r,String(e));return J({error:'server',detail:String(e.message||e).slice(0,200)},502)}
   return J({error:'necunoscut'},404);
  }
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
   if(A.limita!=null&&U.folosite>=A.limita+U.extra)return J({error:'limita',citiri:U,plan:A.plan},429);
   const imgs=Array.isArray(b.images)?b.images.slice(0,4):[];
   const size=imgs.reduce((s,i)=>s+String(i.data||'').length,0);
   if(size>9e6)return J({error:'mare'},413);
   const content=[...imgs.map(i=>i.media_type==='application/pdf'?({type:'document',source:{type:'base64',media_type:'application/pdf',data:String(i.data||'')}}):({type:'image',source:{type:'base64',media_type:/^image\/(jpeg|png|webp|gif)$/.test(i.media_type)?i.media_type:'image/jpeg',data:String(i.data||'')}})),{type:'text',text:String(b.prompt||'').slice(0,90000)}];
   let r;try{r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify({model:MODEL,max_tokens:16000,messages:[{role:'user',content}]})})}catch(e){return J({error:'retea',detail:String(e)},502)}
   console.log('ai',r.status,size);
   let d={};try{d=await r.json()}catch(e){}
   if(!r.ok)return J({error:'ai',status:r.status,detail:d?.error?.message||''},502);
   const text=(d.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('');
   try{await P.numara(env,A)}catch(e){console.log("numara",String(e))}
   return J({text,usage:d.usage||null,citiri:A.limita!=null?{...U,folosite:U.folosite+1}:null});
  }
  return env.ASSETS.fetch(req);
 }
};
