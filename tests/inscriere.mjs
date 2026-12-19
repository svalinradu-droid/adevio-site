import test from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../plata.js';

function setup(t) {
  const values = new Map(), sent = [];
  const env = { COD_TEST:'intern', CONT_GRATUIT:'1', BREVO_API_KEY:'fake',
    SYNC:{idFromName:()=>'', get:()=>({rezervaEmail:async()=>0})},
    LIC:{
      put:async(k,v,options={})=>values.set(k,{v,metadata:options.metadata}),
      get:async k=>values.get(k)?.v??null,
      delete:async k=>values.delete(k),
      list:async({prefix,limit})=>({keys:[...values].filter(([k])=>k.startsWith(prefix))
        .slice(0,limit).map(([name,{metadata}])=>({name,metadata})),list_complete:true})
    }
  };
  let fail = '';
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    assert.equal(url,'https://api.brevo.com/v3/smtp/email');
    sent.push(JSON.parse(init.body));
    if(fail==='offline')throw new Error('offline');
    return new Response('',{status:fail?503:201});
  });
  const req = body=>new Request('https://example.invalid/',{method:'POST',body:JSON.stringify(body)});
  const signup=contact=>p.anunta(req({nume:'Exemplu',contact}),env);
  const admin=async(actiune='lansare',id)=>(await p.admin(req({code:'intern',actiune,id}),env)).json();
  return {env,sent,req,signup,admin,setFail:value=>fail=value};
}

test('Lista de lansare verifică cifrele, nu lungimea punctuației',async t=>{
  const {signup,sent}=setup(t);
  for(const value of ['........','--------','07.1.2.3','++40721234567','ana@','1234 567']){
    assert.equal((await signup(value)).status,400,value);
  }
  for(const value of ['+40 721 234 567','0721.234.567','ana@example.invalid']){
    assert.equal((await signup(value)).status,200,value);
  }
  assert.equal(sent.length,3);
});

test('Înscrierea rămâne salvată și notificarea se reia doar până la succes',async t=>{
  const {signup,admin,env,setFail,sent}=setup(t);
  setFail('offline');
  assert.equal((await signup('ana@example.invalid')).status,200);
  assert.equal((await admin()).lansare[0].notificare,'asteapta');
  setFail('');
  const now=Date.now()+3600000;
  await p.reiaLansare(env,now);
  await p.reiaLansare(env,now+3600000);
  assert.equal(sent.length,2);
  assert.equal((await admin()).lansare[0].notificare,'trimis');
});

test('Erorile repetate se opresc, înscrierile șterse nu se retrimit',async t=>{
  const {signup,admin,env,setFail,sent}=setup(t);
  setFail('503');
  await signup('ana@example.invalid');
  await admin('lansareSterge',(await admin()).lansare[0].id);
  await signup('dan@example.invalid');
  for(let n=1;n<=6;n++)await p.reiaLansare(env,Date.now()+n*86400000);
  assert.equal((await admin()).lansare[0].notificare,'esuat');
  assert.equal(sent.length,5);
});

test('Prima emitere și recuperarea au subiect neutru, codul rămâne în mesaj',async t=>{
  const {env,req,sent}=setup(t);
  const email='ion@example.invalid';
  assert.equal((await p.proba(req({email}),env)).status,200);
  assert.equal((await p.proba(req({email,mod:'recuperare'}),env)).status,202);
  assert.equal(sent.length,2);
  const code=sent[0].textContent.match(/ADV-[A-Z0-9-]+/)[0];
  for(const m of sent){
    assert.equal(m.subject,'Codul tău de acces Adevio');
    assert.ok(m.htmlContent.includes(code)&&m.textContent.includes(code));
  }
});

import {rezultatAdevio} from '../statistici.js';
test('Statistici oprite implicit. La activare se trimit doar câmpurile permise',async t=>{
  const sent=[],tasks=[],ctx={waitUntil(task){tasks.push(task)}};
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    sent.push([url,JSON.parse(init.body)]);
    return new Response('',{status:200});
  });
  const reply=new Response('continut privat',{status:202});
  const env={POSTHOG_HOST:'https://eu.i.posthog.com',POSTHOG_PROJECT_TOKEN:'test'};
  assert.equal(rezultatAdevio(env,ctx,'/api/proba',reply),reply);
  env.POSTHOG_ACTIV='1';
  rezultatAdevio(env,ctx,'/api/altceva',reply);
  assert.equal(tasks.length,0);
  for(let i=0;i<2;i++)assert.equal(rezultatAdevio(env,ctx,'/api/proba',reply),reply);
  await Promise.all(tasks);
  assert.equal(sent.length,2);
  assert.equal(sent[0][1].event,'adevio_recuperare_cod');
  const data=sent[0][1].properties;
  assert.notEqual(data.distinct_id,sent[1][1].properties.distinct_id);
  assert.deepEqual(data,{distinct_id:data.distinct_id,http_status:202,$process_person_profile:false,$geoip_disable:true});
  assert.equal(await reply.text(),'continut privat');
});
