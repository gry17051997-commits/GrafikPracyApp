"""Synthetic debug fixture only; APK package must never be production app."""
import datetime as dt, hashlib, io, json, pathlib, re, subprocess, sys, time, xml.etree.ElementTree as ET
from PIL import Image,ImageStat
APP='com.example.gpweeklyfixture';OUT=pathlib.Path('weekly-native-evidence');OUT.mkdir(exist_ok=True)
def adb_result(*a,timeout=20):return subprocess.run(['adb',*a],capture_output=True,check=False,timeout=timeout)
def adb(*a,timeout=60,check=True):
 r=adb_result(*a,timeout=timeout)
 if check and r.returncode:raise RuntimeError(f'adb {a!r} rc={r.returncode}; stderr={r.stderr.decode(errors="replace")[-1200:]}; stdout={r.stdout.decode(errors="replace")[-1200:]}')
 return r.stdout
def shell(*a,**k):return adb('shell',*a,**k).decode(errors='replace')
XML='/data/local/tmp/weekly-fixture-window.xml'
launcher_anr_closed=False
def foreground():
 output=shell('dumpsys','activity','activities',timeout=15,check=False)
 return next((line.strip() for line in output.splitlines() if ('mResumedActivity:' in line or 'topResumedActivity=' in line) and APP in line),'')
def ui():
 global launcher_anr_closed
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
    nodes=list(root.iter('node'))
    redbox=[n for n in nodes if n.attrib.get('resource-id','').endswith(':id/catalyst_redbox_title')]
    if redbox:raise AssertionError('fixture React redbox: '+redbox[0].attrib.get('text',''))
    # Only the unrelated stock launcher ANR actually observed in failed evidence.
    # Never dismiss an ANR from the fixture, System UI or an unknown process.
    title=[n for n in nodes if n.attrib.get('package')=='android' and n.attrib.get('resource-id')=='android:id/alertTitle' and n.attrib.get('text')=="Pixel Launcher isn't responding"]
    close=[n for n in nodes if n.attrib.get('package')=='android' and n.attrib.get('resource-id')=='android:id/aerr_close' and n.attrib.get('text')=='Close app' and n.attrib.get('enabled')=='true']
    if root.tag=='hierarchy' and len(title)==len(close)==1 and not launcher_anr_closed and foreground():
     (OUT/'launcher-anr.xml').write_bytes(read.stdout)
     (OUT/'launcher-anr.png').write_bytes(adb('exec-out','screencap','-p'))
     launcher_anr_closed=True
     tap(close[0]);time.sleep(1)
     if not foreground():shell('am','start','-W','-n',APP+'/.MainActivity',timeout=15)
     continue
    if root.tag=='hierarchy' and any(n.attrib.get('package')==APP for n in nodes) and foreground():return root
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

def ocr(path,mode='6',extra=()):
 return subprocess.run(['tesseract',str(path),'stdout','--psm',mode,*extra],capture_output=True,check=True).stdout.decode(errors='replace')
def capture_file(kind,width,button,action,pxw,pxh):
 before=list_files()
 deadline=time.monotonic()+80
 hit=None
 while time.monotonic()<deadline:
  root=ui()
  hits=label(root,button)
  if hits and hits[0].attrib.get('enabled')!='false':hit=hits[0];break
  if kind=='fixed':swipe(pxh,pxw)
  time.sleep(.5)
 assert hit is not None,('no enabled actual action',kind,width,button)
 (OUT/f'{width}-{kind}-{action}-before.png').write_bytes(adb('exec-out','screencap','-p'))
 tap(hit)
 deadline=time.monotonic()+100
 while time.monotonic()<deadline:
  found=sorted(n for n in list_files()-before if n.startswith(kind+'_'+action+'_') and n.endswith('.jpg'))
  if found:break
  time.sleep(.7)
 else:raise AssertionError(('actual capture missing',width,kind,action))
 time.sleep(.8)
 found=sorted(n for n in list_files()-before if n.startswith(kind+'_'+action+'_') and n.endswith('.jpg'))
 assert len(found)==1,('expected single complete bitmap',width,kind,action,found)
 if kind=='fixed':
  expected_notice='Otwarto udostępnianie JPG.' if action=='share' else 'Zapisano 1 z 1 plików JPG.'
  deadline=time.monotonic()+25
  while time.monotonic()<deadline:
   root=ui()
   if label(root,expected_notice):break
   swipe(pxh,pxw);time.sleep(.5)
  else:raise AssertionError(('actual export status missing',kind,action,width))
 b=adb('exec-out','run-as',APP,'cat','files/visual-evidence/'+found[0]);f=OUT/f'{width}-{kind}-{action}.jpg';f.write_bytes(b)
 with Image.open(io.BytesIO(b)) as im:
  assert im.format=='JPEG' and im.width>0 and im.height>0
  im.verify()
 img=Image.open(io.BytesIO(b)).convert('RGB');assert ImageStat.Stat(img.convert('L')).stddev[0]>10
 text=ocr(f);(OUT/f'{width}-{kind}-{action}-ocr.txt').write_text(text)
 (OUT/f'{width}-{kind}-{action}-after.png').write_bytes(adb('exec-out','screencap','-p'))
 return f,img,text,{'widthDp':width,'case':kind,'action':action,'file':f.name,'dimensions':list(img.size),'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}
def normalize(s):
 return re.sub(r'\s+',' ',s.replace('—','-').replace('–','-').replace('−','-')).strip()
def rows_short(s):
 rows=re.findall(r'(?im)^\s*(Pon|Wto|Sro|Śro|Czw|Pia|Pią|Pig|Sob|Nie)\s*(?:[·.:|\-]\s*){0,3}(\d{2})[.,](\d{2})\b',s)
 return [(day,month) for _,day,month in rows]
def check_fixed(f,img,text,rec):
 w,h=img.size
 assert w==1440 and 0<h<=3600,('capture dimensions',img.size)
 divider=None
 for x in range(int(w*.10),int(w*.30)):
  if sum(1 for y in range(h) if (lambda q:q[2]>150 and q[0]<100 and q[2]-q[1]>45)(img.getpixel((x,y))))>h*.04:
   divider=x;break
 assert divider is not None,'own blue divider absent'
 crop=OUT/(f.stem+'-weekday.png');img.crop((0,0,divider,h)).save(crop)
 left=ocr(crop);(OUT/(f.stem+'-weekday-ocr.txt')).write_text(left)
 assert rows_short(left)==[(f'{i:02d}','01') for i in range(4,11)],('seven dates missing/duplicate/out-of-order',left)
 n=normalize(text)
 assert re.search(r'2027-01-04\s*-\s*2027-01-10.*1/1',n),('full header/page',text)
 assert re.search(r'06:00\s*-\s*16:00',n) and re.search(r'16:00\s*-\s*02:00\s*\+1',n),('own full hours',text)
 assert re.search(r'KAMAG\s*N',n,re.I) and re.search(r'KAMAG\s*D',n,re.I) and re.search(r'fakt',n,re.I),('KAMAG labels',text)
 assert re.search(r'2027-01-04\s+18:00\s*-\s*2027-01-05\s+06:00',n),('full N interval',text)
 assert re.search(r'2027-01-07\s+06:00\s*-\s*2027-01-07\s+18:00',n),('full D interval',text)
 assert re.search(r'2027-01-04\s+18:15\s*-\s*2027-01-05\s+05:45',n),('full actual interval',text)
 assert 'kontynuacja' in n.lower() and re.search(r'\+1\s*=\s*nast',n,re.I),('continuation or footer missing',text)
 assert not re.search(r'FOREIGN DEPOT|Maksymilian|Poza wybran|Wolna',text,re.I),('foreign content',text)
 gray=img.convert('L')
 assert sum(gray.histogram()[220:])/(w*h)>.55,'not mostly light'
 colors=img.getdata();orange=sum(1 for r,g,b in colors if r>g+15 and g>b+20 and r>150 and g>80);assert orange>w*h*.01,('orange badge not prominent',orange)
 tsv=ocr(f,extra=('tsv',));(OUT/(f.stem+'-ocr.tsv')).write_text(tsv)
 words=[line.split('\t') for line in tsv.splitlines()[1:] if line.count('\t')>=11]
 relevant=[q for q in words if re.search(r'06:00|16:00|18:00|KAMAG',q[11],re.I)]
 assert relevant and max(int(q[9]) for q in relevant)>=20,'OCR legibility'
 assert all(0<=int(q[6]) and 0<=int(q[7]) and int(q[6])+int(q[8])<=w and int(q[7])+int(q[9])<=h for q in relevant),'text outside raster'
 rec.update({'orderedDates':7,'ownHours':True,'fullKamag':True,'fullFact':True,'orangePixels':orange,'maxTextHeight':max(int(q[9]) for q in relevant)})
def check_legacy(f,img,text,rec,kind):
 n=normalize(text)
 assert re.search(r'06:00\s*[-–]\s*16:00',n),('legacy own time absent',text)
 assert re.search(r'KAMAG',n,re.I),('legacy no layer',text)
 # Legacy baseline is expected to fragment the N shift at main slot boundary.
 assert re.search(r'18:00\s*-\s*02:00',n) and re.search(r'02:00\s*-\s*06:00',n),('legacy fragmentation not confirmed',text)
 if kind=='all':
  assert re.search(r'Maksymilian',n,re.I) and re.search(r'FOREIGN',n,re.I),('legacy all-person names/warehouse absent',text)
  # Use actual day-label crop for all-person table; all seven explicit dates must be visible.
  w,h=img.size;crop=OUT/(f.stem+'-weekday.png');img.crop((0,0,int(w*.27),h)).save(crop);left=ocr(crop)
  (OUT/(f.stem+'-weekday-ocr.txt')).write_text(left)
  # Full calendar-row date only (or exact weekday+date when OCR fits it on one line).
  # The year-bearing range header 04.01.2027 must never count as a day row.
  names={'poniedziałek':4,'poniedzialek':4,'poniedziatek':4,'wtorek':5,'środa':6,'sroda':6,'czwartek':7,'piątek':8,'piatek':8,'piqtek':8,'sobota':9,'niedziela':10}
  matches=re.findall(r'(?im)^\s*(?:(Poniedziałek|Poniedzialek|Poniedziatek|Wtorek|Środa|Sroda|Czwartek|Piątek|Piatek|Piqtek|Sobota|Niedziela)[ \t]+)?(0[4-9]|10)[.,]01[ \t]*
  rec['orderedDates']=7
 elif kind=='table':assert re.search(r'WOLNA',n,re.I),('baseline misleading empty cells not visible',text)
 rec['legacyFragmented']=True
results=[]
try:
 for width,pxw,pxh,density in [(320,960,1920,480),(360,1080,2160,480)]:
  shell('wm','size',f'{pxw}x{pxh}');shell('wm','density',str(density));launch_fixture()
  for kind,action,button in [('fixed','save','Zapisz JPG zakresu'),('fixed','share','Udostępnij osobisty JPG'),('table','save','CAPTURE LEGACY'),('list','save','CAPTURE LEGACY'),('all','save','CAPTURE LEGACY')]:
   # Relaunch between captures so controls start at visible top and stale state cannot pass.
   launch_fixture();_,case=wait_label('CASE '+kind);tap(case);root,_=wait_label('FIXTURE '+kind)
   assert any(f'{width}dp' in n.attrib.get('text','') for n in label(root,'FIXTURE '+kind)),('viewport',width,kind)
   f,img,text,rec=capture_file(kind,width,button,action,pxw,pxh)
   if kind=='fixed':check_fixed(f,img,text,rec)
   else:check_legacy(f,img,text,rec,kind)
   results.append(rec);(OUT/'manifest.json').write_text(json.dumps(results,indent=2));print(json.dumps(rec),flush=True)
except Exception:
 failure_evidence();raise
finally:
 shell('wm','size','reset',check=False);shell('wm','density','reset',check=False)
assert len(results)==10
print('PASS: 4 fixed save/share JPEGs; 6 actual legacy/list/table/all-person JPEGs; 2 viewports; 28 fixed date rows, plus 14 legacy all-person rows',flush=True)
,left)
  actual=[date for _,date in matches]
  assert actual==[f'{i:02d}' for i in range(4,11)],('all-person dates',left)
  assert all(not day or names[day.lower()]==int(date) for day,date in matches),('all-person weekday/date',left)
  rec['orderedDates']=7
 elif kind=='table':assert re.search(r'WOLNA',n,re.I),('baseline misleading empty cells not visible',text)
 rec['legacyFragmented']=True
results=[]
try:
 for width,pxw,pxh,density in [(320,960,1920,480),(360,1080,2160,480)]:
  shell('wm','size',f'{pxw}x{pxh}');shell('wm','density',str(density));launch_fixture()
  for kind,action,button in [('fixed','save','Zapisz JPG zakresu'),('fixed','share','Udostępnij osobisty JPG'),('table','save','CAPTURE LEGACY'),('list','save','CAPTURE LEGACY'),('all','save','CAPTURE LEGACY')]:
   # Relaunch between captures so controls start at visible top and stale state cannot pass.
   launch_fixture();_,case=wait_label('CASE '+kind);tap(case);root,_=wait_label('FIXTURE '+kind)
   assert any(f'{width}dp' in n.attrib.get('text','') for n in label(root,'FIXTURE '+kind)),('viewport',width,kind)
   f,img,text,rec=capture_file(kind,width,button,action,pxw,pxh)
   if kind=='fixed':check_fixed(f,img,text,rec)
   else:check_legacy(f,img,text,rec,kind)
   results.append(rec);(OUT/'manifest.json').write_text(json.dumps(results,indent=2));print(json.dumps(rec),flush=True)
except Exception:
 failure_evidence();raise
finally:
 shell('wm','size','reset',check=False);shell('wm','density','reset',check=False)
assert len(results)==10
print('PASS: 4 fixed save/share JPEGs; 6 actual legacy/list/table/all-person JPEGs; 2 viewports; 28 fixed date rows, plus 14 legacy all-person rows',flush=True)
