// Legătura cu Oblio (API oficial https://www.oblio.eu/api): trimiterea facturilor din Adevio în Oblio și, de acolo, în SPV.
// Activă doar pentru codurile cu „oblio” pornit din pagina de administrare.
import {auth} from './plata.js';
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const API='https://www.oblio.eu/api';
const curat=(s,n=200)=>String(s==null?'':s).trim().slice(0,n);

async function cine(env,b){
 const a=await auth(env,b.code);if(!a.ok)return {err:J({ok:false,motiv:a.motiv||'cod'},401)};
 const l=a.lic;if(!l)return {err:J({ok:false,motiv:'cod'},401)};
 if(l.stare==='blocat')return {err:J({ok:false,motiv:'blocat'},403)};
 if(!(l.dev||[]).some(d=>d.id===String(b.dev||'')))return {err:J({ok:false,motiv:'dispozitiv'},403)};
 if(!l.oblio)return {err:J({ok:false,motiv:'inactiv'},403)};
 return {l};
}
const cheie=l=>'oblio:'+l.cod;
// Cheia secretă Oblio a clientului se păstrează criptată (AES-GCM) cu secretul OBLIO_ENC_KEY din Cloudflare (32 de octeți, în base64).
// Fără OBLIO_ENC_KEY totul merge ca înainte (necriptat); cheile vechi, necriptate, se criptează singure la prima folosire după ce pui secretul.
const b64=u=>btoa(String.fromCharCode(...new Uint8Array(u))),din64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
let KC=null;
async function ckey(env){const r=String(env.OBLIO_ENC_KEY||'').trim();if(!r)return null;if(KC&&KC.r===r)return KC.k;
 const raw=din64(r);if(raw.length!==32)throw new Error('OBLIO_ENC_KEY trebuie să aibă 32 de octeți în base64');
 const k=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);KC={r,k};return k}
export async function cripteaza(env,t){const k=await ckey(env);if(!k)return t;const iv=crypto.getRandomValues(new Uint8Array(12));
 return 'v1:'+b64(iv)+':'+b64(await crypto.subtle.encrypt({name:'AES-GCM',iv},k,new TextEncoder().encode(t)))}
export async function decripteaza(env,s){if(!String(s).startsWith('v1:'))return s;const k=await ckey(env);if(!k)throw new Error('lipsește OBLIO_ENC_KEY');
 const[,iv,ct]=String(s).split(':');return new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:din64(iv)},k,din64(ct)))}
async function salveaza(env,l,c){await env.LIC.put(cheie(l),JSON.stringify({...c,secret:await cripteaza(env,c.secret)}))}
async function cfg(env,l){const t=await env.LIC.get(cheie(l));if(!t)return null;const c=JSON.parse(t);const vechi=c.secret&&!String(c.secret).startsWith('v1:');
 c.secret=await decripteaza(env,c.secret);if(vechi&&await ckey(env))await salveaza(env,l,c);return c}

async function token(env,c,nou){
 const kt='oblio_t:'+c.email;
 if(!nou){const t=await env.LIC.get(kt);if(t)return t}
 const r=await fetch(API+'/authorize/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.email,client_secret:c.secret})});
 const d=await r.json().catch(()=>({}));
 if(!r.ok||!d.access_token)throw new Error('autentificare');
 await env.LIC.put(kt,d.access_token,{expirationTtl:Math.max(60,(+d.expires_in||3600)-300)});
 return d.access_token;
}
async function cere(env,c,metoda,cale,corp){
 for(let i=0;i<2;i++){
  const t=await token(env,c,i>0);
  const r=await fetch(API+cale,{method:metoda,headers:{authorization:'Bearer '+t,'content-type':'application/json'},body:corp?JSON.stringify(corp):undefined});
  if(r.status===401&&i===0)continue;
  const d=await r.json().catch(()=>({}));
  return {ok:r.ok&&(d.status==null||d.status===200),status:r.status,d};
 }
}
const mesaj=x=>curat(x?.d?.statusMessage||x?.d?.message||('Eroare Oblio '+(x?.status||'')),300);

export async function oblio(req,env){
 if(req.method!=='POST')return J({error:'metoda'},405);
 let b={};try{b=await req.json()}catch(e){return J({error:'json'},400)}
 const w=await cine(env,b);if(w.err)return w.err;const l=w.l;
 try{
 switch(b.actiune){
  case'stare':{const c=await cfg(env,l);return J({ok:true,conectat:!!c,email:c?c.email.replace(/^(.).*(@.*)$/,'$1•••$2'):'',cif:c?.cif||'',serie:c?.serie||'',spvAuto:!!c?.spvAuto,serii:c?.serii||[]})}
  case'conecteaza':{
   const c={email:curat(b.email,120),secret:curat(b.secret,200),cif:curat(b.cif,20).replace(/^RO/i,'').replace(/\s/g,'')};
   if(!c.email||!c.secret||!c.cif)return J({ok:false,mesaj:'Completează e-mailul, cheia și CIF-ul firmei.'},400);
   try{await token(env,c,true)}catch(e){return J({ok:false,mesaj:'Oblio nu a acceptat e-mailul sau cheia. Verifică-le în Oblio, la Setări → Date cont.'},400)}
   const s=await cere(env,c,'GET','/nomenclature/series?cif='+encodeURIComponent(c.cif));
   if(!s.ok)return J({ok:false,mesaj:'Conectarea a mers, dar Oblio nu găsește firma cu CIF '+c.cif+': '+mesaj(s)},400);
   const serii=(s.d.data||[]).filter(x=>!x.type||/factur/i.test(x.type)).map(x=>({nume:curat(x.name,20),urm:x.next||''}));
   const v=await cere(env,c,'GET','/nomenclature/vat_rates?cif='+encodeURIComponent(c.cif));
   c.tva=(v.ok?(v.d.data||[]):[]).map(x=>({nume:curat(x.name,40),p:+x.percent||0,implicit:!!x.default}));
   c.serii=serii;c.serie=serii[0]?.nume||'';c.spvAuto=false;
   await salveaza(env,l,c);
   return J({ok:true,serii,serie:c.serie})}
  case'seteaza':{const c=await cfg(env,l);if(!c)return J({ok:false},400);if(b.serie!=null)c.serie=curat(b.serie,20);if(b.spvAuto!=null)c.spvAuto=!!b.spvAuto;await salveaza(env,l,c);return J({ok:true})}
  case'deconecteaza':{await env.LIC.delete(cheie(l));return J({ok:true})}
  case'trimite':{
   const c=await cfg(env,l);if(!c)return J({ok:false,mesaj:'Oblio nu e conectat.'},400);
   const f=b.factura||{};if(!Array.isArray(f.products)||!f.products.length||!f.client?.name)return J({ok:false,mesaj:'Factura nu are client sau produse.'},400);
   const tva=c.tva||[];const nume=p=>{const g=tva.find(x=>Math.abs(x.p-p)<0.01);return g?g.nume:(tva.find(x=>x.implicit)||{}).nume};
   const corp={cif:c.cif,seriesName:c.serie,issueDate:curat(f.issueDate,10)||undefined,dueDate:curat(f.dueDate,10)||undefined,language:'RO',precision:2,currency:'RON',
    client:{name:curat(f.client.name,200),cif:curat(f.client.cif,30),rc:curat(f.client.rc,40),code:curat(f.client.code,30),address:curat(f.client.address,200),city:curat(f.client.city,80),state:curat(f.client.state,80),country:'Romania',email:curat(f.client.email,120),phone:curat(f.client.phone,40),vatPayer:f.client.vatPayer?1:0,save:1},
    products:f.products.slice(0,200).map(p=>({name:curat(p.name,250),measuringUnit:curat(p.measuringUnit||'buc',20),quantity:+p.quantity||1,price:+p.price||0,currency:'RON',vatIncluded:0,vatPercentage:+p.vatPercentage||0,vatName:nume(+p.vatPercentage||0),productType:p.serviciu?'Serviciu':undefined,save:0})),
    mentions:curat(f.mentions,500)||undefined,idempotencyKey:curat(f.id,60)||undefined};
   const r=await cere(env,c,'POST','/docs/invoice',corp);
   if(!r.ok)return J({ok:false,mesaj:mesaj(r)},400);
   const d=r.d.data||{};let spv=null;
   if(c.spvAuto){const s=await cere(env,c,'POST','/docs/einvoice',{cif:c.cif,seriesName:d.seriesName,number:d.number});spv=s.ok?(s.d.data||{}):{eroare:mesaj(s)}}
   return J({ok:true,serie:d.seriesName,numar:d.number,link:d.link,spv})}
  case'spv':{
   const c=await cfg(env,l);if(!c)return J({ok:false,mesaj:'Oblio nu e conectat.'},400);
   const s=await cere(env,c,'POST','/docs/einvoice',{cif:c.cif,seriesName:curat(b.serie,20),number:curat(b.numar,20)});
   if(!s.ok)return J({ok:false,mesaj:mesaj(s)},400);
   return J({ok:true,spv:s.d.data||{}})}
 }
 }catch(e){return J({ok:false,mesaj:'Nu am putut vorbi cu Oblio acum. Încearcă din nou.'},502)}
 return J({error:'actiune'},400);
}
