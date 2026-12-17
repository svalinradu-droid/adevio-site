/* Adevio · fereastra de feedback (site și aplicație). Pe site pune și butonul „Părerea ta”. */
(function(){
 if(window.adevioFeedback)return;
 var css='.afb-b{position:relative;margin:24px auto;min-height:44px;border:0;border-radius:999px;background:#16181C;color:#fff;font:600 14px/1 Plex,Inter,system-ui,sans-serif;padding:12px 16px;box-shadow:0 8px 24px -8px rgba(0,0,0,.45);cursor:pointer;display:flex;gap:6px;align-items:center}.afb-b span{color:#F26B1D}'+
 '.afb-o{position:fixed;inset:0;z-index:9999;background:rgba(10,12,16,.55);display:flex;align-items:flex-end;justify-content:center;padding:0}@media(min-width:600px){.afb-o{align-items:center;padding:20px}}'+
 '.afb-d{background:#fff;color:#16181C;width:100%;max-width:480px;max-height:92vh;overflow:auto;border-radius:18px 18px 0 0;padding:18px 18px 20px;font:15px/1.5 Plex,Inter,system-ui,sans-serif;box-sizing:border-box}@media(min-width:600px){.afb-d{border-radius:18px}}'+
 '.afb-d h2{margin:0 0 4px;font-size:20px}.afb-d p{margin:0 0 10px;color:#5C6068;font-size:14px}.afb-x{float:right;border:0;background:none;font-size:24px;line-height:1;cursor:pointer;color:#5C6068}'+
 '.afb-s{display:flex;gap:4px;margin:6px 0 4px}.afb-s button{border:0;background:none;font-size:36px;line-height:1;cursor:pointer;color:#D6D3CC;padding:0 2px}.afb-s button.on{color:#F26B1D}.afb-sl{font-size:13px;color:#5C6068;min-height:18px;margin-bottom:8px}'+
 '.afb-d label{display:block;font-weight:600;font-size:14px;margin:10px 0 4px}.afb-d textarea,.afb-d input{width:100%;box-sizing:border-box;font:inherit;border:1px solid #D6D3CC;border-radius:10px;padding:10px;background:#fff;color:#16181C}.afb-d textarea{min-height:70px;resize:vertical}'+
 '.afb-g{display:grid;grid-template-columns:1fr 1fr;gap:8px}@media(max-width:420px){.afb-g{grid-template-columns:1fr}}.afb-send{margin-top:14px;width:100%;min-height:46px;border:0;border-radius:12px;background:#A8432F;color:#fff;font:700 16px Plex,Inter,system-ui,sans-serif;cursor:pointer}.afb-send:disabled{opacity:.6}.afb-m{margin-top:10px;font-size:14px;min-height:20px}.afb-err{color:#B3261E}.afb-hp{position:absolute;left:-9999px}';
 var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
 var TXT=['','Deloc mulțumit','Puțin mulțumit','Așa și așa','Mulțumit','Foarte mulțumit'];
 function open(o){o=o||{};var ov=document.createElement('div');ov.className='afb-o';
  ov.innerHTML='<div class="afb-d" role="dialog" aria-modal="true" aria-label="Părerea ta despre Adevio"><button class="afb-x" type="button" aria-label="Închide">×</button><h2>Părerea ta despre Adevio</h2><p>Citim tot. Ce e bun pentru toți intră în aplicație pe parcurs.</p>'+
  '<div class="afb-s" role="radiogroup" aria-label="Nota">'+[1,2,3,4,5].map(function(i){return '<button type="button" data-s="'+i+'" aria-label="'+i+' din 5">★</button>'}).join('')+'</div><div class="afb-sl">Alege de la 1 la 5 stele</div>'+
  '<label>Ce îți place</label><textarea name="pro" maxlength="3000" placeholder="ex. devizul din poza bonului"></textarea>'+
  '<label>Ce nu îți place sau nu merge bine</label><textarea name="contra" maxlength="3000" placeholder="ex. nu găsesc unde…"></textarea>'+
  '<label>Ce ai vrea să adăugăm</label><textarea name="idei" maxlength="3000" placeholder="opțional"></textarea>'+
  '<div class="afb-g"><div><label>Numele (opțional)</label><input name="nume" maxlength="80" autocomplete="name"></div><div><label>E-mail (ca să-ți răspundem)</label><input name="email" type="email" maxlength="120" autocomplete="email"></div></div><input class="afb-hp" name="web" tabindex="-1" autocomplete="off" aria-hidden="true">'+
  '<button class="afb-send" type="button">Trimite</button><div class="afb-m" aria-live="polite"></div></div>';
  document.body.appendChild(ov);var d=ov.firstChild,s=0,m=d.querySelector('.afb-m');
  function close(){ov.remove();document.removeEventListener('keydown',kd)}function kd(e){if(e.key==='Escape')close()}document.addEventListener('keydown',kd);
  ov.addEventListener('click',function(e){if(e.target===ov)close()});d.querySelector('.afb-x').onclick=close;
  d.querySelectorAll('.afb-s button').forEach(function(b){b.onclick=function(){s=+b.dataset.s;d.querySelectorAll('.afb-s button').forEach(function(x){x.classList.toggle('on',+x.dataset.s<=s)});d.querySelector('.afb-sl').textContent=TXT[s];m.textContent=''}});
  var q=function(n){return d.querySelector('[name='+n+']').value};
  d.querySelector('.afb-send').onclick=function(){if(!s){m.className='afb-m afb-err';m.textContent='Alege întâi câte stele dai.';return}
   var b=this;b.disabled=true;m.className='afb-m';m.textContent='Trimit…';
   fetch('/api/feedback',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({stele:s,pro:q('pro'),contra:q('contra'),idei:q('idei'),nume:q('nume'),email:q('email'),web:q('web'),sursa:o.sursa||'site',versiune:o.versiune||'',code:o.code||''})}).then(function(r){return r.json().then(function(x){return{s:r.status,d:x}})}).then(function(x){
    if(x.d.ok){d.innerHTML='<button class="afb-x" type="button" aria-label="Închide">×</button><h2>Mulțumim!</h2><p style="font-size:15px">Am primit părerea ta'+(q('email')?' și îți răspundem pe e-mail':'')+'.</p><button class="afb-send" type="button">Închide</button>';d.querySelectorAll('button').forEach(function(z){z.onclick=close});return}
    b.disabled=false;m.className='afb-m afb-err';m.textContent=x.d.error==='prea_multe'?'Ai trimis deja mai multe azi. Mulțumim!':'Nu am putut trimite. Scrie-ne la contact@adevio.ro.'}).catch(function(){b.disabled=false;m.className='afb-m afb-err';m.textContent='Fără conexiune. Mai încearcă.'})};
  setTimeout(function(){var f=d.querySelector('.afb-s button');if(f)f.focus()},50)}
 window.adevioFeedback=open;
 try{if(/[?&]feedback=1/.test(location.search))setTimeout(function(){open({sursa:'site'})},400)}catch(e){}
 var sc=document.currentScript;if(sc&&sc.dataset.buton==='1'){var b=document.createElement('button');b.className='afb-b';b.type='button';b.innerHTML='<span>★</span> Părerea ta';b.onclick=function(){open({sursa:'site'})};var foot=document.querySelector('body>footer');document.body.insertBefore(b,foot)}
})();
