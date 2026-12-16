// Adevio: reamintiri automate pe e-mail pentru facturile neîncasate.
// Le pornește meseriașul din aplicație (Restanțe → Reamintiri automate); setarea ajunge pe server prin sincronizare.
// Rulează zilnic (cron-ul „27 7”, cu bugetul de cereri din cron.js). Pentru fiecare factură cu rest de plată și e-mailul clientului:
// prima reamintire la 3 zile după termenul de plată, a doua la 10 zile; facturile mai vechi de 60 de zile de la termen nu mai primesc nimic.
// Ce s-a trimis se scrie în datele contului (înregistrarea „rml_<factură>”), ca aplicația să arate și ca să nu se trimită de două ori.
import {buget,ordine,tine} from './cron.js';
import {getLic,planEfectiv,finalAcces,trimiteEmail,emailOn,esc} from './plata.js';

export const NIVELE=[3,10];          // zile după termenul de plată
const MAXZILE=60;                    // după atât nu mai trimitem
const PE_CONT=20,PE_RULARE=200;      // limite de siguranță (Brevo gratuit: 300 de e-mailuri pe zi)
const PLANURI=['meserias','firma','proba'];
const ziRo=t=>new Date(t).toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
const fd=d=>{const[y,m,z]=String(d||'').split('-');return z?z+'.'+m+'.'+y:''};
const r2=v=>Math.round((+v||0)*100)/100;
const num=v=>{const n=parseFloat(String(v??'').replace(/\s/g,'').replace(',','.'));return isFinite(n)?n:0};
const lei=v=>Number(v).toLocaleString('ro-RO',{minimumFractionDigits:2,maximumFractionDigits:2});
const norm=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
const cuiN=s=>String(s||'').replace(/\s+/g,'').replace(/^ro/i,'').toUpperCase();
const emailOk=e=>/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(String(e||'').trim());

// aceleași calcule ca în aplicație (fcTot, fcRest)
export function tot(f){let F=0;const G={};(f.linii||[]).forEach(l=>{const v=r2(num(l.cant)*num(l.pu));F+=v;G[l.tva]=(G[l.tva]||0)+v});const T=Object.keys(G).reduce((s,k)=>s+(f.furn?.tvaOn?r2(G[k]*num(k)/100):0),0);return r2(F+r2(T))}
export function rest(f,toate){if(f.tip==='storno')return 0;let t=tot(f);for(const x of toate)if(x.tip==='storno'&&x.stOf?.id===f.id)t+=tot(x);return r2(t-r2((f.inc||[]).reduce((s,x)=>s+num(x.suma),0)))}
const nrF=f=>(String(f.serie||'').trim()?String(f.serie).trim()+' ':'')+'nr. '+f.nr;

// ce reamintiri sunt de trimis azi pentru un cont (fără efecte)
export function deTrimis(recs,azi){
 const set=recs.find(r=>r.kind==='set')||{};if(!set.remAuto||!emailOk(set.email))return{set,lista:[]};
 const fct=recs.filter(r=>r.kind==='fct'),cli=recs.filter(r=>r.kind==='cli'&&!r.arhivat),rml={};for(const r of recs)if(r.kind==='rml')rml[r.fct]=r;
 const lista=[];
 for(const f of fct){if(f.tip==='storno')continue;const rst=rest(f,fct);if(rst<=0.004)continue;
  const scad=f.scad||f.data;if(!scad)continue;const zile=Math.round((Date.parse(azi)-Date.parse(scad))/864e5);if(zile<NIVELE[0]||zile>MAXZILE)continue;
  const c=cli.find(x=>(f.cli?.cui&&cuiN(x.cui)&&cuiN(x.cui)===cuiN(f.cli.cui))||norm(x.nume)===norm(f.cli?.nume));
  if(c?.remOff||f.remOff)continue;
  const to=String(f.cli?.email||c?.email||'').trim();if(!emailOk(to))continue;
  const trimise=(rml[f.id]?.n||[]).map(x=>x.nivel);
  // nivelul cel mai mare atins azi și netrimis; dacă s-a sărit unul (aplicație pornită târziu), se trimite doar cel mai mare
  const niv=NIVELE.map((z,i)=>i+1).filter(i=>zile>=NIVELE[i-1]).pop();if(!niv||trimise.some(n=>n>=niv))continue;
  lista.push({f,to,niv,zile,rest:rst,rml:rml[f.id]})}
 return{set,lista}}

export function mesaj(set,x){
 const f=x.f,firma=String(set.nume||'').trim()||'Furnizorul',cl=String(f.cli?.nume||'').trim();
 const subiect=(x.niv>1?'A doua reamintire: ':'Reamintire: ')+'factura '+nrF(f)+' din '+fd(f.data);
 const cont=set.iban?`Plata se poate face în contul ${set.iban}${set.banca?' ('+set.banca+')':''}, titular ${firma}.`:'';
 const sem=[firma,set.tel,set.email].filter(v=>String(v||'').trim()).join(' · ');
 const p1=`Vă reamintim că factura ${nrF(f)} din ${fd(f.data)}, cu suma de plată de ${lei(x.rest)} lei, avea termen de plată ${fd(f.scad||f.data)}.`;
 const html=`<!doctype html><html lang="ro"><body style="margin:0;background:#f4f1ec;font-family:Arial,Helvetica,sans-serif;color:#1d1a16"><div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="background:#fff;border-radius:14px;padding:22px;line-height:1.55;font-size:15px">
<p>Bună ziua${cl?', '+esc(cl):''},</p><p>${esc(p1)}</p>${cont?`<p>${esc(cont)}</p>`:''}<p>Dacă ați plătit deja, vă mulțumim și vă rugăm să ignorați acest mesaj. Pentru orice întrebare, răspundeți la acest e-mail.</p><p>Cu stimă,<br>${esc(sem)}</p></div>
<p style="font-size:12px;color:#7a7268;margin:14px 4px">Mesaj trimis automat prin aplicația Adevio, în numele ${esc(firma)}. Răspunsul dumneavoastră ajunge direct la ${esc(firma)}.</p></div></body></html>`;
 const text=`Bună ziua${cl?', '+cl:''},\n\n${p1}\n${cont?cont+'\n':''}\nDacă ați plătit deja, vă mulțumim și vă rugăm să ignorați acest mesaj. Pentru orice întrebare, răspundeți la acest e-mail.\n\nCu stimă,\n${sem}\n\n(Mesaj trimis automat prin aplicația Adevio, în numele ${firma}.)`;
 return{subiect,html,text}}

const obiect=(env,c)=>env.SYNC.get(env.SYNC.idFromName(c));
export async function contActiv(env,cod,now=Date.now()){const l=await getLic(env,cod);if(!l||l.stare==='asteapta'||l.stare==='blocat')return false;if(!(finalAcces(l)>now))return false;return PLANURI.includes(planEfectiv(l))}

// un cont (cod sau cod~firmă): trimite și notează
export async function cont(env,k,{azi=ziRo(Date.now()),max=PE_CONT,trimite=trimiteEmail}={}){
 const t=await obiect(env,k).exporta(k);if(!t)return{n:0};let D;try{D=JSON.parse(t)}catch(e){return{n:0}}
 const recs=Object.values(D.recs||{});const{set,lista}=deTrimis(recs,azi);let n=0;const note=[];
 for(const x of lista.slice(0,max)){const m=mesaj(set,x);
  const ok=await trimite(env,{to:x.to,subiect:m.subiect,html:m.html,text:m.text,replyTo:String(set.email).trim(),numeExp:String(set.nume||'').trim()||undefined});
  if(!ok)continue;n++;const now=Date.now();
  note.push({kind:'rml',id:'rml_'+x.f.id,fct:x.f.id,n:[...(x.rml?.n||[]),{nivel:x.niv,data:azi,to:x.to}],_t:now})}
 if(note.length)await obiect(env,k).sync(k,{recs:note,del:[],since:Date.now()});
 return{n,de:lista.length}}

// rularea zilnică: conturile care au pornit reamintirile (semnul „rem” din rezumatul synci:, scris de Durable Object)
export async function zilnic(env,opt={}){
 if(!env.LIC||!env.SYNC||!emailOn(env))return{oprit:true};
 let chei=[];let c;do{const r=await env.LIC.list({prefix:'synci:',cursor:c});for(const k of r.keys)if(k.metadata?.rem)chei.push(k.name.slice(6));c=r.list_complete?null:r.cursor}while(c);
 chei=await ordine(env,'rem',chei);
 // un e-mail = o cerere externă (Brevo); bugetul rulării (cron.js) e și plafonul de e-mailuri
 const max=Math.min(opt.max||PE_RULARE,buget(env));
 const rez=[],activ={};let total=0,ultim=null;
 for(const k of chei){if(total>=max)break;const cod=k.split('~')[0];
  if(activ[cod]===undefined)activ[cod]=await contActiv(env,cod);if(!activ[cod]){ultim=k;continue}
  try{const r=await cont(env,k,{...opt,max:Math.min(PE_CONT,max-total)});total+=r.n;if(r.de)rez.push({k,...r});if(total<max)ultim=k}catch(e){console.log('reamintiri',k,String(e));rez.push({k,e:String(e)});ultim=k}}
 await tine(env,'rem',ultim);
 if(rez.length)console.log('reamintiri',JSON.stringify(rez));
 return{rez,total}}
