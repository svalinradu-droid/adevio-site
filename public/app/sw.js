// Adevio – service worker: aplicația se deschide și fără internet; actualizările vin automat (pagina se ia întâi de pe server).
const V='adevio-v2';
const CORE=['/app/','/app/manifest.webmanifest','/app/icon-192.png','/app/icon-512.png','/app/apple-touch-icon.png','/feedback.js','/fonts/fonts.css'];
// bibliotecile (PDF, Excel, ZIP) și fonturile stau pe adevio.ro, cu versiunea în nume: se iau o dată și apoi din cache
const STATIC=/^\/(app\/lib|fonts)\//;
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
 const r=e.request;if(r.method!=='GET')return;
 const u=new URL(r.url);
 if(u.origin===location.origin&&u.pathname.startsWith('/api/'))return; // serverul nu se pune niciodată în cache
 if(r.mode==='navigate'&&u.origin===location.origin&&u.pathname.startsWith('/app')){
  e.respondWith(fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(V).then(c=>c.put('/app/',cp))}return res}).catch(()=>caches.match('/app/')));return}
 if(u.origin===location.origin&&(STATIC.test(u.pathname)||CORE.includes(u.pathname))){
  e.respondWith(caches.match(r).then(hit=>{const net=fetch(r).then(res=>{if(res.ok){const cp=res.clone();caches.open(V).then(c=>c.put(r,cp))}return res}).catch(()=>hit);return hit||net}));
 }
});
