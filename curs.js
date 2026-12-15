// Adevio: cursul BNR (EUR și alte monede) pentru o zi, din fișierele XML publice ale BNR.
// Cursul unei zile = ultimul curs publicat de BNR în acea zi sau înainte (în weekend și sărbători, cel din ultima zi lucrătoare).
const J=(o,s=200,cache='no-store')=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':cache}});
export function citeste(xml){const zile={};const re=/<Cube\s+date="(\d{4}-\d{2}-\d{2})"\s*>([\s\S]*?)<\/Cube>/g;let m;
 while((m=re.exec(xml))){const r={};const rr=/<Rate\s+currency="([A-Z]{3})"(?:\s+multiplier="(\d+)")?\s*>([\d.]+)<\/Rate>/g;let x;while((x=rr.exec(m[2])))r[x[1]]=(+x[3])/(+x[2]||1);zile[m[1]]=r}
 return zile}
export function alege(zile,data,mon='EUR'){const d=Object.keys(zile).filter(z=>z<=data&&zile[z][mon]).sort().pop();return d?{data:d,curs:zile[d][mon]}:null}
async function ia(url,ttl){const c=caches.default,k=new Request(url);let r=await c.match(k);
 if(!r){const f=await fetch(url,{headers:{'user-agent':'Adevio (adevio.ro)'},redirect:'manual'});if(!f.ok)throw new Error('bnr '+f.status);const t=await f.text();if(!/<Cube\s+date=/.test(t))throw new Error('bnr fara xml');
  r=new Response(t,{headers:{'cache-control':'public, max-age='+ttl}});try{await c.put(k,r.clone())}catch(e){}}
 return await r.text()}
export async function curs(req,env,{luat=ia}={}){
 const u=new URL(req.url);const mon=String(u.searchParams.get('moneda')||'EUR').toUpperCase().slice(0,3);
 const azi=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
 let data=String(u.searchParams.get('data')||azi);if(!/^\d{4}-\d{2}-\d{2}$/.test(data))return J({error:'data'},400);if(data>azi)data=azi;
 try{
  // ultimele 10 zile lucrătoare se schimbă zilnic (cache 1 oră); anii întregi rar (cache 1 zi)
  let z=citeste(await luat('https://www.bnr.ro/nbrfxrates10days.xml',3600));let r=alege(z,data,mon);
  const prima=Object.keys(z).sort()[0];
  if(!r||(prima&&data<prima)){const an=+data.slice(0,4);z={...citeste(await luat('https://www.bnr.ro/files/xml/years/nbrfxrates'+an+'.xml',86400)),...(data.slice(5)<'01-15'?citeste(await luat('https://www.bnr.ro/files/xml/years/nbrfxrates'+(an-1)+'.xml',86400)):{})};r=alege(z,data,mon)}
  if(!r)return J({error:Object.keys(z).length?'fara_curs':'bnr'},Object.keys(z).length?404:502);
  return J({moneda:mon,curs:+r.curs.toFixed(4),data:r.data,ceruta:data},200,'public, max-age=900')}
 catch(e){console.log('curs',String(e));return J({error:'bnr'},502)}}
