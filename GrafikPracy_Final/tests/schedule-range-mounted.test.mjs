import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {planScheduleRange} from '../scheduleRange.mjs';
import * as presentation from '../scheduleExportPresentation.mjs';
import {captureVerifiedScheduleRange} from '../scheduleRangeCapture.mjs';
const require=createRequire(import.meta.url),babel=require('@babel/core');
const source=readFileSync(new URL('../ScheduleRangePanel.js',import.meta.url),'utf8');
const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
const P={name:'Pracownik A',color:'#123456'},R={name:'Pracownik B',color:'#654321'};
function fixture(plan,layers,revision=1){
 return {plan,settingsRevision:1,people:{P,R},layerSelection:layers,ready:true,weeks:plan.weeks.map(w=>({
  week:w.week,status:'confirmed',layerReady:true,rosterReady:true,revision,hours:10,dates:w.dates,
  days:w.dates.map(date=>({date,shifts:[{shift:1,person:'P',name:P.name,color:P.color,warehouse:'MAG A',startTime:'06:00',endTime:'16:00'},
    {shift:2,person:'R',name:R.name,color:R.color,warehouse:'MAG B',startTime:'16:00',endTime:'02:00'}],
   layers:layers.availability?[{kind:'availability',ownerKey:'P',label:'N · Pracownik A',time:'07:00–08:00',continued:false},{kind:'availability',ownerKey:'R',label:'N · Pracownik B',time:'09:00–10:00',continued:false}]:[]}))
 }))};
}
function mounted(role='admin',platform='android'){
 let cursor=0,mode='two',session={},active=true,revision=1,missing=false;const cells=[],effects=[],reads=[],captures=[],saved=[];
 let holdCapture=null,appListener=null,picker=null,holdPreference=null,holdPreferenceWrite=null,density=3;
 const scope={uid:'fixture',role,personKey:'P'};
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
  useRef(value){const i=cursor++;return cells[i]??={current:value};},
  useMemo(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value;},
  useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){let next={deps};cells[i]=next;effects.push(()=>{old?.cleanup?.();next.cleanup=fn();});}},
  createElement(type,props,...children){return {type,props:props||{},children};}
 };
 const native={Platform:{OS:platform},PixelRatio:{get:()=>density},StyleSheet:{create:x=>x},AppState:{currentState:'active',addEventListener:(_event,fn)=>{appListener=fn;return {remove(){if(appListener===fn)appListener=null;}};}}};
 for(const n of ['ScrollView','Text','TouchableOpacity','View'])native[n]=n;
 const storage={getItem:async key=>{if(holdPreference)await holdPreference;return key.startsWith('availability')?'1':null;},setItem:async()=>{if(holdPreferenceWrite)await holdPreferenceWrite;}};
 const mod={react,'react-native':native,'react-native-view-shot':{captureRef:async(ref,opts)=>{captures.push(opts);if(holdCapture)await holdCapture;return 'fixture://jpg';}},
  '@react-native-async-storage/async-storage':storage,'./apiClient':{api:()=>{},API_TOKEN_KEY:'fixture-token-key'},
  './kamagViewModel.mjs':{plusDays:(d,n)=>{const x=new Date(d+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)}},
  './scheduleRange.mjs':{planScheduleRange,readScheduleRange:async input=>{assert.equal(input.isCurrent(),true);reads.push({scope:input.scope,plan:input.plan});const f=fixture(input.plan,input.layers,revision);if(missing){f.ready=false;f.weeks[1]={week:f.weeks[1].week,status:'unavailable',days:[],dates:f.weeks[1].dates};}return f;}},
  './scheduleExportPresentation.mjs':presentation,'./scheduleRangeCapture.mjs':{captureVerifiedScheduleRange}};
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
 const render=()=>{cursor=0;const r=out.default({mode,onMode:v=>{mode=v},initialAnchor:'2027-01-04',scope,session,authorizeParent:()=>active,defaultPeople:{P,R},saveFile});effects.splice(0).forEach(fn=>fn());return r;};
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
 return {render,ready,button,textOf,measure,tick,reads,captures,saved,selector:out.ScheduleRangeSelector,rev:()=>revision++,missing:()=>{missing=true;},session:()=>{session={};},hold:p=>holdCapture=p,mode:v=>mode=v,stop:()=>active=false,picker:opts=>picker=opts,lifecycle,holdPreference:p=>holdPreference=p,holdPreferenceWrite:p=>holdPreferenceWrite=p,density:n=>density=n};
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
  'function render(input){const {CENTRAL_API_ENABLED,cloudReady,cloudUser,cloudRole,guestMode,ready,cloudSettingsReady,mainWriteBusy,scheduleConfirmation,settingsConfirmation,rangeAuthRef,exportSessionRef,currentCloudUidRef,mainWriteLockRef,cloudDirtyRef,cloudSettingsDirtyRef,offSaveLockRef,scheduleRangeSelection,setScheduleRangeSelection,rangeLogoutPending,rangeLogoutPendingRef,setRangeLogoutPending,legacyMode,setScheduleRangeMode,ScheduleRangeSelector,ScheduleRangePanel,React,stopVehicleLocationTracking,apiLogout,AsyncStorage,setRememberLogin,setCloudUser,setCloudRole,setCloudReady,setScheduleConfirmation,setSettingsConfirmation,setScheduleExportWarning,setExportModal,setWeeks,setWeekConfigs,receiveLayerSnapshot,setMainBlock,setCloudError}=input;'+
  (block.includes('const scheduleRangeMode=')?'':'const scheduleRangeMode=legacyMode;')+
  "const wkKey='2027-01-04',DEFAULT_PEOPLE={},saveFileToDevice=()=>{},forgetRangeExportFolder=()=>{},REMEMBER_LOGIN_KEY='fixture';"+
  access+block+logout+'return {logout:cloudLogout,eligible:rangeEligible,authorize:rangeAuthorized,selector:('+selector+'),panel:('+branch+':null)};}',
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
  scheduleRangeSelection:null,setScheduleRangeSelection:value=>{input.scheduleRangeSelection=value;},legacyMode:'weekly',setScheduleRangeMode:value=>{input.legacyMode=value;},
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
