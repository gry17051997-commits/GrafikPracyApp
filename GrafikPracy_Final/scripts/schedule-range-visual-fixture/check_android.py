"""Synthetic debug fixture only; APK package must never be production app."""
import datetime as dt, hashlib, io, json, pathlib, re, subprocess, sys, time, xml.etree.ElementTree as ET
from PIL import Image,ImageStat
APP='com.example.gprangefixture';OUT=pathlib.Path('range-native-evidence');OUT.mkdir(exist_ok=True)
CASES=[('2027-01-04',7),('2027-01-04',14),('2027-02-01',28),('2028-02-01',29),('2027-04-01',30),('2027-05-01',31)]
def adb_result(*a,timeout=20):return subprocess.run(['adb',*a],capture_output=True,check=False,timeout=timeout)
def adb(*a,timeout=60,check=True):
 r=adb_result(*a,timeout=timeout)
 if check and r.returncode:raise RuntimeError(f'adb {a!r} rc={r.returncode}; stderr={r.stderr.decode(errors="replace")[-1200:]}; stdout={r.stdout.decode(errors="replace")[-1200:]}')
 return r.stdout
def shell(*a,**k):return adb('shell',*a,**k).decode(errors='replace')
XML='/data/local/tmp/range-fixture-window.xml'
def foreground():
 output=shell('dumpsys','activity','activities',timeout=15,check=False)
 return next((line.strip() for line in output.splitlines() if ('mResumedActivity:' in line or 'topResumedActivity=' in line) and APP in line),'')
def ui():
 # uiautomator can report exit 0 even if transition prevents writing its file.
 # Remove stale output first, require parseable XML with fixture package nodes,
 # and bounded retries. A crashed/wrong foreground app is never a success.
 deadline=time.monotonic()+35;last='no attempt'
 while time.monotonic()<deadline:
  if not foreground():
   last='fixture not foreground';time.sleep(.6);continue
  try:
   shell('rm','-f',XML,timeout=5)
   dump=adb_result('shell','uiautomator','dump',XML,timeout=12)
   read=adb_result('shell','cat',XML,timeout=5)
   last=f'dump rc={dump.returncode} stdout={dump.stdout[-300:]!r} stderr={dump.stderr[-300:]!r}; cat rc={read.returncode} stderr={read.stderr[-300:]!r}'
   if dump.returncode==0 and read.returncode==0:
    root=ET.fromstring(read.stdout)
    if root.tag=='hierarchy' and any(n.attrib.get('package')==APP for n in root.iter('node')) and foreground():return root
    last+='; no fixture hierarchy'
  except (ET.ParseError,subprocess.TimeoutExpired,RuntimeError) as error:last=f'{last}; {error!s}'
  print('UI dump retry:',last,flush=True);time.sleep(.6)
 raise AssertionError('fixture UI unavailable after bounded retries: '+last)
def launch_fixture():
 shell('am','force-stop',APP)
 launched=shell('am','start','-W','-n',APP+'/.MainActivity',timeout=35)
 print('Fixture activity launch:',launched,flush=True)
 if 'Error:' in launched or 'Exception' in launched:raise AssertionError(launched)
 deadline=time.monotonic()+30
 while time.monotonic()<deadline:
  if foreground():return
  time.sleep(.5)
 raise AssertionError('fixture never became foreground')
def failure_evidence():
 for name,args in [('foreground.txt',('shell','dumpsys','activity','activities')),('window.txt',('shell','dumpsys','window','windows')),('fixture-logcat.txt',('logcat','-d','-t','300','AndroidRuntime:E','ReactNativeJS:E','ReactNative:E','*:S')),('last-ui.xml',('shell','cat',XML)),('last-screen.png',('exec-out','screencap','-p'))]:
  try:
   r=adb_result(*args,timeout=12);(OUT/name).write_bytes(r.stdout if name.endswith('.png') else r.stdout+b'\n'+r.stderr)
  except Exception as e:print('evidence failure',name,str(e),flush=True)
def label(root,value):return [n for n in root.iter('node') if value in n.attrib.get('text','') or value in n.attrib.get('content-desc','')]
def tap(n):
 b=list(map(int,re.findall(r'\d+',n.attrib['bounds'])));assert len(b)==4; shell('input','tap',str((b[0]+b[2])//2),str((b[1]+b[3])//2))
def wait_label(value,limit=35):
 deadline=time.time()+limit
 while time.time()<deadline:
  root=ui();matches=label(root,value)
  if matches:return root,matches[0]
  time.sleep(0.5)
 raise AssertionError('missing fixture UI '+value)
def list_files():return set(shell('run-as',APP,'ls','files/visual-evidence',check=False).splitlines())
def swipe(height,width):shell('input','swipe',str(width*5//8),str(height*8//10),str(width*5//8),str(height*3//10),'320')
def scroll_to_page_header(height,width):
 # Android UIAutomator returns only visible nodes, unlike the web DOM.
 # The controls can fill an entire 320dp viewport before any schedule page.
 deadline=time.monotonic()+70
 for _ in range(12):
  if time.monotonic()>=deadline:break
  root=ui()
  if label(root,'Nie można potwierdzić pełnego zakresu') or label(root,'Nie można potwierdzić grafiku wybranego zakresu'):
   raise AssertionError('actual fixture schedule reports unavailable')
  visible=label(root,'GRAFIK PRACY · Cały grafik')
  if visible:return root,visible[0]
  if label(root,'Ładowanie zakresu'):
   time.sleep(.5);continue
  swipe(height,width)
 raise AssertionError('actual schedule page header not visible after bounded scroll')
remaining=sys.argv[1:]==['--remaining-after-case4']
if sys.argv[1:] and not remaining:raise AssertionError('unknown fixture mode')
# Explicit earlier evidence chain, exact same verified APK. Never count unretrieved CASE5.
if remaining:
 (OUT/'prior-verified-coverage.json').write_text(json.dumps({'sourceBase':'789fb8607a8b79b879a5f16be659a22329150aaf','apkSha256':'d846c22a117d610e670c0601172425432c3f9a08132e9cea9d73be009a85efc4','apkArtifactId':18321674425,'priorArtifactId':18323801655,'priorArtifactSha256':'acd7ca0ad607aec448d4713eacf862f184a7b6098da7bf8dd2e129ca70c7e224','priorVerifiedCases':[{'widthDp':320,'case':i,'dates':d,'pages':n} for i,d,n in [(0,7,3),(1,14,6),(2,28,12),(3,29,12),(4,30,13)]]},indent=2))
results=[]
try:
 for width,pxw,pxh,density in [(320,960,1920,480),(360,1080,2160,480)]:
  shell('wm','size',f'{pxw}x{pxh}');shell('wm','density',str(density));launch_fixture();wait_label('CASE 0')
  for i,(start,count) in enumerate(CASES):
   if remaining and width==320 and i<5:continue
   _,button=wait_label('CASE '+str(i));tap(button);root,_=wait_label('FIXTURE case'+str(i));fixture_info=[n.attrib.get('text','') for n in label(root,'FIXTURE case'+str(i))][0]
   scroll_to_page_header(pxh,pxw);(OUT/f'{width}-case{i}-first-page-visible.png').write_bytes(adb('exec-out','screencap','-p'))
   before=list_files();old=set(before);found=None
   for _ in range(45):
    root=ui();poss=[n for n in root.iter('node') if re.search(r'Zapisz (?:JPG zakresu|\d+ ponumerowanych plików JPG)',n.attrib.get('text','')+' '+n.attrib.get('content-desc',''))]
    if poss:
     if poss[0].attrib.get('enabled')!='false':found=poss[0];break
     time.sleep(.5)
    else:swipe(pxh,pxw)
   assert found is not None,('no save action',width,i)
   # Tap the accessible label, then await actual result. A refused capture is a visible failed gate, not a pass.
   action_text=found.attrib.get('text','')+' '+found.attrib.get('content-desc','')
   page_match=re.search(r'Zapisz (\d+) ponumerowanych plików JPG',action_text)
   expected_pages=int(page_match[1]) if page_match else 1
   assert 1<=expected_pages<=31,action_text
   max_wait=min(180,max(60,30+10*expected_pages))
   print(f'Capture case {i} width {width}: {expected_pages} pages, wait at most {max_wait}s',flush=True)
   tap(found);deadline=time.monotonic()+max_wait;notice=None
   while time.monotonic()<deadline:
    root=ui();matches=label(root,'Zapisano ')
    if matches:
     notice=matches[0].attrib.get('text','');break
    if label(root,'Nie potwierdzono zapisu kompletnego JPG'):break
    # The result appears immediately below the save action; reveal it if needed.
    if not label(root,'Zapisywanie…'):swipe(pxh,pxw)
    time.sleep(.6)
   assert notice and 'Nie ukończono' not in notice,('capture unavailable/partial',width,i,notice)
   m=re.search(r'Zapisano (\d+) z (\d+) plików JPG',notice);assert m and int(m[1])==int(m[2])==expected_pages,notice
   new=sorted(x for x in list_files()-old if x.startswith('case'+str(i)+'_Grafik_') and x.endswith('.jpg'));assert len(new)==int(m[1]),(notice,new)
   if len(new)>1:
    assert [re.search(r'_(\d{2})-z-(\d{2})\.jpg$',name).groups() for name in new]==[(f'{n:02d}',f'{len(new):02d}') for n in range(1,len(new)+1)],new
   expected=[(dt.date.fromisoformat(start)+dt.timedelta(days=d)).isoformat() for d in range(count)];dates=set();pages=[]
   for name in new:
    b=adb('exec-out','run-as',APP,'cat','files/visual-evidence/'+name);img=Image.open(io.BytesIO(b));assert img.format=='JPEG' and img.width==1440 and 0<img.height<=3600
    assert ImageStat.Stat(img.convert('L')).stddev[0]>10
    file=OUT/f'{width}-{name}';file.write_bytes(b)
    text=subprocess.run(['tesseract',str(file),'stdout','--psm','6'],capture_output=True,check=True).stdout.decode(errors='replace')
    dates.update(re.findall(r'\d{4}-\d{2}-\d{2}',text));pages.append({'name':name,'width':img.width,'height':img.height,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()})
   assert set(expected)<=dates,('OCR missing visible calendar dates',width,i,sorted(set(expected)-dates))
   results.append({'fixture':fixture_info,'widthDp':width,'case':i,'dates':count,'pages':pages,'displayPixels':[pxw,pxh],'densityDpi':density,'completeDatesViaOCR':True});(OUT/'manifest.json').write_text(json.dumps(results,indent=2));(OUT/f'{width}-case{i}-last-screen.png').write_bytes(adb('exec-out','screencap','-p'))
except Exception:
 failure_evidence();raise
finally:
 shell('wm','size','reset',check=False);shell('wm','density','reset',check=False)
expected_cases=[(320,5)]+[(360,i) for i in range(6)] if remaining else [(w,i) for w in [320,360] for i in range(6)]
assert [(x['widthDp'],x['case']) for x in results]==expected_cases
print(json.dumps({'cases':len(results),'pages':sum(len(x['pages']) for x in results),'remainingOnly':remaining}))
