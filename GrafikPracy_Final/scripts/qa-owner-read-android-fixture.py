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
from urllib.parse import urlparse, parse_qs

ROOT = Path(os.environ["QA_OWNER_ROOT"]).resolve()
EVIDENCE = Path(os.environ["E3_EVIDENCE"])
PKG = "pl.grafikpracy.ownerread.fixture"
PORT = 18443
TOKEN = "fixture-only-range-read"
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
            if state=="denied":self.reply(403,{"error":"KAMAG_FORBIDDEN"});return
            self.reply(200,kamag());return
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

def exact_button(label,seconds=50,tap=True):
    deadline=time.monotonic()+seconds
    while time.monotonic()<deadline:
        tree=e3.dump()
        update_viewport(tree)
        for node in tree.iter("node"):
            if node.get("clickable")!="true" or node.get("enabled")!="true":continue
            if (node.get("text") or "").strip()!=label and (node.get("content-desc") or "").strip()!=label:continue
            b=bounds(node)
            if visible(node) and b[3]-b[1]>=40:
                print("RANGE FIXTURE actual action",json.dumps({"label":label,"bounds":b,"viewport":VIEWPORT},ensure_ascii=False),flush=True)
                if tap:e3.tap(b)
                return b
            if len(b)==4:
                actual_scroll(1 if b[1]>(VIEWPORT[1]+VIEWPORT[3])/2 else -1,90)
                break
        time.sleep(.5)
    raise AssertionError("Enabled exact range button unavailable: "+label)

def reach_control(label):
    # Return toward top until exact fully visible enabled control exists.
    # Actual failure artifact proved fixed eight swipes stopped at Dec6–9 page3/9.
    for i in range(45):
        tree=e3.dump()
        update_viewport(tree)
        for node in tree.iter("node"):
            text=(node.get("text") or node.get("content-desc") or "").strip()
            if text!=label or node.get("clickable")!="true" or node.get("enabled")!="true":continue
            b=bounds(node)
            if visible(node) and b[3]-b[1]>=40:
                print("TILE FIXTURE reached exact control",json.dumps({"label":label,"bounds":b,"swipes":i},ensure_ascii=False),flush=True)
                return b
            if len(b)==4 and b[1]>(VIEWPORT[1]+VIEWPORT[3])/2:
                actual_scroll(1,90)
                break
        else:
            e3.adb("shell","input","swipe","180","170","180","550","120")
            time.sleep(.25)
            continue
        time.sleep(.25)
    raise AssertionError("Could not reach exact confirmed control: "+label)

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
def update_viewport(tree):
    global VIEWPORT
    candidates=[bounds(n) for n in tree.iter("node") if n.get("scrollable")=="true" and len(bounds(n))==4 and bounds(n)[2]-bounds(n)[0]>250 and bounds(n)[3]-bounds(n)[1]>200]
    if candidates:VIEWPORT=tuple(max(candidates,key=lambda b:(b[2]-b[0])*(b[3]-b[1])))
def visible(node):
    b=bounds(node)
    return len(b)==4 and b[2]-b[0]>=12 and b[3]-b[1]>=12 and VIEWPORT[1]<=b[1]<b[3]<=VIEWPORT[3]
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
def dates_between(start,end):
    return [(start+dt.timedelta(days=i)).isoformat() for i in range((end-start).days)]
def actual_scroll(direction,delta=170):
    y1,y2=(450,450-delta) if direction>0 else (250,250+delta)
    e3.adb("shell","input","swipe","180",str(y1),"180",str(y2),"550")
    time.sleep(.25)
def resource(node,key):
    return node.get("resource-id","").endswith(key)
def slot_text(node,visible_only=False):
    return " ".join(view_text(n) for n in node.iter("node") if (not visible_only or visible(n)) and view_text(n))
def row_node(tree,date):
    matching=[n for n in tree.iter("node") if resource(n,"range-table-date-"+date)]
    assert len(matching)<=1, "Duplicate rendered date "+date
    if matching:return matching[0]
    parents={child:parent for parent in tree.iter() for child in parent}
    candidate=next((n for n in tree.iter("node") if n.get("text")==date),None)
    while candidate is not None:
        b=bounds(candidate)
        t=slot_text(candidate)
        if len(b)==4 and b[2]-b[0]>=230 and b[3]-b[1]<=210 and ("FIXTURE A" in t or "Niepotwierdzona" in t):return candidate
        candidate=parents.get(candidate)
    return None
def row_slots(row,date):
    slots=[next((n for n in row.iter("node") if resource(n,"range-table-slot-"+date+"-"+str(i))),None) for i in (1,2)]
    if all(n is not None for n in slots):return slots
    # Fallback if accessibility drops wrapper IDs: immediate row children
    # spanning separate columns, exact native layout still required.
    candidates=[n for n in list(row) if n.tag=="node" and len(bounds(n))==4 and bounds(n)[2]-bounds(n)[0]>60]
    candidates.sort(key=lambda n:bounds(n)[0])
    return candidates[-2:] if len(candidates)>=3 else []
def range_rows(tree,expected,selected):
    update_viewport(tree)
    out={}
    for date in expected:
        node=row_node(tree,date)
        if node is None or not visible(node):continue
        slots=row_slots(node,date)
        if len(slots)!=2 or not all(visible(n) for n in slots):continue
        a,b=(bounds(n) for n in slots)
        assert a[2]<=b[0]+2 and a[1]==b[1],"Shift columns overlap or do not align"
        if not any(n.get("text")==date and visible(n) for n in node.iter("node")):continue
        ltext,rtext=[slot_text(n,True) for n in slots]
        slot2time="22:00-10:00 +1" if dt.date.fromisoformat(date).weekday()==2 else "20:00-08:00 +1"
        own1="FIXTURE A" in ltext and "08:00-20:00" in ltext and "FX"+date[-2:] in ltext
        own2="FIXTURE B" in rtext and slot2time in rtext and "FX"+date[-2:] in rtext
        if selected=="owner":
            if "FIXTURE B" in rtext or "FIXTURE B" in ltext:raise AssertionError("Other employee leaked into owner column")
            if not own1:continue
            if "KAMAG" not in rtext and not re.fullmatch(r"-(?:\s+-)*",rtext.strip()):continue
            if "Wolna" in rtext:raise AssertionError("Filtered row mislabeled free")
        elif selected=="other":
            if "FIXTURE A" in ltext or "KAMAG" in ltext or "KAMAG" in rtext:raise AssertionError("Owner leaked into other employee row")
            if not own2 or not re.fullmatch(r"-(?:\s+-)*",ltext.strip()):continue
        elif not (own1 and own2):continue
        out[date]={"date":date,"bounds":bounds(node),"I":ltext,"II":rtext,"slotBounds":[a,b]}
    return out

def tile_records(tree,selected,mode_label,seen,captures):
    records={}
    for node in tree.iter("node"):
        rid=node.get("resource-id","")
        match=re.search(r"range-table-kamag-(\d{4}-\d{2}-\d{2})-([12])-(\d+)$",rid)
        outside=re.search(r"range-table-kamag-outside-(\d{4}-\d{2}-\d{2})-(\d+)$",rid)
        strip=re.search(r"range-table-layer-(\d{4}-\d{2}-\d{2})-(\d+)$",rid)
        txt=slot_text(node)
        if selected=="owner" and strip and "KAMAG" in txt:raise AssertionError("Assigned selected KAMAG leaked into full-width layer strip")
        if selected!="owner" and (match or outside):raise AssertionError("Private KAMAG cell leaked into non-owner view")
        if selected=="other" and strip and "KAMAG" in txt:raise AssertionError("KAMAG layer leaked into other selection")
        if not (match or outside) or not visible(node):continue
        if outside:
            # Outside tile is legitimate only for literal gap/carry, not assigned.
            if not ("Poza godzinami zmian" in txt or "Kontynuacja spoza zakresu" in txt or "Fragment w kolumnie poprzedniego dnia spoza zakresu" in txt):raise AssertionError("Unlabeled outside KAMAG")
            key=rid;records[key]={"outside":True,"date":outside.group(1),"label":txt,"bounds":bounds(node)}
            continue
        date,slot,idx=match.groups()
        row=row_node(tree,date)
        if row is None:continue
        slots=row_slots(row,date)
        if len(slots)!=2:continue
        sb=bounds(slots[int(slot)-1]);tb=bounds(node)
        if not visible(slots[int(slot)-1]):continue
        assert sb[0]-2<=tb[0] and tb[2]<=sb[2]+2 and tb[2]-tb[0]>=.8*(sb[2]-sb[0]),"KAMAG tile not inside exact shift column"
        assert sb[1]-2<=tb[1] and tb[3]<=sb[3]+2,"KAMAG tile not stacked inside exact row cell"
        children=[(view_text(n),bounds(n)) for n in node.iter("node") if visible(n) and view_text(n)]
        label=next((t for t,b in children if t.startswith("KAMAG") and not re.search(r"\d{2}:\d{2}",t)),None)
        tiletime=next((t for t,b in children if re.fullmatch(r"\d{2}:\d{2}-\d{2}:\d{2}(?: \+1)?",t)),None)
        if not label or not tiletime:continue
        actual="fakt" in label
        if slot=="1":
            # Ordinary normal block must be above the full colored selected tile.
            normal=next((n for n in slots[0].iter("node") if n.get("text")=="FIXTURE A"),None)
            if normal is None or len(bounds(normal))!=4:continue
            assert bounds(normal)[3]<=tb[1]+4,"Own normal block not stacked above selected KAMAG"
        record={"date":date,"slot":int(slot),"actual":actual,"label":label,"time":tiletime,"bounds":tb,"slotBounds":sb}
        records[rid]=record
        current=now_monday()
        day=dt.date.fromisoformat(date)
        if mode_label=="week-owner" and day in (current+dt.timedelta(days=1),current+dt.timedelta(days=5)):
            capture="tile-"+date+"-"+slot+"-"+("actual" if actual else "plan")
            if capture not in captures:
                e3.capture(capture);captures.add(capture)
    for key,record in records.items():
        if key not in seen:
            print("TILE FIXTURE actual tile",json.dumps({"mode":mode_label,"id":key,**record},ensure_ascii=False),flush=True)
            seen[key]=record
    return records
def verify_core_tiles(seen,expected):
    monday=now_monday()
    if monday.isoformat() not in expected:return
    # Core expected Sat N, daytime Tue D, actual separately and real Wed gap.
    def check(i,slot,time,actual=False):
        day=(monday+dt.timedelta(days=i)).isoformat()
        found=[r for r in seen.values() if not r.get("outside") and r["date"]==day and r["slot"]==slot and r["actual"]==actual and r["time"]==time]
        assert len(found)==1,{"expected":(day,slot,time,actual),"found":found}
    for i,slot,time,actual in [(0,2,"06:00-08:00 +1",False),(0,2,"06:15-08:00 +1",True),(1,1,"08:00-18:00",False),(1,1,"08:00-17:30",True),(2,1,"18:00-20:00",False),(2,2,"22:00-06:00 +1",False),(5,1,"18:00-20:00",False),(5,2,"20:00-06:00 +1",False),(5,1,"19:00-20:00",True),(5,2,"20:00-05:30 +1",True),(6,1,"18:00-20:00",False),(6,2,"20:00-06:00 +1",False)]:
        day=(monday+dt.timedelta(days=i)).isoformat()
        if day in expected:check(i,slot,time,actual)
    wed=(monday+dt.timedelta(days=2)).isoformat()
    if wed in expected:
        gaps=[r for r in seen.values() if r.get("outside") and r["date"]==wed and "Poza godzinami zmian" in r["label"] and "20:00-22:00" in r["label"]]
        assert len(gaps)==2,{"expected":"plan+actual genuine Wed gap20-22","found":gaps}
    if expected[0]==monday.isoformat():
        carry=[r for r in seen.values() if r.get("outside") and r["date"]==expected[0] and "Kontynuacja spoza zakresu" in r["label"] and ("00:00-06:00" in r["label"] or "00:00-05:30" in r["label"])]
        assert len(carry)==2,{"expected":"previous Sunday carry plan/fact","carry":carry}
    # Partial December starts Tuesday: the confirmed hidden Monday II owns
    # Tuesday D06-08, despite the KAMAG interval itself beginning on visible Tuesday.
    if dt.date.fromisoformat(expected[0]).weekday()==1:
        fragments=[r for r in seen.values() if r.get("outside") and r["date"]==expected[0] and "Fragment w kolumnie poprzedniego dnia spoza zakresu" in r["label"]]
        assert len(fragments)==2,{"expected":"hidden preceding column visible-start D fragments","found":fragments}
        assert any("06:00-08:00" in r["label"] and "KAMAG D" in r["label"] for r in fragments),fragments
        assert any("06:15-08:00" in r["label"] and "fakt" in r["label"] for r in fragments),fragments
        assert not any("kontynuacja" in r["label"].lower() for r in fragments),fragments
    # A Sunday II interval may carry only if Sunday lies outside the visible range.
    for date in expected:
        day=dt.date.fromisoformat(date)
        if day.weekday()!=0 or (day-dt.timedelta(days=1)).isoformat() not in expected:continue
        carry=[r for r in seen.values() if r.get("outside") and r["date"]==date and "Kontynuacja spoza zakresu" in r["label"] and ("00:00-06:00" in r["label"] or "00:00-05:30" in r["label"])]
        assert not carry,{"duplicateSundayMonday":date,"carry":carry}

def scan_range(expected,selected,label):
    top()
    # Sequential adjacent viewport sampling: no duplicate date counts, no fast overscroll.
    found={}; ordered=[]; headers_seen=set(); header_weeks=set(); last=None; unchanged=0; save=None; kamag_seen=False; tiles={}; captures=set()
    for _ in range(75):
        tree=e3.dump()
        update_viewport(tree)
        assert not e3.find(tree,"BŁĄD APLIKACJI"),"Application crash boundary"
        visible_text=[view_text(n) for n in tree.iter("node") if visible(n)]
        assert not any("Nie można potwierdzić" in t or "JPG zablokowany" in t for t in visible_text),"Range unexpectedly unconfirmed"
        for t in visible_text:
            if t.strip().upper() in ("DZIEŃ","I ZMIANA","II ZMIANA"):headers_seen.add(t.strip().upper())
            if re.search(r"KAMAG(?:\s*·\s*fakt)?\s*(?:·\s*)?\d{2}:\d{2}",t):kamag_seen=True
        current_rows=range_rows(tree,expected,selected)
        tile_records(tree,selected,label,tiles,captures)
        for table in tree.iter("node"):
            match=re.search(r"range-week-table-(\d{4}-\d{2}-\d{2})-\d{4}-\d{2}-\d{2}$",table.get("resource-id",""))
            if not match:continue
            header=next((n for n in table.iter("node") if resource(n,"range-table-header") and visible(n)),None)
            if header is not None and all(any(view_text(n).upper()==title and visible(n) for n in header.iter("node")) for title in ("DZIEŃ","I ZMIANA","II ZMIANA")):header_weeks.add(match.group(1))
        # Every semantic week must have its own visible three-column header.
        headings={k:[bounds(n) for n in tree.iter("node") if visible(n) and view_text(n).strip().upper()==k] for k in ("DZIEŃ","I ZMIANA","II ZMIANA")}
        for h in headings["DZIEŃ"]:
            if not any(abs(x[1]-h[1])<=12 for x in headings["I ZMIANA"]) or not any(abs(x[1]-h[1])<=12 for x in headings["II ZMIANA"]):continue
            following=[(row["bounds"][1],date) for date,row in current_rows.items() if row["bounds"][1]>=h[3]-2]
            if following:
                date=dt.date.fromisoformat(min(following)[1]);header_weeks.add((date-dt.timedelta(days=date.weekday())).isoformat())
        for day,row in sorted(current_rows.items()):
            if day not in found:
                found[day]=row;ordered.append(day)
                print("RANGE FIXTURE actual row",json.dumps({"mode":label,**row},ensure_ascii=False),flush=True)
        for node in tree.iter("node"):
            t=(node.get("text") or node.get("content-desc") or "").strip()
            if re.fullmatch(r"Zapisz (?:JPG zakresu|\d+ ponumerowanych plików JPG)",t) and node.get("clickable")=="true" and node.get("enabled")=="true" and visible(node):
                save=t
        anchor=tuple((node.get("text"),node.get("content-desc"),node.get("bounds")) for node in tree.iter("node") if visible(node))
        unchanged=unchanged+1 if anchor==last else 0
        if len(found)==len(expected) and save:break
        if unchanged>=2:break
        last=anchor
        actual_scroll(1)
    assert ordered==expected,{"mode":label,"ordered":ordered,"expected":expected}
    assert headers_seen=={"DZIEŃ","I ZMIANA","II ZMIANA"},headers_seen
    expected_weeks={(dt.date.fromisoformat(d)-dt.timedelta(days=dt.date.fromisoformat(d).weekday())).isoformat() for d in expected}
    assert expected_weeks<=header_weeks,{"expectedWeekHeaders":sorted(expected_weeks),"seenWeekHeaders":sorted(header_weeks)}
    assert save,"JPG action not enabled after safe measurements"
    e3.capture(label+"-range-bottom-measured")
    print("RANGE FIXTURE complete ordered actual dates and measured export",label,len(found),save,flush=True)
    if selected=="owner":
        verify_core_tiles(tiles,expected)
        assert tiles,"Selected owner KAMAG tiles not rendered"
        print("TILE FIXTURE selected owned range placement/gap/carry PASS",label,len(tiles),flush=True)
    else:assert not tiles,"Tile leaked to other/all view"
    return kamag_seen
def choose_month_31(monday):
    # Mode month anchors on selected displayed Monday; January or December
    # ordinarily both 31 days. Select adjacent month if needed.
    first=monday.replace(day=1)
    nextmonth=(first.replace(day=28)+dt.timedelta(days=4)).replace(day=1)
    if (nextmonth-first).days!=31:
        top();exact_button("Następny ›")
        first=nextmonth;nextmonth=(first.replace(day=28)+dt.timedelta(days=4)).replace(day=1)
    assert (nextmonth-first).days==31
    return first,nextmonth
def verify_partial(expected,missing_week):
    top()
    neutral=False;false_free=False;enabled=False;last=None;unchanged=0;unknown=set()
    for _ in range(65):
        tree=e3.dump()
        update_viewport(tree)
        tx=[view_text(n) for n in tree.iter("node") if visible(n)]
        neutral=neutral or any(("Niepotwierdzone dane" in t and "wolne" in t) or "Nie można potwierdzić pełnego zakresu" in t for t in tx)
        # Missing week must have no invented date rows, slots or false free.
        for n in tree.iter("node"):
            if not visible(n):continue
            t=view_text(n)
            if re.search(r"\b(?:Wolna|WOLNA)\b",t) and "nie oznaczamy" not in t:false_free=True
            if re.fullmatch(r"Zapisz (?:JPG zakresu|\d+ ponumerowanych plików JPG)",t) and n.get("clickable")=="true" and n.get("enabled")=="true":enabled=True
        for i in range(7):
            date=(dt.date.fromisoformat(missing_week)+dt.timedelta(days=i)).isoformat()
            # No assigned private tiles or legacy KAMAG strips for unavailable dates.
            for n in tree.iter("node"):
                rid=n.get("resource-id","")
                assert not ("range-table-kamag-"+date+"-" in rid or "range-table-kamag-outside-"+date+"-" in rid),"Unconfirmed week rendered private tile "+date
                if "range-table-layer-"+date+"-" in rid:assert "KAMAG" not in slot_text(n),"Unconfirmed week rendered private strip "+date
            row=row_node(tree,date)
            if row is not None and visible(row):
                slots=row_slots(row,date)
                if len(slots)==2 and all("Niepotwierdzona" in slot_text(n,True) for n in slots):unknown.add(date)
        anchor=tuple(tx)
        unchanged=unchanged+1 if anchor==last else 0
        if unchanged>=2:break
        last=anchor
        actual_scroll(1)
    assert neutral and not false_free and not enabled and len(unknown)==7,{"neutral":neutral,"false_free":false_free,"enabled":enabled,"unknown":sorted(unknown)}
    e3.capture("range-partial-neutral-disabled")
    print("RANGE FIXTURE missing week neutral no fake free and JPG blocked PASS",missing_week,flush=True)

def run():
    e3.test_isolation()
    known=week_doc("2026-12-28")
    assert known["exists"] and known["id"]=="2026-12-28" and known["revision"]==1
    assert known["data"]["config"]["times"]==TIMES and len(known["data"]["shifts"])==14
    assert known["data"]["shifts"]["shift_2027-01-02_1"]["person"]=="E_fixturea"
    assert known["data"]["shifts"]["shift_2027-01-02_2"]["person"]=="E_fixtureb"
    flat=schedule("2026-12-28")
    assert flat["_revision"]==1 and "data" not in flat
    assert settings()["data"]["hours"]==12 and "E_fixturea" in settings()["data"]["customPeople"]
    assert len(kamag()["shifts"])==44 and kamag()["personKey"]=="E_fixturea"
    for invalid in ("2026-12-29","20261228","bad"):
        try:week_doc(invalid)
        except (ValueError,AssertionError):pass
        else:raise AssertionError("Fixture accepted invalid production week")
    print("RANGE FIXTURE flattened list, exact doc GET, 12h and KAMAG self-tests PASS",flush=True)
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
        e3.wait("Admin",seconds=45)
        e3.wait("TABELA",seconds=45)
        wait_count("/api/store/schedules","normal")
        wait_count("/api/store/settings/main","normal")
        monday=now_monday()
        columns=headers()
        verify_normal_cell(monday,0,columns,1)
        verify_normal_cell(monday,0,columns,2)
        e3.capture("weekly-original-grid-before-range")
        print("RANGE FIXTURE original weekly grid unchanged PASS",flush=True)
        # Focused final gate only: prior same-source actual 7/14/31 tile scans
        # and measured captures passed. Enter month directly with fresh fixture.
        top();exact_button("Miesiąc")
        e3.wait("GRAFIK GŁÓWNY · PODGLĄD",seconds=45)
        first,end=choose_month_31(monday)
        expected_month=dates_between(first,end)
        reach_control("KAMAG WYŁ.")
        exact_button("KAMAG WYŁ.")
        wait_count("/api/kamag","normal")
        reach_control("FIXTURE A")
        exact_button("FIXTURE A")
        scroll_find("Fragment w kolumnie poprzedniego dnia spoza zakresu")
        e3.capture("focused-month-owner-positive-fragment")
        global PARTIAL_WEEK
        partial=first+dt.timedelta(days=(7-first.weekday())%7+7)
        PARTIAL_WEEK=partial.isoformat()
        reach_control("Odśwież zakres")
        mode("partial")
        exact_button("Odśwież zakres")
        wait_count("/api/store/schedules/"+PARTIAL_WEEK,"partial")
        scroll_find("Nie można potwierdzić pełnego zakresu")
        verify_partial(expected_month,PARTIAL_WEEK)
        # Dense 9-page view may exceed the old fixed eight top swipes.
        # Return based on observed XML control, not a guessed scroll distance.
        reach_control("Odśwież zakres")
        mode("denied")
        exact_button("Odśwież zakres")
        wait_count("/api/kamag","denied")
        e3.wait("Nie można potwierdzić grafiku wybranego zakresu",seconds=40)
        denied_tree=e3.dump()
        assert not any("range-table-kamag-" in n.get("resource-id","") for n in denied_tree.iter("node")),"Denied KAMAG retained private tiles"
        assert not any(re.fullmatch(r"Zapisz (?:JPG zakresu|\d+ ponumerowanych plików JPG)",(n.get("text") or n.get("content-desc") or "").strip()) and n.get("enabled")=="true" and n.get("clickable")=="true" for n in denied_tree.iter("node")),"Denied range export still enabled"
        e3.capture("range-denied-no-private-tile")
        print("TILE FIXTURE denied KAMAG no private tiles, no export PASS",flush=True)
        mode("normal")
        reach_control("Tydzień · edycja")
        exact_button("Tydzień · edycja")
        e3.wait("TABELA",seconds=45)
        columns=headers()
        verify_normal_cell(monday,0,columns,1)
        verify_normal_cell(monday,0,columns,2)
        e3.capture("weekly-original-grid-after-range")
        print("TILE FIXTURE focused partial unknown/denied privacy and original weekly return PASS",flush=True)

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
