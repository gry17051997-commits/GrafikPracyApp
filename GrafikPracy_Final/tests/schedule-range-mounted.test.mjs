import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {planScheduleRange} from '../scheduleRange.mjs';
import * as rangeModel from '../scheduleRange.mjs';
import * as layerModel from '../scheduleLayers.mjs';
import {localIso,plusDays,kamagPlanKind,warsawFields} from '../kamagViewModel.mjs';
import * as presentation from '../scheduleExportPresentation.mjs';
import {captureVerifiedScheduleRange} from '../scheduleRangeCapture.mjs';
const require=createRequire(import.meta.url),babel=require('@babel/core');
const source=readFileSync(new URL('../ScheduleRangePanel.js',import.meta.url),'utf8');
const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
const P={name:'Pracownik A',color:'#123456'},R={name:'Pracownik B',color:'#654321'};
function fixture(plan,layers,revision=1,main12=false,crossWeek=false,earlyDay=false,weekend=false){
 const times=main12?{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'};
 const snapshot={plan,settingsRevision:1,people:{P,R},layerSelection:layers,ready:true,weeks:plan.weeks.map(w=>({
  week:w.week,status:'confirmed',layerReady:true,rosterReady:true,revision,hours:main12?12:10,dates:w.dates,
  days:w.dates.map(date=>({date,shifts:[{shift:1,person:'P',name:P.name,color:P.color,warehouse:'MAG A',startTime:times.s1,endTime:times.e1},
    {shift:2,person:'R',name:R.name,color:R.color,warehouse:'MAG B',startTime:times.s2,endTime:times.e2}],
   layers:[...(layers.availability?[{kind:'availability',ownerKey:'P',label:'N · Pracownik A',time:'07:00–08:00',continued:false},{kind:'availability',ownerKey:'R',label:'N · Pracownik B',time:'09:00–10:00',continued:false}]:[]),...(layers.kamag&&['2027-01-04','2027-01-05'].includes(date)?[{kind:'kamag',ownerKey:'P',label:'KAMAG',time:date.endsWith('04')?'18:00–00:00 +1':'00:00–06:00',continued:date.endsWith('05'),interval:{startDate:'2027-01-04',startTime:'18:00',endDate:'2027-01-05',endTime:'06:00'}},{kind:'kamag',ownerKey:'R',label:'FOREIGN_KAMAG',time:'06:00–18:00',continued:false,interval:{startDate:date,startTime:'06:00',endDate:date,endTime:'18:00'}}]:[])]}))
 }))};
 if(layers.kamag){
  if(earlyDay)for(const w of snapshot.weeks)for(const d of w.days)if(['2026-12-01','2027-01-11'].includes(d.date)){const interval={startDate:d.date,startTime:'06:00',endDate:d.date,endTime:'18:00'};d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:'06:00–18:00',continued:false,interval},{kind:'kamag',ownerKey:'P',label:'KAMAG · fakt',time:'06:15–17:30',continued:false,interval:{...interval,startTime:'06:15',endTime:'17:30'}});}
  if(weekend)for(const w of snapshot.weeks)for(const d of w.days)if(['2027-01-09','2027-01-10'].includes(d.date))d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:d.date.endsWith('09')?'18:00–00:00 +1':'00:00–06:00',continued:d.date.endsWith('10'),interval:{startDate:'2027-01-09',startTime:'18:00',endDate:'2027-01-10',endTime:'06:00'}});
  if(crossWeek)for(const w of snapshot.weeks)for(const d of w.days)if(['2027-01-10','2027-01-11'].includes(d.date))d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:d.date.endsWith('10')?'18:00–00:00 +1':'00:00–06:00',continued:d.date.endsWith('11'),interval:{startDate:'2027-01-10',startTime:'18:00',endDate:'2027-01-11',endTime:'06:00'}});
  if(main12)for(const w of snapshot.weeks)for(const d of w.days)if(['2027-01-04','2027-01-05'].includes(d.date))d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG · fakt',time:d.date.endsWith('04')?'18:15–00:00 +1':'00:00–05:30',continued:d.date.endsWith('05'),interval:{startDate:'2027-01-04',startTime:'18:15',endDate:'2027-01-05',endTime:'05:30'}});
  const rows=new Map();
  for(const w of snapshot.weeks)for(const day of w.days)for(const l of day.layers)if(l.kind==='kamag'&&l.interval){
   const x=l.interval;rows.set(JSON.stringify([l.ownerKey,l.label,x]),{ownerKey:l.ownerKey,person:l.label==='FOREIGN_KAMAG'?'KAMAG':l.label,start:Date.parse(localIso(x.startDate,x.startTime)),end:Date.parse(localIso(x.endDate,x.endTime))});
  }
  const effective=[],all=[...rows.values()];
  for(const plan of all.filter(r=>r.person==='KAMAG')){
   const fact=all.find(r=>r.person==='KAMAG · fakt'&&r.ownerKey===plan.ownerKey&&warsawFields(r.start).date===warsawFields(plan.start).date);
   const meta={planKind:kamagPlanKind(new Date(plan.start).toISOString(),new Date(plan.end).toISOString()),plannedStart:plan.start,plannedEnd:plan.end};
   effective.push({...plan,...meta,effective:!fact});if(fact)effective.push({...fact,...meta,effective:true});
  }
  const allSeen=new Map();
  for(const w of snapshot.weeks){
   const legacyDays=Array.from({length:7},(_,i)=>w.days.find(d=>d.date===plusDays(w.week,i))||{shifts:[{startTime:times.s1,endTime:times.e1},{startTime:times.s2,endTime:times.e2}]});
   const cells=layerModel.projectEffectiveKamagTiles?layerModel.projectEffectiveKamagTiles(w.week,effective,w.dates):layerModel.projectKamagCells(w.week,legacyDays,times,all,w.dates);
   let legacy=null;try{legacy=rangeModel.projectAllKamagRangeMarks?.(w.week,legacyDays,times,all,w.dates,allSeen);}catch{}
   for(const day of w.days){day.kamagCells=cells[day.date];if(legacy)day.allKamagMarks=legacy[day.date];}
  }
 }
 return snapshot;
}
function mounted(role='admin',platform='android',options={}){
 let cursor=0,mode=options.mode||'two',session={},active=true,revision=1,missing=false;const cells=[],effects=[],reads=[],captures=[],saved=[],shared=[],printed=[];
 let holdCapture=null,holdPrint=null,appListener=null,picker=null,holdPreference=null,holdPreferenceWrite=null,density=3;
 const scope={uid:options.uid||'fixture',role,personKey:'P'};
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
  useRef(value){const i=cursor++;return cells[i]??={current:value};},
  useMemo(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value;},
  useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){let next={deps};cells[i]=next;effects.push(()=>{old?.cleanup?.();next.cleanup=fn();});}},
  createElement(type,props,...children){return {type,props:props||{},children};}
 };
 const native={Platform:{OS:platform},PixelRatio:{get:()=>density},StyleSheet:{create:x=>x},AppState:{currentState:Object.hasOwn(options,'initialState')?options.initialState:'active',addEventListener:(_event,fn)=>{appListener=fn;return {remove(){if(appListener===fn)appListener=null;}};}}};
 for(const n of ['ScrollView','Text','TouchableOpacity','View'])native[n]=n;
 const storage=options.storage||{getItem:async key=>{if(holdPreference)await holdPreference;return key.startsWith('availability')?(Object.hasOwn(options,'availabilityPreference')?options.availabilityPreference:'1'):options.kamag?'1':null;},setItem:async()=>{if(holdPreferenceWrite)await holdPreferenceWrite;}};
 const mod={react,'react-native':native,'react-native-view-shot':{captureRef:async(ref,opts)=>{captures.push(opts);if(holdCapture)await holdCapture;return 'fixture://jpg';}},
  '@react-native-async-storage/async-storage':storage,'./apiClient':{api:()=>{},API_TOKEN_KEY:'fixture-token-key'},
  './kamagViewModel.mjs':{plusDays:(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)}},
  './scheduleRange.mjs':{planScheduleRange,readScheduleRange:async input=>{assert.equal(input.isCurrent(),true);reads.push({scope:input.scope,plan:input.plan});const f=fixture(input.plan,input.layers,revision,options.main12,options.crossWeek,options.earlyDay,options.weekend);if(options.stack){const d=f.weeks.flatMap(w=>w.days).find(d=>d.date==='2027-01-04');if(d)d.shifts[1]={...d.shifts[1],person:'P',name:P.name,color:P.color,warehouse:'MAG A II'};}if(options.malformedAll)delete f.weeks[0].days[0].kamagCells;if(options.ambiguous){for(const d of f.weeks[0].days){delete d.kamagCells;d.shifts[0].endTime='22:00';}}if(options.malformedSunday){const sunday=f.weeks.flatMap(w=>w.days).find(d=>d.date==='2027-01-10');if(sunday?.kamagCells){const slots=sunday.kamagCells.slots[1];if(slots.length)slots.push({...slots[0],time:'23:59–00:00 +1'});}}if(missing){const i=options.missingIndex??1;f.ready=false;f.weeks[i]={week:f.weeks[i].week,status:'unavailable',days:[],dates:f.weeks[i].dates};}return f;}},
  './scheduleExportPresentation.mjs':presentation,'./scheduleRangeCapture.mjs':{captureVerifiedScheduleRange},
  './ScheduleLayers':options.sharedPreferences||{readScheduleLayerPreference:async key=>({value:await storage.getItem(key),error:false}),writeScheduleLayerPreference:(key,value)=>storage.setItem(key,value)}};
 const out={};new Function('exports','require',code)(out,id=>mod[id]);
 const lifecycle=value=>{native.AppState.currentState=value;appListener?.(value);};
 const saveFile=async(uri,mime,name,guard)=>{
  if(picker){
   assert.equal(guard.pickerLifecycle.beforePicker(),true);
   lifecycle('background');assert.equal(guard.authorize(),false);
   if(picker.changeRevision)revision++;
   lifecycle('active');
   if(!await guard.pickerLifecycle.afterPicker())return false;
  }
  if(!guard.authorize()||!await guard.authorizeFresh()||!guard.authorize())return false;
  saved.push(name);return true;
 };
 const render=()=>{cursor=0;const r=out.default({mode,onMode:v=>{mode=v},initialAnchor:options.anchor||'2027-01-04',scope,session,authorizeParent:()=>active,defaultPeople:{P,R},saveFile,initialPerson:options.initialPerson,ownerReadBack:options.ownerReadBack,shareFile:async(uri,mime,title,authorize,authorizeFresh)=>{if(!authorize()||!await authorizeFresh()||!authorize())return false;shared.push({uri,mime,title});return true;},printPdf:async html=>{printed.push(html);if(holdPrint)await holdPrint;return 'fixture://pdf';}});effects.splice(0).forEach(fn=>fn());return r;};
 function flatten(x){
  if(Array.isArray(x))return x.flatMap(flatten);if(!x||typeof x!=='object')return [];
  if(typeof x.type==='function')return flatten(x.type({...x.props,children:x.children}));
  return [x,...flatten(x.children)];
 }
 function textOf(x){if(Array.isArray(x))return x.map(textOf).join(' ');if(!x)return '';if(typeof x==='object')return typeof x.type==='function'?textOf(x.type({...x.props,children:x.children})):textOf(x.children);return String(x);}
 const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
 const tick=()=>new Promise(r=>setImmediate(r));
 const ready=async()=>{let tree=render();await tick();tree=render();await tick();return render();};
 const measure=(tree,wholeHeight=500,width=320,pageHeight=350)=>{const layouts=flatten(tree).filter(x=>x.type==='View'&&typeof x.props.onLayout==='function');assert.ok(layouts.length);layouts.forEach((v,i)=>{const ref=v.props.ref;if(typeof ref==='function')ref({id:i});else if(ref)ref.current={id:i};v.props.onLayout({nativeEvent:{layout:{width,height:i===0?wholeHeight:pageHeight}}});});return render();};
 return {render,ready,button,textOf,flatten,measure,tick,reads,captures,saved,shared,printed,selector:out.ScheduleRangeSelector,rev:()=>revision++,missing:()=>{missing=true;},session:()=>{session={};},hold:p=>holdCapture=p,holdPrint:p=>holdPrint=p,mode:v=>mode=v,modeValue:()=>mode,stop:()=>active=false,picker:opts=>picker=opts,lifecycle,holdPreference:p=>holdPreference=p,holdPreferenceWrite:p=>holdPreferenceWrite=p,density:n=>density=n};
}
test('actual mounted two-week view filter changes presentation but not authenticated identity',async()=>{
 const h=mounted(),tree=await h.ready();assert.match(h.textOf(tree),/2027-01-04\s+–\s+2027-01-17/);assert.match(h.textOf(tree),/MAG B/);
 h.button(tree,'Pracownik A').props.onPress();const selected=h.render();
 assert.match(h.textOf(selected),/MAG A/);assert.match(h.textOf(selected),/06:00–16:00/);assert.doesNotMatch(h.textOf(selected),/MAG B|N · Pracownik B|Poza wybraną osobą|Wolna/);
 assert.equal(h.reads.every(x=>x.scope.personKey==='P'&&x.scope.role==='admin'),true);
 const ready=h.measure(selected);assert.equal(h.button(ready,'Zapisz JPG zakresu').props.disabled,false);
 await h.button(ready,'Zapisz JPG zakresu').props.onPress();assert.equal(h.saved.length,1);assert.equal(h.captures.length,1);
});
test('employee uses own filter and same-layer privacy; month missing week never enables JPG',async()=>{
 const h=mounted('employee');let tree=await h.ready();assert.doesNotMatch(h.textOf(tree),/MAG B|N · Pracownik B|Pokaż pracownika/);
 h.missing();h.mode('month');tree=h.render();assert.doesNotMatch(h.textOf(tree),/MAG A/);await h.tick();tree=h.render();assert.match(h.textOf(tree),/Niepotwierdzone dane/);assert.equal(h.button(tree,'Zapisz JPG zakresu').props.disabled,true);
});
test('midcapture revision or session changes produce no saved JPG',async()=>{
 const h=mounted();let tree=h.measure(await h.ready());let release;h.hold(new Promise(r=>release=r));
 const pending=h.button(tree,'Zapisz JPG zakresu').props.onPress();await h.tick();assert.equal(h.captures.length,1);
 h.rev();release();await pending;assert.equal(h.saved.length,0);
 const b=mounted();tree=b.measure(await b.ready());let done;b.hold(new Promise(r=>done=r));
 const next=b.button(tree,'Zapisz JPG zakresu').props.onPress();await b.tick();b.session();b.render();done();await next;assert.equal(b.saved.length,0);
});
test('range capture requires every page before saving and reports partial explicitly',async()=>{
 const snapshot={ready:true,revision:1};const calls=[];
 let result=await captureVerifiedScheduleRange({snapshot,pages:[1,2],viewCurrent:()=>true,fresh:async()=>snapshot,capture:async n=>{calls.push('capture'+n);return 'fixture://'+n;},save:async(uri,name)=>{calls.push('save'+name);return name.includes('01-z-02');},name:'Grafik_2027-01'});
 assert.equal(result.status,'partial');assert.equal(result.saved,1);assert.equal(result.total,2);assert.deepEqual(calls.slice(0,2),['capture1','capture2']);
 result=await captureVerifiedScheduleRange({snapshot,pages:[1,2],viewCurrent:()=>true,fresh:async()=>snapshot,capture:async n=>{if(n===2)throw new Error('test');return 'fixture://'+n;},save:async()=>{throw new Error('must not save');},name:'Grafik_2027-01'});
 assert.equal(result.status,'capture-error');assert.equal(result.saved,0);
});

test('measured large range uses complete numbered week files, no cropped single image',async()=>{
 const h=mounted();let tree=h.measure(await h.ready(),1800);const button=h.button(tree,'Zapisz 2 ponumerowanych plików JPG');assert.ok(button);assert.equal(button.props.disabled,false);
 await button.props.onPress();assert.equal(h.saved.length,2);assert.ok(h.saved[0].includes('01-z-02'));assert.ok(h.saved[1].includes('02-z-02'));assert.equal(h.captures.length,2);
});

test('mounted expected SAF Activity return keeps export lease only with fresh full range',async()=>{
 const h=mounted();h.picker({});let tree=h.measure(await h.ready());await h.button(tree,'Zapisz JPG zakresu').props.onPress();assert.equal(h.saved.length,1);
 const changed=mounted();changed.picker({changeRevision:true});tree=changed.measure(await changed.ready());await changed.button(tree,'Zapisz JPG zakresu').props.onPress();assert.equal(changed.saved.length,0);
 const background=mounted();tree=background.measure(await background.ready());let finish;background.hold(new Promise(r=>finish=r));const work=background.button(tree,'Zapisz JPG zakresu').props.onPress();await background.tick();background.lifecycle('background');background.lifecycle('active');finish();await work;assert.equal(background.saved.length,0);
});
test('actual file helper replaces inaccessible cached folder before creating; uncertainty never retries',async()=>{
 const app=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const start=app.indexOf('  const requestExportDirectory = async '),end=app.indexOf('  const centralAdminExport =',start);
 assert.ok(start>=0&&end>start);
 function run(stale,uncertain){
  const calls=[];let folder='old';const storage={getItem:async()=>folder,removeItem:async()=>{calls.push('clear');folder=null;},setItem:async(_key,value)=>{calls.push('remember:'+value);folder=value;}};
  const fs={EncodingType:{Base64:'base64'},readAsStringAsync:async()=>{calls.push('read-jpg');return 'fixture';},writeAsStringAsync:async()=>calls.push('write'),StorageAccessFramework:{
   readDirectoryAsync:async dir=>{calls.push('probe:'+dir);if(stale)throw new Error('inaccessible');return [];},
   requestDirectoryPermissionsAsync:async()=>{calls.push('picker');return {granted:true,directoryUri:'new'};},
   createFileAsync:async dir=>{calls.push('create:'+dir);if(uncertain)throw new Error('uncertain');return 'fixture://file';}
  }};
  const save=new Function('AsyncStorage','FileSystem','Platform','Alert','shareFile','EXPORT_DIRECTORY_KEY',app.slice(start,end)+';return saveFileToDevice;')(storage,fs,{OS:'android'},{alert:()=>{}},()=>{},'fixture-key');
  return {calls,save:()=>save('fixture://jpg','image/jpeg','Grafik_fixture.jpg',{silent:true,authorize:()=>true,
    authorizeFresh:async()=>{calls.push('fresh');return true;},pickerLifecycle:{beforePicker:()=>{calls.push('begin-picker');return true;},afterPicker:async()=>{calls.push('end-picker');return true;}}})};
 }
 const repaired=run(true,false);assert.equal(await repaired.save(),true);assert.deepEqual(repaired.calls,['read-jpg','probe:old','clear','begin-picker','picker','end-picker','fresh','remember:new','fresh','create:new','fresh','write']);
 const uncertain=run(false,true);assert.equal(await uncertain.save(),false);assert.equal(uncertain.calls.filter(x=>x.startsWith('create:')).length,1);assert.doesNotMatch(uncertain.calls.join(','),/picker|write|clear/);
});

test('range navigation while preferences load or save cannot strand the panel',async()=>{
 const h=mounted();let resume;h.holdPreference(new Promise(r=>resume=r));let tree=h.render();
 h.button(tree,'Miesiąc').props.onPress();tree=h.render();resume();await h.tick();tree=h.render();await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/2027-01-01\s+–\s+2027-01-31/);assert.doesNotMatch(h.textOf(tree),/Wczytywanie ustawień warstw/);
 let writeDone;h.holdPreferenceWrite(new Promise(r=>writeDone=r));const changing=h.button(tree,'Niedostępność WŁ.').props.onPress();tree=h.render();
 h.button(tree,'2 tygodnie').props.onPress();tree=h.render();writeDone();await changing;await h.tick();tree=h.render();await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/Niedostępność WYŁ./);assert.doesNotMatch(h.textOf(tree),/Wczytywanie ustawień warstw/);
});

test('failed layer preference write shows retry instead of permanent pending state',async()=>{
 const h=mounted();let tree=await h.ready(),rejectWrite;
 h.holdPreferenceWrite(new Promise((_resolve,reject)=>rejectWrite=reject));
 const changed=h.button(tree,'Niedostępność WŁ.').props.onPress();tree=h.render();rejectWrite(new Error('storage failure'));await changed;tree=h.render();
 assert.match(h.textOf(tree),/Nie potwierdzono ustawień warstw/);assert.ok(h.button(tree,'Ponów ustawienia warstw'));
 await h.button(tree,'Ponów ustawienia warstw').props.onPress();await h.tick();tree=h.render();await h.tick();tree=h.render();
 assert.match(h.textOf(tree),/Niedostępność WŁ./);assert.doesNotMatch(h.textOf(tree),/Wczytywanie ustawień warstw/);
});

test('actual mounted capture measures native density; safe resized JPG alone is insufficient',async()=>{
 const h=mounted();h.density(3);let tree=h.measure(await h.ready(),1500,800,400);
 assert.ok(h.button(tree,'Zapisz 2 ponumerowanych plików JPG'));await h.button(tree,'Zapisz 2 ponumerowanych plików JPG').props.onPress();assert.equal(h.saved.length,2);
 const blocked=mounted();blocked.density(3);tree=await blocked.ready();
 for(let i=0;i<5;i++){tree=blocked.measure(tree,1500,800,1500);tree=blocked.render();}
 tree=blocked.measure(tree,1500,800,1500);
 assert.equal(blocked.button(tree,'Zapisz JPG zakresu').props.disabled,true);assert.match(blocked.textOf(tree),/przekracza bezpieczny rozmiar bitmapy/);assert.equal(blocked.captures.length,0);
});

test('oversize measured weeks adapt into complete numbered day chunks before capture',async()=>{
 const h=mounted();let tree=await h.ready();
 tree=h.measure(tree,2400,320,1200);tree=h.render();
 assert.match(h.textOf(tree),/strona\s+1\s+z\s+4/);
 tree=h.measure(tree,2400,320,550);
 const save=h.button(tree,'Zapisz 4 ponumerowanych plików JPG');assert.ok(save);assert.equal(save.props.disabled,false);
 await save.props.onPress();assert.equal(h.saved.length,4);assert.equal(h.captures.length,4);
 assert.ok(h.saved[0].includes('01-z-04'));assert.ok(h.saved.at(-1).includes('04-z-04'));
});
test('capture coordinator supports complete 31-day numbered sequence but rejects over-limit',async()=>{
 const snapshot={ready:true,revision:1};const pages=Array.from({length:31},(_,i)=>i);
 const names=[];const args={snapshot,pages,viewCurrent:()=>true,fresh:async()=>snapshot,capture:async n=>'fixture://'+n,save:async(_uri,name)=>{names.push(name);return true;},name:'Grafik_2027-05'};
 const result=await captureVerifiedScheduleRange(args);assert.equal(result.saved,31);assert.equal(result.status,'saved');assert.ok(names[0].includes('01-z-31'));assert.ok(names.at(-1).includes('31-z-31'));
 assert.equal((await captureVerifiedScheduleRange({...args,pages:[...pages,31]})).status,'unavailable');
});

/* Actual AppRuntime admission/JSX branches, mounted selector via the same Babel
 * component harness. No API or device access; range mounting is observed only. */
function rangeParentHarness(){
 const source=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const access=source.slice(source.indexOf('  const personalAccess ='),source.indexOf('  useEffect(',source.indexOf('  const canViewMine=')));
 const block=source.slice(source.indexOf('  const rangeSession=exportSessionRef.current;'),source.indexOf('  const schedule = (',source.indexOf('  const rangeSession=exportSessionRef.current;')));
 const selector=source.match(/^\s*\{(.*<ScheduleRangeSelector\b.*)\}\s*$/m)?.[1];
 const begin=source.indexOf("{tab==='grafik' ? (")+ "{tab==='grafik' ? (".length;
 const end=source.indexOf(':schedule)',begin);
 assert.ok(access.includes('const canViewMine=')&&block.includes('const rangeAuthorized=')&&selector&&begin>20&&end>begin);
 const branch=source.slice(begin,end);
 const logoutStart=source.indexOf('  const cloudLogout = async () => {');
 const logout=source.slice(logoutStart,source.indexOf('\n  };',logoutStart)+5);
 assert.ok(logout.includes('await stopVehicleLocationTracking()')&&logout.includes('await apiLogout()'));
 const compiled=babel.transformSync(
  'function render(input){const {CENTRAL_API_ENABLED,cloudReady,cloudUser,cloudRole,guestMode,ready,cloudSettingsReady,mainWriteBusy,scheduleConfirmation,settingsConfirmation,rangeAuthRef,exportSessionRef,currentCloudUidRef,mainWriteLockRef,cloudDirtyRef,cloudSettingsDirtyRef,offSaveLockRef,scheduleRangeSelection,setScheduleRangeSelection,rangeLogoutPending,rangeLogoutPendingRef,setRangeLogoutPending,legacyMode,setScheduleRangeMode,ScheduleRangeSelector,ScheduleRangePanel,React,stopVehicleLocationTracking,apiLogout,AsyncStorage,setRememberLogin,setCloudUser,setCloudRole,setCloudReady,setScheduleConfirmation,setSettingsConfirmation,setScheduleExportWarning,setExportModal,setWeeks,setWeekConfigs,receiveLayerSnapshot,setMainBlock,setCloudError,sharePerson,Platform,requireConfirmedLayerExport,layerExportState,shareFile,printSchedulePdf,PEOPLE}=input;'+
  (block.includes('const scheduleRangeMode=')?'':'const scheduleRangeMode=legacyMode;')+
  "const wkKey='2027-01-04',DEFAULT_PEOPLE={},saveFileToDevice=()=>{},forgetRangeExportFolder=()=>{},REMEMBER_LOGIN_KEY='fixture';"+
  access+block+logout+'return {logout:cloudLogout,openPersonal:typeof openPersonalWeeklyExport==="function"?openPersonalWeeklyExport:null,eligible:rangeEligible,authorize:rangeAuthorized,selector:('+selector+'),panel:('+branch+':null)};}',
  {babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx']}).code;
 const renderParent=new Function(compiled+';return render;')();
 const h=mounted(),ref=current=>({current}),noop=()=>{};
 const input={CENTRAL_API_ENABLED:true,cloudReady:true,cloudUser:{uid:'fixture',role:'admin',personKey:'P'},cloudRole:'admin',guestMode:false,
  ready:true,cloudSettingsReady:true,mainWriteBusy:false,scheduleConfirmation:'',settingsConfirmation:'',
  rangeAuthRef:ref(null),exportSessionRef:ref({uid:'fixture'}),currentCloudUidRef:ref('fixture'),mainWriteLockRef:ref(false),cloudDirtyRef:ref(false),cloudSettingsDirtyRef:ref(false),offSaveLockRef:ref(false),
  rangeLogoutPending:false,rangeLogoutPendingRef:ref(0),setRangeLogoutPending:value=>{input.rangeLogoutPending=value;},
  stopCalls:0,apiCalls:0,stopImpl:async()=>{},apiImpl:async()=>{},
  stopVehicleLocationTracking:()=>{input.stopCalls++;return input.stopImpl();},apiLogout:()=>{input.apiCalls++;return input.apiImpl();},AsyncStorage:{setItem:async()=>{}},setRememberLogin:noop,
  setCloudUser:value=>{input.cloudUser=value;input.currentCloudUidRef.current=value?.uid||null;},setCloudRole:value=>{input.cloudRole=value;},setCloudReady:noop,
  setScheduleConfirmation:noop,setSettingsConfirmation:noop,setScheduleExportWarning:noop,setExportModal:noop,setWeeks:noop,setWeekConfigs:noop,receiveLayerSnapshot:noop,setMainBlock:noop,setCloudError:noop,
  sharePerson:'P',Platform:{OS:'android'},PEOPLE:{P,R},layerExportState:{ready:true},requireConfirmedLayerExport:()=>input.layerConfirmed!==false,shareFile:noop,printSchedulePdf:noop,scheduleRangeSelection:null,setScheduleRangeSelection:value=>{input.scheduleRangeSelection=value;},legacyMode:'weekly',setScheduleRangeMode:value=>{input.legacyMode=value;},
  ScheduleRangeSelector:h.selector,ScheduleRangePanel:'ScheduleRangePanel',React:{createElement:(type,props,...children)=>({type,props:props||{},children})}};
 const render=()=>renderParent(input);
 return {input,render,button:(tree,label)=>h.button(tree.selector,label),text:tree=>h.textOf(tree.selector)};
}
test('actual weekly parent selector remains visible with truthful disabled choices for every blocked sync state',()=>{
 const h=rangeParentHarness(),labels=['Tydzień · edycja','JPG tygodnia','2 tygodnie','Miesiąc'];
 const blocks=[
  ['ready',false],['cloudSettingsReady',false],['mainWriteBusy',true],['scheduleConfirmation','fixture'],
  ['mainWriteLockRef',true],['cloudDirtyRef',true],['cloudSettingsDirtyRef',true],['offSaveLockRef',true],['exportSessionRef',null]];
 for(const [key,val] of blocks){
  let old=h.input[key],isRef=key.endsWith('Ref'),prev=isRef?old.current:old;
  if(isRef)old.current=val;else h.input[key]=val;
  const tree=h.render();assert.equal(tree.eligible,false,key);assert.equal(tree.panel,null,key);
  assert.ok(tree.selector,key+' selector disappeared');assert.match(h.text(tree),/potwierdz|wczytyw|synchroniz|sesj|zapis/i);
  for(const [index,label] of labels.entries()){
   const button=h.button(tree,label);assert.ok(button,label);assert.equal(button.props.disabled,index>0);
   assert.equal(button.props.accessibilityState.disabled,index>0);
   if(index>0)button.props.onPress();
  }
  assert.equal(h.input.scheduleRangeSelection,null);assert.equal(h.input.legacyMode,'weekly');
  if(isRef)old.current=prev;else h.input[key]=prev;
 }
 const tree=h.render();assert.equal(tree.eligible,true);for(const label of labels)assert.equal(h.button(tree,label).props.disabled,false);
});
test('actual parent selector stays within existing authenticated admin and linked employee access',()=>{
 const h=rangeParentHarness();
 const role=(role,personKey,extra={})=>{h.input.cloudRole=role;h.input.cloudUser={uid:'fixture',role,personKey,...extra};return h.render();};
 assert.ok(role('employee','P').selector);assert.ok(role('admin',null).selector);
 for(const tree of [role('employee',null),role('locator','P'),role('guest','P'),role('admin','P',{disabled:true})]){
  assert.equal(tree.eligible,false);assert.equal(Boolean(tree.selector),false);assert.equal(tree.panel,null);
 }
 role('admin','P');h.input.guestMode=true;assert.equal(Boolean(h.render().selector),false);
 h.input.guestMode=false;h.input.cloudReady=false;assert.equal(Boolean(h.render().selector),false);
});
test('actual parent retains period only for same session, blocks stale panel and stale clicks through temporary sync and logout',()=>{
 const h=rangeParentHarness();let tree=h.render();h.button(tree,'2 tygodnie').props.onPress();tree=h.render();
 assert.equal(tree.panel.props.mode,'two');assert.equal(tree.authorize(),true);
 const old=tree.authorize;h.input.cloudSettingsDirtyRef.current=true;
 assert.equal(old(),false);let blocked=h.render();assert.equal(blocked.panel,null);assert.ok(blocked.selector);assert.equal(h.button(blocked,'Miesiąc').props.disabled,true);
 h.button(blocked,'Miesiąc').props.onPress();h.input.cloudSettingsDirtyRef.current=false;tree=h.render();
 assert.equal(tree.panel.props.mode,'two');assert.equal(tree.authorize(),true);assert.equal(old(),false);
 const oldPanel=tree.authorize;h.input.exportSessionRef.current={uid:'fixture'};
 assert.equal(oldPanel(),false);tree=h.render();assert.equal(tree.panel,null);assert.ok(tree.selector);
 const staleClick=h.button(tree,'Miesiąc').props.onPress;h.input.mainWriteLockRef.current=true;staleClick();
 h.input.mainWriteLockRef.current=false;tree=h.render();assert.equal(tree.panel,null);
 h.button(tree,'Miesiąc').props.onPress();tree=h.render();assert.equal(tree.panel.props.mode,'month');
 h.input.mainWriteBusy=true;blocked=h.render();h.button(blocked,'Tydzień · edycja').props.onPress();
 h.input.mainWriteBusy=false;assert.equal(h.render().panel,null);
});

test('actual parent retires range before pending STOP and API logout, failure restores only a fresh weekly context',async()=>{
 const deferred=()=>{let resolve,reject;const promise=new Promise((r,j)=>{resolve=r;reject=j;});return {promise,resolve,reject};};
 const h=rangeParentHarness();let tree=h.render();h.button(tree,'2 tygodnie').props.onPress();tree=h.render();
 assert.equal(tree.panel.props.mode,'two');const old=tree.authorize,oldSelect=tree.panel.props.onMode;
 const stop=deferred();h.input.stopImpl=()=>stop.promise;
 const failed=tree.logout();assert.equal(h.input.stopCalls,1);assert.equal(h.input.apiCalls,0);assert.equal(old(),false);oldSelect('month');
 let blocked=h.render();assert.equal(blocked.eligible,false);assert.equal(blocked.panel,null);
 assert.equal(h.button(blocked,'JPG tygodnia').props.disabled,true);
 stop.reject(Error('fixture STOP failure'));await failed;
 tree=h.render();assert.equal(tree.eligible,true);assert.equal(tree.panel,null);assert.equal(old(),false);
 oldSelect('month');assert.equal(h.render().panel,null);
 h.button(tree,'Miesiąc').props.onPress();tree=h.render();assert.equal(tree.panel.props.mode,'month');
 const before=tree.authorize,stale=tree.panel.props.onMode;
 const api=deferred();h.input.stopImpl=async()=>{};h.input.apiImpl=()=>api.promise;
 const pending=tree.logout();await new Promise(r=>setImmediate(r));assert.equal(h.input.stopCalls,2);assert.equal(h.input.apiCalls,1);assert.equal(before(),false);stale('two');
 blocked=h.render();assert.equal(blocked.panel,null);assert.equal(h.button(blocked,'2 tygodnie').props.disabled,true);
 api.resolve();await pending;tree=h.render();assert.equal(Boolean(tree.selector),false);assert.equal(tree.panel,null);assert.equal(before(),false);
});

test('web previews 14 days and full month without JPG, respects employee scope',async()=>{
 for(const mode of ['two','month']){
  const h=mounted('employee','web');h.mode(mode);
  const tree=await h.ready(),text=h.textOf(tree);
  assert.match(text,/Podgląd grafiku/);
  assert.equal(text.match(/MAG A/g)?.length,mode==='two'?14:31);
  assert.doesNotMatch(text,/MAG B|N · Pracownik B|Androidzie|Zapisz JPG|Szablon JPG/);
  assert.equal(h.captures.length,0);
 }
});

test('weekly selected personal range mounts seven ordered dates, full overnight KAMAG and no other employee details',async()=>{
 const h=mounted('admin','android',{mode:'week',initialPerson:'P',kamag:true});let tree=await h.ready();
 const text=h.textOf(tree);assert.match(text,/KAMAG N/);assert.match(text,/2027-01-04 18:00 – 2027-01-05 06:00/);assert.doesNotMatch(text,/kontynuacja/);
 assert.doesNotMatch(text,/FOREIGN_KAMAG|MAG B|Poza wybraną osobą/);
 assert.equal((text.match(/06:00–16:00/g)||[]).length,7);
 assert.deepEqual(h.reads[0].plan.weeks[0].dates,['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08','2027-01-09','2027-01-10']);
 tree=h.measure(tree);assert.ok(h.button(tree,'Udostępnij osobisty JPG'));assert.equal(h.button(tree,'Udostępnij osobisty JPG').props.disabled,false);
 await h.button(tree,'Udostępnij osobisty JPG').props.onPress();assert.equal(h.shared.length,1);assert.equal(h.shared[0].mime,'image/jpeg');assert.equal(h.captures.length,1);
 tree=h.render();await h.button(tree,'Udostępnij osobisty PDF').props.onPress();assert.equal(h.shared.length,2);assert.equal(h.shared[1].mime,'application/pdf');assert.equal(h.printed.length,1);
 assert.match(h.printed[0],/A4 portrait/);assert.match(h.printed[0],/KAMAG N/);assert.match(h.printed[0],/2027-01-04 18:00 – 2027-01-05 06:00/);
 assert.doesNotMatch(h.printed[0],/FOREIGN_KAMAG|Pracownik B|MAG B/);
 tree=h.render();await h.button(tree,'Zapisz osobisty PDF').props.onPress();assert.equal(h.saved.length,1);assert.match(h.saved[0],/\.pdf$/);
});
test('weekly personal sharing fails closed when capture completes after scope retirement or data changes',async()=>{
 for(const retire of ['scope','revision']){
  const h=mounted('admin','android',{mode:'week',initialPerson:'P',kamag:true});let tree=h.measure(await h.ready());
  let release;h.hold(new Promise(r=>release=r));
  const pending=h.button(tree,'Udostępnij osobisty JPG').props.onPress();await h.tick();
  assert.equal(h.captures.length,1);if(retire==='scope')h.stop();else h.rev();release();await pending;assert.equal(h.shared.length,0);
 }
});
test('personal weekly PDF controls do not change all-person range or employee authorization',async()=>{
 const all=mounted('admin','android',{mode:'week',kamag:true});let tree=all.measure(await all.ready());
 assert.equal(all.button(tree,'Udostępnij osobisty JPG'),undefined);assert.equal(all.button(tree,'Zapisz osobisty PDF'),undefined);
 await all.button(tree,'Zapisz JPG zakresu').props.onPress();assert.equal(all.saved.length,1);
 const emp=mounted('employee','android',{mode:'week',initialPerson:'R',kamag:true});tree=emp.measure(await emp.ready());
 assert.match(emp.textOf(tree),/Pracownik A/);assert.doesNotMatch(emp.textOf(tree),/MAG B|FOREIGN_KAMAG/);
 assert.equal(emp.reads[0].scope.personKey,'P');
});
test('actual weekly modal redirects only admitted selected person to same-session range; stale or foreign selection is not transferred',()=>{
 const h=rangeParentHarness();let tree=h.render();assert.equal(typeof tree.openPersonal,'function');
 h.input.layerConfirmed=false;tree.openPersonal();assert.equal(h.render().panel,null);
 h.input.layerConfirmed=true;tree=h.render();tree.openPersonal();tree=h.render();
 assert.equal(tree.panel.props.mode,'week');assert.equal(tree.panel.props.initialPerson,'P');
 const old=tree.authorize;h.input.exportSessionRef.current={uid:'fixture'};
 assert.equal(old(),false);tree=h.render();assert.equal(tree.panel,null);
 h.input.cloudRole='employee';h.input.cloudUser={uid:'fixture',role:'employee',personKey:'P'};h.input.sharePerson='R';
 tree=h.render();tree.openPersonal();assert.equal(h.render().panel,null);
 h.input.sharePerson='P';tree=h.render();tree.openPersonal();assert.equal(h.render().panel.props.initialPerson,'P');
});

test('personal weekly PDF remains available with a confirmed model but no safe JPG measurement',async()=>{
 for(const geometry of ['missing','unsafe']){
  const h=mounted('admin','android',{mode:'week',initialPerson:'P',kamag:true});let tree=await h.ready();
  if(geometry==='unsafe')tree=h.measure(tree,5000,0,5000);
  assert.equal(h.button(tree,'Zapisz JPG zakresu').props.disabled,true);
  assert.equal(h.button(tree,'Udostępnij osobisty JPG').props.disabled,true);
  const pdf=h.button(tree,'Zapisz osobisty PDF');assert.equal(pdf.props.disabled,false);
  await pdf.props.onPress();assert.equal(h.saved.length,1);assert.match(h.saved[0],/\.pdf$/);assert.equal(h.captures.length,0);
  assert.match(h.printed[0],/KAMAG N/);
 }
});
test('personal weekly PDF rejects a retired or revised export while native print is unresolved without measuring JPG',async()=>{
 for(const change of ['session','revision']){
  const h=mounted('admin','android',{mode:'week',initialPerson:'P',kamag:true});let tree=await h.ready();
  let resolve;h.holdPrint(new Promise(r=>resolve=r));
  const pending=h.button(tree,'Udostępnij osobisty PDF').props.onPress();await h.tick();assert.equal(h.printed.length,1);
  if(change==='session'){h.session();h.render();}else h.rev();
  resolve();await pending;assert.equal(h.shared.length,0);assert.equal(h.captures.length,0);
 }
});

/* Actual AppRuntime proposal-card JSX, both existing views. Execute only
 * the card maps with synthetic proposals and mocked callback targets. */
const proposalSource=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
function proposalCards(view,role,proposals){
 const views=[proposalSource.slice(proposalSource.indexOf('const schedule = ('),proposalSource.indexOf('const settings = (')),
  proposalSource.slice(proposalSource.indexOf('const locatorSettings = ('),proposalSource.indexOf('const conditionModalDialog = ('))];
 const body=views[view];
 const start=body.indexOf(role==='admin'?"{proposals.filter(p=>p.status==='pending').slice(0,10).map(p=>":"{proposals.slice(0,8).map(p=>");
 const end=body.indexOf('</View>)}',start)+9;
 assert.ok(start>=0&&end>start,'actual proposal card map expected');
 const jsx=body.slice(start,end),dayStart=proposalSource.indexOf('const DAYS = '),dayEnd=proposalSource.indexOf(';',dayStart)+1;
 const helperStart=proposalSource.indexOf('const formatProposalDay = ');
 const helperEnd=helperStart<0?0:proposalSource.indexOf('\n};',helperStart)+3;
 const helper=helperStart<0?'':proposalSource.slice(helperStart,helperEnd);
 const rendered=babel.transformSync('<>'+jsx+'</>',{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx']}).code;
 const calls=[],React={Fragment:'Fragment',createElement:(type,props,...children)=>({type,props:props||{},children})};
 const elements=new Function('React','proposals','calls',`
 const View='View',Text='Text',TouchableOpacity='TouchableOpacity',S={optionText:'optionText',helpLine:'helpLine'};
 const PEOPLE={P:{name:'FIX-A'},R:{name:'FIX-B'}},wkKey='2030-07-01';
 const approveProposal=p=>calls.push(['approve',p]),rejectProposal=id=>calls.push(['reject',id]);
 ${proposalSource.slice(dayStart,dayEnd)}
 ${helper}
 return ${rendered}`)(React,proposals,calls);
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...flatten(n.children)]:[];
 const nodes=flatten(elements);
 return {labels:nodes.filter(n=>n.type==='Text'&&n.props.style==='helpLine').map(n=>n.children.join('')),
  titles:nodes.filter(n=>n.type==='Text'&&n.props.style==='optionText').map(n=>n.children.join('')),
  buttons:nodes.filter(n=>n.type==='TouchableOpacity'),calls};
}
const proposalFixture=(id,weekKey,fromDay=0,toDay=6,status='pending')=>({id,weekKey,fromDay,toDay,status,fromPerson:'P',toPerson:'R',fromShift:1,toShift:2,createdAt:'2031-02-13T23:00:00Z'});
test('actual proposal card maps distinguish equal weekdays by their own week in both views and roles',()=>{
 const fixtures=[proposalFixture('a','2026-12-28'),proposalFixture('b','2027-01-04'),proposalFixture('c','2026-12-28',4,6),proposalFixture('d','2027-03-22',5,6),proposalFixture('e','2027-10-25',5,6)];
 const oldTZ=process.env.TZ;
 try{for(const zone of ['UTC','Europe/Warsaw','America/Los_Angeles']){
  process.env.TZ=zone;
  for(const view of [0,1])for(const role of ['admin','employee']){
   const {labels,titles,buttons,calls}=proposalCards(view,role,fixtures);
   assert.equal(labels.length,5);
   for(const [i,dates] of [['28.12.2026','03.01.2027'],['04.01.2027','10.01.2027'],['01.01.2027','03.01.2027'],['27.03.2027','28.03.2027'],['30.10.2027','31.10.2027']].entries()){
    assert.ok(labels[i].includes(dates[0])&&labels[i].includes(dates[1]),`${zone} view=${view} role=${role}: ${labels[i]}`);
    assert.match(labels[i],/zm\. 1.*zm\. 2/);
    assert.doesNotMatch(labels[i],/2030|2031/);
   }
   if(role==='admin'){assert.match(titles[0],/FIX-A.*FIX-B/);assert.equal(buttons.length,10);
    buttons[2].props.onPress();buttons[3].props.onPress();assert.deepEqual(calls,[['approve',fixtures[1]],['reject','b']]);
   }else{assert.match(titles[0],/Oczekuje/);assert.equal(buttons.length,0);assert.match(labels[0],/FIX-B/);}
  }
 }}finally{if(oldTZ===undefined)delete process.env.TZ;else process.env.TZ=oldTZ;}
});
test('actual cards never guess missing, rolled or non-Monday week and invalid day; existing status and controls unchanged',()=>{
 const fixtures=[proposalFixture('missing',undefined),proposalFixture('rolled','2027-02-30'),proposalFixture('non-monday','2027-01-05'),proposalFixture('not-iso','2027-1-4'),proposalFixture('bad-days','2027-01-04',-1,7),proposalFixture('fraction','2027-01-04',1.5,null),proposalFixture('ok','2027-01-04',0,6,'approved'),proposalFixture('rejected','2027-01-04',0,6,'rejected')];
 for(const view of [0,1])for(const role of ['admin','employee']){
  const {labels,titles,buttons}=proposalCards(view,role,fixtures);
  assert.equal(labels.length,role==='admin'?6:8);
  for(const label of labels.slice(0,6)){assert.equal((label.match(/data nieznana/g)||[]).length,2,label);assert.doesNotMatch(label,/\d{2}\.\d{2}\.\d{4}/);}
  if(role==='admin')assert.equal(buttons.length,12);
  else{assert.equal(buttons.length,0);assert.match(titles[6],/Zatwierdzona/);assert.match(titles[7],/Odrzucona/);}
 }
});

test('actual linked employee range points back to weekly owner KAMAG access, never exposes another person in range',async()=>{
 const p=rangeParentHarness();p.input.cloudRole='employee';p.input.cloudUser={uid:'fixture',role:'employee',personKey:'P'};
 let tree=p.render();p.button(tree,'2 tygodnie').props.onPress();tree=p.render();
 assert.equal(tree.panel.props.ownerReadBack,true);
 const h=mounted('employee','web',{ownerReadBack:tree.panel.props.ownerReadBack});tree=await h.ready();
 const back=h.button(tree,'Grafik właściciela i KAMAG · wróć do tygodnia');assert.ok(back);
 assert.doesNotMatch(h.textOf(tree),/MAG B|FOREIGN_KAMAG/);
 back.props.onPress();assert.equal(h.modeValue(),'weekly');
 const admin=rangeParentHarness();tree=admin.render();admin.button(tree,'2 tygodnie').props.onPress();tree=admin.render();
 assert.equal(tree.panel.props.ownerReadBack,false);
 const hidden=mounted('admin','web',{ownerReadBack:tree.panel.props.ownerReadBack});assert.equal(hidden.button(await hidden.ready(),'Grafik właściciela i KAMAG · wróć do tygodnia'),undefined);
});

test('actual two/month preview renders Dzień and both shift columns for every semantic week on Android and WWW',async()=>{
 for(const platform of ['android','web'])for(const mode of ['two','month'])for(const role of ['admin','employee']){
  const h=mounted(role,platform,{mode,kamag:true});const tree=await h.ready(),text=h.textOf(tree);
  const count=h.reads[0].plan.weeks.length;
  assert.equal((text.match(/Dzień/g)||[]).length,count,platform+' '+mode+' '+role);
  assert.equal((text.match(/I ZMIANA/g)||[]).length,count*2);
  assert.equal((text.match(/II ZMIANA/g)||[]).length,count);
  assert.equal((text.match(/MAG A/g)||[]).length,mode==='two'?14:31);
  if(role==='employee')assert.doesNotMatch(text,/MAG B|N · Pracownik B|FOREIGN_KAMAG/);
 }
});

test('actual multi-range table cells preserve date rows, colors, layer rows and no foreign data at both widths',async()=>{
 for(const [anchor,mode,count] of [['2027-01-04','two',14],['2027-02-01','month',28],['2028-02-01','month',29],['2027-04-01','month',30],['2027-05-01','month',31]])for(const width of [320,360]){
  const h=mounted('admin','android',{mode,anchor,kamag:true});let tree=await h.ready();
  const ids=(prefix)=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(prefix));
  const plan=h.reads[0].plan,dates=plan.weeks.flatMap(w=>w.dates);
  assert.equal(ids('range-table-header').length,plan.weeks.length);
  assert.deepEqual(ids('range-table-date-').map(n=>n.props.testID.slice(17)),dates);
  assert.equal(ids('range-table-slot-').length,count*2);
  assert.equal(ids('range-table-slot-')[0].props.style[1].backgroundColor,'#123456');
  assert.equal(ids('range-table-slot-')[1].props.style[1].backgroundColor,'#654321');
  assert.ok(ids('range-table-layer-').some(n=>n.props.style.backgroundColor==='#dbeafe'));
  if(mode==='two')assert.ok(ids('range-table-all-kamag-').some(n=>n.props.style.backgroundColor==='#fef3c7'));
  h.button(tree,'Pracownik A').props.onPress();tree=h.render();
  assert.equal(ids('range-table-header').length,plan.weeks.length);
  assert.deepEqual(ids('range-table-date-').map(n=>n.props.testID.slice(17)),dates);
  assert.doesNotMatch(h.textOf(tree),/MAG B|N · Pracownik B|FOREIGN_KAMAG/);
  const filteredSecond=ids('range-table-slot-')[1],firstDate=dates[0];
  const assigned=ids('range-table-kamag-'+firstDate+'-2-');
  if(assigned.length){assert.match(h.textOf(filteredSecond),/KAMAG N/);assert.doesNotMatch(h.textOf(filteredSecond),/MAG B|Poza wybraną osobą/);}
  else assert.equal(h.textOf(filteredSecond).trim(),'—');
  tree=h.measure(tree,1800,width,350);
  const save=h.button(tree,'Zapisz '+plan.weeks.length+' ponumerowanych plików JPG');assert.ok(save);assert.equal(save.props.disabled,false);
  await save.props.onPress();assert.equal(h.saved.length,plan.weeks.length);assert.equal(h.captures.length,plan.weeks.length);
 }
});
test('partial month shows every requested date with neutral unknown cells, never enables JPG',async()=>{
 for(const platform of ['android','web']){
  const h=mounted('employee',platform,{mode:'month',anchor:'2027-05-01'});h.missing();
  const tree=await h.ready(),nodes=h.flatten(tree),plan=h.reads[0].plan;
  const ids=prefix=>nodes.filter(n=>String(n.props.testID||'').startsWith(prefix));
  assert.equal(ids('range-table-header').length,6);
  assert.deepEqual(ids('range-table-date-').map(n=>n.props.testID.slice(17)),plan.weeks.flatMap(w=>w.dates));
  for(const date of plan.weeks[1].dates){
   const cells=ids('range-table-slot-'+date);
   assert.equal(cells.length,2);assert.ok(cells.every(n=>h.textOf(n).trim()==='Niepotwierdzona'));
  }
  assert.doesNotMatch(h.textOf(tree),/MAG B|N · Pracownik B|FOREIGN_KAMAG/);
  if(platform==='android')assert.equal(h.button(tree,'Zapisz JPG zakresu').props.disabled,true);
  else assert.equal(h.button(tree,'Zapisz JPG zakresu'),undefined);
 }
});

test('range defaults existing eligible availability ON, explicit stored opt-out stays OFF',async()=>{
 for(const role of ['admin','employee'])for(const preference of [null,'0']){
  const h=mounted(role,'android',{availabilityPreference:preference});const tree=await h.ready();
  const enabled=preference===null;
  assert.ok(h.button(tree,'Niedostępność '+(enabled?'WŁ.':'WYŁ.')));
  assert.equal(h.textOf(tree).includes('07:00–08:00'),enabled);
  if(role==='employee')assert.doesNotMatch(h.textOf(tree),/N · Pracownik B|FOREIGN_KAMAG/);
 }
});

test('range default availability does not dispatch during initial background or unknown native state and resumes once active',async()=>{
 for(const initialState of ['background',null]){
 const h=mounted('employee','android',{availabilityPreference:null,initialState});
 let tree=await h.ready();assert.equal(h.reads.length,0);
 h.lifecycle('active');tree=await h.ready();assert.equal(h.reads.length,1);
 assert.ok(h.button(tree,'Niedostępność WŁ.'));assert.match(h.textOf(tree),/07:00–08:00/);
 assert.doesNotMatch(h.textOf(tree),/N · Pracownik B|FOREIGN_KAMAG/);
 }
});

test('actual weekly and range availability share durable latest preference during both navigation directions and isolate UIDs',async()=>{
 const scheduleLayers=await import('../scheduleLayers.mjs');
 const layerCode=babel.transformSync(readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 const tick=()=>new Promise(r=>setImmediate(r));
 function weekly(storage,uid){
  let cursor=0;const cells=[],effects=[],reads=[];
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
  const effect=(fn,deps)=>{const i=cursor++,old=cells[i];if(!equal(old?.deps,deps)){cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()});}};
  const react={createContext:()=>({Provider:'Provider'}),useContext:()=>null,useRef:x=>{const i=cursor++;return cells[i]??={current:x};},useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}]},
   useMemo:fn=>fn(),useEffect:effect,useLayoutEffect:effect,createElement(type,props,...children){if(typeof type==='function')return type({...props,children});return {type,props:props||{},children}},Fragment:'Fragment'};
  const modules={react,'react-native':{View:'View',Text:'Text',TouchableOpacity:'TouchableOpacity',StyleSheet:{create:x=>x},Platform:{OS:'android'},AppState:{currentState:'active',addEventListener:()=>({remove(){}})}},
    './scheduleLayers.mjs':{...scheduleLayers,readLayer:async(kind,scope)=>{reads.push({kind,scope});return [];}},'./apiClient':{},'@react-native-async-storage/async-storage':storage};
  const out={};new Function('exports','require','setInterval','clearInterval',layerCode)(out,n=>modules[n],()=>1,()=>{});
  const props={scope:{uid,admin:false,personKey:'P',week:'2027-01-04'},days:Array.from({length:7},()=>({shifts:[{},{}]})),times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},people:{}};
  const render=()=>{cursor=0;const tree=out.default(props);effects.splice(0).forEach(f=>f());return tree};
  const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
  const settle=async()=>{let tree;for(let i=0;i<5;i++){tree=render();await tick();}return render();};
  const toggle=tree=>flatten(tree).find(n=>n.props.testID==='availability-overlay-toggle');
  return {out,reads,render,settle,toggle,stop:()=>{for(const c of cells)c?.cleanup?.();}};
 }
 for(const direction of ['weekly-to-range','range-to-weekly']){
  const values=new Map(),pending=[];
  const storage={getItem:async key=>values.get(key)??null,setItem:(key,value)=>new Promise((resolve,reject)=>pending.push({key,value,resolve:()=>{values.set(key,value);resolve();},reject}))};
  const w=weekly(storage,'fixture');
  const h=mounted('employee','android',{storage,sharedPreferences:w.out});
  if(direction==='weekly-to-range'){
   const wt=await w.settle();assert.equal(w.toggle(wt).props.accessibilityState.checked,true);
   w.toggle(wt).props.onPress();await tick();assert.equal(pending.length,1);
   let tree=await h.ready();assert.equal(h.reads.length,0,'range waits for pending weekly OFF');
   const other=mounted('employee','android',{uid:'other-fixture',storage,sharedPreferences:w.out});const otherTree=await other.ready();
   assert.equal(other.reads.length,1);assert.ok(other.button(otherTree,'Niedostępność WŁ.'));
   pending[0].resolve();tree=await h.ready();assert.ok(h.button(tree,'Niedostępność WYŁ.'));assert.doesNotMatch(h.textOf(tree),/07:00–08:00/);
  }else{
   let tree=await h.ready();assert.ok(h.button(tree,'Niedostępność WŁ.'));
   const off=h.button(tree,'Niedostępność WŁ.').props.onPress();await tick();assert.equal(pending.length,1);
   let wt=await w.settle();assert.equal(w.reads.length,0,'weekly waits for pending range OFF');
   pending[0].resolve();await off;wt=await w.settle();assert.equal(w.toggle(wt).props.accessibilityState.checked,false);assert.equal(w.reads.length,0);
  }
  assert.equal(values.get('availability-overlay-v1:fixture'),'0');assert.equal(pending.length,1);w.stop();
 }
});


test('actual filtered weekly/two/month one full effective fact tile retains normal and planned hours, no strips',async()=>{
 for(const mode of ['week','two','month']){
  const h=mounted('admin','android',{mode,kamag:true,main12:true,initialPerson:mode==='week'?'P':null});let tree=await h.ready();
  if(mode!=='week'){h.button(tree,'Pracownik A').props.onPress();tree=h.render();}
  const nodes=h.flatten(tree),tiles=nodes.filter(n=>String(n.props.testID||'').startsWith('range-table-kamag-2027-01-04'));
  assert.equal(tiles.length,1,mode);assert.ok(tiles.every(n=>n.props.testID.includes('-2-')));
  assert.match(h.textOf(tiles[0]),/18:15–05:30 \+1.*Plan: 2027-01-04 18:00/);
  assert.equal(tiles[0].props.style.backgroundColor,'#1e3a8a');
  const day=nodes.find(n=>n.props.testID==='range-table-slot-2027-01-04-1');assert.match(h.textOf(day),/MAG A.*08:00–20:00/);assert.doesNotMatch(h.textOf(day),/KAMAG/);
  assert.doesNotMatch(h.textOf(tree),/FOREIGN_KAMAG|MAG B/);
  assert.equal(nodes.filter(n=>String(n.props.testID||'').startsWith('range-table-layer-')&&h.textOf(n).includes('KAMAG')).length,0);
  tree=h.measure(tree);assert.equal(h.button(tree,'Zapisz JPG zakresu').props.disabled,false);
  await h.button(tree,'Zapisz JPG zakresu').props.onPress();assert.equal(h.saved.length,1);
 }
});

test('actual two-week Sunday N full II only without Monday carry',async()=>{
 for(const main12 of [true,false]){
  const h=mounted('admin','android',{mode:'two',anchor:'2027-01-04',kamag:true,main12,crossWeek:true});let tree=await h.ready();
  h.button(tree,'Pracownik A').props.onPress();tree=h.render();
  const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
  assert.equal(ids('range-table-kamag-2027-01-10-2-').length,1);
  assert.match(h.textOf(ids('range-table-kamag-2027-01-10-2-')[0]),/18:00–06:00 \+1/);
  const carry=ids('range-table-kamag-outside-2027-01-11-');
  assert.equal(carry.length,0);
 }
});

test('partial month selected only confirms start-day tile and never shows previous fragment after unknown week',async()=>{
 for(const platform of ['android','web'])for(const missingIndex of [1,3]){
  const h=mounted('admin',platform,{mode:'month',anchor:'2027-01-01',kamag:true,main12:true,crossWeek:true,missingIndex});h.missing();
  let tree=await h.ready();h.button(tree,'Pracownik A').props.onPress();tree=h.render();
  const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
  assert.equal(ids('range-table-date-').length,31);
  assert.equal(ids('range-table-kamag-2027-01-10-2-').length,missingIndex===1?0:1);
  const carry=ids('range-table-kamag-outside-2027-01-11-');
  assert.equal(carry.length,0);
  if(platform==='android')assert.match(h.textOf(tree),/JPG zablokowany/);
 }
});

test('partial malformed Sunday cannot hide independent confirmed Monday D start-day tile',async()=>{
 const h=mounted('admin','android',{mode:'month',anchor:'2027-01-01',kamag:true,main12:true,crossWeek:true,missingIndex:3,malformedSunday:true,earlyDay:true});h.missing();
 let tree=await h.ready();h.button(tree,'Pracownik A').props.onPress();tree=h.render();
 const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
 assert.equal(ids('range-table-kamag-2027-01-10-').length,0);
 const carry=ids('range-table-kamag-outside-2027-01-11-');
 assert.equal(carry.length,0);assert.equal(ids('range-table-kamag-2027-01-11-1-').length,1);assert.match(h.textOf(ids('range-table-kamag-2027-01-11-1-')[0]),/06:15–17:30/);
 assert.match(h.textOf(tree),/Niepotwierdzone rozmieszczenie KAMAG/);assert.match(h.textOf(tree),/JPG zablokowany/);
});

test('missing canonical effective proof leaves both filters neutral with blocked JPG',async()=>{
 for(const mode of ['week','two'])for(const platform of ['android','web']){
  const h=mounted('admin',platform,{mode,anchor:'2027-01-04',kamag:true,main12:true,ambiguous:true});let tree=await h.ready();
  assert.match(h.textOf(tree),/KAMAG/);
  assert.match(h.textOf(tree),/Niepotwierdzone rozmieszczenie KAMAG/);
  assert.equal(h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith('range-table-all-kamag-2027-01-04-')).length,0);
  h.button(tree,'Pracownik A').props.onPress();tree=h.render();
  assert.ok(h.flatten(tree).some(n=>n.props.testID==='range-table-header'));
  assert.match(h.textOf(tree),/Niepotwierdzone rozmieszczenie KAMAG/);
  assert.equal(h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith('range-table-kamag-')).length,0);
  if(platform==='android')assert.match(h.textOf(tree),/JPG zablokowany/);
 }
});

test('actual month Dec1 daytime fact full I only, no hidden prior-column prefix, both selections ready',async()=>{
 for(const platform of ['android','web']){
  const h=mounted('admin',platform,{mode:'month',anchor:'2026-12-28',kamag:true,main12:true,earlyDay:true});let tree=await h.ready();
  h.button(tree,'Pracownik A').props.onPress();tree=h.render();
  const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
  assert.equal(ids('range-table-date-').length,31);
  assert.deepEqual(ids('range-table-kamag-2026-12-01-1-').map(n=>h.textOf(n).match(/06:15–17:30/)?.[0]),['06:15–17:30']);
  assert.equal(ids('range-table-kamag-2026-12-01-2-').length,0);
  const outside=ids('range-table-kamag-outside-2026-12-01-');assert.equal(outside.length,0);
  assert.doesNotMatch(h.textOf(tree),/Nie można potwierdzić|JPG zablokowany|MAG B/);
  h.button(tree,'Pracownik B').props.onPress();tree=h.render();assert.equal(ids('range-table-date-').length,31);assert.equal(ids('range-table-kamag-').length,0);assert.doesNotMatch(h.textOf(tree),/Nie można potwierdzić|JPG zablokowany|MAG A/);
 }
});
test('actual two-week Monday D fact full I and Sunday N full II separate start-day tiles',async()=>{
 const h=mounted('admin','android',{mode:'two',anchor:'2027-01-04',kamag:true,main12:true,crossWeek:true,earlyDay:true});let tree=await h.ready();
 h.button(tree,'Pracownik A').props.onPress();tree=h.render();
 const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
 assert.equal(ids('range-table-kamag-2027-01-10-2-').length,1);
 assert.match(h.textOf(ids('range-table-kamag-2027-01-10-2-')[0]),/18:00–06:00 \+1/);
 assert.equal(ids('range-table-kamag-2027-01-11-1-').length,1);assert.match(h.textOf(ids('range-table-kamag-2027-01-11-1-')[0]),/06:15–17:30/);
 assert.equal(ids('range-table-kamag-outside-2027-01-11-').length,0);assert.doesNotMatch(h.textOf(tree),/Nie można potwierdzić|JPG zablokowany/);
});

test('owner requested selected weekly N is one full II start-day tile and never split/carry',async()=>{
 const h=mounted('admin','android',{mode:'week',anchor:'2027-01-04',kamag:true,initialPerson:'P'});let tree=await h.ready();
 const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
 assert.equal(ids('range-table-kamag-2027-01-04-2-').length,1);
 assert.match(h.textOf(ids('range-table-kamag-2027-01-04-2-')[0]),/18:00–06:00 \+1/);
 assert.equal(ids('range-table-kamag-2027-01-04-1-').length,0);
 assert.equal(ids('range-table-kamag-2027-01-05-').length,0);
 assert.equal(ids('range-table-kamag-outside-').length,0);
 tree=h.measure(tree);assert.equal(h.button(tree,'Udostępnij osobisty JPG').props.disabled,false);
 await h.button(tree,'Udostępnij osobisty JPG').props.onPress();assert.equal(h.shared.length,1);
});

test('same selected normal II and N KAMAG remain stacked, one effective tile in JPG/share source',async()=>{
 const h=mounted('admin','android',{mode:'week',anchor:'2027-01-04',kamag:true,main12:true,stack:true,initialPerson:'P'});let tree=await h.ready();
 const nodes=h.flatten(tree),slot=nodes.find(n=>n.props.testID==='range-table-slot-2027-01-04-2');
 assert.match(h.textOf(slot),/MAG A II.*20:00–08:00.*KAMAG · fakt N.*18:15–05:30 \+1/);
 assert.equal(nodes.filter(n=>String(n.props.testID||'').startsWith('range-table-kamag-2027-01-04-2-')).length,1);
 tree=h.measure(tree);await h.button(tree,'Udostępnij osobisty JPG').props.onPress();assert.equal(h.shared.length,1);
});

test('actual all-person two/month one full amber source tile retains main slot and N; selected still one effective full tile',async()=>{
 for(const mode of ['two','month'])for(const platform of ['android','web']){
  const h=mounted('admin',platform,{mode,kamag:true,main12:true,crossWeek:true});let tree=await h.ready();
  const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
  const left=ids('range-table-slot-2027-01-04-1')[0],right=ids('range-table-slot-2027-01-04-2')[0];
  assert.match(h.textOf(left),/Pracownik A.*MAG A/);assert.match(h.textOf(right),/Pracownik B.*MAG B/);
  const a=ids('range-table-all-kamag-2027-01-04-1-'),b=ids('range-table-all-kamag-2027-01-04-2-');
  assert.ok(!a.some(n=>h.textOf(n).includes('KAMAG · fakt N')||h.textOf(n).includes('18:00–20:00')));assert.equal(b.filter(n=>h.textOf(n).includes('18:15–05:30 +1')).length,1);
  assert.ok([...a,...b].every(n=>n.props.style.backgroundColor==='#fef3c7'&&n.props.style.color==='#78350f'&&n.props.style.minWidth===0));
  assert.ok(!ids('range-table-layer-').some(n=>h.textOf(n).includes('KAMAG')));
  assert.ok(ids('range-table-layer-').some(n=>n.props.style.backgroundColor==='#dbeafe'));
  assert.equal(ids('range-table-all-kamag-outside-2027-01-11-').length,0);
  h.button(tree,'Pracownik A').props.onPress();tree=h.render();
  assert.equal(ids('range-table-all-kamag-').length,0);
  assert.equal(ids('range-table-kamag-2027-01-04-2-').length,1);
  assert.match(h.textOf(ids('range-table-kamag-2027-01-04-2-')[0]),/18:15–05:30 \+1/);
  assert.doesNotMatch(h.textOf(tree),/MAG B|FOREIGN_KAMAG/);
 }
});

test('unverified canonical source proof neutralizes KAMAG row and blocks JPG in both filters',async()=>{
 const h=mounted('admin','android',{mode:'two',kamag:true,main12:true,malformedAll:true});let tree=await h.ready();
 const nodes=()=>h.flatten(tree),ids=p=>nodes().filter(n=>String(n.props.testID||'').startsWith(p));
 assert.match(h.textOf(tree),/Niepotwierdzone rozmieszczenie KAMAG/);
 assert.equal(ids('range-table-all-kamag-2027-01-04-').length,0);
 assert.ok(!ids('range-table-layer-2027-01-04-').some(n=>h.textOf(n).includes('KAMAG')));
 assert.ok(ids('range-table-layer-2027-01-04-').some(n=>n.props.style.backgroundColor==='#dbeafe'));
 assert.equal(h.button(tree,'Zapisz JPG zakresu').props.disabled,true);
 h.button(tree,'Pracownik A').props.onPress();tree=h.render();
 assert.equal(ids('range-table-kamag-2027-01-04-2-').length,0);assert.equal(ids('range-table-all-kamag-').length,0);
 assert.match(h.textOf(tree),/Niepotwierdzone rozmieszczenie KAMAG/);assert.doesNotMatch(h.textOf(tree),/MAG B|FOREIGN_KAMAG/);
});

test('actual Android/WWW all-person weekly/two/month Saturday and Sunday one full N amber cell, normal work intact, JPG same model',async()=>{
 for(const mode of ['two','month','week'])for(const platform of ['android','web']){
  const h=mounted('admin',platform,{mode,kamag:true,main12:true,crossWeek:true,weekend:true});let tree=await h.ready();
  const ids=p=>h.flatten(tree).filter(n=>String(n.props.testID||'').startsWith(p));
  for(const date of ['2027-01-09','2027-01-10']){
   assert.equal(ids('range-table-all-kamag-'+date+'-1-').length,0);
   const tile=ids('range-table-all-kamag-'+date+'-2-');
   assert.equal(tile.length,1,mode+' '+platform+' '+date);assert.match(h.textOf(tile[0]),/KAMAG N\s+18:00–06:00 \+1/);
   assert.equal(tile[0].props.style.backgroundColor,'#fef3c7');
   assert.match(h.textOf(ids('range-table-slot-'+date+'-2')[0]),/Pracownik B.*MAG B.*KAMAG N/);
  }
  assert.equal(ids('range-table-all-kamag-2027-01-11-').length,0);assert.equal(ids('range-table-all-kamag-outside-').length,0);
  assert.ok(!ids('range-table-layer-').some(n=>h.textOf(n).includes('KAMAG')));
  assert.ok(ids('range-table-layer-').some(n=>n.props.style.backgroundColor==='#dbeafe'));
  if(platform==='android'){tree=h.measure(tree);assert.equal(h.button(tree,'Zapisz JPG zakresu').props.disabled,false);await h.button(tree,'Zapisz JPG zakresu').props.onPress();assert.equal(h.saved.length,1);}
  else assert.ok(!h.button(tree,'Zapisz JPG'));
 }
});
