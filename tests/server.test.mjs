// Teste pentru logica de pe server (fără Cloudflare): node --test tests/
// Rulează pe module reale, cu KV, Durable Object și fetch simulate în memorie.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const RAD=join(dirname(fileURLToPath(import.meta.url)),'..');
const P=await import(pathToFileURL(join(RAD,'plata.js')));
const O=await import(pathToFileURL(join(RAD,'oblio.js')));
const C=await import(pathToFileURL(join(RAD,'cron.js')));

// KV în memorie (get/put/delete/list cu prefix și metadata)
function kv(init={}){const m=new Map(Object.entries(init).map(([k,v])=>[k,{v:typeof v==='string'?v:JSON.stringify(v)}]));let scrieri=0;
 return{m,get scrieri(){return scrieri},
  get:async(k,t)=>{const x=m.get(k);if(!x)return null;return t==='json'?JSON.parse(x.v):x.v},
  put:async(k,v,o={})=>{scrieri++;m.set(k,{v:String(v),meta:o.metadata})},
  delete:async k=>{m.delete(k)},
  list:async({prefix=''}={})=>({keys:[...m.keys()].filter(k=>k.startsWith(prefix)).sort().map(name=>({name,metadata:m.get(name).meta})),list_complete:true})}}

test('semnaturaOk: semnătura Stripe corectă trece, cea greșită sau veche nu', async()=>{
 const secret='whsec_test',body='{"id":"evt_1"}',t=Math.floor(Date.now()/1000);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const sig=[...new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(t+'.'+body)))].map(b=>b.toString(16).padStart(2,'0')).join('');
 assert.equal(await P.semnaturaOk(secret,body,`t=${t},v1=${sig}`),true);
 assert.equal(await P.semnaturaOk(secret,body+' ',`t=${t},v1=${sig}`),false);
 assert.equal(await P.semnaturaOk('alt',body,`t=${t},v1=${sig}`),false);
 assert.equal(await P.semnaturaOk(secret,body,`t=${t},v1=${sig}`,(t+400)*1000),false);
 assert.equal(await P.semnaturaOk(secret,body,''),false);
});

test('finalAcces: accesul oprit se încheie la miezul nopții României (iarna și vara)', ()=>{
 const iarna=P.finalAcces({stare:'anulat',expira:'2026-12-15T10:00:00Z'});
 assert.equal(new Date(iarna).toISOString(),'2026-12-15T21:59:59.000Z');
 const vara=P.finalAcces({stare:'anulat',expira:'2026-07-15T10:00:00Z'});
 assert.equal(new Date(vara).toISOString(),'2026-07-15T20:59:59.000Z');
});

test('adaugaCitiri: aceeași plată Stripe nu adaugă citirile de două ori', async()=>{
 const env={LIC:kv()};
 await P.adaugaCitiri(env,'ADV1',100,'cs_1');await P.adaugaCitiri(env,'ADV1',100,'cs_1');await P.adaugaCitiri(env,'ADV1',100,'cs_2');
 const pool=JSON.parse(await env.LIC.get('pool:ADV1'));
 assert.equal(pool.length,2);assert.equal(pool.reduce((s,x)=>s+x.n,0),200);
});

test('maxDev: Deviz/Meseriaș 2, Firmă după plan, setarea manuală are prioritate', ()=>{
 assert.equal(P.maxDev({},'gratuit'),P.GRATUIT.dev);
 assert.equal(P.maxDev({},'proba'),2);
 assert.equal(P.maxDev({maxDev:5},'meserias'),5);
 for(const p of Object.keys(P.PLANS))assert.ok(P.maxDev({},p)>=1);
});

test('cron.ordine: rotația începe după ultimul cont terminat ieri', async()=>{
 const env={LIC:kv({'rot:x':'b'})};
 assert.deepEqual(await C.ordine(env,'x',['c','a','b','d']),['c','d','a','b']);
 assert.deepEqual(await C.ordine(env,'y',['b','a']),['a','b']);
 env.LIC.m.set('rot:x',{v:'z'});assert.deepEqual(await C.ordine(env,'x',['b','a']),['a','b']);
 assert.equal(C.buget({}),40);assert.equal(C.buget({CRON_BUGET:'800'}),800);assert.equal(C.buget({CRON_BUGET:'1'}),10);
});

// date de probă pentru SPV prin Oblio
const set={kind:'set',id:'set_main',spvCale:'oblio',spvAuto4:true,cif:'RO123'};
const fct=(id,data,o)=>({kind:'fct',id,data,oblio:o});
const recs=()=>[set,fct('a','2026-12-10',{serie:'AD',numar:'1'}),fct('b','2026-12-14',{serie:'AD',numar:'2'}),fct('c','2026-12-01',{serie:'AD',numar:'3',spv:{code:1}}),fct('d','2026-12-05',null),fct('e','2026-12-02',{serie:'AD',numar:'5'}),{kind:'spvs',id:'spvs_e',fct:'e',code:-1,auto:'2026-12-06'}];

test('oblio.deVerificat: doar facturile din Oblio, netrimise; auto după 4 zile, o singură dată', ()=>{
 const {lista}=O.deVerificat(recs(),'2026-12-16');
 assert.deepEqual(lista.map(x=>[x.f.id,x.auto]),[['a',true],['e',false],['b',false]]);
 assert.equal(O.deVerificat(recs().map(r=>r.kind==='set'?{...r,spvCale:'manual'}:r),'2026-12-16').lista.length,0);
});

function oblioFetch(apeluri){return async(u,o)=>{apeluri.push((o?.method||'GET')+' '+String(u).replace(/^https:\/\/www\.oblio\.eu\/api/,'').split('?')[0]);
 if(String(u).includes('/authorize/token'))return new Response(JSON.stringify({access_token:'T',expires_in:3600}));
 if(String(u).includes('/docs/invoice/list')){const n=new URL(u).searchParams.get('number');return new Response(JSON.stringify({status:200,data:[{seriesName:'AD',number:n,canceled:'0',einvoiceStatus:{text:'Netrimisa',sent:false,code:-1}}]}))}
 if(String(u).includes('/docs/einvoice'))return new Response(JSON.stringify({status:200,data:{text:'trimisa',sent:true,code:0}}));
 return new Response('{}',{status:404})}}
function envOblio(conturi){const init={};for(const c of conturi){init['lic:'+c]={cod:c,oblio:true,plan:'firma',stare:'activ',expira:'2099-01-01T00:00:00Z'};init['oblio:'+c]={email:'x@y.ro',secret:'s',cif:'123'};}
 const LIC=kv(init);for(const c of conturi)LIC.m.set('synci:'+c,{v:'{}',meta:{spvo:1}});const scrise={};
 return{env:{LIC,SYNC:{idFromName:x=>x,get:k=>({exporta:async()=>JSON.stringify({recs:Object.fromEntries(recs().map(r=>[r.id,r]))}),sync:async(kk,b)=>{scrise[kk]=b.recs}})}},scrise}}

test('oblio.contSpv: trimite automat doar factura de peste 4 zile și scrie starea', async()=>{
 const ap=[];globalThis.fetch=oblioFetch(ap);const {env,scrise}=envOblio(['ADV1']);
 const r=await O.contSpv(env,'ADV1',{azi:'2026-12-16',pas:0});
 assert.equal(r.trimise,1);assert.equal(ap.filter(x=>x==='POST /docs/einvoice').length,1);
 assert.equal(scrise.ADV1.find(x=>x.fct==='a').auto,'2026-12-16');
});

test('oblio.zilnic: respectă bugetul de cereri și ține minte unde a rămas', async()=>{
 const ap=[];globalThis.fetch=oblioFetch(ap);const conturi=['A1','A2','A3','A4','A5','A6','A7','A8'];
 const {env}=envOblio(conturi);env.CRON_BUGET='20';
 await O.zilnic(env,{azi:'2026-12-16',pas:0});
 assert.ok(ap.length<=20&&ap.length>=10,'cereri externe: '+ap.length);console.log('# cereri oblio',ap.length,await env.LIC.get('rot:oblio'));
 const rot=await env.LIC.get('rot:oblio');assert.ok(rot&&rot<'A8','rotație: '+rot);
 // a doua zi începe după rot
 const ap2=[];globalThis.fetch=oblioFetch(ap2);await O.zilnic(env,{azi:'2026-12-16',pas:0});
 assert.ok(ap2.length<=20);assert.notEqual(await env.LIC.get('rot:oblio'),rot);
});

// Durable Object: modulul real, cu clasa de bază Cloudflare înlocuită
async function contDo(){const src=readFileSync(join(RAD,'cont-do.js'),'utf8').replace("import {DurableObject} from 'cloudflare:workers';",'class DurableObject{constructor(ctx,env){this.ctx=ctx;this.env=env}}');
 const d=mkdtempSync(join(tmpdir(),'adevio-'));const f=join(d,'cont-do.mjs');writeFileSync(f,src);return import(pathToFileURL(f))}
function stocare(){const m=new Map();return{m,
 get:async k=>Array.isArray(k)?new Map(k.filter(x=>m.has(x)).map(x=>[x,m.get(x)])):m.get(k),
 put:async(k,v)=>{if(typeof k==='object')for(const [a,b] of Object.entries(k))m.set(a,b);else m.set(k,v)},
 delete:async k=>{for(const x of [].concat(k))m.delete(x)},deleteAll:async()=>m.clear(),
 list:async({prefix=''}={})=>new Map([...m].filter(([k])=>k.startsWith(prefix)))}}

test('ContSync: îmbinare corectă (cel mai nou câștigă, ștergerile nu reînvie) și rezumat rar în KV', async()=>{
 const {ContSync}=await contDo();const env={LIC:kv()};const o=new ContSync({storage:stocare()},env);
 let r=await o.sync('ADV1',{recs:[{id:'x',kind:'fct',v:1,_t:100}],del:[],since:0});assert.equal(r.total,1);
 await o.sync('ADV1',{recs:[{id:'x',kind:'fct',v:0,_t:50}],del:[]});        // mai vechi: ignorat
 await o.sync('ADV1',{recs:[{id:'x',kind:'fct',v:2,_t:200}],del:[]});       // mai nou: câștigă
 r=await o.sync('ADV1',{recs:[],del:[],since:0});assert.equal(r.recs.find(x=>x.id==='x').v,2);
 await o.sync('ADV1',{recs:[],del:[{id:'x',t:300}]});
 r=await o.sync('ADV1',{recs:[{id:'x',kind:'fct',v:9,_t:250}],del:[],since:0});   // modificare mai veche decât ștergerea
 assert.equal(r.total,0);assert.ok(r.del.some(x=>x.id==='x'));
 // rezumatul synci: se scrie o dată, apoi doar la schimbarea semnelor (nu la fiecare modificare)
 const s0=[...env.LIC.m.keys()].filter(k=>k.startsWith('synci:')).length;assert.equal(s0,1);
 const w0=env.LIC.scrieri;for(let i=0;i<5;i++)await o.sync('ADV1',{recs:[{id:'y'+i,kind:'cli',_t:1000+i}],del:[]});
 const wSynci=env.LIC.scrieri-w0;
 await o.sync('ADV1',{recs:[{id:'set_main',kind:'set',spvCale:'oblio',_t:5000}],del:[]});
 assert.equal(env.LIC.m.get('synci:ADV1').meta?.spvo,1);
 assert.ok(wSynci<=1,'scrieri KV la 5 modificări: '+wSynci);
 // după o trezire (obiect nou, aceeași stocare) nu rescrie rezumatul
 const o2=new ContSync({storage:o.ctx.storage},env);const w1=env.LIC.scrieri;
 await o2.sync('ADV1',{recs:[{id:'z',kind:'cli',_t:9000}],del:[]});assert.equal(env.LIC.scrieri-w1,0);
});

test('mutarea codului: e-mail cu link, alegi dispozitivul vechi, cel nou îi ia locul; Gratuit merge pe 2 dispozitive', async()=>{
 const cod='ADV-MUTA-TEST-0001';const LIC=kv({['lic:'+cod]:{cod,plan:'gratuit',stare:'activ',email:'om@exemplu.ro',expira:'2099-12-31T21:00:00.000Z',dev:[],plati:[]}});
 const trimise=[];const vechi=globalThis.fetch;globalThis.fetch=async(u,o)=>{trimise.push({u:String(u),b:JSON.parse(o.body)});return new Response('{}',{status:201})};
 const env={LIC,BREVO_API_KEY:'x'};const post=(o)=>new Request('https://adevio.ro/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(o)});
 try{
  // telefon și laptop intră; al treilea e refuzat
  for(const d of ['tel','lap'])assert.equal((await (await P.licenta(post({code:cod,dev:d,devNume:d}),env)).json()).ok,true);
  const r3=await P.licenta(post({code:cod,dev:'nou',devNume:'Laptop nou'}),env);assert.equal(r3.status,403);
  // cererea de mutare trimite e-mail cu link
  const m=await (await P.muta(post({code:cod,dev:'nou',devNume:'Laptop nou'}),env)).json();assert.equal(m.trimis,true);assert.equal(m.email,'o*@exemplu.ro');
  const link=trimise.at(-1).b.htmlContent.match(/https:\/\/adevio\.ro\/api\/licenta\/confirma\?t=([0-9a-f]+)/);assert.ok(link);
  const url=new URL(link[0]);
  // pagina arată cele 2 dispozitive; alegem „lap”
  const pag=await (await P.confirma(new Request(url),env,url)).text();assert.match(pag,/Scoate-l/);assert.match(pag,/lap/);
  const fd=new FormData();fd.set('t',link[1]);fd.set('i','1');
  const gata=await (await P.confirma(new Request(url,{method:'POST',body:fd}),env,url)).text();assert.match(gata,/Gata/);
  const l=JSON.parse(LIC.m.get('lic:'+cod).v);assert.deepEqual(l.dev.map(x=>x.id),['tel','nou']);
  assert.equal((await (await P.licenta(post({code:cod,dev:'nou'}),env)).json()).ok,true);
  assert.equal((await P.licenta(post({code:cod,dev:'lap'}),env)).status,403);
  // linkul merge o singură dată
  assert.match(await (await P.confirma(new Request(url),env,url)).text(),/expirat/);
 }finally{globalThis.fetch=vechi}
});

async function codSync(){
 const {ContSync}=await contDo(),objects=new Map();
 return {idFromName:k=>k,get(k){if(!objects.has(k))objects.set(k,new ContSync({storage:{...stocare(),setAlarm:async()=>{}}},{}));return objects.get(k)}}
}
test('un singur cod gratuit pe dispozitiv: alt e-mail de pe același dispozitiv e refuzat, iar /api/licenta întoarce e-mailul', async()=>{
 const LIC=kv();const trimise=[];const vechi=globalThis.fetch;globalThis.fetch=async(u,o)=>{trimise.push(JSON.parse(o.body));return new Response('{}',{status:201})};
 const env={LIC,SYNC:await codSync(),BREVO_API_KEY:'x',CONT_GRATUIT:'1'};let ip=0;
 const clock=Date.now;let time=clock();Date.now=()=>time;
 const post=o=>new Request('https://adevio.ro/x',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':'1.1.1.'+(ip++)},body:JSON.stringify(o)});
 try{
  const a=await (await P.proba(post({email:'ion@exemplu.ro',dev:'D1'}),env)).json();assert.equal(a.trimis,true);
  const cod=trimise.at(-1).subject.split(': ')[1];assert.match(cod,/^ADV-/);
  time+=60000;
  const b=await P.proba(post({email:'altul@exemplu.ro',dev:'D1'}),env);assert.equal(b.status,409);const bj=await b.json();assert.equal(bj.error,'dispozitiv');assert.equal(bj.retrimis,true);assert.equal(trimise.at(-1).to[0].email,'ion@exemplu.ro');
  time+=60000;
  assert.equal((await (await P.proba(post({email:'ion@exemplu.ro',dev:'D1'}),env)).json()).trimis,true);
  assert.equal((await (await P.proba(post({email:'altul@exemplu.ro',dev:'D2'}),env)).json()).trimis,true);
  const r=await (await P.licenta(post({code:cod,dev:'D1'}),env)).json();assert.equal(r.ok,true);assert.equal(r.email,'ion@exemplu.ro');
 }finally{globalThis.fetch=vechi;Date.now=clock}
});

test('recuperare: răspuns neutru, fără cont nou, același cod și aceleași date',async()=>{
 const LIC=kv(),SYNC=await codSync(),env={LIC,SYNC,BREVO_API_KEY:'mock',CONT_GRATUIT:'1'};
 const original=globalThis.fetch,clock=Date.now;let now=clock(),ip=0;
 const sent=[],email='ana@example.invalid';
 const post=body=>P.proba(new Request('https://adevio.ro/api/proba',{method:'POST',
  headers:{'cf-connecting-ip':'192.0.2.'+(++ip)},body:JSON.stringify(body)}),env);
 try{
  Date.now=()=>now;
  globalThis.fetch=async(_,o)=>{sent.push(JSON.parse(o.body));return new Response('{}',{status:201})};
  const empty=await post({mod:'recuperare',email:'other@example.invalid'});
  assert.equal(empty.status,202);assert.equal(sent.length,0);assert.equal(await LIC.get('prb:other@example.invalid'),null);
  const first=await (await post({email,dev:'tel'})).json();
  const code=JSON.parse(await LIC.get('prb:'+email)),initial=await LIC.get('lic:'+code);
  const recover=()=>post({mod:'recuperare',email:email.toUpperCase(),noutati:true});
  now+=59000;
  assert.equal((await recover()).status,429);
  now+=1000;
  const two=await Promise.all([recover(),recover()]);
  assert.deepEqual(two.map(r=>r.status).sort(),[202,429]);
  assert.deepEqual(await two.find(r=>r.status===202).json(),await empty.json());
  assert.equal(sent.length,2);
  assert.match(sent[1].textContent,/același cod/);
  assert.equal(sent[1].subject,sent[0].subject);
  now+=60000;
  assert.deepEqual(await (await post({email})).json(),first);
  now+=60000;
  assert.equal((await post({mod:'activ',code,email:'other@example.invalid'})).status,200);
  assert.equal(sent.at(-1).to[0].email,email);
  now+=60000;
  assert.equal((await recover()).status,429);
  assert.equal(sent.length,4);
  now+=3420000;
  assert.equal((await recover()).status,202);
  assert.equal(sent.length,5);
  assert.equal(await LIC.get('lic:'+code),initial);
  assert.equal((await post({mod:'activ',code:'inexistent'})).status,401)
 }finally{globalThis.fetch=original;Date.now=clock}
});

test('Oferta lunară și anuală corespunde limitelor din site și din aplicație',async()=>{
 const pagina=readFileSync(join(RAD,'public/index.html'),'utf8');
 const oferta=await P.stare({}).json();
 const env={LIC:kv()};
 for(const [plan,m,y,citiri] of [['deviz',4,40,50],['meserias',6,60,150],['firma',12,120,300]]){
  assert.deepEqual(oferta.preturi[plan],{m,y,citiri});
  const card=pagina.split('<h3>'+P.PLANS[plan].nume)[1].split('</p>\n')[0];
  assert.ok(card.includes('<b>'+citiri+'</b> de citiri cu AI pe lună'));
  assert.ok(card.includes('data-m="'+m+'" data-y="'+y+'"'));
  const lic={cod:'TEST',plan,expira:'2099-01-01',stare:'activ'};
  await P.putLic(env,lic);
  const a=await P.auth(env,lic.cod);
  assert.equal((await P.citiri(env,a)).limita,citiri);
  const u={folosite:citiri-1,extra:0};
  assert.equal((await P.rezerva(env,a,u,1)).ok,true);
  assert.equal((await P.rezerva(env,a,u,2)).ok,false);
  assert.equal((await P.rezerva(env,a,{...u,extra:100},2)).ok,true);
 }
 assert.equal(P.GRATUIT.citiri,0);
 assert.equal(P.PROBA.citiri,0);
 assert.deepEqual(P.EXTRA,{citiri:100,pret:4});
});

test('Perioadele Stripe achitate păstrează limita veche până la reînnoire',async()=>{
 const env={LIC:kv()};
 for(const [plan,veche,noua] of [['meserias',200,150],['firma',1000,300],['basic',200,150],['pro',1000,300],['business',1000,300]]){
  const lic={cod:'TEST',sub:'sub_test',plan,expira:'2099-01-01',stare:'activ'};
  await P.putLic(env,lic);
  assert.equal((await P.auth(env,lic.cod)).limita,veche);
  await P.putLic(env,{...lic,citiriLunare:P.PLANS[plan].citiri});
  assert.equal((await P.auth(env,lic.cod)).limita,noua);
 }
});

test('SPV: termenul plafonat, sărbători și schimbarea orei',()=>{
 const html=readFileSync(join(RAD,'public/app/index.html'),'utf8');
 const fragment=(a,b)=>html.slice(html.indexOf(a),html.indexOf(b,html.indexOf(a)));
 const termen=Function(fragment('function pasteOrt(y)','let CAL=')+fragment('function zileLucr(ds,n)','function spvCamp(')+';return spvTermen')();
 assert.equal(termen({data:'2026-12-18',termenLegalEmitere:'2026-12-15'}),'2026-12-22');
 assert.equal(termen({data:'2026-12-18'}),'2026-12-28');
 assert.equal(termen({data:'2026-12-15',termenLegalEmitere:'2027-01-15'}),'2026-12-22');
 assert.equal(termen({data:'2026-03-27'}),'2026-04-03');
});

test('Oblio: reverificare după 503, oprire la confirmare, limite și prevenirea dublurilor',async t=>{
 const initial=globalThis.fetch;t.after(()=>{globalThis.fetch=initial});
 async function sim(status,stari,manual=false){
  const {env}=envOblio(['ADV1']),mock=oblioFetch([]);
  const f={...fct('a','2026-12-18',{serie:'AD',numar:'1'}),spv:{trimis:manual}};
  const rec={set,f};let posts=0,code=-1;
  env.SYNC.get=()=>({exporta:async()=>JSON.stringify({recs:rec}),sync:async(k,b)=>{for(const r of b.recs)rec[r.id]=r}});
  globalThis.fetch=async(u,o)=>{
   if(u.includes('/docs/invoice/list'))return Response.json({status:200,data:[{seriesName:'AD',number:'1',einvoiceStatus:{code,sent:code!==-1}}]});
   if(u.includes('/docs/einvoice')){
    const n=status[posts++]||200;
    if(n===200)return mock(u,o);
    return Response.json({message:'Test'},{status:n});
   }
   return mock(u,o)
  };
  const out=[];
  for(const [jour,c] of stari){code=c;await O.contSpv(env,'ADV1',{azi:'2026-12-'+jour,pas:0});out.push([posts,rec.spvs_a?.code,rec.spvs_a?.retry])}
  return out
 }
 const zile=[[22,-1],[23,-1],[24,-1],[25,-1]];
 assert.deepEqual(await sim([503],[[22,-1],[22,-1],[23,-1],[24,1]]),[[1,2,true],[1,2,true],[2,0,false],[2,1,false]]);
 assert.deepEqual(await sim([503],[[22,-1],[23,0],[24,1]]),[[1,2,true],[1,0,false],[1,1,false]]);
 assert.deepEqual((await sim([503,503,503],zile)).at(-1),[3,2,false]);
 assert.deepEqual((await sim([400],zile)).at(-1),[1,2,false]);
 assert.equal((await sim([],zile,true)).at(-1)[0],0);
 assert.equal((await sim([],[[22,null],[23,0],[24,-1]])).at(-1)[0],0);
});

test('Contact site: verificare, destinatar, răspuns și eroare de livrare',async t=>{
 const send=(b,env={})=>P.feedback(new Request('https://adevio.ro/api/feedback',{
  method:'POST',body:JSON.stringify({sursa:'contact',email:'ana@example.com',mesaj:'<test>',...b})
 }),env);
 assert.equal((await send({mesaj:'  '})).status,400);
 assert.equal((await send({email:'ana'})).status,400);
 assert.equal((await send({})).status,503);
 let mail;
 t.mock.method(globalThis,'fetch',async(u,o)=>{mail=JSON.parse(o.body);return Response.json({messageId:'demo'})});
 assert.equal((await send({},{BREVO_API_KEY:'test'})).status,200);
 assert.equal(mail.to[0].email,'contact@adevio.ro');
 assert.equal(mail.replyTo.email,'ana@example.com');
 assert.match(mail.htmlContent,/&lt;test&gt;/);
});
