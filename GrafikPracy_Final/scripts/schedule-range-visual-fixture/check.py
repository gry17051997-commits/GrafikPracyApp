import datetime as dt, functools, hashlib, http.server, io, json, pathlib, re, threading, shutil, math, time
from playwright.sync_api import sync_playwright
from PIL import Image, ImageStat
root=pathlib.Path(__file__).parent
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(http.server.SimpleHTTPRequestHandler,directory=str(root/'dist')))
threading.Thread(target=server.serve_forever,daemon=True).start(); origin=f'http://127.0.0.1:{server.server_port}'
output=root/'evidence';output.mkdir(exist_ok=True)
cases=[('week','2027-01-04','2027-01-04',7),('two','2027-01-04','2027-01-04',14),('month','2027-02-15','2027-02-01',28),('month','2028-02-15','2028-02-01',29),('month','2027-04-15','2027-04-01',30),('month','2027-05-15','2027-05-01',31)]
results=[]
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path=shutil.which('google-chrome') or shutil.which('chromium'),headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
  for width in [320,360]:
   ctx=browser.new_context(viewport={'width':width,'height':800},device_scale_factor=3,timezone_id='Europe/Warsaw')
   blocked=[];ctx.route('**/*',lambda route: route.continue_() if route.request.url.startswith(origin+'/') else (blocked.append(route.request.url),route.abort()))
   for mode,anchor,start,count in cases:
    page=ctx.new_page();errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
    page.goto(f'{origin}/?mode={mode}&anchor={anchor}')
    header=page.get_by_text('GRAFIK PRACY · Cały grafik',exact=True);header.first.wait_for(timeout=15000)
    expected=[(dt.date.fromisoformat(start)+dt.timedelta(days=i)).isoformat() for i in range(count)]
    week_count=len({dt.date.fromisoformat(d)-dt.timedelta(days=dt.date.fromisoformat(d).weekday()) for d in expected})
    # Multiple onLayout rounds can split oversized week pages into contiguous chunks.
    deadline=time.monotonic()+15; previous=None; stable=0
    while time.monotonic()<deadline:
     page_count=header.count(); current=[]; observed=[]
     for index in range(page_count):
      sheet=header.nth(index).locator('xpath=../..');bounds=sheet.bounding_box(); txt=sheet.inner_text()
      if not bounds or not bounds['width']:break
      observed.extend(re.findall(r'(?:Poniedziałek|Wtorek|Środa|Czwartek|Piątek|Sobota|Niedziela) · (\d{4}-\d{2}-\d{2})',txt))
      current.append((round(bounds['width'],3),round(bounds['height'],3),re.search(r'strona \d+ z \d+',txt).group(0) if re.search(r'strona \d+ z \d+',txt) else ''))
     valid=week_count<=page_count<=count and len(current)==page_count and observed==expected and all(math.ceil(h*1440/w)<=3600 and math.ceil(w*3)<=4096 and math.ceil(h*3)<=4096 and math.ceil(w*3)*math.ceil(h*3)<=5184000 and label==f'strona {i+1} z {page_count}' for i,(w,h,label) in enumerate(current))
     stable=stable+1 if valid and current==previous else 0;previous=current
     if stable>=2:break
     time.sleep(.15)
    assert stable>=2,(mode,anchor,previous,observed)
    visible=[];pages=[]
    for i in range(page_count):
     sheet=header.nth(i).locator('xpath=../..');text=sheet.inner_text()
     visible.extend(re.findall(r'(?:Poniedziałek|Wtorek|Środa|Czwartek|Piątek|Sobota|Niedziela) · (\d{4}-\d{2}-\d{2})',text))
     assert '+1 = następny dzień' in text and 'I zmiana' in text and 'II zmiana' in text and f'strona {i+1} z {page_count}' in text
     # Capture actual Chromium-rendered element in JPEG, not view-shot/SAR proof.
     bounds=sheet.bounding_box();assert bounds and 0<bounds['width']<=width
     jpeg=sheet.screenshot(type='jpeg',quality=95,timeout=15000)
     img=Image.open(io.BytesIO(jpeg));assert img.format=='JPEG' and img.width>=width*2 and img.height>100
     assert max(ImageStat.Stat(img.convert('L')).stddev)>10
     projected_h=math.ceil(bounds['height']*1440/bounds['width']); assert projected_h<=3600 and img.width<=4096 and img.height<=4096 and img.width*img.height<=5184000
     pages.append({'page':i+1,'css_width':bounds['width'],'css_height':bounds['height'],'raw_device_pixels':img.width*img.height,'jpeg_width':img.width,'jpeg_height':img.height,'jpeg_bytes':len(jpeg),'sha256':hashlib.sha256(jpeg).hexdigest(),'projected1440_height':projected_h,'within_output_budget':projected_h<=3600})
     if i in (0,page_count-1): (output/f'{width}-{mode}-{anchor}-{i+1}.jpg').write_bytes(jpeg)
    assert visible==expected,(mode,anchor,visible,expected)
    assert not errors,errors;assert not blocked,'non-loopback requests'
    results.append({'width':width,'mode':mode,'anchor':anchor,'dates':len(visible),'weeks':week_count,'chunks':page_count,'pages':pages,'webOnly':True});(output/'manifest.json').write_text(json.dumps(results,indent=2));page.close()
   ctx.close()
  browser.close()
finally: server.shutdown()
(output/'manifest.json').write_text(json.dumps(results,indent=2));print(json.dumps({'cases':len(results),'pages':sum(x['chunks'] for x in results),'over_budget_pages':[dict(width=x['width'],mode=x['mode'],anchor=x['anchor'],page=p['page'],height=p['projected1440_height']) for x in results for p in x['pages'] if not p['within_output_budget']]}))
