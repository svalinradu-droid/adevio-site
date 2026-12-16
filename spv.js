// Adevio: facturile PRIMITE de la furnizori, aduse din SPV (ANAF e-Factura) prin OAuth.
// Documentație oficială: „Procedura de înregistrare a aplicațiilor în portalul ANAF” (static.anaf.ro, OAuth):
//  - autorizare https://logincert.anaf.ro/anaf-oauth2/v1/authorize (token_content_type=jwt pe query)
//  - token     https://logincert.anaf.ro/anaf-oauth2/v1/token (Basic client_id:client_secret, x-www-form-urlencoded, token_content_type=jwt în corp)
//  - access token 90 de zile, refresh token 365 de zile; la refresh vin AMÂNDOUĂ noi și se salvează amândouă
//  - api.anaf.ro: 1000 de cereri pe minut; 403 = neautorizat
// e-Factura: GET https://api.anaf.ro/prod/FCTEL/rest/listaMesajeFactura?zile=1..60&cif=&filtru=P (P = facturi primite)
//            GET https://api.anaf.ro/prod/FCTEL/rest/descarcare?id= (arhivă .zip: <id>.xml + semnătura MF)
// Activ doar când în Cloudflare sunt puse ANAF_CLIENT_ID și ANAF_CLIENT_SECRET (aplicația înregistrată la ANAF, vezi LANSARE.md).
// Token-urile se păstrează în KV „spv:<cont>”, criptate cu OBLIO_ENC_KEY (aceeași cheie ca la Oblio), dacă e pusă.
import {buget,ordine,tine,numarator} from './cron.js';
import {auth,normCod,getLic,planEfectiv,finalAcces} from './plata.js';
import {cripteaza,decripteaza} from './oblio.js';

const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const IDP='https://logincert.anaf.ro/anaf-oauth2/v1';
const API='https://api.anaf.ro/prod/FCTEL/rest';
export const PLANURI=['deviz','meserias','firma','proba','test'];
export const PE_CONT=40;      // facturi descărcate la o trecere, pe cont
export const PE_RULARE=150;   // conturi verificate la o rulare zilnică
const ZI=864e5;
const cheie=k=>'spv:'+k;
const obiect=(env,c)=>env.SYNC.get(env.SYNC.idFromName(c));
const azi=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
export const configurat=env=>!!(env.ANAF_CLIENT_ID&&env.ANAF_CLIENT_SECRET);
const redirectUri=env=>env.ANAF_REDIRECT||'https://adevio.ro/api/spv/callback';

/* ---------- XML: un cititor mic (Workers nu au DOMParser) ---------- */
const ENT={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
const dent=s=>s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(m,e)=>e[0]==='#'?String.fromCodePoint(e[1]==='x'||e[1]==='X'?parseInt(e.slice(2),16):+e.slice(1)):(ENT[e]??m));
export function xmlArbore(xml){
 const root={n:'#',a:{},c:[],t:''},st=[root];let i=0;const L=xml.length;
 while(i<L){const lt=xml.indexOf('<',i);if(lt<0)break;
  if(lt>i){const t=xml.slice(i,lt);if(t.trim())st[st.length-1].t+=dent(t)}
  if(xml.startsWith('<!--',lt)){const e=xml.indexOf('-->',lt);i=e<0?L:e+3;continue}
  if(xml.startsWith('<![CDATA[',lt)){const e=xml.indexOf(']]>',lt);st[st.length-1].t+=xml.slice(lt+9,e<0?L:e);i=e<0?L:e+3;continue}
  if(xml[lt+1]==='?'||xml[lt+1]==='!'){const e=xml.indexOf('>',lt);i=e<0?L:e+1;continue}
  const gt=xml.indexOf('>',lt);if(gt<0)break;let tag=xml.slice(lt+1,gt);i=gt+1;
  if(tag[0]==='/'){if(st.length>1)st.pop();continue}
  const self=tag.endsWith('/');if(self)tag=tag.slice(0,-1);
  const m=/^([^\s]+)/.exec(tag);if(!m)continue;const n=m[1].split(':').pop();const a={};
  tag.slice(m[1].length).replace(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g,(x,k,v,v1,v2)=>{a[k.split(':').pop()]=dent(v1??v2??'');return''});
  const el={n,a,c:[],t:''};st[st.length-1].c.push(el);if(!self)st.push(el)}
 return root.c.find(c=>c.n)||null}
const kids=(el,n)=>el?el.c.filter(c=>c.n===n):[];
const one=(el,p)=>{let c=el;for(const n of p.split('/')){c=kids(c,n)[0];if(!c)return null}return c};
const all=(el,p)=>{const ps=p.split('/'),last=ps.pop();return kids(ps.length?one(el,ps.join('/')):el,last)};
const tx=(el,p)=>{const x=p?one(el,p):el;return x?x.t.trim():''};
const nr=(el,p)=>{const t=tx(el,p);return t===''||isNaN(+t)?null:+t};
const r4=v=>Math.round(v*1e4)/1e4,r2=v=>Math.round(v*100)/100;
const UM={H87:'buc',C62:'buc',XPP:'buc',EA:'buc',NAR:'buc',KGM:'kg',GRM:'g',TNE:'t',MTR:'m',CMT:'cm',MMT:'mm',MTK:'mp',MTQ:'mc',LTR:'l',MLT:'ml',HUR:'h',DAY:'zile',SET:'set',XBX:'cutie',XPK:'pac',XPA:'pac',XBG:'sac',XSA:'sac',XRO:'rolă',XPX:'palet',XCA:'cutie',KWH:'kWh',E48:'serv.',LS:'forfetar',XKI:'kit',XBJ:'găleată'};

// factura UBL (CIUS-RO) → ce ne trebuie în aplicație; aceleași reguli ca în aplicație (parseUBL)
export function ublCiteste(xml){
 const r=xmlArbore(String(xml||'').replace(/^﻿/,''));if(!r)throw new Error('xml');
 if(r.n!=='Invoice'&&r.n!=='CreditNote')throw new Error('nu');
 const cn=r.n==='CreditNote',tip=tx(r,cn?'CreditNoteTypeCode':'InvoiceTypeCode')||(cn?'381':'380');
 const sup=one(r,'AccountingSupplierParty/Party');
 const cui=(all(sup,'PartyTaxScheme').map(t=>tx(t,'CompanyID')).find(Boolean)||tx(sup,'PartyLegalEntity/CompanyID')||'').replace(/\s/g,'');
 const lm=one(r,'LegalMonetaryTotal');
 const tt=all(r,'TaxTotal').find(t=>one(t,'TaxSubtotal'))||all(r,'TaxTotal')[0];
 const linii=all(r,cn?'CreditNoteLine':'InvoiceLine').map(l=>{
  const q=one(l,cn?'CreditedQuantity':'InvoicedQuantity'),it=one(l,'Item'),pr=one(l,'Price');
  const cant=q?+q.t||0:0,bq=nr(pr,'BaseQuantity')||1,val=nr(l,'LineExtensionAmount');
  // prețul unitar: din valoarea rândului (include reducerile pe rând), altfel din PriceAmount
  let pu=val!=null&&cant?val/cant:(nr(pr,'PriceAmount')||0)/bq;
  const uc=q?.a.unitCode||'';
  return{den:tx(it,'Name')||tx(it,'Description'),cant:r4(cant),um:UM[uc]||(uc||'buc').toLowerCase(),pu:r4(pu),tva:nr(it,'ClassifiedTaxCategory/Percent')??0,val:val==null?r2(cant*pu):r2(val)}});
 const plata=nr(lm,'PayableAmount')??nr(lm,'TaxInclusiveAmount');
 return{cn:cn||tip==='381'||(plata!=null&&plata<0),furnizor:tx(sup,'PartyLegalEntity/RegistrationName')||tx(sup,'PartyName/Name'),cui,
  nr:tx(r,'ID'),data:tx(r,'IssueDate'),scad:tx(r,'DueDate')||tx(r,'PaymentMeans/PaymentDueDate'),cur:tx(r,'DocumentCurrencyCode')||'RON',
  tot:{fara:nr(lm,'TaxExclusiveAmount'),tva:nr(tt,'TaxAmount'),plata},linii}}

/* ---------- arhiva .zip de la ANAF ---------- */
export async function unzip(buf){
 const u=new Uint8Array(buf),dv=new DataView(u.buffer,u.byteOffset,u.byteLength),out=[];
 let e=-1;for(let i=u.length-22;i>=Math.max(0,u.length-65557);i--)if(dv.getUint32(i,true)===0x06054b50){e=i;break}
 if(e<0)throw new Error('zip');
 const n=dv.getUint16(e+10,true);let p=dv.getUint32(e+16,true);
 for(let k=0;k<n;k++){if(dv.getUint32(p,true)!==0x02014b50)break;
  const met=dv.getUint16(p+10,true),cs=dv.getUint32(p+20,true),nl=dv.getUint16(p+28,true),xl=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true),lo=dv.getUint32(p+42,true);
  const name=new TextDecoder().decode(u.subarray(p+46,p+46+nl));p+=46+nl+xl+cl;if(name.endsWith('/'))continue;
  const st=lo+30+dv.getUint16(lo+26,true)+dv.getUint16(lo+28,true),raw=u.subarray(st,st+cs);
  out.push({name,data:async()=>{if(met===0)return raw;if(met!==8)throw new Error('zipmet');
   const s=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));return new Uint8Array(await new Response(s).arrayBuffer())}})}
 return out}
export async function xmlDinZip(buf){
 for(const e of await unzip(buf)){const b=e.name.split('/').pop();if(!/\.xml$/i.test(b)||/^semnatura/i.test(b))continue;
  let t=new TextDecoder('utf-8').decode(await e.data());return t.replace(/^﻿/,'')}
 throw new Error('gol')}

/* ---------- token-uri ---------- */
const basic=env=>'Basic '+btoa(env.ANAF_CLIENT_ID+':'+env.ANAF_CLIENT_SECRET);
function expJwt(t){try{const p=JSON.parse(atob(t.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));return p.exp?p.exp*1000:0}catch(e){return 0}}
async function cereToken(env,corp,f=fetch){
 const r=await f(IDP+'/token',{method:'POST',headers:{authorization:basic(env),'content-type':'application/x-www-form-urlencoded',accept:'application/json'},
  body:new URLSearchParams({...corp,client_id:env.ANAF_CLIENT_ID,client_secret:env.ANAF_CLIENT_SECRET,token_content_type:'jwt'}).toString()});
 let d={};try{d=await r.json()}catch(e){}
 if(!r.ok||!d.access_token)throw Object.assign(new Error('token'),{status:r.status,detaliu:String(d.error_description||d.error||'').slice(0,200)});
 const now=Date.now();
 return{acc:d.access_token,ref:d.refresh_token||corp.refresh_token||'',accExp:expJwt(d.access_token)||now+(+d.expires_in||90*86400)*1000,refExp:expJwt(d.refresh_token||'')||now+365*ZI}}
async function citesteCfg(env,k){const t=await env.LIC.get(cheie(k));if(!t)return null;const c=JSON.parse(t);
 try{c.acc=await decripteaza(env,c.acc);c.ref=await decripteaza(env,c.ref)}catch(e){c.stricat=true}return c}
async function scrieCfg(env,k,c){const o={...c,acc:await cripteaza(env,c.acc||''),ref:await cripteaza(env,c.ref||'')};delete o.stricat;
 await env.LIC.put(cheie(k),JSON.stringify(o),{metadata:{cif:c.cif||''}})}
// token valabil; reînnoit cu 3 zile înainte de expirare
async function tokenBun(env,k,c,f=fetch){
 if(c.stricat)throw Object.assign(new Error('reconectare'),{cod:'reconectare'});
 if(c.acc&&c.accExp-Date.now()>3*ZI)return c.acc;
 if(!c.ref||c.refExp<Date.now())throw Object.assign(new Error('reconectare'),{cod:'reconectare'});
 try{const t=await cereToken(env,{grant_type:'refresh_token',refresh_token:c.ref},f);Object.assign(c,t);delete c.eroare;await scrieCfg(env,k,c);return c.acc}
 catch(e){if(e.status===400||e.status===401){c.eroare='reconectare';await scrieCfg(env,k,c);throw Object.assign(new Error('reconectare'),{cod:'reconectare'})}throw e}}

/* ---------- ANAF: lista + descărcare ---------- */
export function emitent(detalii){const m=/cif_emitent=(\d+)/i.exec(detalii||'');return m?m[1]:''}
export function dataMesaj(s){const m=/^(\d{4})(\d{2})(\d{2})/.exec(String(s||''));return m?m[1]+'-'+m[2]+'-'+m[3]:''}
async function lista(acc,cif,zile,f=fetch){
 const r=await f(API+'/listaMesajeFactura?zile='+zile+'&cif='+encodeURIComponent(cif)+'&filtru=P',{headers:{authorization:'Bearer '+acc,accept:'application/json'}});
 if(r.status===403||r.status===401)throw Object.assign(new Error('acces'),{cod:'acces'});
 if(!r.ok)throw Object.assign(new Error('anaf '+r.status),{cod:'anaf'});
 let d={};try{d=await r.json()}catch(e){throw Object.assign(new Error('anaf json'),{cod:'anaf'})}
 if(d.eroare){if(/nu exista mesaje/i.test(d.eroare))return[];throw Object.assign(new Error(d.eroare),{cod:'anaf_mesaj',mesaj:String(d.eroare).slice(0,300)})}
 return(d.mesaje||[]).filter(m=>/primit/i.test(m.tip||'')||!m.tip)}
async function descarca(acc,id,f=fetch){
 const r=await f(API+'/descarcare?id='+encodeURIComponent(id),{headers:{authorization:'Bearer '+acc}});
 if(!r.ok)throw Object.assign(new Error('desc '+r.status),{cod:'anaf'});
 const b=new Uint8Array(await r.arrayBuffer());if(b[0]!==0x50||b[1]!==0x4b){let t='';try{t=new TextDecoder().decode(b.slice(0,300))}catch(e){}throw Object.assign(new Error('desc nu e zip'),{cod:'anaf',mesaj:t})}
 return b}
const curatNr=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
export const idFpr=(cui,nr)=>'fpr_'+curatNr(cui).replace(/^RO/,'')+'_'+curatNr(nr);

// o trecere pe un cont: facturile primite în ultimele 60 de zile care nu sunt încă în aplicație
export async function importa(env,k,{f=fetch,max=PE_CONT,zile=60}={}){
 const c=await citesteCfg(env,k);if(!c)return{ok:false,cod:'neconectat'};
 if(!c.cif)return{ok:false,cod:'fara_cif'};
 let acc;try{acc=await tokenBun(env,k,c,f)}catch(e){return{ok:false,cod:e.cod||'token'}}
 let M;try{M=await lista(acc,c.cif,zile,f)}catch(e){c.ultima=Date.now();c.eroare=e.cod==='acces'?'acces':'anaf';c.mesaj=e.mesaj||'';await scrieCfg(env,k,c);return{ok:false,cod:c.eroare,mesaj:e.mesaj||''}}
 const t=await obiect(env,k).exporta(k);let D={recs:{}};try{D=t?JSON.parse(t):D}catch(e){}
 const recs=Object.values(D.recs||{}).filter(r=>r&&r.kind==='fpr');
 const avem=new Set(recs.map(r=>String(r.anaf||'')).filter(Boolean)),dupaId=new Map(recs.map(r=>[r.id,r]));
 const noi=M.filter(m=>m.id&&!avem.has(String(m.id))).sort((a,b)=>String(b.data_creare).localeCompare(String(a.data_creare)));
 const out=[],err=[];const now=Date.now();
 for(const m of noi.slice(0,max)){
  try{const xml=await xmlDinZip(await descarca(acc,m.id,f));const u=ublCiteste(xml);const id=idFpr(u.cui||emitent(m.detalii),u.nr||m.id);
   const vechi=dupaId.get(id);
   if(vechi){if(!vechi.anaf)out.push({...vechi,anaf:String(m.id),_t:now});continue}
   out.push({kind:'fpr',id,anaf:String(m.id),sursa:'anaf',primit:dataMesaj(m.data_creare)||azi(),...u,docId:'',ascuns:false,_t:now})}
  catch(e){err.push(String(m.id))}}
 if(out.length)await obiect(env,k).sync(k,{recs:out,del:[],since:now});
 c.ultima=now;c.ultimaN=out.length;delete c.mesaj;if(c.eroare!=='reconectare')delete c.eroare;await scrieCfg(env,k,c);
 return{ok:true,noi:out.length,ramase:Math.max(0,noi.length-max),erori:err.length,total:M.length}}

/* ---------- cererile din aplicație ---------- */
async function cine(env,b){
 const a=await auth(env,b.code);if(!a.ok)return{err:J({ok:false,motiv:a.motiv||'cod'},401)};
 if(!PLANURI.includes(a.plan))return{err:J({ok:false,motiv:'plan'},403)};
 if(a.lic){const d=(a.lic.dev||[]).find(x=>x.id===String(b.dev||''));if(!d)return{err:J({ok:false,motiv:'dispozitiv'},403)}}
 const ws=String(b.ws||'').replace(/[^a-z0-9]/gi,'').slice(0,24);
 return{k:(a.lic?a.lic.cod:'TEST-'+normCod(b.code).slice(-6))+(ws?'~'+ws:'')}}
const curatCif=s=>String(s||'').toUpperCase().replace(/^RO/,'').replace(/\D/g,'').slice(0,10);
const origineBuna=o=>/^https:\/\/(www\.)?adevio\.ro$/.test(o)||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);

export async function spv(req,env,{f=fetch}={}){
 const url=new URL(req.url);
 if(url.pathname==='/api/spv/callback')return await callback(url,env,f);
 if(req.method!=='POST')return J({error:'metoda'},405);
 if(!env.LIC)return J({ok:false,motiv:'fara_kv'},503);
 let b={};try{b=await req.json()}catch(e){return J({error:'json'},400)}
 const w=await cine(env,b);if(w.err)return w.err;const k=w.k;
 switch(b.actiune){
  case'stare':{const c=await citesteCfg(env,k);
   return J({ok:true,configurat:configurat(env),conectat:!!c,cif:c?.cif||'',din:c?.din||0,expira:c?.refExp||0,ultima:c?.ultima||0,ultimaN:c?.ultimaN||0,eroare:c?.eroare||(c?.stricat?'reconectare':''),mesaj:c?.mesaj||''})}
  case'conecteaza':{if(!configurat(env))return J({ok:false,motiv:'neconfigurat'},503);
   const cif=curatCif(b.cif);if(cif.length<2)return J({ok:false,mesaj:'Scrie CUI-ul firmei în Setări → Firma mea.'},400);
   const o=String(req.headers.get('origin')||'');const st=Array.from(crypto.getRandomValues(new Uint8Array(18)),x=>x.toString(16).padStart(2,'0')).join('');
   await env.LIC.put('spvst:'+st,JSON.stringify({k,cif,o:origineBuna(o)?o:'https://adevio.ro'}),{expirationTtl:900});
   const q=new URLSearchParams({response_type:'code',client_id:env.ANAF_CLIENT_ID,redirect_uri:redirectUri(env),token_content_type:'jwt',state:st});
   return J({ok:true,url:IDP+'/authorize?'+q})}
  case'verifica':{const r=await importa(env,k,{f});return J(r,r.ok?200:(r.cod==='neconectat'?400:502))}
  case'xml':{const c=await citesteCfg(env,k);if(!c)return J({ok:false,cod:'neconectat'},400);
   try{const acc=await tokenBun(env,k,c,f);const z=await descarca(acc,String(b.id||'').replace(/\D/g,''),f);
    return new Response(z,{headers:{'content-type':'application/zip','content-disposition':'attachment; filename="factura-'+String(b.id).replace(/\D/g,'')+'.zip"','cache-control':'no-store'}})}
   catch(e){return J({ok:false,cod:e.cod||'anaf'},502)}}
  case'deconecteaza':{await env.LIC.delete(cheie(k));return J({ok:true})}
 }
 return J({error:'actiune'},400)}

const pagina=(o,ok,txt)=>{const dest=(o||'https://adevio.ro')+'/app/?spv='+(ok?'ok':'eroare')+(txt?'&m='+encodeURIComponent(txt):'');
 return new Response(null,{status:302,headers:{location:dest,'cache-control':'no-store'}})};
async function callback(url,env,f){
 const st=String(url.searchParams.get('state')||''),code=String(url.searchParams.get('code')||'');
 const t=st?await env.LIC.get('spvst:'+st):null;if(!t)return pagina('',false,'expirat');
 await env.LIC.delete('spvst:'+st);const s=JSON.parse(t);
 if(!code)return pagina(s.o,false,url.searchParams.get('error')||'anulat');
 try{const tok=await cereToken(env,{grant_type:'authorization_code',code,redirect_uri:redirectUri(env)},f);
  await scrieCfg(env,s.k,{...tok,cif:s.cif,din:Date.now(),ultima:0,ultimaN:0});
  // prima aducere chiar acum, ca omul să vadă facturile când se întoarce în aplicație
  try{await importa(env,s.k,{f,max:25})}catch(e){console.log('spv prima',String(e))}
  return pagina(s.o,true)}
 catch(e){console.log('spv token',e.status,e.detaliu);return pagina(s.o,false,'token')}}

/* ---------- zilnic (cron) ---------- */
export async function zilnic(env){
 if(!env.LIC||!env.SYNC||!configurat(env))return{n:0};
 let chei=[],cursor;
 do{const l=await env.LIC.list({prefix:'spv:',cursor,limit:1000});cursor=l.list_complete?null:l.cursor;for(const x of l.keys)chei.push(x.name.slice(4))}while(cursor);
 chei=await ordine(env,'spv',chei);
 // cereri externe (ANAF) numărate; un cont are nevoie de cel puțin 3 (cheie de acces, listă, o descărcare)
 const B=buget(env),C=numarator();let n=0,noi=0,ultim=null;
 for(const k of chei){if(n>=PE_RULARE)break;const ram=B-C.n-2;if(ram<3)break;
  const cod=k.split('~')[0];const lic=await getLic(env,cod);
  if(!lic||lic.stare==='blocat'||!(finalAcces(lic)>Date.now())||!PLANURI.includes(planEfectiv(lic))){ultim=k;continue}
  n++;try{const r=await importa(env,k,{f:C.f,max:Math.min(PE_CONT,ram)});noi+=r.noi||0;if(!r.ramase)ultim=k}catch(e){console.log('spv cron',k,String(e));ultim=k}}
 await tine(env,'spv',ultim);
 return{n,noi,cereri:C.n}}
