// Adevio: sincronizare între dispozitive (pe codul de acces), copii zilnice, raportare probleme.
// Datele stau în KV „LIC”: sync:<COD> = {t, recs:{id:înregistrare}, dels:{id:{t,s}}}; copii zilnice snap:<COD>:<ZI> (păstrate 8 zile).
import {auth,getLic,putLic,normCod,trimiteEmail,emailOn,cheieNoua,maxDev} from './plata.js';
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const zi=()=>new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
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
// datele unui cont stau în Durable Object (legătura SYNC, vezi cont-do.js) și se scriu pe rând, fără să se suprascrie.
// Cheile vechi sync:<COD> din KV le mai citesc doar obiectul (la prima folosire a unui cont nemutat), info() și arhivarea.
const obiect=(env,c)=>env.SYNC.get(env.SYNC.idFromName(c));

export async function sync(req,env){
 let b={};try{b=await req.json()}catch(e){return J({error:'json'},400)}
 const w=await cine(env,b);if(w.err)return w.err;
 if(!env.SYNC)return J({error:'fara_sync'},503);
 const r=await obiect(env,w.cod).sync(w.cod,{recs:b.recs,del:b.del,since:b.since});const st=r._status||200;delete r._status;return J(r,st)
}

// clientul își șterge datele de pe server (rămân doar pe dispozitivele lui)
export async function sterge(req,env){
 let b={};try{b=await req.json()}catch(e){}
 const w=await cine(env,b);if(w.err)return w.err;
 if(!env.SYNC)return J({error:'fara_sync'},503);
 return J(await obiect(env,w.cod).sterge(w.cod));
}

// pentru pagina de administrare
export async function info(env,cod){
 if(env.SYNC){const l=await env.LIC.list({prefix:'synci:'+cod});let m=0,n=0,u=0,f=0;for(const k of l.keys){const o=JSON.parse(await env.LIC.get(k.name)||'null');if(!o)continue;f++;m+=o.marime||0;n+=o.inregistrari||0;u=Math.max(u,o.ultima||0)}if(f)return{marime:m,inregistrari:n,ultima:u,firme:f}}
 const l=await env.LIC.list({prefix:'sync:'+cod});let m=0,n=0,u=0;for(const k of l.keys){const t=await env.LIC.get(k.name);if(!t)continue;const D=JSON.parse(t);m+=t.length;n+=Object.keys(D.recs).length;u=Math.max(u,D.t||0)}return l.keys.length?{marime:m,inregistrari:n,ultima:u,firme:l.keys.length}:null}
export async function copii(env,cod){const l=await env.LIC.list({prefix:'snap:'+cod+':'});return l.keys.map(k=>k.name.split(':').pop()).filter(z=>/^\d{4}-/.test(z)).sort().reverse()}
export async function copie(env,cod,z){return await env.LIC.get('snap:'+cod+':'+z)}
export async function restaureaza(env,cod,z,pastreaza=false){if(!env.SYNC)return false;return (await obiect(env,cod).restaureaza(cod,z,pastreaza)).ok}

// Cont → Dispozitivele mele și Copii de siguranță (utilizatorul, cu codul lui, de pe un dispozitiv înregistrat)
export async function cont(req,env){
 let b={};try{b=await req.json()}catch(e){return J({error:'json'},400)}
 const w=await cine(env,b);if(w.err)return w.err;const l=w.a.lic;
 switch(b.actiune){
  case'dispozitive':return J({ok:true,max:l?maxDev(l,w.a.plan):0,dev:l?(l.dev||[]).map(d=>({id:d.id,nume:d.nume||'',prim:d.prim,ultim:d.ultim,eu:d.id===String(b.dev)})):[]});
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
 const id=cheieNoua('pb');
 if(env.LIC)await env.LIC.put(id,JSON.stringify(rec),{expirationTtl:730*86400});
 let trimis=false;
 if(emailOn(env))trimis=await trimiteEmail(env,{to:env.FEEDBACK_TO||'contact@adevio.ro',subiect:'Problemă raportată'+(nume?' – '+nume:'')+' ('+rec.ecran+')',html:`<p><b>${esc(nume||'Fără cod')}</b>${cod?' · '+esc(cod):''}</p><p>Ecran: ${esc(rec.ecran)} · versiunea ${esc(rec.versiune)}</p><p>Dispozitiv: ${esc(rec.disp)}</p>${rec.contact?`<p>Contact: ${esc(rec.contact)}</p>`:''}<div style="white-space:pre-wrap;background:#f4f1ec;border-radius:10px;padding:10px">${esc(text)}</div>`,text:text}).catch(()=>false);
 if(!env.LIC&&!trimis)return J({error:'neconfigurat'},503);
 return J({ok:true});
}
