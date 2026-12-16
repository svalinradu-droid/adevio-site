// Rulările zilnice (cron): buget de cereri externe și rotația conturilor.
// Planul gratuit Cloudflare permite 50 de cereri externe (fetch către ANAF, Oblio, Brevo) la o rulare; ce trece de limită eșuează.
// Fiecare rulare zilnică are cron-ul ei (wrangler.jsonc), deci bugetul ei. CRON_BUGET (variabilă în Cloudflare) îl mărește după trecerea pe Workers Paid.
// Rotația: rularea de azi începe după ultimul cont terminat ieri, ca să nu rămână mereu aceleași conturi pe dinafară când nu ajunge bugetul.
export const buget=env=>Math.max(10,Math.min(5000,+env.CRON_BUGET||40));
export async function ordine(env,job,chei){
 const s=[...chei].sort();let ult=null;try{ult=await env.LIC.get('rot:'+job)}catch(e){}
 if(!ult)return s;const i=s.findIndex(k=>k>ult);return i<=0?s:[...s.slice(i),...s.slice(0,i)]}
export async function tine(env,job,k){if(k)try{await env.LIC.put('rot:'+job,k)}catch(e){console.log('rotatie',job,String(e))}}
// fetch care numără cererile (pentru funcțiile care primesc fetch-ul ca parametru)
export function numarator(f=fetch){const o={n:0,f:(...a)=>{o.n++;return f(...a)}};return o}
