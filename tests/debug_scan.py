import subprocess, time, os, sys
from playwright.sync_api import sync_playwright
ROOT=os.path.dirname(os.path.abspath(__file__))
srv=subprocess.Popen([sys.executable,'-m','http.server','8766','--directory',os.path.join(ROOT,'..','app')],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(1)
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',f'--use-file-for-fake-video-capture={ROOT}/camera.y4m'])
    pg=b.new_context(viewport={'width':390,'height':844},permissions=['camera']).new_page()
    pg.on('console',lambda m: print('CONSOLE',m.type,m.text[:300]))
    pg.on('pageerror',lambda e: print('PAGEERR',e))
    pg.on('requestfailed',lambda r: print('REQFAIL',r.url[:120], r.failure) if 'localhost' in r.url else None)
    pg.route('**/*',lambda r: r.abort() if not r.request.url.startswith('http://localhost') else r.continue_())
    pg.goto('http://localhost:8766/#/scan')
    for i in range(40):
        time.sleep(3)
        st=pg.evaluate("(()=>{const s=document.querySelector('#st');return s?(s.hidden?'(caché)':s.textContent):'none'})()")
        vw=pg.evaluate("document.querySelector('#cam video')?.videoWidth")
        print(i*3,'s status=',st,'videoW=',vw)
        if st=='(caché)' and vw: break
    pg.click('#shoot')
    for i in range(30):
        time.sleep(3)
        st=pg.evaluate("(()=>{const s=document.querySelector('#st');return s?(s.hidden?'(caché)':s.textContent):'none'})()")
        n=pg.locator('#session .panel').count()
        print('après clic',i*3,'s status=',st,'panels=',n)
        if n: print(pg.locator('#session').inner_text()[:400]); break
    b.close()
finally: srv.terminate()
