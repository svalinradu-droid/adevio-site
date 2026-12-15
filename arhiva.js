// Adevio: după ce se termină proba sau abonamentul și trec 15 zile fără reînnoire, datele de pe server
// i se trimit clientului pe e-mail (arhivă .zip, ca backup-ul din aplicație) și apoi se șterg de pe server.
// Rulează zilnic (cron în wrangler.jsonc). Pe telefonul / laptopul lui datele rămân oricum.
import {getLic,putLic,planEfectiv,finalAcces,cadru,btn,esc,SITE,emailOn,trimiteBackup,PLANS} from './plata.js';
import {zip} from './zip.js';

export const ZILE=15;           // zile după încheierea accesului
const PE_RULARE=5;              // conturi pe rulare (restul a doua zi), ca să nu depășim timpul unei rulări
const zi=t=>new Date(t).toLocaleDateString('ro-RO',{timeZone:'Europe/Bucharest',day:'numeric',month:'long',year:'numeric'});

// când s-a terminat accesul la server (null = încă are acces)
export function sfarsit(l,now=Date.now()){
 if(!l||l.manual||l.tester||l.nelimitat)return null;
 if(l.plan==='gratuit'){const p=Date.parse(l.probaPana||'');return p&&p<=now?p:null}
 const f=finalAcces(l);return f<=now?f:null}
export const deArhivat=(l,now=Date.now())=>{const s=sfarsit(l,now);return s!=null&&now-s>=ZILE*864e5&&!!l.email&&!(l.arhivat&&Date.parse(l.arhivat)>=s)}; // arhivat după acest sfârșit = gata; dacă a revenit și s-a oprit iar, se arhivează din nou

const nr=(recs,k)=>recs.filter(r=>r&&r.kind===k).length;
const plural=(n,unu,multi)=>n===1?'1 '+unu:n+' '+multi;

export function mesaj(l,st,x){
 const prenume=l.nume?esc(String(l.nume).trim().split(/\s+/)[0]):'';
 const ce=l.plan==='gratuit'?'perioada de probă':'abonamentul '+(PLANS[l.plan]?.nume?'Adevio '+PLANS[l.plan].nume:'Adevio');
 const lista=[st.luc&&plural(st.luc,'lucrare','lucrări'),st.cli&&plural(st.cli,'client','clienți'),st.fct&&plural(st.fct,'factură emisă','facturi emise'),st.doc&&plural(st.doc,'bon sau factură de materiale','bonuri și facturi de materiale')].filter(Boolean);
 const ceAi=lista.length?lista.join(', '):plural(st.total,'înregistrare','înregistrări');
 const fis=x.link?`<p>Pentru că fișierul e mare, îl găsești la linkul de mai jos. Linkul e doar al tău și merge ${x.zile} de zile: descarcă-l și păstrează-l.</p>${btn(x.link,'Descarcă datele mele')}`:`<p>Le găsești în fișierul atașat, <b>${esc(x.fis)}</b>. Păstrează acest e-mail.</p>`;
 const html=cadru('Datele tale din Adevio, păstrate pentru tine',
 `<p>Bună${prenume?', '+prenume:''},</p>
<p>Îți mulțumim că ai lucrat cu Adevio. ${l.plan==='gratuit'?'Perioada de probă':'Abonamentul'} s-a încheiat pe ${zi(st.sfarsit)}, iar de atunci au trecut ${ZILE} zile.</p>
<p><b>Nu pierzi nimic din ce ai lucrat.</b> Ți-am pus deoparte tot: ${ceAi}.</p>${fis}
<p>Pe telefonul sau laptopul tău datele rămân, nu le atingem. De pe serverul nostru le ștergem acum, așa că acest e-mail e copia ta completă.</p>
<p><b>Dacă te întorci</b>, alegi un pachet de pe site${l.plan==='gratuit'?` și folosești același cod, <b>${esc(l.cod)}</b>`:' și pui în aplicație codul primit pe e-mail'}. Datele de pe telefon urcă din nou pe server și se văd pe toate dispozitivele tale. Dacă între timp ai schimbat telefonul, în aplicație mergi la <b>Cont → Date → Încarcă backup</b>, alegi fișierul din acest e-mail și continui de unde ai rămas: aceiași clienți, aceleași lucrări și documente.</p>
${btn(SITE+'/#preturi','Revino la Adevio')}
<p>Și o rugăminte: dacă ai un minut, răspunde la acest e-mail cu un rând despre ce te-a oprit. Ce ne scrii citim noi, oamenii din spatele aplicației, și ne ajută să o facem mai bună pentru meseriași.</p>
<p>Spor la lucrări,<br>Echipa Adevio</p>
<p style="color:#5c6068;font-size:13px">Fișierul conține datele tale și ale clienților tăi: nu-l trimite mai departe.</p>`);
 const text=`${prenume?'Bună, '+prenume+'. ':''}Îți mulțumim că ai lucrat cu Adevio. ${ce[0].toUpperCase()+ce.slice(1)} s-a încheiat pe ${zi(st.sfarsit)}. Ți-am pus deoparte toate datele (${ceAi}): ${x.link?'le descarci de aici ('+x.zile+' zile): '+x.link:'sunt în fișierul atașat'}. Păstrează acest e-mail. Pe dispozitivul tău rămân; de pe serverul nostru le ștergem acum. Dacă revii: alegi un pachet pe ${SITE}/#preturi${l.plan==='gratuit'?' și folosești același cod, '+l.cod:' și pui în aplicație codul primit pe e-mail'}; pe un telefon nou: Cont → Date → Încarcă backup. Ne-ar ajuta un rând despre ce te-a oprit: răspunde la acest e-mail. Echipa Adevio`;
 return{subiect:'Datele tale din Adevio, păstrate pentru tine',html,text}}

// toate „firmele” unui cod: cod (principală) și cod~ws
// (synci: = rezumatul scris de Durable Object; sync: = conturi vechi, încă nemutate din KV)
async function lista(env,prefix,f){let c;do{const r=await env.LIC.list({prefix,cursor:c});for(const k of r.keys)f(k.name.slice(k.name.indexOf(':')+1));c=r.list_complete?null:r.cursor}while(c)}
async function chei(env,cod){const out=new Set();const f=x=>{if(x===cod||x.startsWith(cod+'~'))out.add(x)};await lista(env,'synci:'+cod,f);await lista(env,'sync:'+cod,f);return[...out]}
const obiect=(env,c)=>env.SYNC.get(env.SYNC.idFromName(c));

export async function arhiveaza(env,l,{trimite=trimiteBackup}={}){
 const ks=await chei(env,l.cod);const fisiere=[];const toate=[];
 for(const k of ks){const t=await obiect(env,k).exporta(k);if(!t)continue;let D;try{D=JSON.parse(t)}catch(e){continue}
  const recs=Object.values(D.recs||{});if(!recs.length)continue;toate.push(...recs);
  const ws=k.includes('~')?k.split('~')[1]:'';fisiere.push({name:ws?'adevio-backup-firma-'+ws+'.json':'adevio-backup.json',text:JSON.stringify({app:'devio',v:1,data:recs})})}
 const sterge=async()=>{for(const k of ks)await obiect(env,k).sterge(k)};
 if(!fisiere.length){await sterge();l.arhivat=new Date().toISOString();l.arhivaGoala=true;await putLic(env,l);return{ok:true,gol:true}}
 const bytes=await zip(fisiere);const z=new Date().toLocaleDateString('en-CA',{timeZone:'Europe/Bucharest'});
 const st={luc:nr(toate,'luc'),cli:nr(toate,'cli'),fct:nr(toate,'fct'),doc:nr(toate,'doc'),total:toate.length,sfarsit:sfarsit(l)};
 const ok=await trimite(env,{to:l.email,bytes,fis:'adevio-datele-mele-'+z+'.zip',subiect:'Datele tale din Adevio, păstrate pentru tine',corp:x=>{const m=mesaj(l,st,x);return{html:m.html,text:m.text}}});
 if(!ok)return{ok:false};
 await sterge();l.arhivat=new Date().toISOString();await putLic(env,l);return{ok:true,st}}

// rularea zilnică: caută conturile cu date pe server și accesul încheiat de cel puțin 15 zile
export async function zilnic(env,opt={}){
 if(!env.LIC||!env.SYNC||!emailOn(env))return{oprit:true};
 const now=Date.now(),coduri=new Set(),f=x=>coduri.add(x.split('~')[0]);
 await lista(env,'synci:',f);await lista(env,'sync:',f);
 const rez=[];for(const cod of coduri){if(rez.length>=(opt.max||PE_RULARE))break;
  const l=await getLic(env,cod);if(!deArhivat(l,now))continue;
  try{rez.push({cod,...await arhiveaza(env,l,opt)})}catch(e){console.log('arhiva',cod,String(e));rez.push({cod,ok:false,e:String(e)})}}
 if(rez.length)console.log('arhiva',JSON.stringify(rez.map(r=>({cod:r.cod,ok:r.ok,gol:r.gol}))));
 return{rez}}
