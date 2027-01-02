"""NEVER-MERGE synthetic authenticated range table Android fixture, localhost HTTPS only."""
import collections
import datetime as dt
import http.server
import importlib.util
import json
import os
import re
from pathlib import Path
import ssl
import threading
import time
from PIL import Image
import importlib.util
from urllib.parse import urlparse, parse_qs

ROOT = Path(os.environ["QA_OWNER_ROOT"]).resolve()
EVIDENCE = Path(os.environ["E3_EVIDENCE"])
PKG = "pl.grafikpracy.ownerread.fixture"
PORT = 18443
TOKEN = "fixture-only-moje-visual"
EMAIL = "fixture@example.invalid"
PASSWORD = "fixture-only"
USER = {"uid":"fixture-admin","id":"fixture-admin","email":EMAIL,"role":"admin",
        "disabled":False,"personKey":"E_fixturea","displayName":"Fixture Admin"}
COUNTS = collections.Counter()
WEEKS = set()
VARIANT = os.environ["QA_OWNER_VARIANT"]
LOCK = threading.Lock()
MODE = "normal"
PARTIAL_WEEK = None
VIEWPORT = (0,62,360,636)
BAD = []
EVIDENCE.mkdir(parents=True, exist_ok=True)
spec = importlib.util.spec_from_file_location("e3", Path(__file__).with_name("e3-android-smoke.py"))
e3 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(e3)
e3.PACKAGE = PKG
e3.LAUNCHER = PKG + "/" + PKG + ".MainActivity"

def mode(value):
    global MODE
    with LOCK: MODE = value

def count(path, state):
    with LOCK: return COUNTS[(path,state)]

TIMES={"s1":"08:00","e1":"20:00","s2":"20:00","e2":"08:00"}
NAMES={"P":{"name":"FIXTURE P","color":"#315b87"},"M":{"name":"FIXTURE M","color":"#5a477c"},"L":{"name":"FIXTURE L","color":"#2a765b"},"E_fixturea":{"name":"FIXTURE A","color":"#315b87"},"E_fixtureb":{"name":"FIXTURE B","color":"#5a477c"}}
def week_date(week):
    assert re.fullmatch(r'\d{4}-\d{2}-\d{2}',week), 'week is not exact ISO civil date'
    monday=dt.date.fromisoformat(week)
    assert monday.weekday()==0, "week civil date is not Monday"
    return monday
def now_monday():
    from zoneinfo import ZoneInfo
    now=dt.datetime.now(ZoneInfo("Europe/Warsaw")).date()
    return now-dt.timedelta(days=now.weekday())
def schedule(week):
    monday=week_date(week)
    shifts={}
    for i in range(7):
        day=(monday+dt.timedelta(days=i)).isoformat()
        for si,person in ((1,"E_fixturea"),(2,"E_fixtureb")):
            shifts[f"shift_{day}_{si}"]={"person":person,"warehouse":"FX"+day[-2:],"shift":si}
            # Wednesday's confirmed 12h II override has a real 20-22 gap.
            if i==2 and si==2:shifts[f"shift_{day}_{si}"].update(startTime="22:00",endTime="10:00")
    return {"id":week,"_revision":1,"weekId":week,
            "config":{"hours":12,"times":TIMES,"warehouse":"SP3","rotation":"P"},"shifts":shifts}
def week_doc(week):
    row=schedule(week)
    return {"exists":True,"id":row.pop("id"),"revision":row.pop("_revision"),"data":row}
def settings():
    return {"exists":True,"id":"main","revision":1,"data":{"hours":12,"rotation":"P","warehouse":"SP3",
            "times":{"12":TIMES},"customPeople":NAMES,"autoGenerateWeeks":False}}
def kamag():
    from zoneinfo import ZoneInfo
    monday=now_monday()
    def utc(date,hour,minute=0):
        return dt.datetime.combine(date,dt.time(hour,minute),ZoneInfo("Europe/Warsaw")).astimezone(dt.timezone.utc).isoformat().replace("+00:00","Z")
    rows=[]
    for i in range(-5,6):
        week=monday+dt.timedelta(days=7*i)
        for day_index in (1,2,5,6):
            day=week+dt.timedelta(days=day_index)
            daytime=day_index==1
            start=utc(day,6 if daytime else 18)
            end=utc(day if daytime else day+dt.timedelta(days=1),18 if daytime else 6)
            actual_start=utc(day,6,15) if daytime else utc(day,19)
            actual_end=utc(day,17,30) if daytime else utc(day+dt.timedelta(days=1),5,30)
            rows.append({"id":f"00000000-0000-4000-8000-{len(rows)+1:012d}","startsAt":start,"endsAt":end,
              "actualStartsAt":actual_start,"actualEndsAt":actual_end,"revision":1,"shiftGrosz":0,"overtimeHourGrosz":0,"overtimeMinutes":0,"cancelledAt":None,"corrections":[]})
    return {"personKey":"E_fixturea","rates":None,"shifts":rows,"mainShifts":[]}

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self,*_): pass
    def reply(self,status,data):
        body=json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Content-Length",str(len(body)))
        self.send_header("Cache-Control","no-store")
        self.end_headers()
        try: self.wfile.write(body)
        except (BrokenPipeError,ConnectionResetError,ssl.SSLError): pass
    def record(self,p):
        with LOCK:
            state=MODE
            COUNTS[(p,state)]+=1
            return state
    def do_POST(self):
        p=urlparse(self.path).path
        self.record(p)
        if p!="/api/auth/login":
            with LOCK: BAD.append(("unexpected write",p))
            self.reply(403,{"error":"FIXTURE_READ_ONLY"})
            return
        size=int(self.headers.get("Content-Length","0"))
        if size>4096:
            self.reply(413,{})
            return
        try: credentials=json.loads(self.rfile.read(size))
        except ValueError: credentials={}
        if credentials!={"email":EMAIL,"password":PASSWORD}:
            with LOCK: BAD.append(("nonfixture credentials",p))
            self.reply(401,{"error":"INVALID_CREDENTIALS"})
            return
        self.reply(200,{"token":TOKEN,"user":USER})
    def do_GET(self):
        u=urlparse(self.path); p=u.path; state=self.record(p)
        auth=self.headers.get("Authorization")
        if auth!="Bearer "+TOKEN:
            if auth:
                with LOCK: BAD.append(("unexpected auth",p))
            if p=="/api/me": self.reply(401,{"error":"UNAUTHORIZED"})
            else: self.reply(403,{"error":"UNAUTHORIZED"})
            return
        if p=="/api/me": self.reply(200,{"user":USER}); return
        if p=="/api/store/settings/main":
            self.reply(200,settings()); return
        if p=="/api/store/warehouseZones/main":
            # Existing confirmed empty synthetic doc avoids legacy admin bootstrap PUT.
            self.reply(200,{"exists":True,"id":"main","revision":1,"data":{"warehouseGeo":{}}});return
        if p=="/api/store/schedules":
            monday=now_monday()
            self.reply(200,{"docs":[schedule((monday+dt.timedelta(days=i*7)).isoformat()) for i in range(-8,9)]}); return
        if p.startswith("/api/store/schedules/"):
            week=p.rsplit("/",1)[1]
            qs=parse_qs(u.query)
            try:
                week_date(week)
                # Generic production document GET ignores req.query; accept only actual
                # native cache-buster numeric "_" in fixture to keep scope strict.
                assert not qs or (set(qs)=={"_"} and len(qs["_"])==1 and qs["_"][0].isdigit())
                with LOCK: WEEKS.add((state,week))
            except (ValueError,AssertionError):
                with LOCK: BAD.append(("unexpected range request",p,u.query))
                self.reply(400,{"error":"INVALID_WEEK"});return
            print("RANGE FIXTURE actual week GET",json.dumps({"state":state,"week":week,"query":u.query}),flush=True)
            if state=="partial" and week==PARTIAL_WEEK:self.reply(200,{"exists":False});return
            self.reply(200,week_doc(week));return
        if p=="/api/kamag":
            if USER["role"]!="admin":self.reply(403,{"error":"KAMAG_FORBIDDEN"});return
            self.reply(200,{"personKey":"E_fixturea","rates":{"shiftGrosz":0,"overtimeHourGrosz":0},"shifts":[],"mainShifts":[]});return
        if p=="/api/availability":
            if USER["role"]!="employee" or not USER["personKey"]:self.reply(403,{"error":"FORBIDDEN"});return
            self.reply(200,{"personKey":USER["personKey"],"intervals":[]});return
        if p.startswith("/api/owner-read/"):
            self.reply(403,{"error":"OWNER_READ_FORBIDDEN"});return
        if p=="/api/kamag/unavailability":
            self.reply(200,{"unavailable":[]});return
        if p.startswith("/api/store/"):
            parts=p.split("/")
            self.reply(200,{"exists":False} if len(parts)==5 else {"docs":[]}); return
        if p in ("/api/users","/api/admin/users"):
            self.reply(200,{"users":[USER]});return
        if p.startswith("/api/gps/"):
            self.reply(200,{"vehicles":[],"vehicle":None,"trips":[]}); return
        self.reply(404,{"error":"FIXTURE_UNSUPPORTED"})
    def do_PUT(self): self.reject()
    def do_PATCH(self): self.reject()
    def do_DELETE(self): self.reject()
    def reject(self):
        p=urlparse(self.path).path
        with LOCK: BAD.append(("unexpected write",p))
        self.reply(403,{"error":"FIXTURE_READ_ONLY"})

def isolation():
    deadline=time.monotonic()+45
    while time.monotonic()<deadline:
        a=e3.adb("shell","settings","get","global","airplane_mode_on")
        w=e3.adb("shell","settings","get","global","wifi_on")
        ws=e3.adb("shell","cmd","wifi","status")
        r=e3.adb("shell","ip","-4","route","show","table","all")
        r6=e3.adb("shell","ip","-6","route","show","table","all")
        c=e3.adb("shell","dumpsys","connectivity")
        d=e3.adb("shell","ip","-details","link","show","dev","dummy0",check=False)
        if e3.isolated(a,w,r,r6,c,d,wifi_status=ws): return
        time.sleep(1)
    raise RuntimeError("Cannot verify network isolation; fixture refused")


# Pixel analyzer uses the unchanged source asset; no screenshot or asset leaves CI.
pixspec=importlib.util.spec_from_file_location("pix",Path(__file__).with_name("qa-moje-pixels.py"))
pix=importlib.util.module_from_spec(pixspec);pixspec.loader.exec_module(pix)
asset=pix.asset(ROOT/"app/assets/moje-truck.png")

def bounds(n):return [int(x) for x in re.findall(r"\d+",n.get("bounds",""))]
def fresh_dump():
    # UiAutomator sometimes returns an idle error without replacing its old
    # XML. Remove it first and require both explicit success and fresh bytes.
    remote="/sdcard/e3-window.xml"
    e3.adb("shell","rm","-f",remote)
    result=e3.adb("shell","uiautomator","dump",remote,check=False)
    if "dumped to:" not in result.lower():raise RuntimeError("Fresh UI hierarchy unavailable: "+result)
    raw=e3.adb("exec-out","cat",remote)
    if not raw.startswith("<?xml"):raise RuntimeError("Fresh UI hierarchy missing")
    return e3.ET.fromstring(raw)
e3.dump=fresh_dump

def exact(tree,label,click=False):
    for n in tree.iter("node"):
        if (n.get("text") or "").strip()!=label and (n.get("content-desc") or "").strip()!=label:continue
        if click and (n.get("clickable")!="true" or n.get("enabled")!="true"):continue
        b=bounds(n)
        if len(b)==4 and b[2]-b[0]>8 and b[3]-b[1]>8:return n
def wait_exact(label,click=False,seconds=45):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        try:tree=e3.dump()
        except RuntimeError:time.sleep(.4);continue
        assert not e3.find(tree,"BŁĄD APLIKACJI"),"Crash boundary"
        # pm clear revokes the initial install -g notification grant. The
        # exact synthetic permission prompt is an OS overlay, not app UI.
        # Deny only this fixture prompt after each fresh session, never grant.
        if exact(tree,"Allow QA OwnerRead Fixture to send you notifications?") is not None:
            deny=exact(tree,"Don’t allow",True)
            assert deny is not None,"Exact fixture notification denial unavailable"
            e3.tap(bounds(deny));print("MOJE QA dismissed synthetic OS notification dialog",flush=True);time.sleep(.4);continue
        n=exact(tree,label,click)
        if n is not None:return n
        time.sleep(.5)
    raise AssertionError("Missing exact UI "+label)
def nav(label):
    n=wait_exact(label,True);e3.tap(bounds(n))
    deadline=time.monotonic()+25
    while time.monotonic()<deadline:
        try:tree=e3.dump()
        except RuntimeError:time.sleep(.3);continue
        n=exact(tree,label,True)
        if n is not None and n.get("selected")=="true":return tree
        time.sleep(.4)
    raise AssertionError("Navigation selected state not observed "+label)
def screen(label):
    tree=e3.capture(label)
    return tree,pix.image(EVIDENCE/(label+".png"))
def screenshot_only(label):
    p=EVIDENCE/(label+".png")
    p.write_bytes(e3.adb("exec-out","screencap","-p",binary=True))
    return pix.image(p)
def swipe(width,up=True,n=1):
    for _ in range(n):
        y1,y2=(530,230) if up else (230,530)
        e3.adb("shell","input","swipe",str(width//2),str(y1),str(width//2),str(y2),"400")
        time.sleep(.25)
def control(label,width,max_swipes=12):
    for i in range(max_swipes+1):
        tree=e3.dump();node=exact(tree,label,True)
        if node is not None:
            b=bounds(node)
            if 65<=b[1]<b[3]<=640:e3.tap(b);return
        if i<max_swipes:swipe(width)
    raise AssertionError("Missing visible enabled control "+label)
def no_decor_announcement(tree):
    for n in tree.iter("node"):
        t=n.get("content-desc","")
        assert "moje-truck-icon" not in t and "moje-backdrop" not in t and "watermark" not in t.lower(), "Decorative accessibility announcement"
def login(role,width):
    global USER
    e3.adb("shell","am","force-stop",PKG,check=False)
    assert e3.adb("shell","pm","clear",PKG)=="Success"
    e3.adb("shell","wm","size",f"{width}x720")
    e3.adb("shell","wm","density","160")
    person="E_fixturea" if role in ("admin","employee") else None
    actual="employee" if role=="unlinked" else role
    USER={"uid":"fixture-"+role,"id":"fixture-"+role,"email":EMAIL,"role":actual,"disabled":False,"personKey":person,"displayName":"Fixture "+role}
    mode(role)
    e3.launch(role+"-"+str(width)+"-login")
    if role=="guest":
        e3.tap(e3.wait("KONTYNUUJ JAKO GOŚĆ"))
        time.sleep(1)
        return None
    e3.tap(e3.wait("E-mail"));e3.adb("shell","input","text",EMAIL)
    e3.tap(e3.wait("Hasło"));e3.adb("shell","input","text",PASSWORD)
    e3.adb("shell","input","keyevent","4")
    e3.tap(bounds(wait_exact("ZALOGUJ SIĘ",True)))
    n=wait_exact("Teraz",True,seconds=50) if role in ("admin","employee","unlinked") else None
    deadline=time.monotonic()+30
    while time.monotonic()<deadline:
        if count("/api/me",role)>0:break
        time.sleep(.25)
    else:raise AssertionError("No current synthetic /me for "+role)
    return n

def authorized(role,width):
    tag=f"native-{role}-{width}"
    login(role,width)
    nav("Grafik");time.sleep(.6)
    base_tree,base=screen(tag+"-grafik-before")
    b=bounds(wait_exact("MOJE",True))
    assert b[2]-b[0]>=38
    icon=pix.icon(base,asset,b)
    print("MOJE actual native icon",role,width,json.dumps(icon),flush=True)
    no_decor_announcement(base_tree)
    nav("MOJE")
    heading="MOJE · KAMAG" if role=="admin" else "MOJA NIEDOSTĘPNOŚĆ"
    title=wait_exact(heading);time.sleep(.4)
    tree,im=screen(tag+"-moje-top")
    no_decor_announcement(tree)
    contrast=pix.contrast(im,bounds(title));print("MOJE actual native title contrast",role,width,json.dumps(contrast),flush=True)
    # First capture can have opaque form cards over the watermark. Check one
    # additional actual scrolled position before declaring the visible art absent.
    proof=None;errors=[]
    try:proof=pix.backdrop(im,asset)
    except AssertionError as error:errors.append(str(error))
    scroll=next((n for n in tree.iter("node") if n.get("scrollable")=="true"),None)
    assert scroll is not None,"Personal panel not scrollable"
    swipe(width,True,2)
    tree2,im2=screen(tag+"-moje-scrolled")
    assert str([(n.get("text"),n.get("bounds")) for n in tree.iter("node") if n.get("text")])!=str([(n.get("text"),n.get("bounds")) for n in tree2.iter("node") if n.get("text")]),"Panel did not scroll"
    if proof is None:
        try:proof=pix.backdrop(im2,asset)
        except AssertionError as error:errors.append(str(error))
    assert proof is not None,("Actual visible watermark/backdrop missing",errors)
    print("MOJE actual native backdrop",role,width,json.dumps(proof),flush=True)
    swipe(width,False,4)
    if role=="admin":
        control("Dodaj zmianę KAMAG",width)
        e3.wait("Data rozpoczęcia",seconds=25)
        control("Anuluj edycję",width)
    else:
        control("Zgłoś niedostępność",width)
        e3.wait("Nowa niedostępność",seconds=25)
        control("Anuluj edycję",width)
    # Teraz runs a per-second clock, which can prevent UiAutomator idle.
    # Take fresh actual nav bounds on the static MOJE screen, then use actual
    # screenshot restoration and the selected dock color rather than stale XML.
    teraz=bounds(wait_exact("Teraz",True));moje=bounds(wait_exact("MOJE",True))
    e3.tap(teraz);time.sleep(1.0);afterTeraz=screenshot_only(tag+"-teraz-after")
    restoreTeraz=pix.restore(EVIDENCE/(tag+"-grafik-before.png"),EVIDENCE/(tag+"-teraz-after.png"))
    x=(teraz[0]+teraz[2])//2;y=teraz[1]+4
    beforePixel=base.getpixel((x,y));activePixel=afterTeraz.getpixel((x,y))
    assert activePixel[2]-beforePixel[2]>=8,("Teraz active dock not visible",beforePixel,activePixel)
    print("MOJE actual native Teraz restored and selected pixel",role,width,json.dumps({"restore":restoreTeraz,"before":beforePixel,"active":activePixel}),flush=True)
    # Best-effort fresh selected XML if the live clock allows it; never accept
    # an old document. Actual screenshot proof is already present.
    try:
        terazTree=e3.dump();selected=exact(terazTree,"Teraz",True)
        if selected is not None:
            assert selected.get("selected")=="true","Fresh Teraz selection incorrect"
            (EVIDENCE/(tag+"-teraz-after.xml")).write_text(e3.ET.tostring(terazTree,encoding="unicode"))
    except RuntimeError as err:print("MOJE live clock no fresh XML; pixel proof used",str(err),flush=True)
    e3.tap(moje);wait_exact(heading)
    nav("Grafik");time.sleep(.4);tree,im=screen(tag+"-grafik-after")
    assert exact(tree,heading) is None
    restore=pix.restore(EVIDENCE/(tag+"-grafik-before.png"),EVIDENCE/(tag+"-grafik-after.png"))
    print("MOJE actual native restore",role,width,json.dumps(restore),flush=True)
    no_decor_announcement(tree)
    nav("MOJE");wait_exact(heading);nav("Grafik");time.sleep(.3);screen(tag+"-grafik-repeat")
    repeat=pix.restore(EVIDENCE/(tag+"-grafik-before.png"),EVIDENCE/(tag+"-grafik-repeat.png"))
    print("MOJE actual native repeated restore",role,width,json.dumps(repeat),flush=True)

def negative(role,width):
    login(role,width);time.sleep(.5)
    tag=f"native-negative-{role}-{width}"
    # The dynamic guest/locator dashboard may never become idle. First
    # attempt a freshly proved settings button (also dismiss exact OS prompt).
    try:
        settingsButton=wait_exact("Ustaw.",True,seconds=12)
        e3.tap(bounds(settingsButton))
    except AssertionError:
        # All existing roles place Settings last in the same fixed dock.
        # Screenshot evidence precedes the bounded tap, then a fresh static
        # settings screen and selected node must confirm the target.
        screenshot_only(tag+"-before-settings")
        e3.adb("shell","input","tap",str(width-30),"665")
    selected=wait_exact("Ustaw.",True,seconds=35)
    assert selected.get("selected")=="true","Negative role settings target not confirmed"
    tree,im=screen(tag)
    assert exact(tree,"MOJE",True) is None,"Unauthorized MOJE navigation "+role
    no_decor_announcement(tree)
    assert exact(tree,"MOJE · KAMAG") is None and exact(tree,"MOJA NIEDOSTĘPNOŚĆ") is None
    print("MOJE native negative",role,width,"PASS",flush=True)

def run():
    e3.test_isolation()
    assert e3.adb("shell","getprop","ro.kernel.qemu")=="1","Refuse physical device"
    e3.adb("root")
    deadline=time.monotonic()+180
    while time.monotonic()<deadline:
        try:
            if (e3.adb("get-state")=="device" and e3.adb("shell","id","-u")=="0" and e3.adb("shell","getprop","sys.boot_completed")=="1" and all("found" in e3.adb("shell","service","check",n) and "not found" not in e3.adb("shell","service","check",n) for n in ("package","activity","connectivity","wifi"))):break
        except RuntimeError:pass
        time.sleep(2)
    else:raise RuntimeError("Emulator root/boot/services unavailable")
    e3.adb("shell","cmd","connectivity","airplane-mode","enable");e3.adb("shell","svc","wifi","disable")
    phone=e3.adb("shell","service","check","phone")
    if phone.endswith(": found"):e3.adb("shell","svc","data","disable")
    elif not phone.endswith(": not found"):raise RuntimeError("Unknown phone status")
    isolation();assert e3.adb("shell","am","get-current-user")=="0"
    try:
        assert not e3.adb("reverse","--list")
        e3.adb("reverse",f"tcp:{PORT}",f"tcp:{PORT}")
        assert {tuple(line.split()[-2:]) for line in e3.adb("reverse","--list").splitlines()}=={(f"tcp:{PORT}",f"tcp:{PORT}")}
        isolation()
        e3.install_apk(str(ROOT/"app/android/app/build/outputs/apk/debug/app-debug.apk"),"-g")
        # Admin320 visual/pointer/contrast and actual Teraz restoration
        # were already proven in the prior artifact. Only missing width/role.
        for role in ("admin","employee"):authorized(role,360)
        for role in ("guest","unlinked","locator"):negative(role,360)
        isolation()
        with LOCK:assert not BAD,BAD
        print("MOJE NATIVE VISUAL QA PASS",flush=True)
    except Exception:
        e3.capture_launch_failure("moje-failure");raise
    finally:
        e3.adb("shell","am","force-stop",PKG,check=False)
        e3.adb("reverse","--remove",f"tcp:{PORT}",check=False)
        with LOCK:evidence={"counts":[[*k,v] for k,v in sorted(COUNTS.items())],"violations":BAD}
        (EVIDENCE/"synthetic-wire-counts.json").write_text(json.dumps(evidence))
        print("MOJE SYNTHETIC WIRE COUNTS",json.dumps(evidence),flush=True)

if __name__=="__main__":
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(Path(os.environ["RUNNER_TEMP"])/"qa-owner-cert.pem",Path(os.environ["RUNNER_TEMP"])/"qa-owner-key.pem")
    server=http.server.ThreadingHTTPServer(("127.0.0.1",PORT),Handler)
    server.socket=ctx.wrap_socket(server.socket,server_side=True)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try:run()
    finally:server.shutdown();server.server_close()
