"""Public pages in Playwright. Run python tests/layout.py webkit, firefox or chromium.
Set BROWSER_BIN to test a specific build, SHOTS for diagnostic captures.
"""
import os, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

public = Path(__file__).resolve().parents[1] / 'public'
engine = sys.argv[1]
origin = 'https://adevio.ro'
shots = os.getenv('SHOTS')
errors = []
pages = [f.relative_to(public).as_posix() for f in public.glob('*.html')
         if f.name not in ('admin.html', 'pagina-noua.html')]
pages += ['ghid/cum-faci-un-deviz.html', 'ghid/cum-calculezi-pretul-unei-lucrari.html','proba.html?recuperare=1']

def serve(route):
    url = route.request.url
    path = (public / urlsplit(url).path.lstrip('/')).resolve()
    if not url.startswith(origin + '/') or not path.is_relative_to(public):
        return route.abort()
    if path.is_file():
        return route.fulfill(path=path)
    return route.abort()

def shot(p,name):
    if shots:
        p.screenshot(path=f'{shots}/{name}.jpg',quality=84,timeout=6000)

check = """() => {
 const errors=[], box=e=>e.getBoundingClientRect();
 const delta=document.documentElement.scrollWidth-innerWidth;
 if(delta>1)errors.push('overflow '+delta);
 const h=document.querySelector('header.adv-top');
 if(!h || getComputedStyle(h.querySelector('.logo')).fontSize==='0px')errors.push('logo');
 if(h){
  const buttons=[...h.querySelectorAll('a')].filter(a=>a.offsetWidth);
  buttons.forEach((a,i)=>{
   const r=box(a);
   if(r.left<0||r.right>innerWidth+1||r.bottom>box(h).bottom+1||i&&box(buttons[i-1]).right>r.left+1)errors.push('header '+a.innerText);
  })
 }
 for(const e of document.querySelectorAll('.scr .tabs,.vs .tabs,.wl select,.plan,.plan .pbtn,.afb-b')){
  if(e.offsetWidth&&e.scrollWidth-e.clientWidth>2)errors.push(e.className+' clipped');
  if(e.matches('.afb-b')&&getComputedStyle(e).position==='fixed')errors.push('feedback');
 }
 const plans=[...document.querySelectorAll('.plan')];
 for(let i=1;i<plans.length;i++){
  const a=plans[i-1],b=plans[i];
  if(Math.abs(box(a).top-box(b).top)<2)for(const sel of ['.pr','.pbtn']){
   if(Math.abs(box(a.querySelector(sel)).top-box(b.querySelector(sel)).top)>2)errors.push('alignment '+sel)
  }
 }
 return [...new Set(errors)]
}"""
with sync_playwright() as pw:
    browser = getattr(pw,engine).launch(executable_path=os.getenv('BROWSER_BIN') or None)
    print(engine,browser.version)
    count=0
    profiles=[('desktop',{},[320,360,375,390,480,620,621,768,901,981,1024,1101,1280,1440,1920])]
    if engine=='webkit':
        profiles += [('iPhone 13',pw.devices['iPhone 13'],[390,844]),
                     ('iPad Pro 11',pw.devices['iPad Pro 11'],[834,1194])]
    if engine=='chromium':
        profiles += [('Pixel 5',pw.devices['Pixel 5'],[393,851])]
    for profile,device,widths in profiles:
        opts={k:v for k,v in device.items() if k not in ('default_browser_type','screen')}
        p=browser.new_page(**opts,reduced_motion='reduce',service_workers='block')
        p.route('**/*',serve)
        p.set_default_timeout(6000)
        p.on('pageerror',lambda e: errors.append((profile,path,str(e)[:100])))
        for path in pages:
            try:
                p.goto(origin+'/'+path,wait_until='domcontentloaded')
                p.evaluate("async()=>{document.body.offsetHeight;await document.fonts.ready}")
                for width in widths:
                    height=(widths[1] if width==widths[0] else widths[0]) if device else 820
                    p.set_viewport_size(dict(width=width,height=height))
                    result=p.evaluate(check)
                    count+=1
                    if result:errors.append((profile,path,width,result))
                    if profile=='desktop' and width==375 and path in ['proba.html?recuperare=1','retragere.html','factura-xml-pdf.html','intrebari.html','index.html']:
                        shot(p,path.split('.')[0])
                    if path=='index.html' and profile=='desktop' and width in [981,1101,1440]:
                        p.locator('.plans').evaluate("e=>scrollTo(0,e.getBoundingClientRect().top+scrollY-105)")
                        shot(p,'plans'+str(width))
                        p.evaluate('scrollTo(0,0)')
                if path=='index.html':
                    p.locator('.plan summary').first.click()
                    if p.evaluate(check):errors.append((profile,path,'expanded',p.evaluate(check)))
                    p.locator('.afb-b').click()
                    p.locator('.afb-o').wait_for()
                if path=='factura-xml-pdf.html':
                    p.locator('#exemplu').click()
                    p.locator('#pdf').wait_for()
                    if p.evaluate(check):errors.append((profile,path,'example',p.evaluate(check)))
            except Exception as e: errors.append((profile,path,str(e)[:125]))
        print(profile,count,len(errors),flush=True)
        p.close()
    browser.close()
    for e in errors[:40]: print(e)
    sys.exit(bool(errors))
