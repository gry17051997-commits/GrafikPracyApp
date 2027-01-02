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
 import importlib.util,xml.etree.ElementTree as ET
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
 def label(n):return ' '.join((n.get('text','')+' '+n.get('content-desc','')).split())
 def normal(s):return ' '.join(s.split()).replace('–','-').replace('—','-').replace(' - ','-')
 def bounds(n):return [int(x) for x in re.findall(r'\d+',n.get('bounds',''))]
 def nodes(t):return list(t.iter('node'))
 def resource(n):return n.get('resource-id','')
 def text_tree(n):return normal(' '.join(label(x) for x in n.iter('node') if label(x)))
 def visible(n,viewport=(0,0,10000,720)):
  b=bounds(n)
  return len(b)==4 and b[2]-b[0]>=12 and b[3]-b[1]>=12 and viewport[1]<=b[1]<b[3]<=viewport[3]
 def viewport(tree,width):
  bs=[bounds(n) for n in nodes(tree) if n.get('scrollable')=='true' and len(bounds(n))==4 and bounds(n)[2]-bounds(n)[0]>width*.75 and bounds(n)[3]-bounds(n)[1]>180]
  return max(bs,key=lambda b:(b[2]-b[0])*(b[3]-b[1])) if bs else (0,0,width,720)
 counter=0
 def observe(tag):
  nonlocal counter
  counter+=1;tree=e3.dump();name=f'{counter:04d}-{tag}'
  (E/(name+'.xml')).write_bytes(ET.tostring(tree,encoding='utf-8'))
  (E/(name+'.png')).write_bytes(e3.adb('exec-out','screencap','-p',binary=True))
  relevant=[(resource(n),label(n),bounds(n)) for n in nodes(tree) if resource(n).startswith('range-table') or 'KAMAG' in label(n) or 'FIXTURE' in label(n) or 'Nie można' in label(n)]
  report('SCAN',name,json.dumps(relevant[:45],ensure_ascii=False))
  return tree
 def swipe(tree,width,direction=1):
  v=viewport(tree,width);x=(v[0]+v[2])//2
  a,b=(int(v[1]+.64*(v[3]-v[1])),int(v[1]+.34*(v[3]-v[1])))
  if direction<0:a,b=b,a
  e3.adb('shell','input','swipe',str(x),str(a),str(x),str(b),'550');time.sleep(.35)
 def seek(pred,width,tag,limit=14):
  for direction in (1,-1):
   prev=None;unchanged=0
   for _ in range(limit):
    tree=observe(tag)
    match=pred(tree)
    if match is not None:return match,tree
    key=tuple((resource(n),label(n),n.get('bounds')) for n in nodes(tree) if label(n) or resource(n))
    unchanged=unchanged+1 if prev==key else 0
    if unchanged>=2:break
    prev=key;swipe(tree,width,direction)
  raise AssertionError('not reached: '+tag)
 def tap_label(name,width,limit=6):
  n,_=seek(lambda t:next((n for n in nodes(t) if label(n)==name and n.get('clickable')=='true' and n.get('enabled')=='true' and visible(n)),None),width,'click-'+re.sub('[^A-Za-z0-9]','',name),limit)
  e3.tap(bounds(n));time.sleep(.6)
 def launch(width,stage):
  e3.adb('shell','wm','size',f'{width}x720');e3.adb('shell','wm','density','160')
  e3.adb('shell','am','force-stop',pkg);out=e3.adb('shell','am','start','-W','-n',e3.LAUNCHER);assert 'Status: ok' in out,out
  e3.wait('CASE week',seconds=90)
  if stage!='week':tap_label('CASE '+stage,width)
  if stage in ('week','two','month'):
   e3.wait('GRAFIK GŁÓWNY · PODGLĄD',seconds=45)
   # Wait for the real confirmed fixture roster before scrolling from its top.
   e3.wait('FIXTURE A',seconds=45)
   if stage!='week':tap_label('FIXTURE A',width,8)
   time.sleep(.8);observe(f'confirmed-{width}-{stage}')
 def verify_tile(width,date):
  slot,txt,color=TILES[date];prefix=f'range-table-kamag-{date}-{slot}-';expected=normal(txt)
  def match(tree):
   v=viewport(tree,width);tiles=[n for n in nodes(tree) if re.search(re.escape(prefix)+r'\d+$',resource(n)) and visible(n,v)]
   if len(tiles)!=1:return None
   n=tiles[0];b=bounds(n)
   actual=text_tree(n)
   # If RN exposes text as separate visible accessibility leaves rather than
   # descendants, require the exact tile rectangle and inspect only its leaves.
   inside=[x for x in nodes(tree) if x is not n and visible(x,v) and bounds(x)[0]>=b[0]-2 and bounds(x)[2]<=b[2]+2 and bounds(x)[1]>=b[1]-2 and bounds(x)[3]<=b[3]+2 and label(x)]
   if expected not in actual:actual=normal(' '.join(label(x) for x in inside))
   if expected not in actual or 'KAMAG' not in actual:return None
   slotnode=next((x for x in nodes(tree) if resource(x).endswith('range-table-slot-'+date+'-'+slot) and visible(x,v)),None)
   if slotnode is None:return None
   sb=bounds(slotnode)
   assert sb[0]-2<=b[0] and b[2]<=sb[2]+2 and sb[1]-2<=b[1] and b[3]<=sb[3]+2 and b[2]-b[0]>=(sb[2]-sb[0])*.8,(b,sb)
   assert len([x for x in nodes(tree) if re.search('range-table-kamag-'+date+r'-[12]-\d+$',resource(x))])==1
   assert not any('range-table-kamag-outside-'+date in resource(x) for x in nodes(tree))
   report('ACTUAL VISIBLE TILE',date,slot,resource(n),actual,b,sb)
   return n
  return seek(match,width,f'tile-{width}-{date}',18)
 def capture_jpg(width):
  n,_=seek(lambda t:next((n for n in nodes(t) if re.fullmatch(r'Zapisz (?:JPG zakresu|\d+ ponumerowanych plików JPG)',label(n)) and n.get('enabled')=='true' and n.get('clickable')=='true' and visible(n)),None),width,f'jpg-button-{width}',28)
  folder='/data/data/'+pkg+'/files/visual-evidence';before=set(e3.adb('shell','ls',folder,check=False).splitlines())
  e3.tap(bounds(n));e3.wait('Zapisano ',seconds=65)
  files=sorted(set(e3.adb('shell','ls',folder).splitlines())-before);assert files and all(f.endswith('.jpg') for f in files),files
  pixelcounts=[0,0]
  for f in files:
   data=e3.adb('exec-out','cat',folder+'/'+f,binary=True);image=Image.open(io.BytesIO(data));assert image.format=='JPEG' and image.width==1440 and 0<image.height<=3600
   (E/f'android-{width}-{f}').write_bytes(data);report('ANDROID actual guarded captureRef JPEG',width,image.size,len(data),hashlib.sha256(data).hexdigest())
   for i,target in enumerate(((30,58,138),(91,33,182))):pixelcounts[i]+=sum(all(abs(v-t)<=10 for v,t in zip(p,target)) for p in image.convert('RGB').getdata())
  assert min(pixelcounts)>=100,pixelcounts;report('ANDROID actual JPG plan/fact pixels',pixelcounts)
 def calendar(width):
  launch(width,'calendar')
  n,t=seek(lambda t:next((n for n in nodes(t) if label(n).startswith('2027-01-05') and 'Grafik główny: aktywne 1' in label(n) and 'KAMAG: aktywne 1' in label(n) and visible(n)),None),width,f'calendar-{width}',5)
  im=Image.open(io.BytesIO(e3.adb('exec-out','screencap','-p',binary=True))).convert('RGB');pixels=list(im.crop(bounds(n)).getdata())
  assert sum(p==(131,184,255) for p in pixels)>=5 and sum(p==(255,173,77) for p in pixels)>=5
  seek(lambda t:next((n for n in nodes(t) if label(n).startswith('2027-01-07') and 'KAMAG: aktywne 0, anulowane 1' in label(n) and visible(n)),None),width,f'calendar-cancelled-{width}',5)
  report('ANDROID',width,'dual calendar marker pixels and cancelled label PASS')
 def route(width):
  launch(width,'route');e3.wait('SZCZEGÓŁY PRZEJAZDU',seconds=45)
  n,t=seek(lambda t:next((n for n in nodes(t) if n.get('class')=='android.webkit.WebView' and len(bounds(n))==4 and bounds(n)[3]-bounds(n)[1]>=180),None),width,f'route-{width}',15)
  im=Image.open(io.BytesIO(e3.adb('exec-out','screencap','-p',binary=True))).convert('RGB')
  pixels=list(im.crop(bounds(n)).getdata())
  count=sum(1 for r,g,b in pixels if abs(r-109)<=12 and abs(g-40)<=12 and abs(b-217)<=12)
  assert count>=8,'violet route pixels missing';report('ANDROID',width,'actual WebView route violet pixels PASS',count)
 failures=[]
 def attempt(tag,fn):
  try:fn();report('SECTION PASS',tag)
  except Exception as exc:
   failures.append((tag,repr(exc)));report('SECTION FAIL',tag,repr(exc))
   e3.capture_launch_failure('failure-'+tag)
  finally:
   e3.adb('shell','am','force-stop',pkg,check=False);isolated()
 # Prioritize actual weekly N before any longer range or save oracle.
 for width in [360,320]:
  def weekly():
   launch(width,'week');verify_tile(width,'2027-01-08');verify_tile(width,'2027-01-04');verify_tile(width,'2027-01-10');capture_jpg(width)
  attempt(f'weekly-{width}',weekly)
  attempt(f'calendar-{width}',lambda:calendar(width))
  attempt(f'route-{width}',lambda:route(width))
 # The two longer views have actual Chromium evidence; verify one physical
 # width only in this bounded diagnostic, retaining full N and D checks.
 for mode in ['two','month']:
  def ranged():
   launch(360,mode);verify_tile(360,'2027-01-08');verify_tile(360,'2027-01-11')
  attempt(mode,ranged)
 report('ANDROID diagnostic sections terminal',json.dumps(failures,ensure_ascii=False))
 assert not failures,failures
if __name__=='__main__':android()
