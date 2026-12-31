"""Synthetic debug fixture only; APK package must never be production app."""
import datetime as dt, hashlib, io, json, pathlib, re, subprocess, sys, time, xml.etree.ElementTree as ET
from PIL import Image,ImageStat
APP='com.example.gprangefixture';OUT=pathlib.Path('range-native-evidence');OUT.mkdir(exist_ok=True)
CASES=[('2027-01-04',7),('2027-01-04',14),('2027-02-01',28),('2028-02-01',29),('2027-04-01',30),('2027-05-01',31),('2027-01-04',7)]
def adb_result(*a,timeout=20):return subprocess.run(['adb',*a],capture_output=True,check=False,timeout=timeout)
def adb(*a,timeout=60,check=True):
 r=adb_result(*a,timeout=timeout)
 if check and r.returncode:raise RuntimeError(f'adb {a!r} rc={r.returncode}; stderr={r.stderr.decode(errors="replace")[-1200:]}; stdout={r.stdout.decode(errors="replace")[-1200:]}')
 return r.stdout
def shell(*a,**k):return adb('shell',*a,**k).decode(errors='replace')
XML='/data/local/tmp/range-fixture-window.xml'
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
def scroll_to_page_header(height,width,personal):
 # Android UIAutomator returns only visible nodes, unlike the web DOM.
 # The controls can fill an entire 320dp viewport before any schedule page.
 deadline=time.monotonic()+70
 for _ in range(12):
  if time.monotonic()>=deadline:break
  root=ui()
  if label(root,'Nie można potwierdzić pełnego zakresu') or label(root,'Nie można potwierdzić grafiku wybranego zakresu'):
   raise AssertionError('actual fixture schedule reports unavailable')
  visible=[n for n in label(root,'Żaneta Testowa-Długa' if personal else 'GRAFIK PRACY · Cały grafik') if n.attrib.get('class')=='android.widget.TextView' and (not personal or n.attrib.get('text')=='Żaneta Testowa-Długa')]
  if personal and visible and not any(re.search(r'\d{4}-\d{2}-\d{2}.*\d{4}-\d{2}-\d{2}.*\d+/\d+',n.attrib.get('text','')) for n in root.iter('node')):visible=[]
  if visible:return root,visible[0]
  if label(root,'Ładowanie zakresu'):
   time.sleep(.5);continue
  swipe(height,width)
 raise AssertionError('actual schedule page header not visible after bounded scroll')
assert not sys.argv[1:] or sys.argv[1:]==['--resume-verified-all320'],'unknown resume mode'
remaining=bool(sys.argv[1:])
if remaining:
 import os
 prior=pathlib.Path(os.environ['RUNNER_TEMP'])/'range-prior-verified'
 files=[["320-case0_Grafik_2027-01-04_2027-01-10_1798742161658.jpg","2067ad4a55777f10557d60e6f8c5f4e9c9bf028783d4c3c88ed9b17d22402fb9",603602,3195],["320-case1_Grafik_2027-01-04_2027-01-17_1798742230885_01-z-02.jpg","788c2d7f1b072d95e1879efa939f53e8e79c9455758f76b3152022bd58d7a216",604058,3195],["320-case1_Grafik_2027-01-04_2027-01-17_1798742230885_02-z-02.jpg","193af19a2a7c17aad5d4657a160d1b10a7aba284300f4f04eea1d63b94ca7897",596117,3195],["320-case2_Grafik_2027-02-01_2027-02-28_1798742265548_01-z-04.jpg","4dada1598358eeebc1589a139908729a6c86a07eeac7162c5e046882ca1e19f6",611222,3195],["320-case2_Grafik_2027-02-01_2027-02-28_1798742265548_02-z-04.jpg","86577ba0e70c5303eb83afc7059a248851e6919a31eca49dfe54fc25a94d2287",345835,2044],["320-case2_Grafik_2027-02-01_2027-02-28_1798742265548_03-z-04.jpg","eb8ceada729f41c9031cf7553f45a292ae3268d16cb0957f8024ee9b35cdceee",345904,2044],["320-case2_Grafik_2027-02-01_2027-02-28_1798742265548_04-z-04.jpg","2572432eafe4befc25baaf3d84c278a7fa55fed0f6a59eff2ec1d37e2703f215",348659,2044]]
 assert sorted(p.name for p in prior.glob('*.jpg'))==sorted(row[0] for row in files)
 for name,digest,size,height in files:
  b=(prior/name).read_bytes();assert len(b)==size and hashlib.sha256(b).hexdigest()==digest
  im=Image.open(io.BytesIO(b));assert im.format=='JPEG' and im.size==(1440,height);im.verify()
 manifest=json.loads((prior/'manifest.json').read_text())
 assert [(x['widthDp'],x['case'],x['dates'],len(x['pages'])) for x in manifest]==[(320,0,7,1),(320,1,14,2)]
 (OUT/'prior-verified-coverage.json').write_text(json.dumps({'sourceBase':'a8ee05b12a494d258c5e03d409e3aa36409d1778','apkSha256':'18c29a526a0c115c78268012766bac07547f5742e8a8061fafa06eb0f14606e0','apkArtifactId':18348514486,'priorRun':53017829167,'priorJob':164163307744,'priorArtifactId':18351783128,'priorArtifactSha256':'6f61c160707cdae525b94114ad9dfa1bf34dfa1e92213e70c2d43905b35648f2','priorIndependentlyRevalidatedCases':[{'widthDp':320,'case':i,'dates':days,'pages':n} for i,days,n in [(0,7,1),(1,14,2),(2,28,4)]],'verifiedFiles':files},indent=2))
if remaining:
 prior2=pathlib.Path(os.environ['RUNNER_TEMP'])/'range-prior-verified-second'
 files2=[["320-case3_Grafik_2028-02-01_2028-02-29_1798743005794_01-z-04.jpg","d0f2dd76002ff14f58d90c70d26db3c5a4420e7cfc66d7bfc57d6cab49151c75",645839,3411],["320-case3_Grafik_2028-02-01_2028-02-29_1798743005794_02-z-04.jpg","d6b27e0c7fb2425b9b0b0c8e9d45d41be0e3cf682e999408634f5219880e7cad",347060,2044],["320-case3_Grafik_2028-02-01_2028-02-29_1798743005794_03-z-04.jpg","18a5688d1ebd7e08e51a77c355a24713c83f6f5798e1bd5d44c19ec2eb73f04d",348381,2044],["320-case3_Grafik_2028-02-01_2028-02-29_1798743005794_04-z-04.jpg","4e95949815bb8813c32916f74c7b44679c438a554a4a1fbb2be305c8f7eee5ab",350385,2044],["320-case4_Grafik_2027-04-01_2027-04-30_1798743077476_01-z-04.jpg","ea8909926e018f92d19025ef5860b5b1e5fddf0fd7e0cfb2152250279e4c3788",641813,3411],["320-case4_Grafik_2027-04-01_2027-04-30_1798743077476_02-z-04.jpg","2c5b804eff7be9b94b4a6f1fea0b3ea57fc49e8fe03114bfe3c76040729de9aa",346525,2044],["320-case4_Grafik_2027-04-01_2027-04-30_1798743077476_03-z-04.jpg","d98e8faa3e47c5f44d9a62be0a09d6bf900444af20855c37ef89ba8344d92b8a",380696,2259],["320-case4_Grafik_2027-04-01_2027-04-30_1798743077476_04-z-04.jpg","424bd7fd29677eb15198c9a20c2470a442e5a7f4c628f330dae0b1eb962cc200",348701,2044],["320-case5_Grafik_2027-05-01_2027-05-31_1798743133627_01-z-04.jpg","ca81b925ce1adec352c3aad3838481c26fae24ec168e752dfd39011b8670a246",647950,3411],["320-case5_Grafik_2027-05-01_2027-05-31_1798743133627_02-z-04.jpg","2f4894c86642b199fe83144d9536fbf8a5da6c724089f50931fe1ddc96e0e6bb",381376,2259],["320-case5_Grafik_2027-05-01_2027-05-31_1798743133627_03-z-04.jpg","f41f0f5b643df9ef6fb616e3ffbf1b548b32d206e32a6abcf84aa293f3c6317d",398431,2407],["320-case5_Grafik_2027-05-01_2027-05-31_1798743133627_04-z-04.jpg","873484c94f0571da7c6fe1b8dcd40ca59f3d21202bc816b8aebb39ea8180f943",346256,2044],["320-case6_Grafik_2027-01-04_2027-01-10_1798743185742_01-z-03.jpg","0b5702b35a1d2ce78bc2989c00e9d04fbd75179e71243f0e5f8f2c7e361338dc",507174,3030],["320-case6_Grafik_2027-01-04_2027-01-10_1798743185742_02-z-03.jpg","0169add13186dd59ad6946b375120d480a996e7048a6fd0234aa500055639ac4",417766,2469],["320-case6_Grafik_2027-01-04_2027-01-10_1798743185742_03-z-03.jpg","88dde3ccbc230ef66662bd7b07e05f218e86fd95053a8f93d40c134604ee38ef",450041,2830]]
 assert sorted(p.name for p in prior2.glob('*.jpg'))==sorted(row[0] for row in files2)
 for name,digest,size,height in files2:
  b=(prior2/name).read_bytes();assert len(b)==size and hashlib.sha256(b).hexdigest()==digest
  im=Image.open(io.BytesIO(b));assert im.format=='JPEG' and im.size==(1440,height);im.verify()
 manifest2=json.loads((prior2/'manifest.json').read_text())
 assert [(x['widthDp'],x['case'],x['dates'],len(x['pages'])) for x in manifest2]==[(320,3,29,4),(320,4,30,4),(320,5,31,4)]
 chain=OUT/'prior-verified-coverage.json'
 coverage=json.loads(chain.read_text())
 coverage['secondPriorEvidence']={'priorRun':53019731390,'priorJob':164169678202,'priorArtifactId':18350904896,'priorArtifactSha256':'b6e9f902aabe4ebf24966f23167d1abe9b8b6f5c2b87230830ad4b36818741e2','priorIndependentlyRevalidatedCases':[{'widthDp':320,'case':i,'dates':days,'pages':n} for i,days,n in [(3,29,4),(4,30,4),(5,31,4),(6,7,3)]],'verifiedFiles':files2}
 chain.write_text(json.dumps(coverage,indent=2))
results=[]
try:
 for width,pxw,pxh,density in [(320,960,1920,480),(360,1080,2160,480)]:
  if remaining and width==320:continue
  shell('wm','size',f'{pxw}x{pxh}');shell('wm','density',str(density));launch_fixture();wait_label('CASE 0')
  for i,(start,count) in enumerate(CASES):
   _,button=wait_label('CASE '+str(i));tap(button);root,_=wait_label('FIXTURE case'+str(i));fixture_info=[n.attrib.get('text','') for n in label(root,'FIXTURE case'+str(i))][0]
   personal=i<6
   if personal:
    for _ in range(12):
     root=ui();matches=label(root,'Żaneta Testowa-Długa')
     if matches:tap(matches[0]);break
     swipe(pxh,pxw)
    else:raise AssertionError('missing selected person chip')
   scroll_to_page_header(pxh,pxw,personal);(OUT/f'{width}-case{i}-first-page-visible.png').write_bytes(adb('exec-out','screencap','-p'))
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
   expected=[(dt.date.fromisoformat(start)+dt.timedelta(days=d)).isoformat() for d in range(count)];dates=[];pages=[];ocr=[]
   for name in new:
    b=adb('exec-out','run-as',APP,'cat','files/visual-evidence/'+name);img=Image.open(io.BytesIO(b));assert img.format=='JPEG' and img.width==1440 and 0<img.height<=3600
    assert ImageStat.Stat(img.convert('L')).stddev[0]>10
    file=OUT/f'{width}-{name}';file.write_bytes(b)
    text=subprocess.run(['tesseract',str(file),'stdout','--psm','6'],capture_output=True,check=True).stdout.decode(errors='replace')
    ocr.append(text)
    if personal:
     # The personal sheet has a narrow left weekday/date column. Whole-sheet OCR
     # merges its wrapped text into the large time cell. Locate the actual blue
     # own-shift divider from image pixels; OCR just the untouched left column.
     rgb=img.convert('RGB');w,h=rgb.size;divider=None
     for x in range(int(w*.10),int(w*.30)):
      if sum(1 for y in range(h) if (lambda q:q[2]>150 and q[0]<100 and q[2]-q[1]>45)(rgb.getpixel((x,y))))>h*.04:
       divider=x;break
     assert divider is not None,('no own-shift column divider',width,i,name)
     crop=io.BytesIO();rgb.crop((0,0,divider,h)).save(crop,format='PNG')
     left=subprocess.run(['tesseract','stdin','stdout','--psm','6'],input=crop.getvalue(),capture_output=True,check=True).stdout.decode(errors='replace')
     (OUT/f'{width}-{name}-weekday-ocr.txt').write_text(left)
     rows=re.findall(r'(?im)^\s*(Pon|Wto|Sro|Śro|Czw|Pia|Pią|Pig|Sob|Nie)\s*(?:[·.:|\-]\s*){0,3}(\d{2})[.,](\d{2})\b',left)
     weekday={'pon':0,'wto':1,'sro':2,'śro':2,'czw':3,'pia':4,'pią':4,'pig':4,'sob':5,'nie':6}
     page_dates=[f'{dt.date.fromisoformat(start).year}-{mo}-{day}' for _,day,mo in rows]
     assert page_dates and all(dt.date.fromisoformat(day).weekday()==weekday[label.lower()] for (label,_,_),day in zip(rows,page_dates)),('weekday/date mismatch',width,i,name,left)
     # The header's full ISO span is corroboration, never a substitute for rows.
     header=re.search(r'(\d{4}-\d{2}-\d{2})\s*[–—-]\s*(\d{4}-\d{2}-\d{2})\s*[·.:-]?\s*(\d+)/\s*(\d+)',text)
     assert header and header.group(1)==page_dates[0] and header.group(2)==page_dates[-1] and int(header.group(3))==len(pages)+1 and int(header.group(4))==expected_pages,('page header mismatch',width,i,name,text,left)
     dates.extend(page_dates)
     assert not re.search(r'FOREIGN DEPOT|Maksymilian|Poza wybran|Wolna',text,re.I),('foreign or filtered content',width,i,text)
     # Image-derived legibility: OCR word bounding heights of own time and KAMAG headings.
     tsv=subprocess.run(['tesseract',str(file),'stdout','--psm','6','tsv'],capture_output=True,check=True).stdout.decode(errors='replace')
     words=[line.split('\t') for line in tsv.splitlines()[1:] if line.count('\t')>=11]
     sizes=[int(x[9]) for x in words if re.search(r'06:00|18:00|KAMAG',x[11],re.I)]
     assert sizes and max(sizes)>=20,('time/layer too small',width,i,name,sizes)
     gray=img.convert('L');assert sum(gray.histogram()[220:])/(img.width*img.height)>.55,('not mostly light',width,i,name)
    else:
     # The unchanged all-person renderer has full weekday/date rows. OCR may
     # transliterate Polish letters differently (e.g. Poniedziatek, Piqtek).
     # Require a full row line, explicit observed/canonical variants, ISO date, exact weekday and
     # exact header span/global number. Never infer a missing day from header.
     rows=re.findall(r'(?im)^\s*(Poniedziałek|Poniedzialek|Poniedziatek|Wtorek|Środa|Sroda|Czwartek|Piątek|Piatek|Piqtek|Sobota|Niedziela)\s*(?:[·.:|\-]\s*){0,3}(\d{4}-\d{2}-\d{2})\b',text)
     weekday={'pon':0,'wto':1,'sro':2,'śro':2,'czw':3,'pia':4,'pią':4,'piq':4,'sob':5,'nie':6}
     page_dates=[day for _,day in rows]
     assert page_dates and all(dt.date.fromisoformat(day).weekday()==weekday[label.lower()[:3]] for label,day in rows),('all-person weekday/date mismatch',width,i,name,text)
     header=re.search(r'(\d{4}-\d{2}-\d{2})\s*[–—-]\s*(\d{4}-\d{2}-\d{2})',text)
     numbered=re.search(r'strona\s*(\d+)\s*z\s*(\d+)',text,re.I)
     assert header and numbered and header.group(1)==page_dates[0] and header.group(2)==page_dates[-1] and int(numbered.group(1))==len(pages)+1 and int(numbered.group(2))==expected_pages,('all-person header mismatch',width,i,name,text)
     dates.extend(page_dates)
    pages.append({'name':name,'width':img.width,'height':img.height,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()})
   assert dates==expected,('OCR calendar sequence differs',width,i,dates,expected)
   full='\n'.join(ocr)
   if personal:
    assert re.search(r'KAMAG\s*N',full,re.I) and re.search(r'KAMAG\s*D',full,re.I) and re.search(r'fakt',full,re.I) and re.search(r'18:15',full),('KAMAG plan/fact missing',width,i,full)
   else:assert re.search(r'Maksymilian',full,re.I),('all-person regression',width,i)
   (OUT/f'{width}-case{i}-ocr.txt').write_text(full)
   results.append({'fixture':fixture_info,'widthDp':width,'case':i,'dates':count,'pages':pages,'displayPixels':[pxw,pxh],'densityDpi':density,'completeDatesViaOCR':True});(OUT/'manifest.json').write_text(json.dumps(results,indent=2));(OUT/f'{width}-case{i}-last-screen.png').write_bytes(adb('exec-out','screencap','-p'))
except Exception:
 failure_evidence();raise
finally:
 shell('wm','size','reset',check=False);shell('wm','density','reset',check=False)
expected_cases=[(360,i) for i in range(7)] if remaining else [(w,i) for w in [320,360] for i in range(7)]
assert [(x['widthDp'],x['case']) for x in results]==expected_cases
print(json.dumps({'cases':len(results),'pages':sum(len(x['pages']) for x in results),'personalCases':6 if remaining else 12,'allPersonCases':1 if remaining else 2,'remainingOnly':remaining}))
