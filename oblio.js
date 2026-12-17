// Legătura cu Oblio (API oficial https://www.oblio.eu/api): trimiterea facturilor din Adevio în Oblio și, de acolo, în SPV.
// Activă doar pentru codurile cu „oblio” pornit din pagina de administrare.
import {auth,getLic} from './plata.js';
import {contActiv} from './reamintiri.js';import {buget,ordine,tine} from './cron.js';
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
   if(c.spvAuto){
    // După creare trebuie păstrate seria și numărul chiar dacă trimiterea eșuează.
    try{const s=await cere(env,c,'POST','/docs/einvoice',{cif:c.cif,seriesName:d.seriesName,number:d.number});
     spv=s.ok&&s.d.data?.code!=null?s.d.data:{eroare:s.ok?'Verifică starea în Oblio.':mesaj(s)}}
    catch{spv={eroare:'Trimitere neconfirmată. Verifică în Oblio.'}}
   }
   return J({ok:true,serie:d.seriesName,numar:d.number,link:d.link,spv})}
  case'stareSpv':{
   const c=await cfg(env,l);if(!c)return J({ok:false,mesaj:'Oblio nu e conectat.'},400);
   const L=(Array.isArray(b.facturi)?b.facturi:[]).slice(0,25),stari={};
   for(const x of L){if(!x||!x.serie||!x.numar)continue;stari[curat(x.id,60)]=await stareDoc(env,c,curat(x.serie,20),curat(x.numar,20))}
   return J({ok:true,stari})}
  case'spv':{
   const c=await cfg(env,l);if(!c)return J({ok:false,mesaj:'Oblio nu e conectat.'},400);
   const actual=await stareDoc(env,c,curat(b.serie,20),curat(b.numar,20));
   if(actual.eroare||actual.anulata)return J({ok:false,mesaj:actual.eroare||actual.text},409);
   if(actual.code!==-1)return J({ok:true,spv:actual});
   const s=await cere(env,c,'POST','/docs/einvoice',{cif:c.cif,seriesName:curat(b.serie,20),number:curat(b.numar,20)});
   if(!s.ok)return J({ok:false,mesaj:mesaj(s)},400);
   return J({ok:true,spv:s.d.data?.code!=null?s.d.data:{eroare:'Verifică starea în Oblio.'}})}
 }
 }catch(e){return J({ok:false,mesaj:'Nu am putut vorbi cu Oblio acum. Încearcă din nou.'},502)}
 return J({error:'actiune'},400);
}

// ---------- starea facturilor în SPV, citită din Oblio, și trimiterea automată după 4 zile ----------
// Clientul alege în aplicație (Cont → Încărcare în SPV) „Prin Oblio”; setarea ajunge pe server prin sincronizare (set.spvCale, set.spvAuto4).
// Rulează zilnic (cron separat, ca să aibă bugetul lui de cereri). Pentru fiecare factură trimisă în Oblio și neconfirmată în SPV:
// citește starea din Oblio; dacă e încă netrimisă și au trecut AUTO_ZILE de la emitere, iar clientul a bifat trimiterea automată, o trimite în SPV.
// Facturile care nu sunt în Oblio NU se creează automat acolo: Oblio le-ar da alt număr decât cel de pe factura dată clientului.
// Rezultatul se scrie în datele contului ca înregistrare „spvs_<factură>”, ca aplicația să-l arate.
export const AUTO_ZILE=4;
const MAX_ZILE=60,PE_CONT_SPV=20,PE_RULARE_SPV=40;
const ziRo=t=>new Date(t).toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
const cifN=s=>String(s||'').replace(/\s/g,'').replace(/^RO/i,'').toUpperCase();
const pauza=ms=>new Promise(r=>setTimeout(r,ms));
const nrN=x=>String(x||'').replace(/^0+/,'');

export async function stareDoc(env,c,serie,numar){
 const r=await cere(env,c,'GET','/docs/invoice/list?'+new URLSearchParams({cif:c.cif,seriesName:serie,number:numar,withEinvoiceStatus:'1'}));
 if(!r.ok)return{eroare:mesaj(r)};
 const L=r.d.data||[],d=L.find(x=>nrN(x.number)===nrN(numar)&&String(x.seriesName||'')===String(serie));
 if(!d)return{eroare:'Factura '+serie+' '+numar+' nu mai apare în Oblio.'};
 if(String(d.canceled)==='1')return{anulata:true,text:'Anulată în Oblio'};
 const s=d.einvoiceStatus||{};
 if(!['-1','0','1','2'].includes(String(s.code)))return{eroare:'Stare SPV necunoscută. Verifică factura în Oblio.'};
 const sent=[true,1,'1','true'].includes(s.sent);
 if(+s.code===-1&&!sent&&![false,0,'0','false'].includes(s.sent))return{eroare:'Trimitere neconfirmată. Verifică în Oblio.'};
 return{code:+s.code===-1&&sent?0:+s.code,text:curat(s.text,300),sent}}

// ce facturi sunt de verificat azi (fără efecte)
export function deVerificat(recs,azi){
 const set=recs.find(r=>r.kind==='set')||{};if(set.spvCale!=='oblio')return{set,lista:[]};
 const st={};for(const r of recs)if(r.kind==='spvs')st[r.fct]=r;
 const lista=[];
 for(const f of recs){if(f.kind!=='fct'||!f.oblio?.numar)continue;
  const s=st[f.id]||(f.oblio.spv?{code:f.oblio.spv.code}:null);if(s&&(s.code===1||s.anulata))continue;
  const zile=Math.round((Date.parse(azi)-Date.parse(f.data||azi))/864e5);if(zile>MAX_ZILE)continue;
  const v=st[f.id],initial=f.oblio.spv;
  const reluare=!!v?.retry&&v.auto<azi&&v.incercari<3;
  const auto=!!set.spvAuto4&&zile>=AUTO_ZILE&&!f.spv?.trimis&&!f.spv?.respinsa&&
   (!v?.auto||reluare)&&s?.code!==0&&!v?.transmis&&
   !['0','1','2'].includes(String(initial?.code))&&![true,1,'1','true'].includes(initial?.sent);
  lista.push({f,s:st[f.id]||null,zile,auto})}
 // întâi cele de trimis automat, apoi cele mai vechi
 lista.sort((a,b)=>(b.auto-a.auto)||(b.zile-a.zile));
 return{set,lista}}

const obiectSync=(env,k)=>env.SYNC.get(env.SYNC.idFromName(k));
export async function contSpv(env,k,{azi=ziRo(Date.now()),max=PE_CONT_SPV,pas=350}={}){
 const cod=k.split('~')[0],l=await getLic(env,cod);if(!l||!l.oblio)return{n:0};
 const c=await cfg(env,l);if(!c)return{n:0};
 const t=await obiectSync(env,k).exporta(k);if(!t)return{n:0};let D;try{D=JSON.parse(t)}catch(e){return{n:0}}
 const recs=Object.values(D.recs||{});const{set,lista}=deVerificat(recs,azi);
 if(!lista.length)return{n:0};
 if(cifN(set.cif)&&cifN(set.cif)!==cifN(c.cif))return{n:0,motiv:'alt CIF în Oblio'};
 let n=0,trimise=0;const note=[];
 for(const x of lista){if(n>=max)break;
  const v=x.s||{},doc=x.f.oblio;
  let s,auto=v.auto||'',incercari=v.incercari||0,retry=!!v.retry,transmis=!!v.transmis;
  try{s=await stareDoc(env,c,doc.serie,doc.numar)}
  catch{s={eroare:'Nu am putut verifica starea în Oblio.'}}
  n++;
  if(s.eroare){
   s={...s,code:v.code??-1,text:v.text||''};
  }else if(s.anulata||s.code!==-1){
   retry=false;
   if(s.code===0||s.code===1)transmis=true;
  }else if(x.auto&&n<max){
   await pauza(pas);
   let r;
   try{r=await cere(env,c,'POST','/docs/einvoice',{cif:c.cif,seriesName:doc.serie,number:doc.numar})}
   catch{r={ok:false,status:503,d:{message:'Legătura cu Oblio s-a întrerupt.'}}}
   n++;auto=azi;incercari++;retry=false;
   const d=r.d.data||{};
   if(r.ok&&['0','1'].includes(String(d.code))){
    s={code:+d.code,text:curat(d.text,300),sent:true};transmis=true;trimise++;
   }else{
    const status=r.ok?0:(r.status>=400?r.status:+r.d.status);
    retry=incercari<3&&(status===408||status===429||status>=500);
    const eroare=r.ok?curat(d.text,300)||'Răspuns neconfirmat. Verifică în Oblio.':mesaj(r);
    s={code:2,text:eroare,eroare};
   }
  }else if(v.auto&&v.eroare&&v.code===2){
   s={code:2,text:v.text,eroare:v.eroare};
  }else if(transmis||v.code===0){
   transmis=true;s={code:0,eroare:'Stare neclară după trimitere. Verifică în Oblio.'};
  }
  const noteSpv={kind:'spvs',id:'spvs_'+x.f.id,fct:x.f.id,code:s.code,text:s.text||'',eroare:s.eroare||'',anulata:!!s.anulata,auto,incercari,retry,transmis};
  if(Object.keys(noteSpv).some(k=>noteSpv[k]!==v[k]))
   note.push({...noteSpv,verif:azi,_t:Date.now()});
  await pauza(pas)}
 if(note.length)await obiectSync(env,k).sync(k,{recs:note,del:[],since:Date.now()});
 return{n,trimise,schimbate:note.length}}

export async function zilnic(env,opt={}){
 if(!env.LIC||!env.SYNC)return{oprit:true};
 let chei=[];let cur;do{const r=await env.LIC.list({prefix:'synci:',cursor:cur});for(const k of r.keys)if(k.metadata?.spvo)chei.push(k.name.slice(6));cur=r.list_complete?null:r.cursor}while(cur);
 chei=await ordine(env,'oblio',chei);
 // cereri externe pe cont: n (stare + trimitere) + 2 pentru cheia de acces Oblio (și reîncercarea ei)
 const B=opt.max||Math.min(PE_RULARE_SPV*2,buget(env));
 const rez=[],activ={};let total=0,ultim=null;
 for(const k of chei){const ram=B-total-2;if(ram<2)break;const cod=k.split('~')[0];
  if(activ[cod]===undefined)activ[cod]=await contActiv(env,cod);if(!activ[cod]){ultim=k;continue}
  try{const r=await contSpv(env,k,{...opt,max:Math.min(PE_CONT_SPV,ram)});total+=(r.n||0)+(r.n?2:0);if(r.n)rez.push({k,...r});if(!r.n||r.n<Math.min(PE_CONT_SPV,ram))ultim=k}catch(e){console.log('spv oblio',k,String(e));rez.push({k,e:String(e)});ultim=k}}
 await tine(env,'oblio',ultim);
 if(rez.length)console.log('spv oblio',JSON.stringify(rez));
 return{rez,total}}
