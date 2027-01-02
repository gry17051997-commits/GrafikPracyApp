"""Exact-source, fixture-only actual Chromium and Android render; no production credentials/network."""
import os,sys,re,time,json,io,pathlib,subprocess,datetime,functools,http.server,threading,hashlib
from PIL import Image
ROOT=pathlib.Path(__file__).parent
E=pathlib.Path(os.environ['E3_EVIDENCE']);E.mkdir(parents=True,exist_ok=True)
TILES={'2027-01-04':('1','06:15–17:30','#1e3a8a'),'2027-01-08':('2','18:15–05:30 +1','#1e3a8a'),'2027-01-10':('2','18:00–06:00 +1','#5b21b6'),'2027-01-11':('1','06:00–18:00','#5b21b6')}
def report(*args):print('COMBINED FIXTURE',*args,flush=True)
def web():
 from playwright.sync_api import sync_playwright
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(ROOT/'dist')))
 threading.Thread(target=server.serve_forever,daemon=True).start();origin=f'http://127.0.0.1:{server.server_port}'
 try:
  with sync_playwright() as pw:
   browser=pw.chromium.launch(headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
   for width in [320,360]:
    ctx=browser.new_context(viewport={'width':width,'height':800},device_scale_factor=2,timezone_id='Europe/Warsaw')
    blocked=[]
    def route(r):
     if r.request.url.startswith(origin+'/'):r.continue_()
     else:blocked.append(r.request.url);r.abort()
    ctx.route('**/*',route)
    for mode in ['week','two','month']:
     page=ctx.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
     page.goto(origin+'/?mode='+mode)
     page.get_by_role('button',name='FIXTURE A',exact=True).wait_for(timeout=20000)
     if mode!='week':page.get_by_role('button',name='FIXTURE A',exact=True).click()
     tile=page.locator('[data-testid^="range-table-kamag-2027-01-04-1-"]')
     tile.first.wait_for(timeout=20000)
     ids=page.locator('[data-testid^="range-table-kamag-"]').evaluate_all('(xs)=>xs.map(x=>x.dataset.testid)')
     assert all('outside' not in x for x in ids),ids
     expected={k:v for k,v in TILES.items() if mode!='week' or k<='2027-01-10'}
     assert len(ids)==len(expected),(mode,ids)
     for date,(slot,txt,color) in expected.items():
      t=page.locator(f'[data-testid^="range-table-kamag-{date}-{slot}-"]')
      assert t.count()==1,(mode,date,ids);assert txt in t.inner_text(),(date,t.inner_text())
      rgb=tuple(bytes.fromhex(color[1:]));assert t.evaluate('(e)=>getComputedStyle(e).backgroundColor')==f'rgb({rgb[0]}, {rgb[1]}, {rgb[2]})'
      a=t.bounding_box();b=page.locator(f'[data-testid="range-table-slot-{date}-{slot}"]').bounding_box()
      assert a and b and a['x']>=b['x']-2 and a['x']+a['width']<=b['x']+b['width']+2,(a,b)
     assert not page.locator('[data-testid^="range-table-layer-"]').filter(has_text='KAMAG').count()
     assert not page.get_by_text('FIXTURE B',exact=True).count()>1
     page.locator('[data-testid="range-table-date-2027-01-08"]').screenshot(path=str(E/f'web-{width}-{mode}-N.png'))
     report('WEB selected',width,mode,len(ids),'full D/N effective tiles PASS')
     if mode=='two':
      page.get_by_role('button',name='Wszyscy',exact=True).click()
      page.locator('[data-testid^="range-table-layer-"]').filter(has_text='KAMAG').first.wait_for()
      assert not page.locator('[data-testid^="range-table-kamag-"]').count()
      page.get_by_role('button',name='FIXTURE B',exact=True).click();assert not page.locator('[data-testid^="range-table-kamag-"]').count()
      assert not page.locator('[data-testid^="range-table-layer-"]').filter(has_text='KAMAG').count()
      page.get_by_role('button',name='DENY',exact=True).click();page.get_by_role('button',name='Odśwież zakres',exact=True).click()
      page.get_by_text(re.compile('Nie można potwierdzić|Niepotwierdzone')).first.wait_for(timeout=20000)
      assert not page.locator('[data-testid^="range-table-kamag-"]').count()
      report('WEB all-person legacy strips, other person and denied no tile PASS')
     assert not errors,errors;page.close()
    page=ctx.new_page();page.goto(origin+'/?mode=employee')
    page.locator('[data-testid="range-table-date-2027-01-04"]').wait_for(timeout=20000)
    assert not page.locator('[data-testid^="range-table-kamag-"]').count()
    assert not page.locator('[data-testid^="range-table-layer-"]').filter(has_text='KAMAG').count()
    assert not page.get_by_role('button',name='FIXTURE A',exact=True).count()
    report('WEB employee scoped range no KAMAG or admin selection PASS');page.close()
    page=ctx.new_page();page.goto(origin+'/?mode=calendar')
    day=page.get_by_role('button',name=re.compile('^2027-01-05'))
    day.wait_for(timeout=10000)
    for kind,color in [('main','rgb(131, 184, 255)'),('kamag','rgb(255, 173, 77)')]:
     dot=day.locator('[data-testid="calendar-mark-'+kind+'"]')
     assert dot.count()==1 and dot.evaluate('(e)=>getComputedStyle(e).backgroundColor')==color
    a=day.locator('[data-testid="calendar-mark-main"]').bounding_box();b=day.locator('[data-testid="calendar-mark-kamag"]').bounding_box();assert a and b and a['x']+a['width']<=b['x']
    cancelled=page.get_by_role('button',name=re.compile('^2027-01-07')).locator('[data-testid="calendar-mark-kamag"]')
    assert cancelled.evaluate('(e)=>getComputedStyle(e).backgroundColor')=='rgba(0, 0, 0, 0)'
    page.screenshot(path=str(E/f'web-{width}-calendar.png'));report('WEB MOJE',width,'dual markers/cancelled PASS');page.close()
    page=ctx.new_page();page.goto(origin+'/?mode=route');page.get_by_text('📍 SZCZEGÓŁY PRZEJAZDU').wait_for(timeout=20000)
    iframe=page.frame_locator('iframe[title="Mapa wybranego przejazdu"]')
    paths=iframe.locator('svg polyline');paths.first.wait_for(timeout=15000)
    assert paths.count()==2
    assert paths.nth(0).get_attribute('stroke')=='#ffffff' and paths.nth(0).get_attribute('stroke-width')=='4.2'
    assert paths.nth(1).get_attribute('stroke')=='#6d28d9' and paths.nth(1).get_attribute('stroke-width')=='2.4'
    assert paths.nth(0).get_attribute('points')==paths.nth(1).get_attribute('points')
    assert len(paths.nth(1).get_attribute('points').split())==3
    assert iframe.locator('svg circle[fill="#22c55e"]').count()==1 and iframe.locator('svg circle[fill="#ef4444"]').count()==1
    assert iframe.locator('[title="Postój 1"]').count()==1 and iframe.get_by_text('© OpenStreetMap contributors').count()==1
    page.locator('iframe[title="Mapa wybranego przejazdu"]').screenshot(path=str(E/f'web-{width}-route.png'))
    assert all(x.startswith(('https://tile.openstreetmap.org/','https://tile.openstreetmap.fr/')) for x in blocked),blocked
    report('WEB route',width,'violet white casing three-point geometry stop OSM PASS; tile networking blocked',len(blocked))
    page.close();ctx.close()
   browser.close()
 finally:server.shutdown()
def android():
 import importlib.util
 spec=importlib.util.spec_from_file_location('e3',ROOT/'e3-android-smoke.py');e3=importlib.util.module_from_spec(spec);spec.loader.exec_module(e3)
 pkg='com.example.gpcombinedfixture';e3.PACKAGE=pkg;e3.LAUNCHER=pkg+'/'+pkg+'.MainActivity'
 assert e3.adb('shell','getprop','ro.kernel.qemu')=='1'
 e3.test_isolation();e3.adb('root')
 deadline=time.monotonic()+180
 while time.monotonic()<deadline:
  try:
   if e3.adb('get-state')=='device' and e3.adb('shell','id','-u')=='0' and e3.adb('shell','getprop','sys.boot_completed')=='1':break
  except RuntimeError:pass
  time.sleep(2)
 else:raise RuntimeError('emulator root/boot unavailable')
 e3.adb('shell','cmd','connectivity','airplane-mode','enable');e3.adb('shell','svc','wifi','disable')
 phone=e3.adb('shell','service','check','phone')
 if phone.endswith(': found'):e3.adb('shell','svc','data','disable')
 elif not phone.endswith(': not found'):raise RuntimeError('unknown phone service')
 def isolated():
  deadline=time.monotonic()+45
  while time.monotonic()<deadline:
   a=e3.adb('shell','settings','get','global','airplane_mode_on');w=e3.adb('shell','settings','get','global','wifi_on')
   ws=e3.adb('shell','cmd','wifi','status');r=e3.adb('shell','ip','-4','route','show','table','all');r6=e3.adb('shell','ip','-6','route','show','table','all')
   c=e3.adb('shell','dumpsys','connectivity');d=e3.adb('shell','ip','-details','link','show','dev','dummy0',check=False)
   if e3.isolated(a,w,r,r6,c,d,wifi_status=ws):return
   time.sleep(1)
  raise RuntimeError('isolation proof failed')
 isolated();assert not e3.adb('reverse','--list')
 e3.install_apk(str(ROOT/'android/app/build/outputs/apk/debug/app-debug.apk'),'-g')
 def label(n):return (n.get('text','')+' '+n.get('content-desc','')).strip()
 def bounds(n):return [int(x) for x in re.findall(r'\d+',n.get('bounds',''))]
 def nodes(t):return list(t.iter('node'))
 def resource(n):return n.get('resource-id','')
 def text_tree(n):return ' '.join(label(x) for x in n.iter('node')).strip()
 def swipe(width,direction=1):
  a,b=(560,260) if direction>0 else (260,560)
  e3.adb('shell','input','swipe',str(width//2),str(a),str(width//2),str(b),'400');time.sleep(.4)
 def seek(pred,width,attempts=25,direction=1):
  for i in range(attempts):
   tree=e3.dump()
   for n in nodes(tree):
    b=bounds(n)
    if pred(n) and len(b)==4 and b[3]-b[1]>15 and b[1]>=0 and b[3]<=720 and b[2]>b[0]:return n
   swipe(width,direction)
  raise AssertionError('target not reached after bounded swipes')
 def tap_label(name,width,attempts=10):
  n=seek(lambda n:label(n)==name and n.get('clickable')=='true' and n.get('enabled')=='true',width,attempts)
  e3.tap(bounds(n));time.sleep(.5)
 def case(name,width):
  tap_label('CASE '+name,width,4);time.sleep(1)
 for width in [320,360]:
  e3.adb('shell','wm','size',f'{width}x720');e3.adb('shell','wm','density','160')
  e3.adb('shell','am','force-stop',pkg);out=e3.adb('shell','am','start','-W','-n',e3.LAUNCHER);assert 'Status: ok' in out,out
  e3.wait('CASE week',seconds=90)
  for mode in ['week','two','month']:
   if mode!='week':case(mode,width);tap_label('FIXTURE A',width,8)
   checks=['2027-01-04','2027-01-08','2027-01-10']+(['2027-01-11'] if mode!='week' else [])
   seen={}
   for date in checks:
    slot,txt,color=TILES[date];prefix=f'range-table-kamag-{date}-{slot}-'
    n=seek(lambda n:prefix in resource(n) and txt in text_tree(n),width)
    rid=resource(n);seen[date]=rid
    t=e3.capture(f'android-{width}-{mode}-{date}')
    matches=[x for x in nodes(t) if 'range-table-kamag-'+date+'-' in resource(x)]
    assert len(matches)==1,(date,[resource(x) for x in matches])
   report('ANDROID',width,mode,'actual full D/N tiles',seen)
   if mode=='week':
    n=seek(lambda n:re.fullmatch(r'Zapisz (?:JPG zakresu|\d+ ponumerowanych plików JPG)',label(n)) and n.get('enabled')=='true' and n.get('clickable')=='true',width,25)
    folder='/data/data/'+pkg+'/files/visual-evidence'
    before=set(e3.adb('shell','ls',folder,check=False).splitlines())
    e3.tap(bounds(n));e3.wait('Zapisano ',seconds=65)
    files=sorted(set(e3.adb('shell','ls',folder).splitlines())-before)
    assert files and all(f.endswith('.jpg') for f in files),files
    pixelcounts=[0,0]
    for f in files:
     data=e3.adb('exec-out','cat',folder+'/'+f,binary=True);image=Image.open(io.BytesIO(data));assert image.format=='JPEG' and image.width==1440 and 0<image.height<=3600
     (E/f'android-{width}-{f}').write_bytes(data);report('ANDROID actual guarded captureRef JPEG',width,image.size,len(data),hashlib.sha256(data).hexdigest())
     for index,target in enumerate(((30,58,138),(91,33,182))):
      pixelcounts[index]+=sum(all(abs(v-t)<=10 for v,t in zip(p,target)) for p in image.convert('RGB').getdata())
    assert min(pixelcounts)>=100,pixelcounts
    report('ANDROID actual JPG plan/fact color pixels',pixelcounts)
   # Fixture controls remain outside range ScrollView; next stage remounts at top.
  case('calendar',width)
  node=seek(lambda n:label(n).startswith('2027-01-05') and 'Grafik główny: aktywne 1' in label(n) and 'KAMAG: aktywne 1' in label(n),width,4)
  image=e3.adb('exec-out','screencap','-p',binary=True);im=Image.open(io.BytesIO(image)).convert('RGB');box=bounds(node)
  colors=im.crop(box).getdata();assert sum(p==(131,184,255) for p in colors)>=5;assert sum(p==(255,173,77) for p in colors)>=5
  seek(lambda n:label(n).startswith('2027-01-07') and 'KAMAG: aktywne 0, anulowane 1' in label(n),width,4)
  e3.capture(f'android-{width}-calendar');report('ANDROID',width,'actual dual calendar marker pixels and cancelled label PASS')
  case('route',width);e3.wait('SZCZEGÓŁY PRZEJAZDU',seconds=45)
  n=seek(lambda n:n.get('class')=='android.webkit.WebView' and len(bounds(n))==4 and bounds(n)[3]-bounds(n)[1]>=180,width,15)
  e3.capture(f'android-{width}-route')
  data=e3.adb('exec-out','screencap','-p',binary=True);im=Image.open(io.BytesIO(data)).convert('RGB')
  x1,y1,x2,y2=bounds(n);pixels=list(im.crop((x1,y1,x2,y2)).getdata())
  assert sum(1 for r,g,b in pixels if abs(r-109)<=12 and abs(g-40)<=12 and abs(b-217)<=12)>=8,'violet route pixels missing'
  report('ANDROID',width,'actual WebView route violet pixels PASS; OSM network offline')
  tap_label('ZAMKNIJ PRZEJAZD',width,12)
  isolated()
 e3.adb('shell','am','force-stop',pkg)
 report('ANDROID all 320/360 fixture checks PASS; no SAF/system share/physical device')
if __name__=='__main__':
 if sys.argv[1]=='web':web()
 else:android()
