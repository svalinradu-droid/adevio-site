// Adevio: cursul BNR (EUR și alte monede) pentru o zi, din fișierele XML publice ale BNR.
// Cursul unei zile = ultimul curs publicat de BNR în acea zi sau înainte (în weekend și sărbători, cel din ultima zi lucrătoare).
// Din decembrie 2026 firewall-ul site-ului BNR refuză des cererile venite de pe servere (pagina „This page can't be displayed”):
// www.bnr.ro aproape mereu, curs.bnr.ro cam o dată din două. De aceea:
//  - încercăm de mai multe ori, întâi curs.bnr.ro, apoi www.bnr.ro (aceleași fișiere oficiale);
//  - orice curs primit se păstrează în KV (curs:<an>), așa că o zi aflată o dată nu mai depinde de BNR;
//  - cronul de dimineață aduce ultimele 10 zile; cursul zilei (publicat pe la 13:00) se ia la prima cerere și apoi rămâne păstrat.
const J=(o,s=200,cache='no-store')=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':cache}});
export const GAZDE=['https://curs.bnr.ro','https://www.bnr.ro'];
const INCERCARI=6;
export function citeste(xml){const zile={};const re=/<Cube\s+date="(\d{4}-\d{2}-\d{2})"\s*>([\s\S]*?)<\/Cube>/g;let m;
 while((m=re.exec(xml))){const r={};const rr=/<Rate\s+currency="([A-Z]{3})"(?:\s+multiplier="(\d+)")?\s*>([\d.]+)<\/Rate>/g;let x;while((x=rr.exec(m[2])))r[x[1]]=(+x[3])/(+x[2]||1);zile[m[1]]=r}
 return zile}
export function alege(zile,data,mon='EUR'){const d=Object.keys(zile).filter(z=>z<=data&&zile[z][mon]).sort().pop();return d?{data:d,curs:zile[d][mon]}:null}
const zileIntre=(a,b)=>Math.round((Date.parse(b)-Date.parse(a))/864e5);
const pauza=ms=>new Promise(r=>setTimeout(r,ms));
// un fișier BNR, cu reîncercări pe cele două adrese oficiale
export async function descarca(cale,{f=fetch,asteapta=pauza}={}){let ult='';
 for(let i=0;i<INCERCARI;i++){const g=GAZDE[i%GAZDE.length];
  try{const r=await f(g+cale,{headers:{'user-agent':'Adevio (adevio.ro)',accept:'application/xml,text/xml'},redirect:'manual',signal:typeof AbortSignal!=='undefined'&&AbortSignal.timeout?AbortSignal.timeout(8000):undefined});
   if(r.ok){const t=await r.text();if(/<Cube\s+date=/.test(t))return t;ult=g+' fără XML'}else ult=g+' '+r.status}
  catch(e){ult=g+' '+String(e&&e.message||e)}
  if(i<INCERCARI-1)await asteapta(250*(i+1))}
 throw new Error('bnr: '+ult)}
/* ---------- păstrarea în KV: curs:<an> = {zile:{data:{MON:curs}}, t: ultima aducere reușită a celor 10 zile} ---------- */
async function citesteAn(env,an){if(!env.LIC)return{zile:{},t:0};try{return JSON.parse(await env.LIC.get('curs:'+an)||'null')||{zile:{},t:0}}catch(e){return{zile:{},t:0}}}
async function adauga(env,zile,t10){if(!env.LIC)return;const pe={};for(const [d,r] of Object.entries(zile))(pe[d.slice(0,4)]=pe[d.slice(0,4)]||{})[d]=r;
 for(const [an,z] of Object.entries(pe)){const v=await citesteAn(env,an);const nou=Object.keys(z).some(d=>!v.zile[d]);if(!nou&&!t10)continue;
  await env.LIC.put('curs:'+an,JSON.stringify({zile:{...v.zile,...z},t:t10?Date.now():v.t||0}))}}
export async function aduZece(env,o){const z=citeste(await descarca('/nbrfxrates10days.xml',o));await adauga(env,z,true);return z}
async function aduAn(env,an,o){const z=citeste(await descarca('/files/xml/years/nbrfxrates'+an+'.xml',o));await adauga(env,z,false);return z}
export async function curs(req,env,o={}){
 const u=new URL(req.url);const mon=String(u.searchParams.get('moneda')||'EUR').toUpperCase().replace(/[^A-Z]/g,'').slice(0,3)||'EUR';
 const azi=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
 let data=String(u.searchParams.get('data')||azi);if(!/^\d{4}-\d{2}-\d{2}$/.test(data))return J({error:'data'},400);if(data>azi)data=azi;
 const an=+data.slice(0,4),ianuarie=data.slice(5)<'01-15';
 const A=await citesteAn(env,an),B=ianuarie?await citesteAn(env,an-1):{zile:{},t:0};
 let z={...B.zile,...A.zile};const ultima=Object.keys(z).sort().pop()||'';
 const raspuns=(r,sursa)=>J({moneda:mon,curs:+r.curs.toFixed(4),data:r.data,ceruta:data,sursa},200,'public, max-age=900');
 // 1. știm deja o zi de după cea cerută: cursul ei e definitiv
 // (doar dacă între ziua lui și cea cerută sunt cel mult 5 zile: weekend + sărbători; altfel s-ar putea să ne lipsească zile la mijloc)
 if(ultima&&ultima>=data){const r=alege(z,data,mon);if(r&&zileIntre(r.data,data)<=5)return raspuns(r,'pastrat')}
 // 2. pentru zilele recente, cele 10 zile de la BNR (o dată pe 20 de minute cel mult)
 let err=null;
 if(Date.now()-(A.t||0)>20*60e3||!ultima){try{z={...z,...await aduZece(env,o)}}catch(e){err=e}}
 let r=alege(z,data,mon);if(r&&zileIntre(r.data,data)>5&&ultima>data)r=null;
 // 3. zile mai vechi decât ce avem: anul întreg
 if(!r){try{z={...z,...await aduAn(env,an,o),...(ianuarie?await aduAn(env,an-1,o):{})};r=alege(z,data,mon);err=null}catch(e){err=err||e}}
 // BNR n-a răspuns: dăm cursul păstrat doar dacă e de cel mult 4 zile înainte (weekend + o sărbătoare); data lui se vede în aplicație
 if(r&&(!err||zileIntre(r.data,data)<=4))return raspuns(r,err?'pastrat':'bnr');
 if(err){console.log('curs',String(err));return J({error:'bnr'},502)}
 return J({error:'fara_curs'},404)}
// cronul: ține cursurile la zi în KV
export async function zilnic(env,o){try{const z=await aduZece(env,o);return{ok:true,zile:Object.keys(z).length}}catch(e){console.log('curs cron',String(e));return{ok:false}}}
