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
    page.get_by_text('Podgląd grafiku',exact=True).wait_for(timeout=15000)
    page.get_by_text('Żaneta Testowa-Długa',exact=True).first.click()
    expected=[(dt.date.fromisoformat(start)+dt.timedelta(days=i)).isoformat() for i in range(count)]
    body=page.locator('body').inner_text()
    visible=re.findall(r'(?:Poniedziałek|Wtorek|Środa|Czwartek|Piątek|Sobota|Niedziela) · (\d{4}-\d{2}-\d{2})',body)
    assert visible==expected,(mode,anchor,visible,expected)
    assert 'FOREIGN DEPOT' not in body and 'Poza wybraną osobą' in body and 'KAMAG' in body
    assert not page.get_by_text('Zapisz JPG zakresu',exact=True).count()
    assert not errors,errors;assert not blocked,'non-loopback requests'
    jpeg=page.screenshot(type='jpeg',quality=95,full_page=False);img=Image.open(io.BytesIO(jpeg));img.verify()
    (output/f'{width}-{mode}-{anchor}.jpg').write_bytes(jpeg)
    results.append({'width':width,'mode':mode,'anchor':anchor,'dates':len(visible),'webOnly':True,'preview':True,'sha256':hashlib.sha256(jpeg).hexdigest()});page.close()
   ctx.close()
  browser.close()
finally: server.shutdown()
(output/'manifest.json').write_text(json.dumps(results,indent=2));assert len(results)==12;print(json.dumps({'cases':len(results),'previewOnly':True}))
