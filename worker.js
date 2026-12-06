// Adevio: site static + /api/ai (citire bonuri cu Claude). Cheia stă doar în secretul ANTHROPIC_API_KEY.
const J=(o,s=200)=>new Response(JSON.stringify(o),{status:s,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const MODEL='claude-sonnet-5-5';
export default{
 async fetch(req,env){
  const url=new URL(req.url);
  if(url.pathname==='/api/ai/stare')return J({server:true,cod_test_setat:!!env.COD_TEST,cheie_setata:!!env.ANTHROPIC_API_KEY,model:MODEL});
  if(url.pathname==='/api/ai/test'){
   if(!env.COD_TEST||String(url.searchParams.get('cod')||'').trim()!==String(env.COD_TEST).trim())return J({ok:false,pas:'cod',mesaj:'Codul din adresă nu se potrivește cu COD_TEST.'},401);
   try{const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY||'','anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify({model:MODEL,max_tokens:10,messages:[{role:'user',content:'Răspunde doar: OK'}]})});
    let d={};try{d=await r.json()}catch(e){}
    return J({ok:r.ok,pas:'claude',status:r.status,raspuns:r.ok?(d.content||[]).map(c=>c.text||'').join(''):'',eroare:d?.error?.type||'',mesaj:d?.error?.message||''},r.ok?200:502)}
   catch(e){return J({ok:false,pas:'retea',mesaj:String(e)},502)}
  }
  if(url.pathname==='/api/ai'){
   if(req.method!=='POST')return J({error:'metoda'},405);
   let b;try{b=await req.json()}catch(e){return J({error:'cerere'},400)}
   if(!env.COD_TEST)return J({error:'lipsa_cod_server'},500);
   if(!env.ANTHROPIC_API_KEY)return J({error:'lipsa_cheie_server'},500);
   if(String(b.code||'').trim()!==String(env.COD_TEST).trim())return J({error:'cod'},401);
   const imgs=Array.isArray(b.images)?b.images.slice(0,4):[];
   const size=imgs.reduce((s,i)=>s+String(i.data||'').length,0);
   if(size>9e6)return J({error:'mare'},413);
   const content=[...imgs.map(i=>({type:'image',source:{type:'base64',media_type:/^image\/(jpeg|png|webp|gif)$/.test(i.media_type)?i.media_type:'image/jpeg',data:String(i.data||'')}})),{type:'text',text:String(b.prompt||'').slice(0,8000)}];
   let r;try{r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify({model:MODEL,max_tokens:4000,messages:[{role:'user',content}]})})}catch(e){return J({error:'retea',detail:String(e)},502)}
   console.log('ai',r.status,size);
   let d={};try{d=await r.json()}catch(e){}
   if(!r.ok)return J({error:'ai',status:r.status,detail:d?.error?.message||''},502);
   const text=(d.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('');
   return J({text,usage:d.usage||null});
  }
  return env.ASSETS.fetch(req);
 }
};
