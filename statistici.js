// Statistici tehnice opționale. Nu citi corpul cererii, parametrii URL sau antetele clientului.
// Fiecare operație are un ID aleator nou. Evenimentele nu se leagă între dispozitive sau vizite.
const nume=new Map([
 ['/api/anunta','inscriere_lansare'],
 ['/api/proba','cerere_cod'],
 ['/api/licenta','verificare_cod']
]);
export function rezultatAdevio(env,ctx,ruta,raspuns){
 const eveniment=nume.get(ruta);
 const host=env.POSTHOG_HOST?.replace(/\/$/,'');
 if(!eveniment||env.POSTHOG_ACTIV!=='1'||!env.POSTHOG_PROJECT_TOKEN||
    !['https://eu.i.posthog.com','https://us.i.posthog.com'].includes(host))return raspuns;
 const status=raspuns.status;
 const operatiune=ruta==='/api/proba'&&status===202?'recuperare_cod':eveniment;
 ctx.waitUntil((async()=>{
  try{
   const r=await fetch(host+'/i/v0/e/',{
    method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({api_key:env.POSTHOG_PROJECT_TOKEN,event:'adevio_'+operatiune,
      properties:{distinct_id:crypto.randomUUID(),$process_person_profile:false,$geoip_disable:true,http_status:status}})
   });
   if(!r.ok)console.log('Statistici indisponibile',r.status)
  }catch{console.log('Statistici indisponibile')}
 })());
 return raspuns
}
