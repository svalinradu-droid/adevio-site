// Adevio: datele sincronizate ale unui cont stau într-un Durable Object (câte unul pe cod / firmă).
// De ce: în KV, două dispozitive care se sincronizau în același timp citeau aceeași versiune, iar al doilea o scria peste primul (se pierdea ce trimisese primul).
// Un Durable Object primește cererile unui cont pe rând, iar aici le mai și punem la coadă explicit, deci nu se mai pot călca una pe alta.
// Datele se păstrează în stocarea obiectului (SQLite), împărțite în bucăți (o valoare are voie la cel mult 2 MB).
// Copiile zilnice rămân în KV (snap:<COD>:<ZI>), ca înainte; pentru administrare se scrie un rezumat mic în KV (synci:<COD>).
import {DurableObject} from 'cloudflare:workers';

const BUC=400000;             // caractere pe bucată (sub limita de 2 MB pe valoare)
export const MAX=24*1024*1024; // aceeași limită ca înainte
const zi=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
const gol=()=>({t:0,recs:{},dels:{}});

export class ContSync extends DurableObject{
 constructor(ctx,env){super(ctx,env);this.D=null;this.cod=null;this.coada=Promise.resolve();this.rezumatLa=0}
 // toate operațiile unui cont trec pe rând
 rand(fn){const p=this.coada.then(fn,fn);this.coada=p.catch(()=>{});return p}

 // Aceste instanțe au numele cod-email:<hash> și nu conțin date de sincronizare.
 rezervaEmail(nou){
  return this.rand(async()=>{
   const now=Date.now(),ora=3600000;
   const history=(await this.ctx.storage.get('cereriCod')||[]).filter(x=>x.t>now-ora);
   const retrimiteri=history.filter(x=>!x.nou);
   const next=Math.max(history.length?history.at(-1).t+60000:0,
    retrimiteri.length>=3?retrimiteri[0].t+ora:0);
   if(next>now)return Math.ceil((next-now)/1000);
   history.push({t:now,nou});
   await this.ctx.storage.put('cereriCod',history);
   await this.ctx.storage.setAlarm(now+ora);
   return 0
  })
 }
 async alarm(){
  return this.rand(async()=>{
   const last=(await this.ctx.storage.get('cereriCod'))?.at(-1);
   if(last&&last.t+3600000>Date.now())await this.ctx.storage.setAlarm(last.t+3600000);
   else await this.ctx.storage.delete('cereriCod')
  })
 }
 async citesteTxt(){const n=await this.ctx.storage.get('n');if(n==null)return null;if(!n)return '';
  const keys=Array.from({length:n},(_,i)=>'d'+i);let txt='';
  for(let i=0;i<keys.length;i+=100){const m=await this.ctx.storage.get(keys.slice(i,i+100));for(const k of keys.slice(i,i+100))txt+=m.get(k)||''}
  return txt}
 async scrieTxt(txt){const n0=(await this.ctx.storage.get('n'))||0;const o={};let n=0;
  for(let i=0;i<txt.length;i+=BUC)o['d'+(n++)]=txt.slice(i,i+BUC);o.n=n;
  const ks=Object.keys(o);for(let i=0;i<ks.length;i+=100){const part={};for(const k of ks.slice(i,i+100))part[k]=o[k];await this.ctx.storage.put(part)}
  if(n0>n)await this.ctx.storage.delete(Array.from({length:n0-n},(_,i)=>'d'+(n+i)))}
 async incarca(cod){
  this.cod=cod;if(this.D)return this.D;
  const txt=await this.citesteTxt();
  if(txt!=null){this.D=txt?JSON.parse(txt):gol();return this.D}
  // prima dată: mutăm datele din KV (sync:<COD>); copia din KV mai rămâne 30 de zile, pentru siguranță
  const raw=await this.env.LIC.get('sync:'+cod);
  this.D=raw?JSON.parse(raw):gol();
  await this.scrieTxt(raw||JSON.stringify(this.D));
  if(raw){try{await this.env.LIC.put('sync:'+cod,raw,{expirationTtl:30*86400})}catch(e){console.log('kv vechi',String(e))}}
  return this.D}
 async rezumat(txt,fortat){const now=Date.now();
  // „rem” = contul a pornit reamintirile automate (Restanțe); scris ca metadata, ca rularea zilnică să găsească conturile fără să citească fiecare valoare
  // „spvo” = contul trimite în SPV prin Oblio (Cont → Încărcare în SPV); verificarea zilnică a stării SPV îl caută după acest semn
  const set=Object.values(this.D.recs).find(r=>r&&r.kind==='set')||{};const meta={};if(set.remAuto)meta.rem=1;if(set.spvCale==='oblio')meta.spvo=1;
  // KV gratuit = 1000 scrieri/zi pe tot site-ul: rezumatul se scrie doar când se schimbă semnele, altfel cel mult o dată pe oră.
  // Ultima scriere se ține și în memoria DO (storage), ca să nu se rescrie la fiecare trezire a obiectului.
  if(this.remScris===undefined){const r=await this.ctx.storage.get('rez');this.remScris=r?.sem;this.rezumatLa=r?.la||0}
  const sem=JSON.stringify(meta);if(sem!==this.remScris)fortat=true;
  if(!fortat&&now-this.rezumatLa<60*60e3)return;this.rezumatLa=now;
  try{await this.env.LIC.put('synci:'+this.cod,JSON.stringify({marime:txt.length,inregistrari:Object.keys(this.D.recs).length,ultima:this.D.t}),sem!=='{}'?{metadata:meta}:undefined);this.remScris=sem;await this.ctx.storage.put('rez',{la:now,sem})}catch(e){console.log('rezumat',String(e))}}
 // copia zilei = cum erau datele la începutul zilei, înainte de prima modificare de azi
 async copieZi(txtVechi){if(!txtVechi)return;const z=zi();if((await this.ctx.storage.get('snapd'))===z)return;
  await this.env.LIC.put('snap:'+this.cod+':'+z,txtVechi,{expirationTtl:8*86400});await this.ctx.storage.put('snapd',z)}

 sync(cod,b){return this.rand(async()=>{
  const D=await this.incarca(cod);const now=Date.now();let schimbat=false;
  const vechi=JSON.stringify(D);
  for(const r of Array.isArray(b.recs)?b.recs:[]){if(!r||!r.id||typeof r.id!=='string')continue;const cur=D.recs[r.id],t=+r._t||0;
   const dl=D.dels[r.id];if(dl&&dl.t>=t)continue;
   if(!cur||t>=(+cur._t||0)){D.recs[r.id]={...r,_s:now};if(dl)delete D.dels[r.id];schimbat=true}}
  for(const x of Array.isArray(b.del)?b.del:[]){const id=String(x&&x.id||''),t=+(x&&x.t)||now;if(!id)continue;const cur=D.recs[id];
   if(!cur||(+cur._t||0)<=t){delete D.recs[id];D.dels[id]={t,s:now};schimbat=true}}
  // ștergerile mai vechi de 120 de zile nu mai trebuie ținute minte
  for(const [id,v] of Object.entries(D.dels))if(now-(v.s||0)>120*864e5)delete D.dels[id];
  if(schimbat){D.t=now;const txt=JSON.stringify(D);
   if(txt.length>MAX){this.D=JSON.parse(vechi);return{error:'prea_mare',marime:txt.length,_status:413}}
   await this.scrieTxt(txt);
   try{await this.copieZi(vechi===JSON.stringify(gol())?'':vechi)}catch(e){console.log('copie',String(e))}
   await this.rezumat(txt)}
  const since=+b.since||0;
  return{ok:true,t:now,recs:Object.values(D.recs).filter(r=>(r._s||0)>since),del:Object.entries(D.dels).filter(([,v])=>(v.s||0)>since).map(([id,v])=>({id,t:v.t})),total:Object.keys(D.recs).length};
 })}

 // textul complet al datelor (pentru arhivarea după încheierea accesului); din KV dacă obiectul n-a fost folosit încă
 exporta(cod){return this.rand(async()=>{const t=await this.citesteTxt();if(t!=null)return t;return await this.env.LIC.get('sync:'+cod)||''})}
 sterge(cod){return this.rand(async()=>{this.cod=cod;
  await this.ctx.storage.deleteAll();this.D=gol();this.remScris=undefined;this.rezumatLa=0;await this.scrieTxt(JSON.stringify(this.D));
  await this.env.LIC.delete('sync:'+cod);await this.env.LIC.delete('synci:'+cod);await this.env.LIC.delete('snapd:'+cod);
  const l=await this.env.LIC.list({prefix:'snap:'+cod+':'});for(const k of l.keys)await this.env.LIC.delete(k.name);
  return{ok:true}})}

 // readuce copia unei zile (sau „inainte” = starea de dinaintea ultimei readuceri); cu pastreaza=true, starea de acum se păstrează întâi ca „inainte”
 restaureaza(cod,z,pastreaza){return this.rand(async()=>{
  const D0=await this.incarca(cod);const t=await this.env.LIC.get('snap:'+cod+':'+z);if(!t)return{ok:false};
  if(pastreaza)await this.env.LIC.put('snap:'+cod+':inainte',JSON.stringify(D0),{expirationTtl:8*86400});
  const D=JSON.parse(t),now=Date.now();
  // ce era atunci revine ca modificare nouă, ca dispozitivele să o primească
  for(const r of Object.values(D.recs)){r._s=now;r._t=Math.max(+r._t||0,now)}
  for(const id of Object.keys(D0.recs))if(!D.recs[id])D.dels[id]={t:now,s:now};
  D.t=now;this.D=D;const txt=JSON.stringify(D);await this.scrieTxt(txt);await this.rezumat(txt,true);return{ok:true}})}

 // numărătoarea citirilor AI (instanța „lim:<COD>”): verificare și adunare într-un singur pas
 rezerva(k,n,prag,init,ttl){return this.rand(async()=>{
  const now=Date.now(),vechi=await this.ctx.storage.list({prefix:'c:'});const sterse=[...vechi].filter(([,o])=>o&&o.exp<now).map(([kk])=>kk);if(sterse.length)await this.ctx.storage.delete(sterse);
  const o=await this.ctx.storage.get('c:'+k);let v=o&&o.exp>=now?o.v:(+init||0);if(v+n>prag)return{ok:false,cur:v};
  v+=n;await this.ctx.storage.put('c:'+k,{v,exp:now+ttl*1000});try{await this.env.LIC.put(k,String(v),{expirationTtl:ttl})}catch(e){console.log('kv citiri',String(e))}
  return{ok:true,cur:v}})}
 elibereaza(k,n){return this.rand(async()=>{const o=await this.ctx.storage.get('c:'+k);if(!o)return;o.v=Math.max(0,o.v-n);await this.ctx.storage.put('c:'+k,o);
  try{await this.env.LIC.put(k,String(o.v),{expirationTtl:Math.max(60,Math.round((o.exp-Date.now())/1000))})}catch(e){}})}

 info(cod){return this.rand(async()=>{const D=await this.incarca(cod);return{marime:JSON.stringify(D).length,inregistrari:Object.keys(D.recs).length,ultima:D.t}})}
}
