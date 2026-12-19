// Adevio: abonamente cu cardul (Stripe), coduri de utilizare (KV „LIC”), facturi automate (Oblio + e-Factura) și e-mailuri (Resend).
// Totul stă oprit până când în Cloudflare există PLATI_ACTIVE=1 + STRIPE_SECRET_KEY + legătura KV „LIC”. Pașii de lansare sunt în documentul „Lansare plăți Adevio”.
//
// Variabile și secrete (Cloudflare → Workers → adevio → Settings → Variables and Secrets):
//  PLATI_ACTIVE=1            pornește vânzarea (fără ea, site-ul arată „Anunță-mă la lansare”)
//  STRIPE_SECRET_KEY         sk_live_… (sau sk_test_… pentru probe)
//  STRIPE_WEBHOOK_SECRET     whsec_… de la webhook-ul https://adevio.ro/api/plata/webhook
//  CURS_EUR_REZERVA          curs lei/euro folosit doar dacă BNR nu răspunde și nu există un curs salvat (ex. 5.10)
//  CONT_GRATUIT=1            permite conturile gratuite din aplicație (implicit urmează PLATI_ACTIVE); fără e-mail configurat, codul se arată pe ecran
//  STRIPE_TERMENI=1          cere bifarea termenilor în pagina de plată (după ce ai pus linkul la termeni în Stripe)
//  TVA_PROC                  cota TVA adăugată peste prețuri (ex. 21); gol sau 0 = neplătitor de TVA
//  OBLIO_EMAIL, OBLIO_SECRET, OBLIO_CIF, OBLIO_SERIE   facturare automată în Oblio
//  OBLIO_TVA_NUME            numele cotei din Oblio (ex. „Normala”, sau cea pentru neplătitori); vezi /api/plata/admin „tva”
//  OBLIO_SPV=1               trimite automat fiecare factură în e-Factura (SPV)
//  BREVO_API_KEY sau RESEND_API_KEY   trimiterea e-mailurilor (Brevo e firmă din UE)
//  EMAIL_FROM                ex. „Adevio <contact@adevio.ro>”
//  PROBA_ACTIVA=1            permite coduri de probă gratuite din site (implicit urmează PLATI_ACTIVE)

import {b64} from './zip.js';import*as SY from './sync.js';
export const SITE='https://adevio.ro';
// Pachetele plătite (decembrie 2026): Deviz, Meseriaș, Firmă. „dev” = câte dispozitive pot folosi același cod.
// Limitele de citiri sunt lunare și la abonamentele anuale.
export const PLANS={
 // prețurile sunt în EURO, fără TVA; la plată se convertesc în lei la cursul BNR al zilei (vezi cursEur)
 deviz:{nume:'Deviz',m:4,y:40,citiri:50,dev:2},
 meserias:{nume:'Meseriaș',m:6,y:60,citiri:150,dev:2},
 firma:{nume:'Firmă',m:12,y:120,citiri:300,dev:3},
 // codurile vechi (Basic / Pro / Business) merg mai departe, pe pachetul nou echivalent; nu se mai vând
 basic:{nume:'Meseriaș',m:6,y:60,citiri:150,dev:2,vechi:'meserias'},
 pro:{nume:'Firmă',m:12,y:120,citiri:300,dev:3,vechi:'firma'},
 business:{nume:'Firmă',m:12,y:120,citiri:300,dev:3,vechi:'firma'},
};
export const planNou=p=>PLANS[p]?.vechi||p;
// Codul gratuit pe e-mail: primele 30 de zile are tot ce are Firmă (proba), apoi rămâne pe Gratuit, fără să expire.
export const GRATUIT={citiri:0,dev:2}; // fără citiri cu AI incluse; se pot cumpăra pachete EXTRA
export const PROBA={citiri:0,zile:30,lucrari:null}; // proba: tot ce are Firmă, fără citiri cu AI incluse
export const EXTRA={citiri:100,pret:4}; // euro, fără TVA
const GRATIE=3*864e5; // 3 zile după data de reînnoire, ca să nu tăiem accesul dacă plata întârzie câteva ore

const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const nowIso=()=>new Date().toISOString();
const luna=(d=new Date())=>d.toISOString().slice(0,7);
const tva=env=>Math.max(0,+(env.TVA_PROC||0)||0);
const cuTva=(env,lei)=>Math.round(lei*(1+tva(env)/100)*100)/100;
// Cursul EUR al BNR (https://www.bnr.ro/nbrfxrates.xml), ținut 6 ore în KV. Dacă BNR nu răspunde: ultimul curs salvat (max. 10 zile), apoi CURS_EUR_REZERVA.
export async function cursEur(env){
 const k='curs:EUR';let c=null;try{c=env.LIC?await kv.get(env,k):null}catch(e){}
 if(c&&Date.now()-c.ts<6*3600e3)return c;
 try{const r=await fetch('https://www.bnr.ro/nbrfxrates.xml',{cf:{cacheTtl:3600}});const x=await r.text();
  const v=+(/<Rate currency="EUR"[^>]*>([\d.]+)</.exec(x)||[])[1];const zi=(/<Cube date="(\d{4}-\d{2}-\d{2})"/.exec(x)||[])[1]||'';
  if(v>3&&v<10){const n={curs:v,zi,ts:Date.now()};if(env.LIC)await kv.put(env,k,n);return n}}catch(e){console.log('bnr',String(e))}
 if(c&&Date.now()-c.ts<10*864e5)return c;
 const rz=+env.CURS_EUR_REZERVA;if(rz>3&&rz<10)return{curs:rz,zi:'',ts:Date.now(),rezerva:true};
 throw new Error('curs_indisponibil');
}
// euro fără TVA -> lei cu TVA, la cursul dat, rotunjit la ban
const eurLei=(env,eur,curs)=>Math.round(eur*curs*(1+tva(env)/100)*100)/100;
const fmtEur=v=>(Number.isInteger(v)?v:Number(v).toFixed(2).replace('.',','))+' €';
export const platiActive=env=>String(env.PLATI_ACTIVE||'')==='1'&&!!env.STRIPE_SECRET_KEY&&!!env.LIC;
const probaActiva=env=>!!env.LIC&&(env.CONT_GRATUIT!==undefined?String(env.CONT_GRATUIT)==='1':env.PROBA_ACTIVA!==undefined?String(env.PROBA_ACTIVA)==='1':String(env.PLATI_ACTIVE||'')==='1');
export const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmtLei=v=>Number(v).toLocaleString('ro-RO',{minimumFractionDigits:2,maximumFractionDigits:2})+' lei';
const fmtData=iso=>{const d=new Date(iso);return isNaN(d)?'':d.toLocaleDateString('ro-RO',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'Europe/Bucharest'})};

// ---------- coduri ----------
const ALF='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function codNou(){const b=crypto.getRandomValues(new Uint8Array(12));let s='';for(const x of b)s+=ALF[x%ALF.length];return 'ADV-'+s.slice(0,4)+'-'+s.slice(4,8)+'-'+s.slice(8)}
export const normCod=c=>String(c||'').trim().toUpperCase().replace(/\s+/g,'');
const kv={
 async get(env,k){const t=await env.LIC.get(k);return t?JSON.parse(t):null},
 put(env,k,v,ttl){return env.LIC.put(k,JSON.stringify(v),ttl?{expirationTtl:ttl}:undefined)},
};
export const getLic=(env,cod)=>env.LIC?kv.get(env,'lic:'+normCod(cod)):null;
export const putLic=(env,l)=>kv.put(env,'lic:'+l.cod,l);

// Ce poate face un cod: test (COD_TEST), abonament plătit, probă. Folosit de /api/ai, /api/anaf și /api/licenta.
const ziRo=iso=>new Date(iso).toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'}); // AAAA-LL-ZZ
// diferența ora României − UTC la momentul t (2 h iarna, 3 h vara)
const offRo=t=>{const d=new Date(t);return new Date(d.toLocaleString('en-US',{timeZone:'Europe/Bucharest'}))-new Date(d.toLocaleString('en-US',{timeZone:'UTC'}))};
const sfZi=iso=>{const z=ziRo(iso);const u=Date.parse(z+'T23:59:59Z');return isNaN(u)?new Date(iso).getTime():u-offRo(u-3*3600e3)};
export const oprit=l=>!!l&&(l.stare==='anulat'||!!l.anulareLa);
export const finalAcces=l=>oprit(l)?sfZi(l.expira):new Date(l.expira).getTime()+GRATIE;
const ziDupa=iso=>new Date(sfZi(iso)+1000).toISOString();
export async function auth(env,code){
 const c=normCod(code);if(!c)return{ok:false,motiv:'cod'};
 if(env.COD_TEST&&c===normCod(env.COD_TEST))return{ok:true,plan:'test',limita:null};
 if(!env.LIC)return{ok:false,motiv:'cod'};
 const l=await getLic(env,c);if(!l||l.stare==='asteapta')return{ok:false,motiv:'cod'};
 if(!(finalAcces(l)>Date.now()))return{ok:false,motiv:'expirat',lic:l};
 if(l.stare==='blocat')return{ok:false,motiv:'cod',lic:l};
 const plan=planEfectiv(l);
 return{ok:true,plan,lic:l,limita:limita(l,plan)};
}
// gratuit în primele 30 de zile = probă (tot ce are Firmă); codurile vechi Basic/Pro/Business = pachetul nou echivalent
export function planEfectiv(l){if(l.plan==='gratuit')return l.probaPana&&Date.parse(l.probaPana)>Date.now()?'proba':'gratuit';return planNou(l.plan)}
// Abonamentele Stripe existente păstrează oferta achitată până la reînnoire.
const limiteAnterioare={meserias:200,firma:1000};
function limita(l,p=planEfectiv(l)){
 if(l.nelimitat)return null;
 if(p==='proba')return PROBA.citiri;
 if(p==='gratuit')return GRATUIT.citiri;
 const curenta=PLANS[p]?.citiri||0;
 return l.sub ? (l.citiriLunare??limiteAnterioare[p]??curenta) : curenta;
}
// proba numără citirile pe toată perioada (cheia „total”), restul pe luna curentă
const cheieCitiri=(l,p=planEfectiv(l))=>'use:'+l.cod+':'+(p==='proba'?'total':luna());
// citiri cumpărate: pachete de câte 100, valabile 12 luni de la plată; se folosesc după cele din abonament, întâi cele care expiră mai devreme
const azi=()=>new Date().toISOString().slice(0,10);
async function pool(env,cod){let P=[];try{P=JSON.parse(await env.LIC.get('pool:'+cod)||'[]')}catch(e){}return P.filter(x=>x&&x.n>0&&x.exp>=azi()).sort((a,b)=>a.exp.localeCompare(b.exp))}
const poolSave=(env,cod,P)=>env.LIC.put('pool:'+cod,JSON.stringify(P),{expirationTtl:400*86400});
export async function adaugaCitiri(env,cod,n,ref){const P=await pool(env,cod);if(ref&&P.some(x=>x.ref===ref))return;const d=new Date();d.setFullYear(d.getFullYear()+1);P.push({n,exp:d.toISOString().slice(0,10),cump:azi(),...(ref?{ref}:{})});await poolSave(env,cod,P)}
const cheiePool=(l,p)=>'pooluse:'+l.cod+':'+(p==='proba'?'total':luna());
export async function citiri(env,a){
 if(!a.lic)return{folosite:0,limita:null,extra:0};
 const u=+(await env.LIC.get(cheieCitiri(a.lic,a.plan))||0);
 const vechi=a.plan==='proba'?0:+(await env.LIC.get('extra:'+a.lic.cod+':'+luna())||0);
 const P=await pool(env,a.lic.cod);const rest=P.reduce((s,x)=>s+x.n,0);const folPool=+(await env.LIC.get(cheiePool(a.lic,a.plan))||0);
 return{folosite:u,limita:a.limita,extra:vechi+rest+folPool,cumparate:rest,expiraCumparate:P[0]?.exp||null};
}
export async function numara(env,a,n=1){if(!a.lic)return;const k=cheieCitiri(a.lic,a.plan);const u0=+(await env.LIC.get(k)||0),u=u0+n;await env.LIC.put(k,String(u),{expirationTtl:a.plan==='proba'?400*86400:70*86400});
 await numaraPool(env,a,u0,u)}
// Limita atomică: citirile se rezervă înainte de apelul la AI, pe rând, într-un Durable Object (KV ar lăsa mai multe cereri simultane să treacă de limită).
// Fără legătura SYNC rămâne verificarea veche (citire din KV).
export async function rezerva(env,a,U,n){
 if(!a.lic||a.limita==null||!env.SYNC)return{ok:a.limita==null||U.folosite+n<=a.limita+U.extra,rez:false,cur:U.folosite};
 const k=cheieCitiri(a.lic,a.plan),ttl=a.plan==='proba'?400*86400:70*86400;const st=env.SYNC.get(env.SYNC.idFromName('lim:'+a.lic.cod));
 const r=await st.rezerva(k,n,a.limita+U.extra,U.folosite,ttl);return{ok:r.ok,rez:r.ok,cur:r.cur,k,st}}
export async function elibereaza(R,n){if(R&&R.rez){try{await R.st.elibereaza(R.k,n)}catch(e){console.log('elibereaza',String(e))}}}
// după un apel reușit: dacă s-a trecut de pachet, citirile în plus se scad din cele cumpărate
export async function dupaApel(env,a,R,n){if(R&&R.rez)return numaraPool(env,a,R.cur-n,R.cur);return numara(env,a,n)}
async function numaraPool(env,a,u0,u){
 if(a.limita==null)return;const vechi=a.plan==='proba'?0:+(await env.LIC.get('extra:'+a.lic.cod+':'+luna())||0);const prag=a.limita+vechi;let dinPool=Math.max(0,u-prag)-Math.max(0,u0-prag);if(dinPool<=0)return;
 const P=await pool(env,a.lic.cod);let luat=0;for(const x of P){if(dinPool<=0)break;const t=Math.min(x.n,dinPool);x.n-=t;dinPool-=t;luat+=t}await poolSave(env,a.lic.cod,P.filter(x=>x.n>0));
 if(luat){const kp=cheiePool(a.lic,a.plan);await env.LIC.put(kp,String(+(await env.LIC.get(kp)||0)+luat),{expirationTtl:a.plan==='proba'?400*86400:70*86400})}}

// ---------- Stripe ----------
function form(o,pre='',out=[]){for(const [k,v] of Object.entries(o)){if(v===undefined||v===null)continue;const key=pre?pre+'['+k+']':k;if(typeof v==='object')form(v,key,out);else out.push(encodeURIComponent(key)+'='+encodeURIComponent(String(v)))}return out.join('&')}
async function stripe(env,method,path,params){
 const r=await fetch('https://api.stripe.com/v1/'+path+(method==='GET'&&params?'?'+form(params):''),{method,headers:{authorization:'Bearer '+env.STRIPE_SECRET_KEY,'content-type':'application/x-www-form-urlencoded','stripe-version':'2025-03-31.basil'},body:method==='GET'?undefined:form(params||{})});
 const d=await r.json().catch(()=>({}));
 if(!r.ok){const e=new Error('stripe '+r.status+': '+(d.error?.message||''));e.stripe=d.error||{};e.status=r.status;throw e}
 return d;
}
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,'0')).join('');
export async function semnaturaOk(secret,body,header,acum=Date.now()){
 const p={};for(const part of String(header||'').split(',')){const i=part.indexOf('=');if(i<0)continue;const k=part.slice(0,i).trim(),v=part.slice(i+1).trim();(p[k]=p[k]||[]).push(v)}
 const t=+(p.t||[])[0];if(!t||!p.v1)return false;if(Math.abs(acum/1000-t)>300)return false;
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=hex(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(t+'.'+body)));
 return p.v1.some(v=>v.length===sig.length&&[...v].reduce((a,c,i)=>a|(c.charCodeAt(0)^sig.charCodeAt(i)),0)===0);
}

// ---------- Oblio ----------
let OB={tok:'',exp:0};
async function oblioTok(env){if(OB.tok&&OB.exp>Date.now()+6e4)return OB.tok;
 const r=await fetch('https://www.oblio.eu/api/authorize/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:form({client_id:env.OBLIO_EMAIL,client_secret:env.OBLIO_SECRET})});
 const d=await r.json().catch(()=>({}));if(!r.ok||!d.access_token)throw new Error('oblio token '+r.status+' '+(d.statusMessage||''));
 OB={tok:d.access_token,exp:Date.now()+(+d.expires_in||3600)*1000};return OB.tok}
async function oblio(env,method,path,body){const tok=await oblioTok(env);
 const r=await fetch('https://www.oblio.eu/api/'+path,{method,headers:{authorization:'Bearer '+tok,'content-type':'application/json'},body:body?JSON.stringify(body):undefined});
 const d=await r.json().catch(()=>({}));if(!r.ok||(d.status&&+d.status!==200))throw new Error('oblio '+path+' '+r.status+' '+(d.statusMessage||''));return d}
export const oblioOk=env=>!!(env.OBLIO_EMAIL&&env.OBLIO_SECRET&&env.OBLIO_CIF&&env.OBLIO_SERIE);
// Emite factura pentru o plată deja încasată cu cardul. suma = cât a plătit clientul (cu TVA, dacă e cazul).
export async function factura(env,lic,{suma,denumire,um,cheie}){
 if(!oblioOk(env))return null;
 const c=lic.client||{};const cui=String(c.cui||'').replace(/^RO/i,'').replace(/\D/g,'');
 const prod={name:denumire,price:suma,measuringUnit:um||'buc',quantity:1,vatIncluded:1,productType:'Serviciu'};
 if(env.OBLIO_TVA_NUME){prod.vatName=env.OBLIO_TVA_NUME;prod.vatPercentage=tva(env)}
 const body={cif:env.OBLIO_CIF,seriesName:env.OBLIO_SERIE,language:'RO',currency:'RON',issueDate:new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'}),
  client:{name:c.nume||lic.nume||lic.email||'Client Adevio',cif:cui||undefined,address:c.adresa||undefined,city:c.oras||undefined,state:c.judet||undefined,country:c.tara==='RO'||!c.tara?'Romania':c.tara,email:lic.email||undefined,save:1,autocomplete:cui?1:0},
  products:[prod],collect:{type:'Card',documentNumber:String(cheie||'').slice(-20)||undefined},idempotencyKey:cheie,sendEmail:0,
  mentions:'Plătit online cu cardul. Cod Adevio: '+lic.cod};
 const d=await oblio(env,'POST','docs/invoice',body);const f={serie:d.data?.seriesName,nr:d.data?.number,link:d.data?.link,spv:null};
 if(String(env.OBLIO_SPV||'')==='1'&&f.nr){try{const s=await oblio(env,'POST','docs/einvoice',{cif:env.OBLIO_CIF,seriesName:f.serie,number:f.nr});f.spv=s.data?.code??null}catch(e){console.log('spv',String(e));f.spv='eroare'}}
 return f;
}

// ---------- e-mail ----------
// trimiterea e-mailurilor: Brevo (BREVO_API_KEY, firmă din UE) sau Resend (RESEND_API_KEY)
export const emailOn=env=>!!(env.BREVO_API_KEY||env.RESEND_API_KEY);
// Brevo dezactivează cheile API nefolosite 90 de zile. Pe 1 și 15 ale lunii (cronul de la 07:17) facem o citire de statistici, care nu trimite nimic, ca cheia să rămână activă.
export async function brevoViu(env,f=fetch){const z=new Date().getUTCDate();if(!env.BREVO_API_KEY||(z!==1&&z!==15))return null;
 const r=await f('https://api.brevo.com/v3/smtp/statistics/aggregatedReport?days=1',{headers:{'api-key':env.BREVO_API_KEY,accept:'application/json'}});
 if(!r.ok)await alerta(env,'Cheia Brevo nu mai merge','Verificarea de pe '+new Date().toISOString().slice(0,10)+' a primit '+r.status+' de la Brevo. Fă o cheie nouă în Brevo (SMTP & API → API Keys, Transactional email: All) și pune-o în Cloudflare la BREVO_API_KEY.').catch(()=>{});
 console.log('brevo viu',r.status);return r.status}
export async function trimiteEmail(env,{to,subiect,html,text,atasament,replyTo,strict,numeExp}){
 if(!emailOn(env)||!to){console.log('email sarit',emailOn(env),!!to);return false}
 let from=env.EMAIL_FROM||'Adevio <contact@adevio.ro>';
 // numeExp: alt nume afișat la expeditor (ex. firma meseriașului, la reamintirile de plată); adresa rămâne a noastră
 if(numeExp){const m=/<([^>]+)>/.exec(from);from=String(numeExp).replace(/[<>"\r\n]/g,'').slice(0,70)+' <'+(m?m[1]:from)+'>'}const rt=replyTo||'contact@adevio.ro';
 if(env.BREVO_API_KEY){const m=/^(.*?)\s*<([^>]+)>$/.exec(from);const body={sender:m?{name:m[1]||'Adevio',email:m[2]}:{name:'Adevio',email:from},to:[{email:to}],replyTo:{email:rt},subject:subiect,htmlContent:html,textContent:text||undefined};
  if(atasament)body.attachment=[atasament.content?{name:atasament.filename,content:atasament.content}:{name:atasament.filename,url:atasament.path}];
  const go=b=>fetch('https://api.brevo.com/v3/smtp/email',{method:'POST',headers:{'api-key':env.BREVO_API_KEY,'content-type':'application/json',accept:'application/json'},body:JSON.stringify(b)});
  let r=await go(body);if(!r.ok){console.log('brevo',r.status,(await r.text()).slice(0,200));if(atasament&&!strict){delete body.attachment;r=await go(body)}}return r.ok}
 const body={from,to:[to],reply_to:rt,subject:subiect,html,text};
 if(atasament)body.attachments=[atasament];
 const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify(body)});
 if(!r.ok){console.log('email',r.status,(await r.text()).slice(0,200));if(atasament&&!strict){delete body.attachments;const r2=await fetch('https://api.resend.com/emails',{method:'POST',headers:{authorization:'Bearer '+env.RESEND_API_KEY,'content-type':'application/json'},body:JSON.stringify(body)});return r2.ok}return false}
 return true;
}
export const cadru=(titlu,corp)=>`<!doctype html><html lang="ro"><body style="margin:0;background:#f4f1ec;font-family:Arial,Helvetica,sans-serif;color:#1d1a16"><div style="max-width:560px;margin:0 auto;padding:24px 16px"><div style="font-size:22px;font-weight:700;margin-bottom:14px">Adevio</div><div style="background:#fff;border-radius:14px;padding:22px;line-height:1.55;font-size:15px"><h1 style="font-size:20px;margin:0 0 12px">${titlu}</h1>${corp}</div><p style="font-size:12px;color:#7a7268;margin:14px 4px">Primești acest e-mail pentru că ai un cont Adevio. Întrebări: răspunde la acest e-mail sau scrie la contact@adevio.ro.<br><a href="${SITE}" style="color:#7a7268">adevio.ro</a></p></div></body></html>`;
export const btn=(href,t)=>`<p style="margin:18px 0"><a href="${href}" style="display:inline-block;background:#f26b1d;color:#1d1a16;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:10px">${t}</a></p>`;
const cutieCod=cod=>`<div style="font-family:Consolas,Menlo,monospace;font-size:19px;letter-spacing:1px;font-weight:700;background:#f4f1ec;border-radius:10px;padding:14px;text-align:center;margin:12px 0">${esc(cod)}</div>`;
const pasiActivare=cod=>`<p><b>Cum îl folosești:</b></p><ol style="padding-left:20px;margin:0 0 6px"><li>Apasă butonul de mai jos pe telefonul sau calculatorul pe care lucrezi. Codul se pune singur.</li><li>Sau deschide aplicația → <b>Cont → Abonament</b>, scrie codul și apasă „Activează”.</li></ol>${btn(SITE+'/app/?cod='+encodeURIComponent(cod),'Deschide Adevio cu codul meu')}<p style="font-size:13px;color:#7a7268">Codul merge pe numărul de dispozitive inclus în pachetul tău. Păstrează e-mailul acesta.</p>`;
const linieFactura=f=>f?.link?`<p>Factura <b>${esc(f.serie||'')} ${esc(f.nr||'')}</b>: <a href="${esc(f.link)}">descarcă PDF</a> (e atașată și aici).</p>`:'<p>Factura îți vine separat, în cel mult 2 zile lucrătoare.</p>';
const atasFact=f=>f?.link?{filename:'Factura-'+(f.serie||'')+'-'+(f.nr||'')+'.pdf',path:f.link}:null;

export const mail={
 bunVenit:(l,suma,f)=>({subiect:'Mulțumim! Codul tău Adevio '+PLANS[l.plan].nume,html:cadru('Mulțumim pentru abonament!',`<p>Bună${l.nume?', '+esc(l.nume.split(' ')[0]):''},</p><p>Plata de <b>${fmtLei(suma)}</b> pentru <b>Adevio ${PLANS[l.plan].nume}</b> (${l.perioada==='y'?'anual':'lunar'}) a fost primită. Abonamentul e activ până pe <b>${fmtData(l.expira)}</b> și se reînnoiește automat.</p><p>Codul tău de utilizare:</p>${cutieCod(l.cod)}${pasiActivare(l.cod)}${linieFactura(f)}<p>Ai incluse <b>${limita(l)}</b> de citiri automate pe lună (bonuri, facturi, PDF).</p><p style="font-size:13px;color:#7a7268">Te poți retrage din contract în 14 zile de la plată, fără motiv: <a href="${SITE}/retragere">Retrageți-vă din contract aici</a>. Dacă vrei doar să nu se mai reînnoiască, folosește <a href="${SITE}/oprire-abonament">oprirea abonamentului</a>.</p>`),text:`Mulțumim! Plata de ${fmtLei(suma)} pentru Adevio ${PLANS[l.plan].nume} a fost primită. Codul tău: ${l.cod}. Îl pui în aplicație la Cont → Abonament sau deschizi ${SITE}/app/?cod=${l.cod}. Activ până pe ${fmtData(l.expira)}.${f?.link?' Factura: '+f.link:''}`,atasament:atasFact(f)}),
 reinnoire:(l,suma,f)=>({subiect:'Abonamentul Adevio a fost reînnoit',html:cadru('Abonament reînnoit',`<p>Am primit plata de <b>${fmtLei(suma)}</b> pentru <b>Adevio ${PLANS[l.plan].nume}</b>. Abonamentul e activ până pe <b>${fmtData(l.expira)}</b>.</p><p>Codul tău rămâne același: <b>${esc(l.cod)}</b>.</p>${linieFactura(f)}`),text:`Am primit plata de ${fmtLei(suma)} pentru Adevio ${PLANS[l.plan].nume}. Activ până pe ${fmtData(l.expira)}. Codul rămâne ${l.cod}.${f?.link?' Factura: '+f.link:''}`,atasament:atasFact(f)}),
 extra:(l,suma,f)=>({subiect:'Ai primit 100 de citiri în plus',html:cadru('100 de citiri în plus',`<p>Am primit plata de <b>${fmtLei(suma)}</b>. Pe codul <b>${esc(l.cod)}</b> ai acum <b>${EXTRA.citiri}</b> de citiri automate în plus, valabile 12 luni. Se folosesc după ce termini citirile din pachetul tău.</p>${linieFactura(f)}`),text:`Am primit plata de ${fmtLei(suma)}. Ai 100 de citiri în plus pe codul ${l.cod}, valabile 12 luni.${f?.link?' Factura: '+f.link:''}`,atasament:atasFact(f)}),
 esuat:l=>({subiect:'Plata pentru Adevio nu a trecut',html:cadru('Plata nu a trecut',`<p>Nu am putut încasa reînnoirea abonamentului <b>Adevio ${PLANS[l.plan]?.nume||''}</b>. Banca mai încearcă automat în zilele următoare.</p><p>Ca să nu rămâi fără acces, verifică sau schimbă cardul din aplicație: <b>Cont → Abonament → Cardul și facturile</b>.</p>${btn(SITE+'/app/#setari','Deschide contul')}<p style="font-size:13px;color:#7a7268">Datele tale nu se pierd. Abonamentul rămâne activ până pe ${fmtData(l.expira)}.</p>`),text:`Plata pentru reînnoirea Adevio nu a trecut. Verifică cardul în aplicație: Cont → Abonament. Activ până pe ${fmtData(l.expira)}.`}),
 oprit:l=>({subiect:'Abonamentul Adevio a fost oprit',html:cadru('Ne pare rău că pleci',`<p>Bună${l.nume?', '+esc(l.nume.split(' ')[0]):''},</p><p>Am oprit abonamentul <b>Adevio ${PLANS[l.plan]?.nume||''}</b>, așa cum ai cerut. <b>Nu se mai ia niciun ban de pe card.</b></p><p>Poți folosi toate funcțiile aplicației până pe <b>${fmtData(l.expira)} inclusiv</b>. Începând cu <b>${fmtData(ziDupa(l.expira))}</b> expiră accesul la funcțiile plătite. Lucrările și documentele făcute rămân pe dispozitivul tău.</p><p><b>Ne ajuți cu o părere?</b> Ce nu a mers, ce ți-a lipsit, ce te-ar face să revii? Răspunde direct la acest e-mail sau scrie în 2 minute aici. Citim tot și îmbunătățim aplicația după părerile voastre.</p>${btn(SITE+'/?feedback=1','Spune-ne ce să îmbunătățim')}<p style="font-size:13px;color:#7a7268">Te-ai răzgândit? Până pe ${fmtData(l.expira)} repornești abonamentul din aplicație: Cont → Abonament → Repornește abonamentul. După această dată te poți reabona oricând de pe adevio.ro.</p>`),text:`Am oprit abonamentul Adevio. Nu se mai ia niciun ban de pe card. Ai acces la toate funcțiile până pe ${fmtData(l.expira)} inclusiv; din ${fmtData(ziDupa(l.expira))} expiră accesul la funcțiile plătite. Datele rămân pe dispozitivul tău. Ne spui ce să îmbunătățim? Răspunde la acest e-mail sau intră pe ${SITE}/?feedback=1`}),
 repornit:l=>({subiect:'Abonamentul Adevio continuă',html:cadru('Ne bucurăm că rămâi!',`<p>Abonamentul <b>Adevio ${PLANS[l.plan]?.nume||''}</b> a fost repornit și se reînnoiește normal pe <b>${fmtData(l.expira)}</b>. Codul tău rămâne <b>${esc(l.cod)}</b>.</p>`),text:`Abonamentul Adevio a fost repornit și se reînnoiește pe ${fmtData(l.expira)}.`}),
 pasiOprire:()=>({subiect:'Cum oprești abonamentul Adevio',html:cadru('Cum oprești abonamentul',`<p>Bună,</p><p>Am primit mesajul tău. Abonamentul se oprește din aplicație, în mai puțin de un minut:</p><ol style="padding-left:20px"><li>Deschide aplicația Adevio (adevio.ro/app) pe telefonul sau calculatorul pe care lucrezi.</li><li>Apasă <b>Cont</b> (omulețul din dreapta sus).</li><li>La <b>Abonament</b>, apasă <b>Oprește abonamentul</b>.</li><li>Confirmă cu <b>Da, oprește abonamentul</b>.</li></ol><p>Nu se mai ia niciun ban de pe card. Folosești aplicația până la sfârșitul perioadei deja plătite, iar datele tale rămân pe dispozitiv. Primești imediat un e-mail de confirmare.</p>${btn(SITE+'/app/#setari','Deschide Cont → Abonament')}<p>Nu găsești butonul sau nu ai acces la aplicație? Răspunde la acest e-mail cu codul tău Adevio (începe cu ADV-) sau cu e-mailul folosit la plată și oprim noi abonamentul în cel mult o zi lucrătoare.</p><p style="font-size:13px;color:#7a7268">Pașii sunt și aici: ${SITE}/oprire-abonament.html</p>`),text:`Abonamentul se oprește din aplicație: deschide adevio.ro/app → Cont → Abonament → Oprește abonamentul → Da, oprește abonamentul. Nu se mai ia niciun ban de pe card; folosești aplicația până la sfârșitul perioadei plătite. Nu găsești butonul? Răspunde la acest e-mail cu codul tău Adevio sau e-mailul folosit la plată. Pași: ${SITE}/oprire-abonament.html`}),
 incheiat:l=>({subiect:'Abonamentul Adevio s-a încheiat',html:cadru('Abonament încheiat',`<p>Abonamentul <b>Adevio ${PLANS[l.plan]?.nume||''}</b> nu se mai reînnoiește. Poți folosi aplicația cu toate funcțiile până pe <b>${fmtData(l.expira)}</b>.</p><p>Datele tale rămân pe dispozitiv. Te poți reabona oricând de pe site.</p>${btn(SITE+'/#preturi','Vezi pachetele')}`),text:`Abonamentul Adevio nu se mai reînnoiește. Ai acces până pe ${fmtData(l.expira)}. Te poți reabona de pe ${SITE}/#preturi.`}),
 proba:l=>({subiect:'Codul tău de acces Adevio',html:cadru('Codul tău Adevio',`<p>Bună,</p><p>Ai cerut un cod pentru aplicația Adevio. Codul tău este:</p>${cutieCod(l.cod)}<p>Deschide aplicația cu butonul de mai jos, de pe telefonul sau laptopul pe care lucrezi, și codul se pune singur:</p>${btn(SITE+'/app/?cod='+encodeURIComponent(l.cod),'Deschide Adevio')}<p>Sau scrie codul în aplicație, la <b>Cont → Abonament</b>, și apasă „Activează”.</p><p style="font-size:13px;color:#7a7268">Codul merge pe ${GRATUIT.dev} dispozitive, de exemplu telefonul și laptopul. Păstrează mesajul acesta. Dacă nu ai cerut tu codul, nu trebuie să faci nimic.</p>`),text:`Bună,\n\nAi cerut un cod pentru aplicația Adevio. Codul tău este: ${l.cod}\n\nDeschide aplicația cu linkul de mai jos și codul se pune singur:\n${SITE}/app/?cod=${l.cod}\n\nSau scrie codul în aplicație, la Cont → Abonament.\n\nCodul merge pe ${GRATUIT.dev} dispozitive, de exemplu telefonul și laptopul. Dacă nu ai cerut tu codul, nu trebuie să faci nimic.\n\nAdevio · adevio.ro`}),
};

// ---------- alerte pentru tine: apar în pagina de administrare (Probleme) și, cu e-mailul configurat, la FEEDBACK_TO ----------
export const cheieNoua=pre=>pre+':0'+String(1e13-Date.now()).padStart(13,'0')+':'+Math.random().toString(36).slice(2,6); // cele noi primele în listă
export async function alerta(env,titlu,text){try{
 if(env.LIC)await env.LIC.put(cheieNoua('pb'),JSON.stringify({data:nowIso(),text:titlu+'\n'+text,ecran:'server',versiune:'',disp:'',contact:'',cod:'',nume:'ALERTĂ',stare:'nou'}),{expirationTtl:730*86400});
 if(emailOn(env))await trimiteEmail(env,{to:env.FEEDBACK_TO||'contact@adevio.ro',subiect:'[Adevio] '+titlu,html:cadru(esc(titlu),'<p style="white-space:pre-wrap">'+esc(text)+'</p>'),text:titlu+'\n'+text});
}catch(e){console.log('alerta',String(e))}}
// listele din KV vin în ordine alfabetică: cheile noi (pb:0…, fb:0…) sunt deja de la cea mai nouă; cele vechi (pb:17…) le întoarcem
export async function ultimele(env,pre,n){const r=await env.LIC.list({prefix:pre+':',limit:1000});const noi=r.keys.filter(k=>k.name.startsWith(pre+':0')),vechi=r.keys.filter(k=>!k.name.startsWith(pre+':0')).reverse();return [...noi,...vechi].slice(0,n)}

// ---------- logica plăților ----------
const descriere=(l)=>'Abonament Adevio '+PLANS[l.plan].nume+' - '+(l.perioada==='y'?'1 an':'1 lună');
async function clientDinSesiune(env,ses){
 const cd=ses.customer_details||{};const a=cd.address||{};
 const cf=(ses.custom_fields||[]).find(f=>f.key==='cui');const fn=(ses.custom_fields||[]).find(f=>f.key==='firma');
 return{nume:(fn?.text?.value||'').trim()||cd.name||'',cui:(cf?.text?.value||'').trim(),adresa:[a.line1,a.line2].filter(Boolean).join(', '),oras:a.city||'',judet:a.state||'',tara:a.country||'RO',email:cd.email||'',persoana:cd.name||''};
}
async function asiguraClient(env,l){
 if(!l.client){const c=await kv.get(env,'cli:'+l.cod);if(c){l.client=c.client;l.customer=l.customer||c.customer;l.email=l.email||c.client?.email||'';l.nume=l.nume||c.client?.persoana||''}}
 if(l.client||!l.sub)return;
 try{const s=await stripe(env,'GET','checkout/sessions',{subscription:l.sub,limit:1});const ses=s.data?.[0];if(ses){l.client=await clientDinSesiune(env,ses);l.email=l.email||l.client.email;l.nume=l.nume||l.client.persoana}}catch(e){console.log('client',String(e))}
}
async function onCheckoutGata(env,ses){
 const md=ses.metadata||{};const cod=normCod(md.cod);if(!cod)return;
 await kv.put(env,'ses:'+ses.id,cod,90*86400);
 const client=await clientDinSesiune(env,ses);
 if(ses.mode==='subscription'){
  // Licența o scrie doar invoice.paid. Aici păstrăm separat datele clientului: cele două evenimente vin aproape deodată,
  // iar o licență citită înainte de activare și scrisă la loc după ar fi readus-o în „asteapta” (clientul plătea, codul nu mergea).
  await kv.put(env,'cli:'+cod,{client,customer:ses.customer||null,sub:ses.subscription||null});
  if(ses.subscription)await kv.put(env,'sub:'+ses.subscription,cod);
  return;
 }
 if(ses.mode==='payment'&&md.tip==='citiri'&&ses.payment_status==='paid'){
  const l=await getLic(env,cod);if(!l)return;
  // semnul plcit: se scrie DUPĂ ce citirile au intrat în cont: dacă adăugarea eșuează, Stripe reîncearcă și nu se pierde plata;
  // adaugaCitiri nu pune de două ori aceeași plată (ref = sesiunea Stripe)
  if(await env.LIC.get('plcit:'+ses.id))return;
  await adaugaCitiri(env,cod,EXTRA.citiri,ses.id);await env.LIC.put('plcit:'+ses.id,'1',{expirationTtl:90*86400});
  const suma=(ses.amount_total||0)/100;let f=null;
  try{f=await factura(env,{...l,client:l.client||client},{suma,denumire:'Pachet '+EXTRA.citiri+' citiri automate Adevio',um:'buc',cheie:ses.id})}catch(e){console.log('factura extra',String(e));await alerta(env,'Factura NU s-a emis în Oblio','Plată '+suma+' lei (citiri) pe codul '+cod+', sesiunea '+ses.id+'. Eroare: '+String(e).slice(0,300))}
  l.plati=[...(l.plati||[]),{data:nowIso(),suma,tip:'citiri',factura:f,ref:ses.id}].slice(-60);await putLic(env,l);
  const m=mail.extra(l,suma,f);await trimiteEmail(env,{to:l.email||client.email,...m});
 }
}
const subDin=inv=>inv.subscription||inv.parent?.subscription_details?.subscription||inv.lines?.data?.[0]?.parent?.subscription_item_details?.subscription||null;
const metaDin=inv=>inv.subscription_details?.metadata||inv.parent?.subscription_details?.metadata||inv.lines?.data?.[0]?.metadata||{};
async function onFacturaPlatita(env,inv){
 const sub=subDin(inv);if(!sub)return;
 let md=metaDin(inv);
 if(!md.cod){try{md=(await stripe(env,'GET','subscriptions/'+sub)).metadata||{}}catch(e){console.log('sub',String(e))}}
 const cod=normCod(md.cod||(await kv.get(env,'sub:'+sub)));if(!cod)throw new Error('fara cod pentru '+sub);
 const l=(await getLic(env,cod))||{cod,creat:nowIso(),plati:[]};
 const prima=l.stare==='asteapta'||!l.stare||inv.billing_reason==='subscription_create';
 l.plan=md.plan||l.plan;l.perioada=md.perioada||l.perioada;if(!PLANS[l.plan])throw new Error('plan necunoscut '+l.plan);
 const end=Math.max(...(inv.lines?.data||[]).map(x=>+x.period?.end||0),0);
 l.expira=new Date((end||Date.now()/1000+(l.perioada==='y'?366:31)*86400)*1000).toISOString();
 l.citiriLunare=PLANS[l.plan].citiri;
 l.stare='activ';l.sub=sub;l.customer=inv.customer||l.customer;l.email=l.email||inv.customer_email||'';l.nume=l.nume||inv.customer_name||'';
 await asiguraClient(env,l);
 await kv.put(env,'sub:'+sub,cod);
 const suma=(inv.amount_paid||0)/100;let f=null;
 if(suma>0){try{f=await factura(env,l,{suma,denumire:descriere(l),um:l.perioada==='y'?'an':'luna',cheie:inv.id})}catch(e){console.log('factura',String(e));await alerta(env,'Factura NU s-a emis în Oblio','Plată '+suma+' lei pe codul '+cod+', factura Stripe '+inv.id+'. Eroare: '+String(e).slice(0,300))}}
 l.plati=[...(l.plati||[]),{data:nowIso(),suma,tip:prima?'abonament':'reinnoire',factura:f,ref:inv.id}].slice(-60);
 await putLic(env,l);
 const m=prima?mail.bunVenit(l,suma,f):mail.reinnoire(l,suma,f);
 await trimiteEmail(env,{to:l.email,...m});
}
async function licDinSub(env,sub){const cod=sub&&await kv.get(env,'sub:'+sub);return cod?getLic(env,cod):null}
export async function webhook(req,env){
 if(!env.STRIPE_WEBHOOK_SECRET||!env.LIC||!env.STRIPE_SECRET_KEY)return J({error:'neconfigurat'},503);
 const body=await req.text();
 if(!await semnaturaOk(env.STRIPE_WEBHOOK_SECRET,body,req.headers.get('stripe-signature')))return J({error:'semnatura'},400);
 const ev=JSON.parse(body);
 if(await env.LIC.get('evt:'+ev.id))return J({ok:true,dublura:true});
 const o=ev.data?.object||{};
 try{
  switch(ev.type){
   case'checkout.session.completed':case'checkout.session.async_payment_succeeded':await onCheckoutGata(env,o);break;
   case'invoice.paid':await onFacturaPlatita(env,o);break;
   case'invoice.payment_failed':{const l=await licDinSub(env,subDin(o));if(l&&o.billing_reason!=='subscription_create'){await trimiteEmail(env,{to:l.email,...mail.esuat(l)})}break}
   case'customer.subscription.updated':{const l=await licDinSub(env,o.id);if(l){const pleaca=!!(o.cancel_at_period_end||o.cancel_at);
     if(pleaca){l.anulareLa=l.expira;if(!l.emailOprire){l.emailOprire=true;await putLic(env,l);await trimiteEmail(env,{to:l.email,...mail.oprit(l)})}else await putLic(env,l)}
     else{const era=!!l.anulareLa;l.anulareLa=null;l.emailOprire=false;await putLic(env,l);if(era&&!l.emailRepornit)await trimiteEmail(env,{to:l.email,...mail.repornit(l)});if(l.emailRepornit){l.emailRepornit=false;await putLic(env,l)}}}break}
   case'customer.subscription.deleted':{const l=await licDinSub(env,o.id);if(l){const anuntat=!!l.emailOprire;l.stare='anulat';l.anulareLa=l.anulareLa||l.expira;await putLic(env,l);if(!anuntat)await trimiteEmail(env,{to:l.email,...mail.incheiat(l)})}break}
  }
 }catch(e){console.log('webhook',ev.type,String(e));return J({error:'procesare',detaliu:String(e).slice(0,200)},500)}
 await env.LIC.put('evt:'+ev.id,'1',{expirationTtl:30*86400});
 return J({ok:true});
}

export async function checkout(req,env){
 if(!platiActive(env))return J({error:'inchis'},403);
 let b={};try{b=await req.json()}catch(e){}
 const tip=b.tip==='citiri'?'citiri':'abonament';
 const ret=SITE+'/multumim.html?s={CHECKOUT_SESSION_ID}';
 if(tip==='citiri'){
  const a=await auth(env,b.code);if(!a.ok||!a.lic)return J({error:'cod'},401);
  let cx;try{cx=await cursEur(env)}catch(e){return J({error:'curs'},503)}
  const p={mode:'payment',locale:'ro',success_url:ret,cancel_url:SITE+'/app/#setari',customer:a.lic.customer||undefined,customer_email:a.lic.customer?undefined:(a.lic.email||undefined),
   line_items:{0:{quantity:1,price_data:{currency:'ron',unit_amount:Math.round(eurLei(env,EXTRA.pret,cx.curs)*100),product_data:{name:EXTRA.citiri+' citiri automate în plus (valabile 12 luni)',description:fmtEur(EXTRA.pret)+(tva(env)?' + TVA':'')+', la cursul BNR de '+String(cx.curs).replace('.',',')+' lei/euro'}}}},
   metadata:{cod:a.lic.cod,tip:'citiri'},payment_intent_data:{metadata:{cod:a.lic.cod,tip:'citiri'}}};
  const s=await stripe(env,'POST','checkout/sessions',p);return J({url:s.url});
 }
 const plan=PLANS[b.plan]&&!PLANS[b.plan].vechi?b.plan:null;const per=b.perioada==='y'?'y':'m';if(!plan)return J({error:'plan'},400);
 const email=/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(b.email||''))?String(b.email).trim():undefined;
 let cx;try{cx=await cursEur(env)}catch(e){return J({error:'curs'},503)}
 const cod=codNou();const md={cod,plan,perioada:per,eur:String(PLANS[plan][per]),curs:String(cx.curs)};
 const p={mode:'subscription',locale:'ro',success_url:ret,cancel_url:SITE+'/#preturi',customer_email:email,billing_address_collection:'required',
  line_items:{0:{quantity:1,price_data:{currency:'ron',unit_amount:Math.round(eurLei(env,PLANS[plan][per],cx.curs)*100),recurring:{interval:per==='y'?'year':'month'},product_data:{name:'Adevio '+PLANS[plan].nume+(per==='y'?' (anual)':' (lunar)'),description:fmtEur(PLANS[plan][per])+(tva(env)?' + TVA':'')+(per==='y'?' pe an':' pe lună')+', la cursul BNR de '+String(cx.curs).replace('.',',')+' lei/euro'}}}},
  custom_fields:{0:{key:'firma',type:'text',optional:true,label:{type:'custom',custom:'Denumirea firmei (pentru factură pe firmă)'}},1:{key:'cui',type:'text',optional:true,label:{type:'custom',custom:'CUI firmă (pentru factură pe firmă)'}}},
  metadata:md,subscription_data:{metadata:md}};
 if(String(env.STRIPE_TERMENI||'')==='1'){p.consent_collection={terms_of_service:'required'};p.custom_text={terms_of_service_acceptance:{message:'Sunt de acord cu [Termenii Adevio]('+SITE+'/termeni) și cer ca abonamentul să înceapă imediat. Știu că, dacă mă retrag din contract în 14 zile, plătesc doar zilele folosite.'}}}
 p.allow_promotion_codes=true;
 const s=await stripe(env,'POST','checkout/sessions',p);
 return J({url:s.url,curs:cx.curs});
}

export async function sesiune(url,env){
 if(!platiActive(env))return J({error:'inchis'},403);
 const id=String(url.searchParams.get('s')||'');if(!/^cs_[A-Za-z0-9_]+$/.test(id))return J({error:'sesiune'},400);
 const s=await stripe(env,'GET','checkout/sessions/'+id);
 if(s.status!=='complete')return J({gata:false,stare:s.status});
 const cod=normCod(s.metadata?.cod);const l=cod?await getLic(env,cod):null;
 const activ=!!l&&(s.mode==='payment'||l.stare==='activ');
 return J({gata:true,activ,tip:s.metadata?.tip||'abonament',cod,plan:l?.plan||s.metadata?.plan,perioada:l?.perioada||s.metadata?.perioada,expira:l?.expira||null,email:s.customer_details?.email||''});
}

export async function portal(req,env){
 if(!platiActive(env))return J({error:'inchis'},403);
 let b={};try{b=await req.json()}catch(e){}
 const l=await getLic(env,b.code);if(!l?.customer)return J({error:'cod'},404);
 const s=await stripe(env,'POST','billing_portal/sessions',{customer:l.customer,return_url:SITE+'/app/#setari',locale:'ro'});
 return J({url:s.url});
}

// Butonul „Oprește abonamentul” din aplicație: abonamentul nu se mai reînnoiește, accesul ține până la sfârșitul zilei în care expiră perioada plătită.
export async function opreste(req,env,repornire=false){
 if(!env.STRIPE_SECRET_KEY||!env.LIC)return J({error:'inchis'},403);
 let b={};try{b=await req.json()}catch(e){}
 const l=await getLic(env,b.code);if(!l||!l.sub||l.stare==='asteapta')return J({error:'cod'},404);
 if(l.stare==='anulat')return J({error:repornire?'incheiat':'deja',expira:l.expira},409);
 if(!repornire&&l.anulareLa)return J({ok:true,deja:true,expira:l.expira,ultimaZi:ziRo(l.expira)});
 if(repornire&&!l.anulareLa)return J({ok:true,deja:true});
 await stripe(env,'POST','subscriptions/'+l.sub,{cancel_at_period_end:repornire?'false':'true'});
 if(repornire){l.anulareLa=null;l.emailOprire=false;l.emailRepornit=true;await putLic(env,l);await trimiteEmail(env,{to:l.email,...mail.repornit(l)})}
 else{l.anulareLa=l.expira;l.emailOprire=true;l.motivOprire=String(b.motiv||'').slice(0,500);await putLic(env,l);await trimiteEmail(env,{to:l.email,...mail.oprit(l)})}
 return J({ok:true,expira:l.expira,ultimaZi:ziRo(l.expira)});
}
// E-mailurile trimise la contact@adevio.ro despre oprirea abonamentului ajung aici (redirecționate de filtrul din Zoho) și primesc pașii automat.
export async function emailPrimit(message,env){
 const H=k=>message.headers.get(k)||'';
 const adr=v=>{const m=/<([^>]+)>/.exec(v)||/([^\s<>"]+@[^\s<>"]+)/.exec(v);return m?m[1].trim().toLowerCase():''};
 let to=adr(H('reply-to'))||adr(H('x-original-from'))||adr(H('from'));
 if(!to||/@adevio\.ro$/.test(to))to=adr(message.from);
 if(/zoho/i.test(H('from')+' '+message.from)||/verif|confirm/i.test(H('subject'))){console.log('mesaj de verificare',H('subject'));if(env.EMAIL_COPIE){try{await message.forward(env.EMAIL_COPIE)}catch(e){console.log('forward',String(e))}}return}
 const auto=/auto-(replied|generated)/i.test(H('auto-submitted'))||/bulk|list|junk/i.test(H('precedence'))||/no-?reply|mailer-daemon|postmaster|bounce/i.test(to);
 if(!to||auto||/@adevio\.ro$/.test(to)){console.log('email primit ignorat',to,auto);return}
 if(env.LIC){const k='ard:'+to;if(await env.LIC.get(k)){console.log('deja raspuns',to);return}await env.LIC.put(k,'1',{expirationTtl:3*86400})}
 const subj=H('subject').replace(/^(re|fwd?|tr):\s*/i,'');
 const m=mail.pasiOprire();
 const ok=await trimiteEmail(env,{to,...m,subiect:subj?('Re: '+subj).slice(0,150):m.subiect});
 console.log('pasi oprire trimisi',to,ok);
}
// câte dispozitive: setat manual pe cod > pachet (Gratuit 1, probă 2, Deviz/Meseriaș 2, Firmă 3)
export const maxDev=(l,p=planEfectiv(l))=>+l.maxDev||(p==='gratuit'?GRATUIT.dev:p==='proba'?2:p==='test'?20:(PLANS[p]?.dev||2));
export async function licenta(req,env){
 let b={};try{b=await req.json()}catch(e){}
 const a=await auth(env,b.code);
 const plati=platiActive(env);
 if(!a.ok){return J({ok:false,motiv:a.motiv,plati,...(a.lic?{plan:a.lic.plan,expira:a.lic.expira}:{})},a.motiv==='expirat'?402:401)}
 const l=a.lic;
 // codurile gratuite primite înainte de lansare primesc proba de 30 de zile la prima folosire după lansare
 if(l&&l.plan==='gratuit'&&!l.probaPana&&platiActive(env)){l.probaPana=new Date(Date.now()+PROBA.zile*864e5).toISOString();await putLic(env,l);a.plan=planEfectiv(l);a.limita=limita(l,a.plan)}
 if(l){const dev=String(b.dev||'').slice(0,40);if(dev){l.dev=Array.isArray(l.dev)?l.dev:[];const max=maxDev(l,a.plan);let d=l.dev.find(x=>x.id===dev);const now=nowIso();
  if(d&&l.dev.indexOf(d)>=max)return J({ok:false,motiv:'dispozitive',max,plati,plan:a.plan},403);
  if(!d){if(l.dev.length>=max)return J({ok:false,motiv:'dispozitive',max,plati,plan:a.plan},403);d={id:dev,nume:String(b.devNume||'').slice(0,80),prim:now,ultim:now};l.dev.push(d);await putLic(env,l);await env.LIC.put('dv:'+dev,l.cod)}
  else if(Date.now()-Date.parse(d.ultim||0)>864e5){/* o dată pe zi (KV gratuit: 1000 scrieri/zi) */d.ultim=now;if(b.devNume)d.nume=String(b.devNume).slice(0,80);await putLic(env,l)}}}
 const u=await citiri(env,a);
 return J({ok:true,plati,oblio:!!l?.oblio,nume:l?.nume||'',bunVenit:!!l?.manual,maxDev:l?maxDev(l,a.plan):null,probaPana:l?.plan==='gratuit'?(l.probaPana||null):null,plan:a.plan,perioada:l?.perioada||null,expira:l?.expira||null,ultimaZi:l?.expira?ziRo(l.expira):null,poateOpri:!!(l?.sub&&l.stare==='activ'),stare:l?.stare||'activ',anulareLa:l?.anulareLa||null,poatePortal:!!l?.customer,citiri:u,lucrari:null,email:l?.email||''});
}

// ---------- mutarea codului pe un dispozitiv nou (când e folosit deja pe toate dispozitivele permise) ----------
// Aplicația cere (POST /api/licenta/muta); serverul trimite un link pe e-mailul codului; pe pagina din link (GET /api/licenta/confirma)
// omul alege dispozitivul vechi, iar POST-ul de pe pagină îl înlocuiește cu cel nou. Linkul merge o oră și o singură dată.
const mascaEmail=e=>{const[u,d]=String(e).split('@');return (u.length<=2?u[0]+'*':u.slice(0,2)+'*'.repeat(Math.min(6,u.length-2)))+'@'+d};
export async function muta(req,env){let b={};try{b=await req.json()}catch(e){}
 const c=normCod(b.code);const dev=String(b.dev||'').slice(0,40);if(!c||!dev||!env.LIC)return J({error:'cod'},400);
 const l=await getLic(env,c);if(!l||l.stare==='asteapta'||l.stare==='blocat')return J({error:'cod'},404);
 if(!l.email)return J({error:'fara_email'},409);if(!emailOn(env))return J({error:'email_off'},503);
 if((l.dev||[]).some(x=>x.id===dev)&&(l.dev||[]).findIndex(x=>x.id===dev)<maxDev(l))return J({ok:true,deja:true});
 const kz='mtz:'+c+':'+new Date().toISOString().slice(0,10);const n=+(await env.LIC.get(kz)||0);if(n>=3)return J({error:'prea_multe'},429);await env.LIC.put(kz,String(n+1),{expirationTtl:2*86400});
 const t=[...crypto.getRandomValues(new Uint8Array(18))].map(x=>x.toString(16).padStart(2,'0')).join('');
 const devNume=String(b.devNume||'Dispozitiv nou').slice(0,80);
 await env.LIC.put('mt:'+t,JSON.stringify({cod:c,dev,devNume,creat:nowIso()}),{expirationTtl:3600});
 const link=SITE+'/api/licenta/confirma?t='+t;
 const ok=await trimiteEmail(env,{to:l.email,subiect:'Confirmă dispozitivul nou pentru Adevio',html:cadru('Confirmă dispozitivul nou',`<p>Cineva, probabil tu, vrea să folosească codul tău Adevio pe un dispozitiv nou: <b>${esc(devNume)}</b>.</p><p>Codul e folosit deja pe ${maxDev(l)} dispozitive. Apasă butonul și alege dispozitivul pe care nu-l mai folosești. Locul lui îl ia dispozitivul nou.</p>${btn(link,'Alege dispozitivul')}<p style="font-size:13px;color:#7a7268">Linkul merge o oră. Dacă nu ai cerut tu, nu apăsa nimic: nu se schimbă nimic.</p>`),text:`Cineva, probabil tu, vrea să folosească codul tău Adevio pe un dispozitiv nou: ${devNume}. Alege dispozitivul pe care nu-l mai folosești: ${link} (linkul merge o oră). Dacă nu ai cerut tu, nu face nimic.`});
 return ok?J({ok:true,trimis:true,email:mascaEmail(l.email)}):J({error:'trimitere'},502)}
const pagMuta=(titlu,corp)=>new Response(`<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="theme-color" content="#F7F5F1"><title>${titlu} · Adevio</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><style>body{margin:0;background:#F7F5F1;color:#1C1B19;font:16px/1.6 Inter,system-ui,sans-serif}header{border-bottom:1px solid #E6E1D8;padding:16px 24px;font-weight:700;font-size:20px}main{max-width:620px;margin:0 auto;padding:32px 20px 70px}h1{font-size:26px;line-height:1.2;margin:0 0 12px}.d{background:#fff;border:1px solid #E6E1D8;border-radius:14px;padding:14px 16px;margin:10px 0;display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}.d small{color:#6B665E;display:block}button,.b{border:0;border-radius:12px;background:#A8432F;color:#fff;font-weight:700;font-size:15px;font-family:inherit;padding:12px 16px;cursor:pointer;min-height:44px;text-decoration:none;display:inline-block}button:hover,.b:hover{background:#8C3624}.m{color:#6B665E;font-size:14px}</style></head><body><header>Adevio</header><main><h1>${titlu}</h1>${corp}</main></body></html>`,{headers:{'content-type':'text/html; charset=utf-8','cache-control':'no-store','x-robots-tag':'noindex'}});
export async function confirma(req,env,url){
 let t=url.searchParams.get('t')||'',idx=null;
 if(req.method==='POST'){const f=await req.formData().catch(()=>null);t=String(f?.get('t')||'');idx=f?.get('i');}
 if(!/^[0-9a-f]{36}$/.test(t)||!env.LIC)return pagMuta('Link nevalid','<p>Linkul nu e bun. Cere din nou mutarea codului din aplicație.</p>');
 const raw=await env.LIC.get('mt:'+t);if(!raw)return pagMuta('Linkul a expirat','<p>Linkul merge o oră și o singură dată. Cere din nou mutarea codului din aplicație.</p>');
 const m=JSON.parse(raw);const l=await getLic(env,m.cod);if(!l)return pagMuta('Cod negăsit','<p>Scrie-ne la contact@adevio.ro.</p>');
 l.dev=Array.isArray(l.dev)?l.dev:[];const max=maxDev(l);const fd=d=>d?new Date(d).toLocaleDateString('ro-RO',{timeZone:'Europe/Bucharest'}):'—';
 const gata=()=>pagMuta('Gata, dispozitivul nou e adăugat',`<p>Codul tău merge acum pe <b>${esc(m.devNume)}</b>. Întoarce-te în aplicație, pe dispozitivul acela, și apasă <b>„Am confirmat”</b>.</p><p class="m">Datele de pe dispozitivul scos rămân pe el; codul nu mai merge acolo până nu îl muți înapoi.</p>`);
 if(req.method==='POST'&&idx!=null){const i=+idx;
  if(!(i>=0&&i<l.dev.length))return pagMuta('Alege din nou','<p>Dispozitivul nu mai e în listă. Deschide din nou linkul din e-mail.</p>');
  l.dev=l.dev.filter(x=>x.id!==m.dev);const scos=l.dev.splice(Math.min(i,l.dev.length-1),1)[0];
  while(l.dev.length>=max)l.dev.shift();
  const now=nowIso();l.dev.push({id:m.dev,nume:m.devNume,prim:now,ultim:now});l.mutari=[...(l.mutari||[]),{data:now,scos:scos?.nume||'',nou:m.devNume}].slice(-20);
  await putLic(env,l);await env.LIC.delete('mt:'+t);return gata()}
 const alte=l.dev.filter(x=>x.id!==m.dev);
 if(alte.length<max){const now=nowIso();l.dev=[...alte,{id:m.dev,nume:m.devNume,prim:now,ultim:now}];await putLic(env,l);await env.LIC.delete('mt:'+t);return gata()}
 return pagMuta('Alege dispozitivul pe care nu-l mai folosești',`<p>Codul tău merge pe ${max} dispozitive și le folosești pe toate. Dispozitivul nou, <b>${esc(m.devNume)}</b>, ia locul celui pe care îl alegi:</p>${alte.map(d=>`<form method="post" class="d"><div><b>${esc(d.nume||'Dispozitiv fără nume')}</b><small>Activat pe ${fd(d.prim)} · folosit ultima dată pe ${fd(d.ultim)}</small></div><input type="hidden" name="t" value="${t}"><input type="hidden" name="i" value="${l.dev.indexOf(d)}"><button type="submit">Scoate-l</button></form>`).join('')}<p class="m">Datele de pe dispozitivul scos rămân pe el. Pe Gratuit datele nu se mută singure între dispozitive: le muți cu „Descarcă backup” și „Încarcă backup”, din Cont.</p>`)}

// Codul gratuit pe e-mail (din aplicație, la primul deviz salvat sau trimis): e-mail → cod. Un singur cod pe e-mail.
// Cu e-mailul configurat (BREVO_API_KEY sau RESEND_API_KEY), codul pleacă doar pe e-mail (așa verificăm adresa); fără, îl arătăm pe ecran (înainte de lansare).
// Un obiect separat pentru fiecare adresă, fără a stoca adresa în clar.
// Toate formularele folosesc aceeași fereastră mobilă, inclusiv de pe alte dispozitive.
async function limitaCod(env,email,nou=false){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(email));
 const key='cod-email:'+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
 const sec=await env.SYNC.get(env.SYNC.idFromName(key)).rezervaEmail(nou);
 return sec?J({error:'asteapta',sec},429):null
}
const emailNormal=v=>String(v||'').trim().toLowerCase();
function mailRecuperare(l){
 const gratuit=l.plan==='gratuit'||l.plan==='proba';
 const nota=gratuit?'Pe planul Gratuit, lucrările rămân pe dispozitiv. Pe un dispozitiv nou, restaurează copia de siguranță din Cont → Date → Încarcă backup.':'';
 const mesaj='Ai deja un cod Adevio. Îți retrimitem același cod. Perioada de probă și abonamentul rămân neschimbate.';
 const url=SITE+'/app/?cod='+encodeURIComponent(l.cod);
 return {subiect:'Codul tău de acces Adevio',
  html:cadru('Codul tău Adevio',`<p>${mesaj}</p>${cutieCod(l.cod)}${btn(url,'Deschide Adevio')}<p>Sau introdu codul în Cont → Abonament și apasă „Activează”.</p>${nota?'<p>'+nota+'</p>':''}<p>Nu comunica acest cod altor persoane. Dacă nu ai solicitat mesajul, îl poți ignora.</p>`),
  text:[mesaj,l.cod,url,'Introdu codul în Cont → Abonament și apasă „Activează”.',nota,'Nu comunica acest cod altor persoane. Dacă nu ai solicitat mesajul, îl poți ignora.'].filter(Boolean).join('\n\n')}
}
async function recupereaza(env,email){
 const cod=await kv.get(env,'prb:'+email);
 if(!cod)return;
 const a=await auth(env,cod);
 if(!a.ok||emailNormal(a.lic?.email)!==email)return;
 if(!await trimiteEmail(env,{to:email,...mailRecuperare(a.lic)}))console.log('Recuperare: furnizorul a refuzat mesajul')
}
export async function proba(req,env,ctx){
 let b={};try{b=await req.json()}catch(e){}
 const recuperare=b.mod==='recuperare',activ=b.mod==='activ';
 if(!env.LIC||(!recuperare&&!activ&&!probaActiva(env)))return J({error:'inchis'},403);
 if(!emailOn(env))return J({error:'email_oprit'},503);
 const ip=req.headers.get('cf-connecting-ip')||'?';const ki='ipp:'+ip+':'+new Date().toISOString().slice(0,10);const n=+(await env.LIC.get(ki)||0);if(n>=5)return J({error:'prea_multe'},429);
 const a=activ?await auth(env,b.code):null;
 if(activ&&(!a.ok||!a.lic?.email))return J({error:'cod'},401);
 const email=emailNormal(activ?a.lic.email:b.email);
 if(!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)||email.length>120)return J({error:'email'},400);
 if(activ||recuperare){
  const limit=await limitaCod(env,email);
  if(limit)return limit;
  await env.LIC.put(ki,String(n+1),{expirationTtl:2*86400});
  if(activ){
   const ok=await trimiteEmail(env,{to:email,...mailRecuperare(a.lic)});
   return ok?J({ok:true,trimis:true}):J({error:'trimitere'},502)
  }
  // Nu expunem nici prin răspuns, nici prin durata trimiterii dacă adresa există.
  const task=recupereaza(env,email).catch(()=>console.log('Recuperare: trimitere eșuată'));
  if(ctx)ctx.waitUntil(task);else await task;
  return J({ok:true},202)
 }
 const dev=String(b.dev||'').slice(0,40);
 if(dev){
  const cv=await env.LIC.get('dv:'+dev),lv=cv?await getLic(env,cv):null;
  if(lv&&emailNormal(lv.email)!==email&&lv.stare!=='blocat'){
   const vechi=emailNormal(lv.email);
   let retrimis=false;
   if(vechi&&lv.plan==='gratuit'&&lv.stare==='activ'&&!await limitaCod(env,vechi))
    retrimis=await trimiteEmail(env,{to:vechi,...mailRecuperare(lv)});
   await env.LIC.put(ki,String(n+1),{expirationTtl:2*86400});
   return J({error:'dispozitiv',email:vechi?mascaEmail(vechi):'',retrimis},409)
  }
 }
 const ex=await kv.get(env,'prb:'+email);
 const limit=await limitaCod(env,email,!ex);
 if(limit)return limit;
 await env.LIC.put(ki,String(n+1),{expirationTtl:2*86400});
 let l=ex?await getLic(env,ex):null;
 if(ex&&(!l||emailNormal(l.email)!==email||l.stare!=='activ'))return J({ok:true,trimis:true});
 if(!l){const cod=codNou();l={cod,plan:'gratuit',perioada:null,stare:'activ',email,nume:String(b.nume||'').slice(0,80),noutati:!!b.noutati,creat:nowIso(),probaPana:platiActive(env)?new Date(Date.now()+PROBA.zile*864e5).toISOString():null,expira:'2099-12-31T21:00:00.000Z',dev:[],plati:[]};await putLic(env,l);await kv.put(env,'prb:'+email,cod);if(dev)await env.LIC.put('dv:'+dev,cod)}
 else if(b.noutati&&!l.noutati){l.noutati=true;await putLic(env,l)}
 const ok=await trimiteEmail(env,{to:email,...(ex?mailRecuperare(l):mail.proba(l))});
 return ok?J({ok:true,trimis:true}):J({error:'trimitere'},502);
}

// ---------- retragere din contract (OUG 34/2014 cu modificările din OUG 18/2026; art. 11a din Directiva 2011/83/UE) ----------
// Formularul din /retragere: numele, ce identifică contractul (cod ADV- sau e-mailul de la plată), e-mailul pentru confirmare.
// Cererea se păstrează în KV (dovada), confirmarea de primire pleacă pe e-mail cu conținutul, data și ora, iar tu primești alertă.
// Rambursarea (proporțional cu zilele folosite) și oprirea abonamentului le faci tu, în Stripe, în cel mult 14 zile.
const oraRo=iso=>new Date(iso).toLocaleString('ro-RO',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'Europe/Bucharest'});
export async function retragere(req,env){
 if(!env.LIC)return J({error:'inchis'},503);
 let b={};try{b=await req.json()}catch(e){}
 const nume=String(b.nume||'').trim().slice(0,120),contract=String(b.contract||'').trim().slice(0,160),email=String(b.email||'').trim().toLowerCase().slice(0,120);
 if(nume.length<3)return J({error:'nume'},400);if(contract.length<3)return J({error:'contract'},400);if(!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email))return J({error:'email'},400);
 const ip=req.headers.get('cf-connecting-ip')||'?';const ki='ipr:'+ip+':'+new Date().toISOString().slice(0,10);const n=+(await env.LIC.get(ki)||0);if(n>=10)return J({error:'prea_multe'},429);
 await env.LIC.put(ki,String(n+1),{expirationTtl:2*86400});
 const data=nowIso(),id='R-'+data.slice(0,10).replace(/-/g,'')+'-'+Math.random().toString(36).slice(2,7).toUpperCase();
 let lic=null;if(/^ADV-/i.test(contract.replace(/\s+/g,'')))lic=await getLic(env,contract);
 const zile=lic&&lic.plati&&lic.plati[0]?Math.floor((Date.now()-Date.parse(lic.plati[0].data))/864e5):null;
 const o={id,data,nume,contract,email,cod:lic?.cod||'',plan:lic?.plan||'',sub:lic?.sub||'',primaPlata:lic?.plati?.[0]?.data||'',zile,stare:'nou'};
 await env.LIC.put(cheieNoua('ret'),JSON.stringify(o),{expirationTtl:(3*365+30)*86400});
 const cand=oraRo(data);
 const rows=[['Numărul cererii',id],['Data și ora',cand+' (ora României)'],['Nume',nume],['Contractul',contract],['E-mail pentru confirmare',email]];
 let trimis=false;
 if(emailOn(env))trimis=await trimiteEmail(env,{to:email,subiect:'Am primit cererea ta de retragere din contract ('+id+')',
  html:cadru('Am primit cererea de retragere','<p>Confirmăm primirea cererii tale de retragere din contractul Adevio, cu următorul conținut:</p><table style="border-collapse:collapse;width:100%">'+rows.map(([k,v])=>'<tr><td style="padding:6px 8px;border:1px solid #e2e0da;color:#5c6068">'+esc(k)+'</td><td style="padding:6px 8px;border:1px solid #e2e0da"><b>'+esc(v)+'</b></td></tr>').join('')+'</table><p>Oprim abonamentul și îți rambursăm banii în cel mult 14 zile, pe același card cu care ai plătit. Dacă ai cerut ca abonamentul să înceapă imediat, din sumă se scad doar zilele folosite până la data cererii.</p><p style="font-size:13px;color:#7a7268">Păstrează acest e-mail: este confirmarea de primire a cererii.</p>'),
  text:'Am primit cererea ta de retragere din contractul Adevio.\n'+rows.map(([k,v])=>k+': '+v).join('\n')+'\nOprim abonamentul și îți rambursăm banii în cel mult 14 zile. Dacă ai cerut începerea imediată, se scad doar zilele folosite.'});
 await alerta(env,'Cerere de retragere din contract '+id,`Data: ${cand}\nNume: ${nume}\nContract: ${contract}\nE-mail: ${email}\n`+(lic?`Cod găsit: ${lic.cod}, plan ${lic.plan}, abonament Stripe ${lic.sub||'-'}, prima plată ${lic.plati?.[0]?.data||'-'} (acum ${zile} zile)\n`:'Codul nu a fost găsit automat; caută după e-mail în Stripe.\n')+'De făcut în cel mult 14 zile: oprește abonamentul în Stripe și rambursează (proporțional cu zilele folosite, dacă clientul a cerut începerea imediată). Confirmarea pe e-mail către client: '+(trimis?'trimisă':'NU s-a trimis (e-mail neconfigurat): trimite-o tu'));
 return J({ok:true,id,data,cand,trimis});
}

// Backup pe e-mail. Brevo: un e-mail are cel mult 20 MB, iar un atașament e bine să fie sub 4 MB.
// Până la 3,5 MB arhiva pleacă atașată; peste, o ținem 30 de zile la un link doar al lui (/api/backup/<cheie lungă, aleatoare>), apoi se șterge singură.
export const ATMAX=3.5*1024*1024,BKRAW=24*1024*1024,BKZILE=30;
const tokenNou=()=>{const b=crypto.getRandomValues(new Uint8Array(24));return [...b].map(x=>x.toString(16).padStart(2,'0')).join('')};
export async function trimiteBackup(env,{to,bytes,zipB64,fis,subiect,corp}){
 const marime=bytes?bytes.length:Math.floor((zipB64||'').length*3/4);let at=null,link='';
 if(marime<=ATMAX)at={filename:fis,content:zipB64||b64(bytes)};
 else{if(!bytes)bytes=Uint8Array.from(atob(zipB64),c=>c.charCodeAt(0));const tk=tokenNou();await env.LIC.put('bkf:'+tk,bytes,{expirationTtl:BKZILE*86400,metadata:{fis}});link=SITE+'/api/backup/'+tk}
 const {html,text}=corp({link,zile:BKZILE,fis});
 return await trimiteEmail(env,{to,strict:true,subiect,html,text,atasament:at||undefined})}
export async function descarcaBackup(env,tk){if(!/^[0-9a-f]{48}$/.test(tk)||!env.LIC)return new Response('Linkul nu e bun.',{status:404});
 const r=await env.LIC.getWithMetadata('bkf:'+tk,'arrayBuffer');if(!r||!r.value)return new Response('Linkul a expirat: backup-ul se păstrează '+BKZILE+' de zile.',{status:404,headers:{'content-type':'text/plain; charset=utf-8'}});
 return new Response(r.value,{headers:{'content-type':'application/zip','content-disposition':'attachment; filename="'+String(r.metadata?.fis||'adevio-backup.zip').replace(/[^\w.-]/g,'')+'"','cache-control':'no-store','x-robots-tag':'noindex'}})}
const linieFisier=({link,zile,fis})=>link?`<p>Fișierul e mare pentru un e-mail, așa că îl găsești la linkul de mai jos. Linkul e doar al tău și merge ${zile} de zile; descarcă fișierul și păstrează-l.</p>${btn(link,'Descarcă backup-ul')}`:`<p>Fișierul <b>${esc(fis)}</b> e atașat la acest e-mail.</p>`;
// aplicația trimite arhiva: mică = JSON cu base64; mare = direct fișierul (application/zip), cu codul în antet
export async function backupEmail(req,env){
 if(!env.LIC)return J({error:'inchis'},503);if(!emailOn(env))return J({error:'email_oprit'},503);
 let code,nr,auto,zipB64='',bytes=null;
 if(/application\/zip/.test(req.headers.get('content-type')||'')){code=req.headers.get('x-cod');nr=+req.headers.get('x-nr')||0;auto=req.headers.get('x-auto')==='1';bytes=new Uint8Array(await req.arrayBuffer())}
 else{let b={};try{b=await req.json()}catch(e){return J({error:'json'},400)}code=b.code;nr=+b.nr||0;auto=!!b.auto;zipB64=String(b.zip||'');if(zipB64&&!/^[A-Za-z0-9+/=]+$/.test(zipB64))return J({error:'fisier'},400)}
 const a=await auth(env,code);const l=a.lic;if(!l||!(a.ok||a.motiv==='expirat'))return J({error:'cod'},401);
 if(!l.email)return J({error:'fara_email'},400);
 const marime=bytes?bytes.length:zipB64.length*3/4;if(!marime)return J({error:'fisier'},400);if(marime>BKRAW)return J({error:'prea_mare',marime},413);
 const k='bkm:'+l.cod+':'+new Date().toISOString().slice(0,10);const n=+(await env.LIC.get(k)||0);if(n>=3)return J({error:'prea_multe'},429);
 const z=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'}),zr=z.split('-').reverse().join('.'),fis='adevio-backup-'+z+'.zip';
 const ok=await trimiteBackup(env,{to:l.email,bytes,zipB64,fis,subiect:'Backup Adevio din '+zr,corp:x=>({
  html:cadru('Backup-ul datelor tale',`<p>Acesta e backup-ul datelor tale din aplicația Adevio${nr?` (${nr} înregistrări)`:''}, din ${zr}.</p>${linieFisier(x)}<p><b>Păstrează acest e-mail.</b> Dacă se strică sau se pierde telefonul, deschizi Adevio pe alt dispozitiv, mergi la <b>Cont → Date → Încarcă backup</b> și alegi fișierul. Datele revin așa cum erau în ziua backup-ului.</p><p style="color:#5c6068;font-size:13px">${auto?'Backup-ul vine automat. Cât de des (la 7 sau la 14 zile) ori oprirea lui le alegi din aplicație, în Cont → Date.':'L-ai cerut din aplicație, din Cont → Date.'} Fișierul conține datele tale și ale clienților tăi: nu-l trimite mai departe.</p>`),
  text:'Backup-ul datelor tale din Adevio, din '+zr+'. '+(x.link?'Îl descarci de aici ('+x.zile+' zile): '+x.link:'Fișierul e atașat.')+' Ca să readuci datele: Adevio → Cont → Date → Încarcă backup.'})});
 if(!ok)return J({error:'trimitere'},502);
 await env.LIC.put(k,String(n+1),{expirationTtl:2*86400});
 const e=l.email,i=e.indexOf('@');return J({ok:true,email:(i>2?e.slice(0,2)+'…':'')+e.slice(i)});
}

export function stare(env){
 return J({activ:platiActive(env),proba:probaActiva(env),moneda:'EUR',configurat:{stripe:!!env.STRIPE_SECRET_KEY,webhook:!!env.STRIPE_WEBHOOK_SECRET,kv:!!env.LIC,oblio:oblioOk(env),spv:String(env.OBLIO_SPV||'')==='1',email:emailOn(env),tva:tva(env)},preturi:Object.fromEntries(Object.entries(PLANS).filter(([k,p])=>!p.vechi).map(([k,p])=>[k,{m:p.m,y:p.y,citiri:p.citiri}]))});
}

// Unelte pentru tine (cer COD_TEST): cod manual, verificare cod, cote TVA și serii Oblio, e-mail de probă.
export async function admin(req,env){
 let b={};try{b=await req.json()}catch(e){}
 if(!env.COD_TEST||normCod(b.code)!==normCod(env.COD_TEST))return J({error:'cod'},401);
 switch(b.actiune){
  case'cod':{if(!env.LIC)return J({error:'fara_kv'},503);const plan=(PLANS[b.plan]&&!PLANS[b.plan].vechi)||b.plan==='gratuit'?b.plan:'firma';const zile=Math.min(3660,Math.max(1,+b.zile||30));
   const l={cod:codNou(),plan,perioada:null,stare:'activ',manual:true,tester:!!b.tester,email:String(b.email||''),nume:String(b.nume||''),contact:String(b.contact||'').slice(0,120),nota:String(b.nota||'').slice(0,300),nelimitat:!!b.nelimitat,maxDev:Math.min(20,Math.max(1,+b.maxDev||2)),dev:[],creat:nowIso(),expira:b.faraExpirare||plan==='gratuit'?'2099-12-31T21:00:00.000Z':new Date(Date.now()+zile*864e5).toISOString(),...(plan==='gratuit'?{probaPana:new Date(Date.now()+PROBA.zile*864e5).toISOString()}:{}),plati:[]};await putLic(env,l);
   let trimis=false;if(b.trimite&&l.email)trimis=await trimiteEmail(env,{to:l.email,...(plan==='gratuit'?mail.proba(l):{subiect:'Codul tău Adevio',html:cadru('Codul tău Adevio',`<p>Ai acces la Adevio ${esc(PLANS[plan]?.nume||'')} până pe <b>${fmtData(l.expira)}</b>.</p>${cutieCod(l.cod)}${pasiActivare(l.cod)}`),text:'Codul tău Adevio: '+l.cod})});
   return J({ok:true,cod:l.cod,plan,expira:l.expira,trimis})}
  case'conturi':{if(!env.LIC)return J({error:'fara_kv'},503);const ks=[];let cur;do{const r=await env.LIC.list({prefix:'lic:',cursor:cur,limit:1000});ks.push(...r.keys);cur=r.list_complete?null:r.cursor}while(cur&&ks.length<10000);
   const out=[];for(const k of ks){const l=JSON.parse(await env.LIC.get(k.name)||'null');if(!l||l.manual||!l.email)continue;const ult=(l.dev||[]).map(d=>d.ultim||'').sort().pop()||'';
    out.push({cod:l.cod,email:l.email,nume:l.nume||'',plan:l.plan,planEf:planEfectiv(l),stare:l.stare,creat:l.creat,ultim:ult,dev:(l.dev||[]).length,noutati:!!l.noutati,plati:(l.plati||[]).length})}
   out.sort((a,b)=>String(b.creat).localeCompare(String(a.creat)));return J({ok:true,conturi:out})}
  case'info':{const l=await getLic(env,b.cod);return J(l?{ok:true,lic:l}:{ok:false})}
  case'lista':{if(!env.LIC)return J({error:'fara_kv'},503);const ks=[];let cur;do{const r=await env.LIC.list({prefix:'lic:',cursor:cur,limit:1000});ks.push(...r.keys);cur=r.list_complete?null:r.cursor}while(cur&&ks.length<3000);
   const out=[];for(const k of ks){const l=JSON.parse(await env.LIC.get(k.name)||'null');if(!l)continue;if(b.doarManuale&&!l.manual)continue;const pe=planEfectiv(l);const u=+(await env.LIC.get(cheieCitiri(l,pe))||0);const si=await SY.info(env,l.cod).catch(()=>null);
    out.push({cod:l.cod,nume:l.nume||'',contact:l.contact||l.email||'',nota:l.nota||'',plan:l.plan,stare:l.stare,manual:!!l.manual,tester:!!l.tester,nelimitat:!!l.nelimitat,oblio:!!l.oblio,expira:l.expira,creat:l.creat,planEf:pe,maxDev:maxDev(l,pe),dev:l.dev||[],citiri:u,sync:si})}
   out.sort((a,b)=>String(b.creat).localeCompare(String(a.creat)));return J({ok:true,coduri:out})}
  case'seteaza':{const l=await getLic(env,b.cod);if(!l)return J({ok:false});if(b.maxDev!=null)l.maxDev=Math.min(20,Math.max(1,+b.maxDev||1));if(b.nume!=null)l.nume=String(b.nume).slice(0,80);if(b.contact!=null)l.contact=String(b.contact).slice(0,120);if(b.nota!=null)l.nota=String(b.nota).slice(0,300);if(b.nelimitat!=null)l.nelimitat=!!b.nelimitat;if(b.oblio!=null)l.oblio=!!b.oblio;await putLic(env,l);return J({ok:true,lic:l})}
  case'scoateDev':{const l=await getLic(env,b.cod);if(!l)return J({ok:false});l.dev=(l.dev||[]).filter(d=>d.id!==b.dev);await putLic(env,l);return J({ok:true,dev:l.dev})}
  case'probleme':{if(!env.LIC)return J({error:'fara_kv'},503);const out=[];for(const k of await ultimele(env,'pb',150))out.push({id:k.name,...JSON.parse(await env.LIC.get(k.name)||'{}')});return J({ok:true,probleme:out})}
  case'problemaRezolvata':{const t=await env.LIC.get(String(b.id||''));if(!t)return J({ok:false});const o=JSON.parse(t);o.stare=b.redeschide?'nou':'rezolvat';await env.LIC.put(String(b.id),JSON.stringify(o),{expirationTtl:730*86400});return J({ok:true})}
  case'feedback':{if(!env.LIC)return J({error:'fara_kv'},503);const out=[];for(const k of await ultimele(env,'fb',150))out.push({id:k.name,...JSON.parse(await env.LIC.get(k.name)||'{}')});return J({ok:true,feedback:out})}
  case'feedbackSterge':{const id=String(b.id||'');if(!id.startsWith('fb:'))return J({ok:false});await env.LIC.delete(id);return J({ok:true})}
  case'lansare':{
   if(!env.LIC)return J({error:'fara_kv'},503);
   const stari=new Map((await env.LIC.list({prefix:'wls:wl:',limit:1000})).keys.map(k=>[k.name.slice(4),k.metadata?.stare]));
   const out=[];
   for(const k of await ultimele(env,'wl',1000)){
    const rec=await kv.get(env,k.name);
    if(rec)out.push({id:k.name,...rec,notificare:stari.get(k.name)||'necunoscut'});
   }
   return J({ok:true,lansare:out})}
  case'lansareSterge':{const id=String(b.id||'');if(!id.startsWith('wl:'))return J({ok:false});await Promise.all([id,'wls:'+id,'wlq:'+id].map(k=>env.LIC.delete(k)));return J({ok:true})}
  case'copii':return J({ok:true,copii:await SY.copii(env,normCod(b.cod))});
  case'copie':{const t=await SY.copie(env,normCod(b.cod),String(b.zi||''));return t?new Response(t,{headers:{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="adevio-'+normCod(b.cod)+'-'+String(b.zi||'')+'.json"'}}):J({ok:false},404)}
  case'restaureaza':return J({ok:await SY.restaureaza(env,normCod(b.cod),String(b.zi||''))});
  case'blocheaza':{const l=await getLic(env,b.cod);if(!l)return J({ok:false});l.stare=b.deblocheaza?'activ':'blocat';await putLic(env,l);return J({ok:true,stare:l.stare})}
  case'tva':{if(!oblioOk(env))return J({error:'fara_oblio'},503);return J(await oblio(env,'GET','nomenclature/vat_rates?cif='+encodeURIComponent(env.OBLIO_CIF)))}
  case'serii':{if(!oblioOk(env))return J({error:'fara_oblio'},503);return J(await oblio(env,'GET','nomenclature/series?cif='+encodeURIComponent(env.OBLIO_CIF)))}
  case'retrageri':{if(!env.LIC)return J({error:'fara_kv'},503);const out=[];for(const k of await ultimele(env,'ret',200))out.push({key:k.name,...JSON.parse(await env.LIC.get(k.name)||'{}')});return J({ok:true,retrageri:out})}
  case'email':{const ok=await trimiteEmail(env,{to:String(b.email||''),subiect:'Test e-mail Adevio',html:cadru('Test reușit','<p>Dacă vezi acest mesaj, trimiterea e-mailurilor din Adevio funcționează.</p>'),text:'Test reușit.'});return J({ok})}
  case'previzualizare':{const l={cod:'ADV-TEST-COD0-0000',plan:'pro',perioada:'m',expira:new Date(Date.now()+30*864e5).toISOString(),email:'',nume:'Ion Popescu'};const f={serie:'ADV',nr:'0001',link:SITE};const m=(mail[b.tip]||mail.bunVenit)(l,48,f);return new Response(m.html,{headers:{'content-type':'text/html; charset=utf-8'}})}
 }
 return J({error:'actiune'},400);
}

// ---------- feedback (site + aplicație) → e-mail la contact@adevio.ro, cu Reply-To pe clientul care a scris ----------
// „Anunță-mă la lansare” de pe site: se salvează în KV (wl:...) și, cu e-mailul configurat, îți vine pe FEEDBACK_TO.
const contactEmail=v=>/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v);
const contactTel=v=>/^\+?[0-9 ().-]+$/.test(v)&&/^\+?\d{8,15}$/.test(v.replace(/[ ().-]/g,''));
const termenWl=365*86400;
async function trimiteWl(env,{nume,contact,meserie,oras,fact}){
 if(!emailOn(env))return false;
 const email=contactEmail(contact);
 try{
 const rand=(t,v)=>v?`<tr><td style="padding:4px 12px 4px 0;color:#666">${t}</td><td><b>${esc(v)}</b></td></tr>`:'';
  return await trimiteEmail(env,{to:env.FEEDBACK_TO||'contact@adevio.ro',replyTo:email?contact:undefined,subiect:'Anunță-mă la lansare – '+nume,html:cadru('Înscriere nouă pentru lansare',`<table>${rand('Nume',nume)}${rand('Contact',contact)}${rand('Meserie',meserie)}${rand('Oraș',oras)}${rand('Facturează cu',fact)}</table>`),text:`Nume: ${nume}\nContact: ${contact}\nMeserie: ${meserie}\nOraș: ${oras}\nFacturează cu: ${fact}`});
 }catch{console.log('lansare: eroare de transport');return false}
}
// În coadă stau doar referințe. Recitim înscrierea înainte de fiecare încercare.
async function notificaWl(env,id,rec,incercare=0,now=Date.now()){
 const ok=await trimiteWl(env,rec);
 const stare=ok?'trimis':incercare<3?'asteapta':'esuat';
 const expiration=Math.floor(Date.parse(rec.data)/1000)+termenWl;
 if(stare==='asteapta'){
  const dupa=now+[5,30,120][incercare]*60000;
  await env.LIC.put('wlq:'+id,'1',{expiration,metadata:{dupa,incercare:incercare+1}});
 }else if(incercare)await env.LIC.delete('wlq:'+id);
 await env.LIC.put('wls:'+id,stare,{expiration,metadata:{stare}});
}
export async function reiaLansare(env,now=Date.now()){
 if(!env.LIC||!emailOn(env))return;
 const q=await env.LIC.list({prefix:'wlq:',limit:1000});
 const due=q.keys.filter(x=>x.metadata?.dupa<=now).sort((a,b)=>a.metadata.dupa-b.metadata.dupa);
 for(const {name,metadata} of due.slice(0,12)){
  const id=name.slice(4);
  try{
   const rec=await kv.get(env,id);
   if(!rec){await env.LIC.delete(name);continue}
   await notificaWl(env,id,rec,metadata.incercare,now);
  }catch{console.log('lansare: reîncercare nefinalizată')}
 }
}
export async function anunta(req,env){
 let b={};try{b=await req.json()}catch(e){}
 if(String(b.web||''))return J({ok:true}); // capcană pentru roboți
 const c=v=>String(v||'').trim();
 const nume=c(b.nume).slice(0,80),contact=c(b.contact).slice(0,120),meserie=c(b.meserie).slice(0,60),oras=c(b.oras).slice(0,60),fact=c(b.fact).slice(0,60);
 if(!nume||!contact)return J({error:'lipsa'},400);
 const email=contactEmail(contact),tel=contactTel(contact);
 if(!email&&!tel)return J({error:'contact'},400);
 if(!env.LIC)return J({error:'neconfigurat'},503);
 const ip=req.headers.get('cf-connecting-ip')||'?';const ki='ipw:'+ip+':'+new Date().toISOString().slice(0,10);const n=+(await env.LIC.get(ki)||0);if(n>=5)return J({error:'prea_multe'},429);await env.LIC.put(ki,String(n+1),{expirationTtl:2*86400});
 const rec={data:nowIso(),nume,contact,meserie,oras,fact};
 const id=cheieNoua('wl');
 await env.LIC.put(id,JSON.stringify(rec),{expirationTtl:termenWl});
 try{await notificaWl(env,id,rec)}catch{console.log('lansare: stare notificare nesalvată')}
 return J({ok:true});
}
export async function feedback(req,env){
 let b={};try{b=await req.json()}catch(e){}
 const contact=b.sursa==='contact';
 const stele=contact?0:Math.round(+b.stele||0);if(!contact&&(!Number.isFinite(stele)||stele<1||stele>5))return J({error:'stele'},400);
 const pro=String(b.pro||'').trim().slice(0,3000),contra=String(b.contra||'').trim().slice(0,3000),idei=String(b.idei||'').trim().slice(0,3000);
 const email=/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(String(b.email||'').trim())?String(b.email).trim().slice(0,120):'';
 const nume=String(b.nume||'').trim().slice(0,80),sursa=b.sursa==='app'?'aplicație':'site',ver=String(b.versiune||'').slice(0,20);
 if(String(b.web||''))return J({ok:true}); // capcană pentru roboți
 if(env.LIC){const ip=req.headers.get('cf-connecting-ip')||'?';const k='ipf:'+ip+':'+new Date().toISOString().slice(0,10);const n=+(await env.LIC.get(k)||0);if(n>=10)return J({error:'prea_multe'},429);await env.LIC.put(k,String(n+1),{expirationTtl:2*86400})}
 const plan=b.code?(await auth(env,b.code)).plan||'':'';
 if(contact){
  const mesaj=String(b.mesaj||'').trim();
  if(!mesaj||mesaj.length>3000||!email||email.length!==String(b.email).trim().length||/[<>"]/.test(email))return J({error:'date'},400);
  const html=cadru('Mesaj de pe site','<p>'+esc(nume)+' · '+esc(email)+'</p><div style="white-space:pre-wrap">'+esc(mesaj)+'</div>');
  const ok=emailOn(env)&&await trimiteEmail(env,{to:'contact@adevio.ro',replyTo:email,subiect:'Mesaj de pe adevio.ro',html,text:nume+' · '+email+'\n'+mesaj});
  return ok?J({ok:true}):J({error:'trimitere'},503);
 }
 const rec={data:nowIso(),stele,pro,contra,idei,email,nume,sursa,ver,plan};
 if(env.LIC)await env.LIC.put(cheieNoua('fb'),JSON.stringify(rec),{expirationTtl:730*86400});
 const st='★'.repeat(stele)+'☆'.repeat(5-stele);
 const bloc=(t,v)=>v?`<p style="margin:14px 0 4px"><b>${t}</b></p><div style="white-space:pre-wrap;background:#f4f1ec;border-radius:10px;padding:10px">${esc(v)}</div>`:'';
 const html=cadru('Feedback nou: '+st,`<p style="font-size:26px;color:#f26b1d;margin:0">${st}</p><p class="m">${stele} din 5 · din ${sursa}${ver?' (v'+esc(ver)+')':''}${plan?' · pachet '+esc(PLANS[plan]?.nume||plan):''}</p>${bloc('Ce îi place',pro)}${bloc('Ce nu îi place',contra)}${bloc('Ce ar vrea să adăugăm',idei)}<p style="margin-top:16px">${email?'De la: '+esc(nume?nume+' · ':'')+'<a href="mailto:'+esc(email)+'">'+esc(email)+'</a>. Apasă „Răspunde” ca să-i scrii direct.':'Fără e-mail (nu se poate răspunde).'}</p>`);
 const to=env.FEEDBACK_TO||'contact@adevio.ro';
 let ok=false;
 if(emailOn(env)){ok=await trimiteEmail(env,{to,replyTo:email||undefined,subiect:'Feedback '+st+' ('+sursa+')'+(nume?' – '+nume:''),html,text:`${stele}/5 din ${sursa}\nPlace: ${pro}\nNu place: ${contra}\nIdei: ${idei}\nE-mail: ${email||'-'}`});if(!ok)console.log('feedback email')}
 console.log('feedback',stele,sursa,ok?'trimis':'salvat');
 if(!ok&&!env.LIC)return J({error:'neconfigurat'},503);
 return J({ok:true});
}
