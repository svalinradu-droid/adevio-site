// Adevio: sincronizare între dispozitive (pe codul de acces), copii zilnice, raportare probleme.
// Datele stau în KV „LIC”: sync:<COD> = {t, recs:{id:înregistrare}, dels:{id:{t,s}}}; copii zilnice snap:<COD>:<ZI> (păstrate 8 zile).
import {auth,getLic,putLic,normCod,trimiteEmail,emailOn} from './plata.js';
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const zi=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
const MAX=24*1024*1024;
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

// cine are voie: cod valid + dispozitiv înregistrat pe cod (codul de test COD_TEST are voie oricum, pentru verificări)
async function cine(env,b){
 const a=await auth(env,b.code);if(!a.ok)return{err:J({error:a.motiv||'cod'},401)};
 // pachetul Gratuit lucrează pe un singur dispozitiv, fără sincronizare și copie pe server
 if(a.plan==='gratuit')return{err:J({error:'plan',plan:'gratuit'},403)};
 if(!env.LIC)return{err:J({error:'fara_kv'},503)};
 const ws=String(b.ws||'').replace(/[^a-z0-9]/gi,'').slice(0,24);
 const cod=(a.lic?a.lic.cod:'TEST-'+normCod(b.code).slice(-6))+(ws?'~'+ws:'');
 if(a.lic){const d=(a.lic.dev||[]).find(x=>x.id===String(b.dev||''));if(!d)return{err:J({error:'dispozitiv'},403)}}
 return{a,cod};
}
const cheie=c=>'sync:'+c;
// cu legătura SYNC (Durable Object, vezi cont-do.js) datele unui cont se scriu pe rând, fără să se suprascrie; fără ea rămâne vechiul mod, direct în KV
const obiect=(env,c)=>env.SYNC.get(env.SYNC.idFromName(c));
async function citeste(env,c){const t=await env.LIC.get(cheie(c));return t?JSON.parse(t):{t:0,recs:{},dels:{}}}

export async function sync(req,env){
 let b={};try{b=await req.json()}catch(e){return J({error:'json'},400)}
 const w=await cine(env,b);if(w.err)return w.err;
 if(env.SYNC){const r=await obiect(env,w.cod).sync(w.cod,{recs:b.recs,del:b.del,since:b.since});const st=r._status||200;delete r._status;return J(r,st)}
 const now=Date.now(),raw=await env.LIC.get(cheie(w.cod)),D=raw?JSON.parse(raw):{t:0,recs:{},dels:{}};let schimbat=false;
 for(const r of Array.isArray(b.recs)?b.recs:[]){if(!r||!r.id||typeof r.id!=='string')continue;const cur=D.recs[r.id],t=+r._t||0;
  const dl=D.dels[r.id];if(dl&&dl.t>=t)continue;
  if(!cur||t>=(+cur._t||0)){D.recs[r.id]={...r,_s:now};if(dl)delete D.dels[r.id];schimbat=true}}
 for(const x of Array.isArray(b.del)?b.del:[]){const id=String(x&&x.id||''),t=+(x&&x.t)||now;if(!id)continue;const cur=D.recs[id];
  if(!cur||(+cur._t||0)<=t){delete D.recs[id];D.dels[id]={t,s:now};schimbat=true}}
 // ștergerile mai vechi de 120 de zile nu mai trebuie ținute minte
 for(const [id,v] of Object.entries(D.dels))if(now-(v.s||0)>120*864e5)delete D.dels[id];
 if(schimbat){D.t=now;const txt=JSON.stringify(D);if(txt.length>MAX)return J({error:'prea_mare',marime:txt.length},413);await env.LIC.put(cheie(w.cod),txt);
  // copia zilei = cum erau datele la începutul zilei, înainte de prima modificare de azi
  const z=zi(),m=await env.LIC.get('snapd:'+w.cod);if(m!==z){if(raw)await env.LIC.put('snap:'+w.cod+':'+z,raw,{expirationTtl:8*86400});await env.LIC.put('snapd:'+w.cod,z,{expirationTtl:10*86400})}}
 const since=+b.since||0;
 const recs=Object.values(D.recs).filter(r=>(r._s||0)>since);
 const del=Object.entries(D.dels).filter(([,v])=>(v.s||0)>since).map(([id,v])=>({id,t:v.t}));
 return J({ok:true,t:now,recs,del,total:Object.keys(D.recs).length});
}

// clientul își șterge datele de pe server (rămân doar pe dispozitivele lui)
export async function sterge(req,env){
 let b={};try{b=await req.json()}catch(e){}
 const w=await cine(env,b);if(w.err)return w.err;
 if(env.SYNC)return J(await obiect(env,w.cod).sterge(w.cod));
 await env.LIC.delete(cheie(w.cod));await env.LIC.delete('snapd:'+w.cod);
 const l=await env.LIC.list({prefix:'snap:'+w.cod+':'});for(const k of l.keys)await env.LIC.delete(k.name);
 return J({ok:true});
}

// pentru pagina de administrare
export async function info(env,cod){
 if(env.SYNC){const l=await env.LIC.list({prefix:'synci:'+cod});let m=0,n=0,u=0,f=0;for(const k of l.keys){const o=JSON.parse(await env.LIC.get(k.name)||'null');if(!o)continue;f++;m+=o.marime||0;n+=o.inregistrari||0;u=Math.max(u,o.ultima||0)}if(f)return{marime:m,inregistrari:n,ultima:u,firme:f}}
 const l=await env.LIC.list({prefix:'sync:'+cod});let m=0,n=0,u=0;for(const k of l.keys){const t=await env.LIC.get(k.name);if(!t)continue;const D=JSON.parse(t);m+=t.length;n+=Object.keys(D.recs).length;u=Math.max(u,D.t||0)}return l.keys.length?{marime:m,inregistrari:n,ultima:u,firme:l.keys.length}:null}
export async function info0(env,cod){const t=await env.LIC.get(cheie(cod));if(!t)return null;const D=JSON.parse(t);return{marime:t.length,inregistrari:Object.keys(D.recs).length,ultima:D.t}}
export async function copii(env,cod){const l=await env.LIC.list({prefix:'snap:'+cod+':'});return l.keys.map(k=>k.name.split(':').pop()).filter(z=>/^\d{4}-/.test(z)).sort().reverse()}
export async function copie(env,cod,z){return await env.LIC.get('snap:'+cod+':'+z)}
export async function restaureaza(env,cod,z,pastreaza=false){if(env.SYNC)return (await obiect(env,cod).restaureaza(cod,z,pastreaza)).ok;
 if(pastreaza){const cur=await env.LIC.get(cheie(cod));if(cur)await env.LIC.put('snap:'+cod+':inainte',cur,{expirationTtl:8*86400})}
const t=await env.LIC.get('snap:'+cod+':'+z);if(!t)return false;const D=JSON.parse(t),now=Date.now();
 // ce era atunci revine ca modificare nouă, ca dispozitivele să o primească
 for(const r of Object.values(D.recs)){r._s=now;r._t=Math.max(+r._t||0,now)}
 const cur=await citeste(env,cod);for(const id of Object.keys(cur.recs))if(!D.recs[id])D.dels[id]={t:now,s:now};
 D.t=now;await env.LIC.put(cheie(cod),JSON.stringify(D));return true}

// Cont → Dispozitivele mele și Copii de siguranță (utilizatorul, cu codul lui, de pe un dispozitiv înregistrat)
export async function cont(req,env){
 let b={};try{b=await req.json()}catch(e){return J({error:'json'},400)}
 const w=await cine(env,b);if(w.err)return w.err;const l=w.a.lic;
 switch(b.actiune){
  case'dispozitive':return J({ok:true,max:l?(+l.maxDev||(l.manual?2:3)):0,dev:l?(l.dev||[]).map(d=>({id:d.id,nume:d.nume||'',prim:d.prim,ultim:d.ultim,eu:d.id===String(b.dev)})):[]});
  case'scoate':{if(!l)return J({ok:false});const id=String(b.id||'');if(id===String(b.dev))return J({ok:false,motiv:'acesta'},400);
   const L=await getLic(env,l.cod);L.dev=(L.dev||[]).filter(d=>d.id!==id);await putLic(env,L);return J({ok:true})}
  case'copii':return J({ok:true,copii:await copii(env,w.cod)});
  case'restaureaza':{const z=String(b.zi||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(z))return J({ok:false},400);
   // înainte de readucere păstrăm starea de acum, ca să se poată reveni
   return J({ok:await restaureaza(env,w.cod,z,true)})}
  case'anuleaza':{const ok=await restaureaza(env,w.cod,'inainte');return J({ok})}
 }
 return J({error:'actiune'},400);
}

// „Raportează o problemă” din aplicație
export async function problema(req,env){
 let b={};try{b=await req.json()}catch(e){}
 const text=String(b.text||'').trim().slice(0,4000);if(text.length<3)return J({error:'text'},400);
 const ip=req.headers.get('cf-connecting-ip')||'?';
 if(env.LIC){const k='ipq:'+ip+':'+zi();const n=+(await env.LIC.get(k)||0);if(n>=20)return J({error:'prea_multe'},429);await env.LIC.put(k,String(n+1),{expirationTtl:2*86400})}
 let cod='',nume='';if(b.code){const a=await auth(env,b.code);if(a.lic){cod=a.lic.cod;nume=a.lic.nume||''}}
 const rec={data:new Date().toISOString(),text,ecran:String(b.ecran||'').slice(0,80),versiune:String(b.versiune||'').slice(0,20),disp:String(b.disp||'').slice(0,160),contact:String(b.contact||'').slice(0,120),cod,nume,stare:'nou'};
 const id='pb:'+Date.now()+':'+Math.random().toString(36).slice(2,6);
 if(env.LIC)await env.LIC.put(id,JSON.stringify(rec),{expirationTtl:730*86400});
 let trimis=false;
 if(emailOn(env))trimis=await trimiteEmail(env,{to:env.FEEDBACK_TO||'contact@adevio.ro',subiect:'Problemă raportată'+(nume?' – '+nume:'')+' ('+rec.ecran+')',html:`<p><b>${esc(nume||'Fără cod')}</b>${cod?' · '+esc(cod):''}</p><p>Ecran: ${esc(rec.ecran)} · versiunea ${esc(rec.versiune)}</p><p>Dispozitiv: ${esc(rec.disp)}</p>${rec.contact?`<p>Contact: ${esc(rec.contact)}</p>`:''}<div style="white-space:pre-wrap;background:#f4f1ec;border-radius:10px;padding:10px">${esc(text)}</div>`,text:text}).catch(()=>false);
 if(!env.LIC&&!trimis)return J({error:'neconfigurat'},503);
 return J({ok:true});
}
