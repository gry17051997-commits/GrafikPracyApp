"""NEVER-MERGE synthetic authenticated Android fixture, localhost HTTPS only."""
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
from urllib.parse import urlparse, parse_qs

ROOT = Path(os.environ["QA_OWNER_ROOT"]).resolve()
EVIDENCE = Path(os.environ["E3_EVIDENCE"])
PKG = "pl.grafikpracy.ownerread.fixture"
PORT = 18443
TOKEN = "fixture-only-owner-read"
EMAIL = "fixture@example.invalid"
PASSWORD = "fixture-only"
USER = {"uid":"fixture-employee","id":"fixture-employee","email":EMAIL,"role":"employee",
        "disabled":False,"personKey":None,"displayName":"Fixture Employee"}
COUNTS = collections.Counter()
EVENTS = []
WEEKS = set()
VARIANT = os.environ["QA_OWNER_VARIANT"]
LOCK = threading.Lock()
MODE = "normal"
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
NAMES={"FXA":{"name":"FIXTURE A","color":"#315b87"},"FXB":{"name":"FIXTURE B","color":"#5a477c"}}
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
        for si,person in ((1,"FXA"),(2,"FXB")):
            shifts[f"shift_{day}_{si}"]={"person":person,"warehouse":"SP3","shift":si}
    # Collection GET is flat id/_revision plus document fields (distinct from doc GET).
    return {"id":week,"_revision":1,"weekId":week,
            "config":{"hours":12,"times":TIMES,"warehouse":"SP3","rotation":"P"},"shifts":shifts}
def settings():
    return {"exists":True,"id":"main","revision":1,"data":{"hours":12,"rotation":"P","warehouse":"SP3",
            "times":{"12":TIMES},"customPeople":NAMES,"autoGenerateWeeks":False}}
def projection(week):
    monday=week_date(week)
    previous=monday-dt.timedelta(days=1)
    tuesday=monday+dt.timedelta(days=1)
    saturday=monday+dt.timedelta(days=5)
    def utc(date,hour,minute=0):
        from zoneinfo import ZoneInfo
        return dt.datetime.combine(date,dt.time(hour,minute),ZoneInfo("Europe/Warsaw")).astimezone(dt.timezone.utc).isoformat().replace("+00:00","Z")
    return {"main":[{"warehouse":"FIXTURE OWNER ONLY","shift":1,"startsAt":utc(monday,8),"endsAt":utc(monday,20)}],
            "kamag":[
              {"startsAt":utc(previous,18),"endsAt":utc(monday,6),"actualStartsAt":utc(previous,18,15),"actualEndsAt":utc(monday,5,45)},
              {"startsAt":utc(tuesday,6),"endsAt":utc(tuesday,18),"actualStartsAt":utc(tuesday,6,15),"actualEndsAt":utc(tuesday,17,30)},
              {"startsAt":utc(saturday,18),"endsAt":utc(saturday+dt.timedelta(days=1),6),"actualStartsAt":utc(saturday,19),"actualEndsAt":utc(saturday+dt.timedelta(days=1),5,30)}]}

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
            EVENTS.append((p,state))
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
        if p in ("/api/owner-read","/api/owner-read/check"):
            qs=parse_qs(u.query)
            try:
                print("OWNER READ synthetic query",json.dumps({"path":p,"query":u.query}),flush=True)
                assert set(qs)=={"week"} and len(qs["week"])==1, "unexpected query keys/count"
                data=projection(qs["week"][0])
                with LOCK: WEEKS.add(qs["week"][0])
            except (ValueError,AssertionError,KeyError) as error:
                print("OWNER READ fixture week rejection",type(error).__name__,repr(error),flush=True)
                with LOCK: BAD.append(("invalid week",p,u.query,type(error).__name__,str(error)))
                self.reply(400,{"error":"INVALID_WEEK"}); return
            if state=="revoked":
                self.reply(403,{"error":"OWNER_READ_UNAVAILABLE"}); return
            if p.endswith("/check"):
                self.reply(200,{"ok":True,"revision":"fixture-r1"}); return
            if state=="error":
                self.reply(503,{"error":"OWNER_READ_UNAVAILABLE"}); return
            if state=="timeout":
                time.sleep(6.5)
            self.reply(200,data); return
        if p=="/api/store/settings/main":
            self.reply(200,settings()); return
        if p=="/api/store/schedules":
            monday=now_monday()
            self.reply(200,{"docs":[schedule((monday+dt.timedelta(days=i*7)).isoformat()) for i in (-1,0,1)]}); return
        if p.startswith("/api/store/"):
            parts=p.split("/")
            self.reply(200,{"exists":False} if len(parts)==5 else {"docs":[]}); return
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

def wait_click(label, seconds=35):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        tree=e3.dump()
        if e3.find(tree,"BŁĄD APLIKACJI"): raise AssertionError("Application crash boundary")
        bounds=e3.find(tree,label,clickable=True) or e3.find(tree,label)
        if bounds:
            e3.tap(bounds)
            return
        time.sleep(.5)
    raise AssertionError("Missing action: "+label)

def visible_match(tree,label,clickable=False):
    for node in tree.iter("node"):
        if clickable and (node.get("clickable")!="true" or node.get("enabled")!="true"): continue
        actual=node.get("text","")+" "+node.get("content-desc","")
        if label not in actual: continue
        b=[int(x) for x in re.findall(r"\d+",node.get("bounds",""))]
        # Android reports off-screen clipped descendants with inverted or tiny bounds.
        if len(b)==4 and b[2]-b[0]>=12 and b[3]-b[1]>=12 and 62<=b[1]<b[3]<=636:
            print("OWNER READ actual visible match",json.dumps({"requested":label,"actual":actual.strip(),"bounds":b,"clickable":clickable},ensure_ascii=False),flush=True)
            return b
    return None

def scroll_step(direction):
    # Actual root ScrollView viewport y62..636; prior 380px fast swipe skipped
    # the first row at y637. Slow 90px movement keeps neighboring rows visible.
    y1,y2=(450,360) if direction>0 else (360,450)
    e3.adb("shell","input","swipe","180",str(y1),"180",str(y2),"450")
    time.sleep(.2)

def scroll_find(label, clickable=False):
    # Walk from current position, then one bounded reverse search if overshot.
    for direction,limit in ((1,18),(-1,30)):
        previous=None
        unchanged=0
        for i in range(limit):
            tree=e3.dump()
            if e3.find(tree,"BŁĄD APLIKACJI"): raise AssertionError("Application crash boundary")
            bounds=visible_match(tree,label,clickable)
            if bounds: return bounds
            anchor=tuple((node.get("text"),node.get("content-desc"),node.get("bounds")) for node in tree.iter("node") if node.get("text") or node.get("content-desc"))
            unchanged=unchanged+1 if anchor==previous else 0
            if unchanged>=2: break
            previous=anchor
            scroll_step(direction)
    raise AssertionError("Missing visible owner fixture label: "+label)

def top():
    for _ in range(8):
        e3.adb("shell","input","swipe","180","170","180","550","120")
    time.sleep(.4)

def owner_toggle():
    top()
    for _ in range(12):
        tree=e3.dump()
        for node in tree.iter("node"):
            if node.get("clickable")!="true" or node.get("enabled")!="true": continue
            actual=(node.get("text","")+" "+node.get("content-desc","")).strip()
            if "KAMAG" not in actual or "właściciela" not in actual.lower(): continue
            b=visible_match(tree,actual,clickable=True)
            if b: return b,actual
        scroll_step(1)
    raise AssertionError("Owner read action not reachable")
def open_owner():
    b,label=owner_toggle()
    print("OWNER GRID explicit owner action",json.dumps({"actual":label,"bounds":b},ensure_ascii=False),flush=True)
    e3.tap(b)

def wait_count(path,state,min_count=1,seconds=25):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        if count(path,state)>=min_count: return
        time.sleep(.2)
    raise AssertionError("Missing physical synthetic request: "+path+" "+state)

DAY_NAMES=("Poniedziałek","Wtorek","Środa","Czwartek","Piątek","Sobota","Niedziela")
def normalized(s):
    return " ".join(s.split()).replace("–","-").replace("—","-").replace(" - ","-")
def bounds(row):
    return [int(x) for x in re.findall(r"\d+",row.get("bounds",""))]
def view_text(node):
    return normalized((node.get("text","")+" "+node.get("content-desc","")).strip())
def visible(node):
    b=bounds(node)
    return len(b)==4 and b[2]-b[0]>=12 and b[3]-b[1]>=12 and 62<=b[1]<b[3]<=636
def assert_no_detached_board(tree):
    for node in tree.iter("node"):
        t=view_text(node)
        assert not re.search(r"(?:Poniedziałek|Wtorek|Środa|Czwartek|Piątek|Sobota|Niedziela) · \d{2}\.\d{2}\.\d{4}",t), "Separate owner date board rendered"
        assert "FIXTURE OWNER ONLY" not in t, "Owner projected ordinary shift replaced public grid"
def seek(predicate,desc):
    for direction,limit in ((1,24),(-1,34)):
        previous=None
        unchanged=0
        for _ in range(limit):
            tree=e3.dump()
            assert_no_detached_board(tree)
            assert not e3.find(tree,"BŁĄD APLIKACJI"),"Application crash boundary"
            found=predicate(tree)
            if found:
                print("OWNER GRID visible proof",json.dumps({"expected":desc,"match":found},ensure_ascii=False),flush=True)
                return found
            anchor=tuple((node.get("text"),node.get("content-desc"),node.get("bounds")) for node in tree.iter("node") if node.get("text") or node.get("content-desc"))
            unchanged=unchanged+1 if anchor==previous else 0
            if unchanged>=2: break
            previous=anchor
            scroll_step(direction)
    raise AssertionError("Missing owner grid evidence: "+desc)
def headers():
    top()
    names=("Dzień","I ZMIANA","II ZMIANA")
    def check(tree):
        found=[]
        for title in names:
            n=next((x for x in tree.iter("node") if x.get("text")==title and visible(x)),None)
            if n is None:return None
            found.append(bounds(n))
        assert found[0][2]<=found[1][0]+2 and found[1][2]<=found[2][0]+2,"Grid columns overlap"
        return found
    return seek(check,"Original Dzień | I ZMIANA | II ZMIANA")
def date_label(monday,i):
    return DAY_NAMES[i]+" "+(monday+dt.timedelta(days=i)).strftime("%d.%m")
def row_match(tree,monday,i):
    label=date_label(monday,i)
    return next((bounds(n) for n in tree.iter("node") if n.get("text")==label and visible(n)),None)
def in_cell(node,row,col):
    b=bounds(node)
    if not visible(node):return False
    return col[0]-3<=(b[0]+b[2])/2<=col[2]+3 and max(b[1],row[1])<min(b[3],row[3])
def verify_normal_cell(monday,i,columns,slot):
    label="FIXTURE A" if slot==1 else "FIXTURE B"
    hours="08:00-20:00" if slot==1 else "20:00-08:00"
    def check(tree):
        day=row_match(tree,monday,i)
        if not day:return None
        nodes=[n for n in tree.iter("node") if in_cell(n,day,columns[slot])]
        if not any(label in view_text(x) for x in nodes) or not any(hours in view_text(x) for x in nodes):return None
        return {"row":date_label(monday,i),"slot":slot,"name":label,"hours":hours,"rowBounds":day}
    return seek(check,f"{date_label(monday,i)} shift {slot} normal {label} {hours}")
def verify_badge(monday,i,columns,slot,time_range,actual=False):
    wanted=normalized(time_range)
    pattern=re.compile(r"KAMAG"+(r"\s*·\s*fakt" if actual else r"(?!\s*·\s*fakt)")+r"\s*(?:·\s*)?"+re.escape(wanted))
    def check(tree):
        day=row_match(tree,monday,i)
        if day is None:return None
        for n in tree.iter("node"):
            text=view_text(n)
            if pattern.search(text) and in_cell(n,day,columns[slot]):
                return {"row":date_label(monday,i),"slot":slot,"actual":actual,"label":text,"bounds":bounds(n),"rowBounds":day}
        return None
    return seek(check,f"{date_label(monday,i)} shift {slot} {'actual' if actual else 'plan'} {time_range}")
def verify_carry(monday,columns):
    top()
    def check(tree):
        day=row_match(tree,monday,0)
        if day is None:return None
        for n in tree.iter("node"):
            t=view_text(n)
            if "Kontynuacja zmiany" in t and "KAMAG" in t and visible(n) and bounds(n)[3]<=day[1]+4:
                return {"label":t,"bounds":bounds(n),"mondayBounds":day}
        return None
    return seek(check,"Previous Sunday overnight carry above Monday")
def assert_no_visible_badges(tree):
    assert_no_detached_board(tree)
    for n in tree.iter("node"):
        t=view_text(n)
        assert not re.search(r"KAMAG(?:\s*·\s*fakt)?\s*(?:·\s*)?\d{2}:\d{2}",t),"Delegated badge remained after denial/revocation"
def verify_absent(monday,columns):
    # Wait until grant retirement, then test actual original row and no badges in it.
    deadline=time.monotonic()+20
    while time.monotonic()<deadline:
        tree=e3.dump()
        if not any(re.search(r"KAMAG(?:\s*·\s*fakt)?\s*(?:·\s*)?\d{2}:\d{2}",view_text(n)) for n in tree.iter("node")):break
        time.sleep(.5)
    else: raise AssertionError("Retired delegated badge remained")
    top()
    assert_no_visible_badges(e3.dump())
    verify_normal_cell(monday,5,columns,1)
    assert_no_visible_badges(e3.dump())
    e3.capture("grid-saturday-revoked")

def run():
    e3.test_isolation()
    known=projection("2026-12-28")
    assert known["main"][0]["startsAt"]=="2026-12-28T07:00:00Z"
    assert known["kamag"][0]["endsAt"]=="2026-12-28T05:00:00Z"
    assert known["kamag"][1]["actualStartsAt"]=="2026-12-29T05:15:00Z"
    assert known["kamag"][2]["startsAt"]=="2027-01-02T17:00:00Z"
    assert known["kamag"][2]["endsAt"]=="2027-01-03T05:00:00Z"
    fixture=schedule("2026-12-28")
    assert fixture["id"]=="2026-12-28" and fixture["_revision"]==1 and "data" not in fixture
    assert len(fixture["shifts"])==14 and fixture["config"]["times"]==TIMES
    assert fixture["shifts"]["shift_2027-01-02_1"]["person"]=="FXA"
    assert fixture["shifts"]["shift_2027-01-02_2"]["person"]=="FXB"
    assert settings()["data"]["hours"]==12 and set(settings()["data"]["customPeople"])=={"FXA","FXB"}
    for invalid in ("2026-12-29","20261228","bad"):
        try: projection(invalid)
        except (ValueError,AssertionError): pass
        else: raise AssertionError("Fixture accepted invalid production week")
    print("OWNER GRID projection and flattened schedule wire self-tests PASS",flush=True)
    assert e3.adb("shell","getprop","ro.kernel.qemu")=="1", "Refuse physical device"
    e3.adb("root")
    deadline=time.monotonic()+180
    while time.monotonic()<deadline:
        try:
            if (e3.adb("get-state")=="device" and e3.adb("shell","id","-u")=="0"
                and e3.adb("shell","getprop","sys.boot_completed")=="1"
                and all("found" in e3.adb("shell","service","check",n)
                    and "not found" not in e3.adb("shell","service","check",n)
                    for n in ("package","activity","connectivity","wifi"))): break
        except RuntimeError: pass
        time.sleep(2)
    else: raise RuntimeError("Emulator root/boot/services unavailable")
    e3.adb("shell","cmd","connectivity","airplane-mode","enable")
    e3.adb("shell","svc","wifi","disable")
    phone=e3.adb("shell","service","check","phone")
    if phone.endswith(": found"): e3.adb("shell","svc","data","disable")
    elif not phone.endswith(": not found"): raise RuntimeError("Unknown phone status")
    isolation()
    assert e3.adb("shell","am","get-current-user")=="0"
    try:
        assert not e3.adb("reverse","--list")
        e3.adb("reverse",f"tcp:{PORT}",f"tcp:{PORT}")
        assert {tuple(line.split()[-2:]) for line in e3.adb("reverse","--list").splitlines()}=={(f"tcp:{PORT}",f"tcp:{PORT}")}
        isolation()
        e3.install_apk(str(ROOT/"app/android/app/build/outputs/apk/debug/app-debug.apk"),"-g")
        e3.adb("shell","wm","size","360x720")
        e3.adb("shell","wm","density","160")
        e3.launch("fixture-cold")
        e3.tap(e3.wait("E-mail"))
        e3.adb("shell","input","text",EMAIL)
        e3.tap(e3.wait("Hasło"))
        e3.adb("shell","input","text",PASSWORD)
        e3.adb("shell","input","keyevent","4")
        wait_click("ZALOGUJ SIĘ")
        wait_count("/api/auth/login","normal")
        e3.wait("Pracownik",seconds=45)
        # AppRuntime starts on tab="grafik"; never tap a substring.
        e3.wait("TABELA",seconds=45)
        wait_count("/api/store/schedules","normal")
        wait_count("/api/store/settings/main","normal")
        wait_count("/api/owner-read/check","normal")
        wait_count("/api/owner-read","normal")
        wait_count("/api/owner-read/check","normal",min_count=2)
        with LOCK:
            weeks=list(WEEKS)
            events=list(EVENTS)
        assert len(weeks)==1, weeks
        first_check=events.index(("/api/owner-read/check","normal"))
        first_read=events.index(("/api/owner-read","normal"))
        assert first_check<first_read, "Projection preceded grant proof"
        print("OWNER DEFAULT auto-on after initial grant check without a tap PASS",flush=True)
        monday=week_date(weeks[0])
        scroll_find("KAMAG w głównej tabeli · podgląd bez eksportu")
        e3.capture("owner-default-enabled-no-export")
        columns=headers()
        verify_carry(monday,columns)
        e3.capture("grid-sunday-carry-above-monday")
        verify_normal_cell(monday,0,columns,1)
        verify_normal_cell(monday,0,columns,2)
        # Tuesday daytime KAMAG overlaps previous Monday II up to 08:00.
        verify_badge(monday,0,columns,2,"06:00–08:00 +1",False)
        e3.capture("grid-tuesday-morning-previous-shift-II")
        verify_badge(monday,0,columns,2,"06:15–08:00 +1",True)
        e3.capture("grid-tuesday-morning-actual-previous-shift-II")
        verify_badge(monday,1,columns,1,"08:00–18:00",False)
        e3.capture("grid-tuesday-day-shift-I")
        verify_badge(monday,1,columns,1,"08:00–17:30",True)
        e3.capture("grid-tuesday-day-actual-I")
        # Saturday N18–06 crosses I/II and midnight; different actual interval.
        verify_normal_cell(monday,5,columns,1)
        verify_normal_cell(monday,5,columns,2)
        verify_badge(monday,5,columns,1,"18:00–20:00",False)
        e3.capture("grid-saturday-plan-I")
        verify_badge(monday,5,columns,2,"20:00–06:00 +1",False)
        e3.capture("grid-saturday-plan-II")
        verify_badge(monday,5,columns,1,"19:00–20:00",True)
        e3.capture("grid-saturday-actual-I")
        verify_badge(monday,5,columns,2,"20:00–05:30 +1",True)
        e3.capture("grid-saturday-actual-II")
        print("OWNER GRID actual native in-cell normal+KAMAG plan/fact/carry PASS",flush=True)
        # Foreground visit completed, background must not issue delegated reads.
        e3.adb("shell","input","keyevent","3")
        time.sleep(2)
        background=count("/api/owner-read","normal")
        time.sleep(18)
        assert count("/api/owner-read","normal")==background,"Background projection request"
        print("OWNER DEFAULT no physical projection read while backgrounded PASS",flush=True)
        result=e3.adb("shell","am","start","-W","--user","0","-n",e3.LAUNCHER)
        assert "Status: ok" in result
        wait_count("/api/owner-read","normal",min_count=background+1)
        scroll_find("KAMAG w głównej tabeli · podgląd bez eksportu")
        b,label=owner_toggle()
        assert "WŁ." in label,label
        e3.tap(b)
        scroll_find("Grafik właściciela i KAMAG · tylko odczyt · WYŁ.")
        verify_absent(monday,columns)
        e3.capture("owner-manual-off")
        before=count("/api/owner-read","normal")
        time.sleep(7)
        assert count("/api/owner-read","normal")==before
        # Force-stop deliberately, without clearing application preferences.
        e3.adb("shell","am","force-stop","--user","0",PKG)
        result=e3.adb("shell","am","start","-W","--user","0","-n",e3.LAUNCHER)
        assert "Status: ok" in result
        # Session may persist or require a new synthetic login, but local UID preference must persist.
        deadline=time.monotonic()+90
        while time.monotonic()<deadline:
            tree=e3.dump()
            if e3.find(tree,"TABELA"): break
            if e3.find(tree,"E-mail"):
                e3.tap(e3.wait("E-mail"))
                e3.adb("shell","input","text",EMAIL)
                e3.tap(e3.wait("Hasło"))
                e3.adb("shell","input","text",PASSWORD)
                e3.adb("shell","input","keyevent","4")
                wait_click("ZALOGUJ SIĘ")
                e3.wait("TABELA",seconds=45)
                break
            time.sleep(.5)
        else: raise AssertionError("Cold restart did not reach synthetic schedule")
        top()
        scroll_find("Grafik właściciela i KAMAG · tylko odczyt · WYŁ.")
        time.sleep(7)
        assert count("/api/owner-read","normal")==before,"Stored OFF did not survive process restart"
        columns=headers()
        verify_absent(monday,columns)
        e3.capture("owner-restart-keeps-off")
        print("OWNER DEFAULT stored manual OFF survives actual process restart PASS",flush=True)
        open_owner()
        wait_count("/api/owner-read","normal",min_count=before+1)
        columns=headers()
        verify_badge(monday,5,columns,1,"18:00–20:00",False)
        verify_badge(monday,5,columns,2,"20:00–06:00 +1",False)
        mode("revoked")
        wait_count("/api/owner-read","revoked")
        verify_absent(monday,columns)
        e3.capture("owner-revoked")
        print("OWNER DEFAULT revoked removes delegated badges and leaves normal grid PASS",flush=True)
        revoked_before=count("/api/owner-read","revoked")
        open_owner()
        scroll_find("Nie udało się potwierdzić grafiku")
        time.sleep(7)
        assert count("/api/owner-read","revoked")==revoked_before,"Denied grant dispatched projection"
        e3.capture("owner-denied-no-projection")
        print("OWNER DEFAULT denied explicit check dispatches no projection PASS",flush=True)

        isolation()
        with LOCK: assert not BAD, BAD
    except Exception:
        e3.capture_launch_failure("owner-failure")
        raise
    finally:
        e3.adb("shell","am","force-stop",PKG,check=False)
        e3.adb("reverse","--remove",f"tcp:{PORT}",check=False)
        with LOCK:
            evidence={"counts":[[*k,v] for k,v in sorted(COUNTS.items())],"violations":BAD}
        (EVIDENCE/"synthetic-wire-counts.json").write_text(json.dumps(evidence))
        print("SYNTHETIC WIRE COUNTS",json.dumps(evidence),flush=True)

if __name__=="__main__":
    ctx=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(Path(os.environ["RUNNER_TEMP"])/"qa-owner-cert.pem",Path(os.environ["RUNNER_TEMP"])/"qa-owner-key.pem")
    server=http.server.ThreadingHTTPServer(("127.0.0.1",PORT),Handler)
    server.socket=ctx.wrap_socket(server.socket,server_side=True)
    thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
    try: run()
    finally: server.shutdown();server.server_close()
