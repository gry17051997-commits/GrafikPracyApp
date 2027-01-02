import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {layerScopeKey,layerGeometryKey,layerExportReady,layerBadges,layerBadgeText,makeLayerSnapshot} from '../scheduleLayers.mjs';
import {emptyWeek,generateWeek,cloneWeek,shiftTime,hexToRgb,contrastText,canExportConfirmedSchedule,confirmedMainPatch,checkMainAvailability} from '../scheduleHelpers.js';

test('emptyWeek creates seven days with two independent empty shifts',()=>{
  const week=emptyWeek('SP3');
  assert.equal(week.length,7);
  assert.equal(week[0].warehouse,'SP3');
  assert.deepEqual(week[0].shifts.map(s=>s.id),['0-1','0-2']);
  assert.ok(week.every(day=>day.shifts.length===2&&day.shifts.every(s=>s.person===null&&s.locked===false&&s.manual===false)));
});

test('generateWeek preserves P/M alternating pattern and leaves Sunday empty',()=>{
  const week=generateWeek('P','DC2');
  assert.deepEqual(week.slice(0,6).map(day=>day.shifts.map(s=>s.person)),[['P','M'],['M','P'],['P','M'],['M','P'],['P','M'],['M','P']]);
  assert.deepEqual(week[6].shifts.map(s=>s.person),[null,null]);
  assert.ok(week.every(day=>day.warehouse==='DC2'));
});

test('generateWeek treats non-P rotation as M first, matching existing behavior',()=>{
  assert.deepEqual(generateWeek('M')[0].shifts.map(s=>s.person),['M','P']);
  assert.deepEqual(generateWeek('unexpected')[0].shifts.map(s=>s.person),['M','P']);
});

test('cloneWeek clones days and shifts without mutating source',()=>{
  const source=generateWeek();
  const copy=cloneWeek(source);
  assert.deepEqual(copy,source);
  assert.notEqual(copy,source);
  assert.notEqual(copy[0],source[0]);
  assert.notEqual(copy[0].shifts,source[0].shifts);
  assert.notEqual(copy[0].shifts[0],source[0].shifts[0]);
  copy[0].shifts[0].person='L';
  assert.equal(source[0].shifts[0].person,'P');
});

test('shiftTime supports default slots and per-shift overrides',()=>{
  const times={s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'};
  assert.equal(shiftTime(times,1),'06:00–16:00');
  assert.equal(shiftTime(times,2),'16:00–02:00');
  assert.equal(shiftTime(times,1,{startTime:'07:15',endTime:'17:15'}),'07:15–17:15');
});

test('hexToRgb and contrastText preserve current color behavior',()=>{
  assert.deepEqual(hexToRgb('#ffffff'),{r:255,g:255,b:255});
  assert.deepEqual(hexToRgb('#000000'),{r:0,g:0,b:0});
  assert.equal(contrastText('#ffffff'),'#11151c');
  assert.equal(contrastText('#000000'),'#ffffff');
});


test('ready schedule export fails closed for pending, rejected, missing or different committed central week',()=>{
  const slots={a:{person:'P',warehouse:'SP3',startTime:'06:00'},b:{person:null}};
  const config={hours:10,times:{s1:'06:00',e1:'16:00'}};
  const confirmed={centralAdmin:true,ownerUid:'admin',baselineOwnerUid:'admin',localSlots:slots,remoteSlots:{b:{person:null},a:{startTime:'06:00',warehouse:'SP3',person:'P'}},localConfig:config,remoteConfig:{times:{e1:'16:00',s1:'06:00'},hours:10},pending:false};
  assert.equal(canExportConfirmedSchedule(confirmed),true);
  for(const state of [{pending:true},{baselineOwnerUid:'other'},{remoteSlots:undefined},{remoteSlots:{a:slots.a}},{localSlots:{...slots,a:{...slots.a,person:'M'}}},{localConfig:{...config,hours:12}}]) assert.equal(canExportConfirmedSchedule({...confirmed,...state}),false);
  assert.equal(canExportConfirmedSchedule({...confirmed,centralAdmin:false,remoteSlots:undefined,pending:true}),true);
});


test('all ready schedule exports, delayed summaries and modal preview use the central confirmation gate',()=>{
  const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
  for(const name of ['saveScheduleJpg','saveWeeklySummaryJpg','exportJpg','exportPdf','exportTextList','shareWeeklySummary']){
    const source=app.slice(app.indexOf(`const ${name} = async`));
    const layerAware=['saveScheduleJpg','exportJpg','exportPdf','exportTextList'].includes(name);
    assert.match(source.slice(0,200),layerAware?/if\(!requireConfirmedLayerExport\(guard\)\)return;/:/if\(!requireConfirmedScheduleExport\(\)\)return;/,name);
  }
  assert.match(app,/const requireConfirmedLayerExport=guard=>\{[\s\S]*?if\(!requireConfirmedScheduleExport\(\)\)return false;/);
  assert.match(app,/onPress=\{openReadyScheduleExport\}/);
  assert.match(app,/\{!checkScheduleExport\(\)\? <>[\s\S]*?schedule-export-blocked[\s\S]*?Udostępnij gotowy grafik/);
  assert.match(app,/weeklySummaryAutoShareStartedRef.current = true;\s*try \{\s*if\(!requireConfirmedScheduleExport\(\)\)return;/);
  assert.match(app,/text:'TEKST DO SKOPIOWANIA',onPress:async\(\)=>\{\s*if\(!requireConfirmedScheduleExport\(\)\)return;/);
  assert.match(app,/text:'OBRAZ JPG',onPress:async\(\)=>\{\s*if\(!requireConfirmedScheduleExport\(\)\)return;/);
});


test('main availability blocks overnight across weeks; touching boundaries allowed, errors fail closed',()=>{
 const week='2026-12-28',cfg={times:{s1:'08:00',e1:'20:00',s2:'18:00',e2:'06:00'}};
 const main={'shift_2026-12-28_1':{person:'P'},'shift_2027-01-03_2':{person:'M'}};
 assert.throws(()=>checkMainAvailability(main,cfg,[{personKey:'P',startsAt:'2026-12-28T17:00:00Z',endsAt:'2026-12-29T05:00:00Z'}]),/KAMAG_COLLISION/);
 assert.throws(()=>checkMainAvailability(main,cfg,[{personKey:'M',startsAt:'2027-01-04T00:00:00Z',endsAt:'2027-01-04T02:00:00Z'}]),/KAMAG_COLLISION/);
 assert.doesNotThrow(()=>checkMainAvailability(main,cfg,[{personKey:'P',startsAt:'2026-12-28T19:00:00Z',endsAt:'2026-12-29T05:00:00Z'}]));
 assert.throws(()=>checkMainAvailability(main,cfg,null),/AVAILABILITY_UNAVAILABLE/);
});
test('main patch only includes intended changed slots and preserves unrelated committed values',()=>{
 const prior={a:{person:'P'},b:{person:'M'}},next={a:{person:'L'},b:{person:'M'}};
 assert.deepEqual(confirmedMainPatch(prior,next,null,null),{slots:{a:{person:'L'}},expectedSlots:{a:{person:'P'}},createIfMissing:true});
});


test('legacy week config without times uses only recognized system hours; unknown hours fail closed',()=>{
 const slot={'shift_2026-12-28_1':{person:'P'}};
 assert.doesNotThrow(()=>checkMainAvailability(slot,{hours:10},[]));
 assert.throws(()=>checkMainAvailability(slot,{hours:12},[{personKey:'P',startsAt:'2026-12-28T15:00:00Z',endsAt:'2026-12-28T16:00:00Z'}]),/KAMAG_COLLISION/);
 assert.throws(()=>checkMainAvailability(slot,{hours:9},[]),/AVAILABILITY_UNAVAILABLE/);
});

// Execute the production gate and JPG/PDF handlers with synthetic platform adapters.
function exportFixture(os,overrides={}){
  const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
  const section=(start,end)=>app.slice(app.indexOf(start),app.indexOf(end,app.indexOf(start)));
  const source=section('const centralAdminExport =','const saveScheduleJpg =')+
    section('const saveScheduleJpg =','const listExport =');
  const slots={a:{person:'A'}},config={hours:10,warehouse:'W'};
  const calls=[],ref=current=>({current});
  const scope={
    canExportConfirmedSchedule,CENTRAL_API_ENABLED:true,cloudUser:{uid:'u'},cloudRole:'admin',guestMode:false,
    ready:true,cloudSettingsReady:true,mainWriteBusy:false,mainWriteLockRef:ref(false),scheduleConfirmation:'',
    settingsConfirmation:'pending',cloudSettingsDirtyRef:ref(true),offSaveLockRef:ref(false),
    localDirtyShiftKeysRef:ref({}),localDirtyWeekConfigRef:ref({}),scheduleExportOwnerRef:ref('u'),
    exportSessionRef:ref({}),scheduleExportGuardRef:ref(null),wkKey:'w',weekConfigs:{w:config},remoteWeekConfigByWeekRef:ref({w:config}),
    remoteShiftMapByWeekRef:ref({w:slots}),weekToShiftMap:()=>slots,currentWeek:[{shifts:Object.values(slots)}],
    currentWeekHours:10,currentWeekWarehouse:'W',currentWeekTimes:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
    exportSettingsRef:ref({uid:'u',hours:10,warehouse:'W',customPeople:{A:{name:'Alpha'}}}),
    PEOPLE:{A:{name:'Alpha'}},DEFAULT_TIMES:{10:{}},DEFAULT_PEOPLE:{},PERSON_KEYS:['A'],sharePerson:'all',shareFormat:'table',
    setScheduleExportWarning:()=>{},setExportModal:()=>calls.push('modal'),Platform:{OS:os},Alert:{alert:()=>calls.push('alert')},
    exportRef:ref({}),captureRef:async()=>'fixture',Dimensions:{get:()=>({width:320})},
    scheduleGraphicRef:ref({}),summaryExportRef:ref({}),getWeeklySummaryLines:()=>['line'],saveFileToDevice:async()=>calls.push('save'),
    weekStart:new Date(0),iso:String,fullDate:String,shortDate:String,addDays:(_,n)=>n,DAYS:['Mon'],shiftTime,
    Print:{printToFileAsync:async()=>({uri:'fixture'})},shareFile:async(_,mime)=>calls.push(mime),
    canViewKamag:false,canViewMine:false,layerScopeKey,layerGeometryKey,layerExportReady,layerBadges,layerBadgeText,
    useMemo:fn=>fn(),layerSnapshotText:null,layerSnapshotRef:ref(null),layerExportStateRef:ref(null),viewMode:'table',
    ...overrides
  };
  const handlers=new Function(...Object.keys(scope),source+';return {saveScheduleJpg,saveWeeklySummaryJpg,openReadyScheduleExport,exportJpg,exportPdf,checkScheduleExport};')(...Object.values(scope));
  return {...handlers,calls,scope};
}

for(const os of ['android','web'])test(os+' confirmed week exports despite unrelated settings, rechecks pending writes',async()=>{
  const f=exportFixture(os);
  f.openReadyScheduleExport();
  await f.exportJpg();
  await f.exportPdf();
  assert.deepEqual(f.calls,['modal','image/jpeg','application/pdf']);
  const changed=exportFixture(os,{Print:{printToFileAsync:async()=>{
    changed.scope.scheduleExportGuardRef.current.weekKey='next';
    return {uri:'fixture'};
  }}});
  await changed.exportPdf();
  assert.ok(!changed.calls.includes('application/pdf'));
  const inFlight=exportFixture(os,{captureRef:async()=>{inFlight.scope.mainWriteLockRef.current=true;return 'fixture';}});
  await inFlight.exportJpg();
  assert.ok(!inFlight.calls.includes('image/jpeg'));
});

test('export still blocks week mutations, wrong owner, missing baseline and changed output data',()=>{
  for(const change of [
    {scheduleConfirmation:'pending'},{mainWriteBusy:true},{offSaveLockRef:{current:true}},
    {cloudSettingsReady:false},{exportSettingsRef:{current:null}},{exportSettingsRef:{current:{uid:'other'}}},
    {scheduleExportOwnerRef:{current:'other'}},{remoteShiftMapByWeekRef:{current:{}}},
    {localDirtyShiftKeysRef:{current:{w:['a']}}},{localDirtyWeekConfigRef:{current:{w:true}}},
    {weekConfigs:{w:{hours:12}}},{PEOPLE:{A:{name:'Changed'}}},
    {weekConfigs:{},remoteWeekConfigByWeekRef:{current:{}},currentWeekHours:12},
    {weekConfigs:{},remoteWeekConfigByWeekRef:{current:{}},currentWeekWarehouse:'other'}
  ])assert.equal(exportFixture('web',change).checkScheduleExport(),false,JSON.stringify(change));
});

function settingsFixture(){
  const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
  const source=app.slice(app.indexOf('const recordExportSettings ='),app.indexOf('// Wspólne strefy GPS'));
  const listeners=[],noop=()=>{},ref=current=>({current});
  let readReady=false,confirmation='',mounted=null;
  const scope={...exportFixture('web').scope,db:{},doc:noop,customPeople:{A:{name:'Alpha'}},hours:10,warehouse:'W',
    currentCloudUidRef:ref('u'),cloudSettingsDirtyRef:ref(false),remoteSettingsRevisionRef:ref(null),
    settingsHydratedRef:ref(false),cloudSettingsApplyingRef:ref(false),rangeAuthRef:ref(null),
    cloudSettingsDirtyTrackingStartedRef:ref(false),cloudSettingsLocalKeyRef:ref(null),cloudSettingsReadRefreshRef:ref(null),
    cloudSettingsConflictRef:ref(false),cloudSettingsRetryAttemptRef:ref(0),
    setHours:noop,setWarehouse:noop,setCloudError:noop,setCloudSettingsReady:value=>{readReady=value;},
    setSettingsConfirmation:value=>{confirmation=typeof value==='function'?value(confirmation):value;},
    setCloudSettingsSnapshotTick:noop,setCustomPeople:noop,
    globalReadCurrent:()=>true,globalReadGeneration:()=>0,globalReadEpoch:0,
    onSnapshot:(_,options,next,error)=>{if(typeof options==='function'){error=next;next=options;options={};}listeners.push({next,error,options});return noop;},
    setTimeout:fn=>{scope.retry=fn;},clearTimeout:noop,useEffect:fn=>{scope.cleanup=fn();}};
  const mount=()=>{mounted=new Function(...Object.keys(scope),source+';return {applySharedSettings};')(...Object.values(scope));};
  mount();
  const send=(data,revision=1,index=listeners.length-1)=>listeners[index].next({
    id:'main',exists:()=>data!==null,data:()=>data,revision,metadata:{hasPendingWrites:false}});
  return {scope,listeners,mount,send,apply:snap=>mounted.applySharedSettings(snap),
    check:()=>exportFixture('web',{cloudSettingsReady:readReady,exportSettingsRef:scope.exportSettingsRef}).checkScheduleExport()};
}

const confirmedSettings={hours:10,warehouse:'W',customPeople:{A:{name:'Alpha'}}};
for(const data of [null,{hours:10,warehouse:'W'},{customPeople:{}}])test('no local export evidence for '+JSON.stringify(data),()=>{
  const f=settingsFixture();
  f.send(data);
  assert.equal(f.check(),false);
  f.send(confirmedSettings,2);
  assert.equal(f.check(),true);
});

test('settings listener errors, retry, logout and late callbacks across sessions',()=>{
  const f=settingsFixture();
  f.send(confirmedSettings);
  f.listeners[0].error({});
  assert.equal(f.check(),false);
  f.scope.retry();
  f.send(confirmedSettings);
  assert.equal(f.check(),true);
  f.scope.cleanup();
  assert.equal(f.check(),false);
  f.scope.currentCloudUidRef.current='other';
  f.mount();
  f.send(confirmedSettings,3,1);
  assert.equal(f.scope.exportSettingsRef.current,null);
  f.scope.cleanup();
  f.scope.currentCloudUidRef.current='u';
  f.mount();
  f.send(confirmedSettings,4,1);
  assert.equal(f.check(),false);
  f.send(confirmedSettings,5);
  f.listeners[1].error({});
  assert.equal(f.check(),true);
});

test('server write evidence never borrows local names or overwrites newer snapshots',async()=>{
  const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
  const start=app.indexOf('const session=exportSessionRef.current;',app.indexOf('cloudSettingsRevisionRef.current += 1;'));
  const source=app.slice(app.indexOf('const recordExportSettings ='),app.indexOf('const applySharedSettings ='))+
    app.slice(start,app.indexOf('},250);',start)+7);
  const f=settingsFixture(),noop=()=>{};
  f.send(confirmedSettings);
  const write=async(response,during= noop)=>{
    f.scope.cloudSettingsDirtyRef.current=true;
    const scope={...f.scope,rotation:'P',autoGenerateWeeks:false,allow24h:false,times:{},personColors:{},
      conditions:[],recoveryBalances:{},recoveryLedger:[],serverTimestamp:noop,
      cloudSettingsSaveTimerRef:{current:null},cloudSettingsRevisionRef:{current:1},
      applySharedSettings:f.apply,getDoc:async()=>{throw Error('fixture read unavailable');},
      mainCollisionMessage:()=>null,setCloudSettingsRetryTick:noop,
      setDoc:async()=>{during();return response;}};
    new Function(...Object.keys(scope),source)(...Object.values(scope));
    await f.scope.retry();
  };
  await write({id:'main',revision:'2'});
  f.send(confirmedSettings,1);
  assert.equal(f.check(),false);
  // Only an actual current server read can re-establish evidence after an
  // incomplete reply; the old listener cannot revive it.
  f.scope.retry();f.send(confirmedSettings,'2');
  await write({id:'main',revision:'3',data:{hours:10}});
  assert.equal(f.check(),false);
  f.scope.retry();f.send(confirmedSettings,'3');
  await write({id:'main',revision:'4',data:confirmedSettings});
  assert.equal(f.check(),true);
  await write({id:'main',revision:'5',data:confirmedSettings},()=>f.send({hours:10,warehouse:'W',customPeople:{}},'6'));
  assert.equal(f.check(),false);
  f.scope.retry();f.send(confirmedSettings,'7');
  await write({id:'main',revision:'8',data:confirmedSettings},()=>{f.scope.cleanup();f.mount();});
  assert.equal(f.check(),false);
});

for(const os of ['web','android'])test(os+' save handlers recheck session and server evidence',async()=>{
  for(const name of ['saveScheduleJpg','saveWeeklySummaryJpg','exportJpg','exportPdf']){
    const f=exportFixture(os,{exportSettingsRef:{current:null}});
    await f[name]();
    assert.ok(f.calls.every(call=>call==='alert'));
    const changed=exportFixture(os,{captureRef:async()=>{changed.scope.exportSessionRef.current={};return 'fixture';},
      Print:{printToFileAsync:async()=>{changed.scope.exportSessionRef.current={};return {uri:'fixture'};}}});
    await changed[name]();
    assert.ok(changed.calls.every(call=>call==='alert'));
  }
  const ok=exportFixture(os);
  await ok.saveScheduleJpg();
  await ok.saveWeeklySummaryJpg();
  assert.deepEqual(ok.calls,['save','save']);
});

for(const os of ['web','android'])test(os+' export includes confirmed visible layers and rejects stale overlay capture',async()=>{
 const base=exportFixture(os).scope;
 const snapshot=makeLayerSnapshot({uid:'u',admin:true,personKey:null,week:'w'},base.currentWeek,base.currentWeekTimes,[
  {kind:'kamag',enabled:true,ready:true,marks:{'0:carry':[{person:'KAMAG',ownerKey:'A',time:'00:00–06:00',continuation:'03.01/04.01'}]}},
  {kind:'availability',enabled:true,ready:true,marks:{'0:0':[{person:'A',time:'06:00–07:00'}]}}
 ]);
 const text=JSON.stringify(snapshot);let html='';
 const f=exportFixture(os,{canViewKamag:true,canViewMine:true,layerSnapshotText:text,layerSnapshotRef:{current:text},
  Print:{printToFileAsync:async props=>{html=props.html;return {uri:'fixture'};}}});
 await f.exportPdf();
 assert.ok(f.calls.includes('application/pdf'));
 assert.match(html,/Kontynuacja zmiany 03.01\/04.01 · KAMAG · 00:00–06:00/);
 assert.match(html,/N · Alpha · 06:00–07:00/);
 assert.ok(html.indexOf('Kontynuacja zmiany')<html.indexOf('<b>Mon</b>'));
 const changed=exportFixture(os,{canViewKamag:true,canViewMine:true,layerSnapshotText:text,layerSnapshotRef:{current:text},
  captureRef:async()=>{changed.scope.layerSnapshotRef.current=null;return 'fixture';}});
 await changed.exportJpg();assert.ok(!changed.calls.includes('image/jpeg'));
 const missing=exportFixture(os,{canViewKamag:true,canViewMine:true});
 await missing.saveScheduleJpg();assert.ok(!missing.calls.includes('save'));
 // A separate weekly count export does not depend on overlays.
 await missing.saveWeeklySummaryJpg();assert.ok(missing.calls.includes('save'));
});

test('export authorization is rechecked after platform sharing and directory prompts before revealing bytes',async()=>{
 const s=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const source=s.slice(s.indexOf('const shareFile ='),s.indexOf('const centralAdminExport ='));
 async function scenario(os){
  let authorized=true;const calls=[];
  const scope={Platform:{OS:os},Sharing:{isAvailableAsync:async()=>{authorized=false;return true;},shareAsync:async()=>calls.push('shared')},
   FileSystem:{StorageAccessFramework:{requestDirectoryPermissionsAsync:async()=>{authorized=false;return {granted:true,directoryUri:'fixture'};},createFileAsync:async()=>{calls.push('created');return 'target';}},
    readAsStringAsync:async()=>'synthetic',EncodingType:{Base64:'base64'},writeAsStringAsync:async()=>calls.push('written')},
   AsyncStorage:{getItem:async()=>null,setItem:async()=>{},removeItem:async()=>{}},EXPORT_DIRECTORY_KEY:'fixture-key',Alert:{alert:()=>{}}};
  const f=new Function(...Object.keys(scope),source+';return {shareFile,saveFileToDevice};')(...Object.values(scope));
  await f.saveFileToDevice('fixture','image/jpeg','file',{authorize:()=>authorized});
  assert.deepEqual(calls,[]);
 }
 await scenario('web');await scenario('android');
});

// Exercise the actual platform adapters as well as the schedule guard. A fresh
// login may restore byte-identical layers, names, selection and week.
async function sessionExport(role,method,stage,transition){
  const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
  const scope=exportFixture('android').scope;
  const admin=role==='admin',guest=role==='guest';
  const uid=guest?null:'u';
  const delivered=[],visited=[];
  const snapshot=JSON.stringify(makeLayerSnapshot({uid,admin,personKey:'A',week:'w'},
    scope.currentWeek,scope.currentWeekTimes,[
      {kind:'kamag',enabled:false},
      {kind:'availability',enabled:true,ready:true,marks:{'0:0':[{person:'A',time:'06:00–07:00'}]}}
    ]));
  function checkpoint(name){
    visited.push(name);
    if(stage!==name||transition==='stable')return;
    const owner=transition==='logout'?null:transition==='other'?'other':uid;
    scope.exportSessionRef.current=owner?{uid:owner}:null;
    scope.scheduleExportGuardRef.current={...scope.scheduleExportGuardRef.current,ownerUid:owner};
    scope.layerExportStateRef.current={...scope.layerExportStateRef.current};
  }
  delete scope.shareFile;
  delete scope.saveFileToDevice;
  Object.assign(scope,{
    cloudUser:guest?null:{uid,personKey:'A'},guestMode:guest,cloudRole:role,
    canViewKamag:admin,canViewMine:!guest,layerSnapshotText:snapshot,layerSnapshotRef:{current:snapshot},
    exportSessionRef:{current:guest?null:{uid}},EXPORT_DIRECTORY_KEY:'fixture',
    captureRef:async()=>{checkpoint('capture');return 'image';},
    Print:{printToFileAsync:async()=>{checkpoint('print');return {uri:'pdf'};}},
    Sharing:{isAvailableAsync:async()=>{checkpoint('share');return true;},shareAsync:async()=>delivered.push('share')},
    AsyncStorage:{getItem:async()=>null,setItem:async()=>visited.push('remember'),removeItem:async()=>{}},
    FileSystem:{EncodingType:{Base64:0},readAsStringAsync:async()=>'bytes',
      StorageAccessFramework:{
        requestDirectoryPermissionsAsync:async()=>{checkpoint('picker');return {granted:true,directoryUri:'dir'};},
        createFileAsync:async()=>{checkpoint('create');return 'target';}
      },writeAsStringAsync:async()=>delivered.push('write')}
  });
  let summaryAction;
  scope.Alert={alert:(_title,_message,actions)=>{
    if(actions)summaryAction=actions.find(action=>action.text==='OBRAZ JPG').onPress;
  }};
  const summaryStart=app.indexOf('const shareWeeklySummary =');
  const source=app.slice(app.indexOf('const shareFile ='),app.indexOf('const listExport ='))+
    app.slice(summaryStart,app.indexOf('  useEffect(',summaryStart));
  const handlers=new Function(...Object.keys(scope),source+';return {saveScheduleJpg,saveWeeklySummaryJpg,exportJpg,exportPdf,shareWeeklySummary};')(...Object.values(scope));
  await handlers[method](stage==='picker'||stage==='create');
  if(method==='shareWeeklySummary')await summaryAction();
  assert.ok(visited.includes(stage),method+' did not reach '+stage);
  assert.equal(delivered.length,transition==='stable'?1:0,[method,stage,transition].join(' '));
  if(stage==='picker'&&transition!=='stable')assert.ok(!visited.includes('remember')&&!visited.includes('create'));
}

for(const role of ['admin','employee','guest']){
  for(const transition of role==='guest'?['stable']:['stable','logout','same','other']){
    test(role+' export session through capture, print, picker and share: '+transition,async()=>{
      await sessionExport(role,'shareWeeklySummary','share',transition);
      for(const method of ['saveScheduleJpg','saveWeeklySummaryJpg','exportJpg','exportPdf']){
        const stages=[method==='exportPdf'?'print':'capture','picker','create'];
        if(method.startsWith('export'))stages.push('share');
        for(const stage of stages)await sessionExport(role,method,stage,transition);
      }
    });
  }
}

import * as weeklyDuration from '../scheduleHelpers.js';
const durationRuntime=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
const dTimes={8:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
test('common weekly 8/10/12 planned wall-clock lengths including overnight and DST civil time',()=>{
 for(const [h,a,b] of [[8,'22:00','06:00'],[10,'20:00','06:00'],[12,'18:00','06:00']]){
  assert.deepEqual(weeklyDuration.validateShiftLength(a,b,h),{ok:true,minutes:h*60});
  assert.equal(weeklyDuration.validateShiftLength(a,b,h===8?10:8).ok,false);
 }
 for(const [a,b] of [['06:00','06:00'],['06:75','14:00'],['06:00','18:00']])assert.equal(weeklyDuration.validateShiftLength(a,b,8).ok,false);
});
test('weekly defaults and partial overrides obey one system without modifying history',()=>{
 const w=generateWeek();w[0].shifts[0].startTime='08:00';w[0].shifts[0].endTime='16:00';
 const before=JSON.stringify(w);assert.equal(weeklyDuration.validateWeeklyTimes(dTimes[8],8,w).ok,true);
 assert.equal(weeklyDuration.validateWeeklyTimes(dTimes[10],10,w).ok,false);
 assert.equal(JSON.stringify(w),before);delete w[0].shifts[0].endTime;
 assert.equal(weeklyDuration.validateWeeklyTimes(dTimes[8],8,w).ok,false);
 assert.equal(weeklyDuration.validateWeekPlan({config:{},week:w,hours:8,times:dTimes[8]}).reason,'SYSTEM_REQUIRED');
});
test('automatic generator and backup reject mixed systems within one week; adjacent uniform weeks allowed',()=>{
 const k='2027-01-04',next='2027-01-11',cfg={hours:8,times:dTimes[8],rotation:'P',warehouse:'SP3'},w=generateWeek();
 const input={keys:[next],weeks:{[k]:w},configs:{[k]:cfg,[next]:{hours:12,times:dTimes[12]}},baseKey:k,baseConfig:cfg,defaults:dTimes};
 assert.equal(weeklyDuration.planAutomaticWeeks(input).ok,true);
 assert.equal(weeklyDuration.planAutomaticWeeks({...input,configs:{...input.configs,[next]:{hours:12,times:dTimes[8]}}}).ok,false);
 const data={hours:8,times:dTimes[8],weeks:{[k]:w,[next]:w},weekConfigs:input.configs};
 assert.equal(weeklyDuration.validateBackupWeekTimes(data,dTimes).ok,true);
 const bad=cloneWeek(w);bad[0].shifts[0].startTime='06:00';bad[0].shifts[0].endTime='18:00';
 assert.equal(weeklyDuration.validateBackupWeekTimes({...data,weeks:{[k]:bad}},dTimes).ok,false);
});
function durationHandlers({hours=8,week=generateWeek(),draft=dTimes[hours],editDraft={start:'22:00',end:'06:00'},confirm=true,explicit=true,readOnly=false,platform='web',updateResult=true}={}){
 const events={alerts:[],confirm:[],commits:[],edit:[],generation:0,drafts:[],repair:null,nativeConfirm:null};const wkKey='2027-01-04';const ref=current=>({current});const cfg=explicit?{hours,times:dTimes[hours]}:null,session={uid:'fixture'};const context=ref({key:wkKey,uid:'fixture',session,readOnly,week,config:cfg,remoteConfig:cfg,remoteMap:{},revision:1,authGeneration:0,logoutGeneration:0});
 const start=durationRuntime.indexOf('  const notifyScheduleTime =')>=0?durationRuntime.indexOf('  const notifyScheduleTime ='):durationRuntime.indexOf('  const changeHours =');
 const code=durationRuntime.slice(start,durationRuntime.indexOf('  const changeWeekWarehouse ='))+'\n'+durationRuntime.slice(durationRuntime.indexOf('  const regenerate ='),durationRuntime.indexOf('  const updateShift ='))+'\n'+durationRuntime.slice(durationRuntime.indexOf('  const saveShiftTimes ='),durationRuntime.indexOf('  const removeShift ='));
 const bindings={...weeklyDuration,CENTRAL_API_ENABLED:true,readOnly,currentWeekHours:hours,currentWeekConfig:explicit?{hours,times:dTimes[hours]}:{},currentWeek:week,currentWeekTimes:dTimes[hours],weekTimesDraft:draft,currentWeekWarehouse:'SP3',rotation:'P',wkKey,DEFAULT_TIMES:dTimes,
  Platform:{OS:platform},window:{alert:x=>events.alerts.push(x),confirm:x=>{events.confirm.push(x);return confirm;}},Alert:{alert:(a,b,actions)=>{if(actions){events.confirm.push(b);events.nativeConfirm=actions.at(-1).onPress;}else events.alerts.push(a+' '+b);}},setMainBlock:x=>events.alerts.push(x),setWeekConfigs:()=>{throw Error('local mutation');},setWeekTimesDraft:x=>events.drafts.push(x),setDurationRepairDraft:x=>{events.repair=x;},durationContextRef:context,rangeLogoutPendingRef:ref(0),reportIdentityRef:ref(null),exportSessionRef:ref(session),currentCloudUidRef:ref('fixture'),remoteWeekConfigByWeekRef:ref({[wkKey]:cfg}),remoteShiftMapByWeekRef:ref({[wkKey]:{}}),committedRevisionByWeekRef:ref({[wkKey]:1}),setEditShiftTimesDraft:x=>events.drafts.push(x),
  commitMainWeek:async(...a)=>{events.commits.push(a);return true;},edit:{dayIndex:0,shiftIndex:0},editShiftTimesDraft:editDraft,setEdit:x=>events.edit.push(x),updateShift:async(...a)=>{events.commits.push(a);return updateResult;},generateAdvancedWeek:()=>{events.generation++;return cloneWeek(week);},validateGeneratedWeek:()=>[]};
 const handlers=new Function(...Object.keys(bindings),code+';return {changeHours,changeWeekTimes,saveShiftTimes,resetShiftTimes,regenerate,captureGuard:typeof captureDurationGuard==="function"?captureDurationGuard:null};')(...Object.values(bindings));return {handlers,events,bindings};
}
test('actual planned shift edit blocks wrong duration, accepts different overnight start',async()=>{
 let h=durationHandlers({editDraft:{start:'06:00',end:'16:00'}});await h.handlers.saveShiftTimes();assert.equal(h.events.commits.length,0);assert.ok(h.events.alerts.length);
 h=durationHandlers();await h.handlers.saveShiftTimes();assert.deepEqual(h.events.commits,[[0,0,{startTime:'22:00',endTime:'06:00'}]]);assert.deepEqual(h.events.edit,[null]);
});
test('actual weekly system switch requires confirmation and preserves assignments and overrides',()=>{
 let h=durationHandlers({confirm:false});h.handlers.changeHours(12);assert.equal(h.events.confirm.length,1);assert.equal(h.events.commits.length,0);
 const w=generateWeek();w[0].shifts[0].startTime='06:00';w[0].shifts[0].endTime='14:00';h=durationHandlers({week:w});h.handlers.changeHours(12);assert.equal(h.events.commits.length,0);assert.ok(h.events.repair); // mismatch requires explicit atomic proposal
 h=durationHandlers();h.handlers.changeHours(12);assert.equal(h.events.confirm.length,1);assert.equal(h.events.commits[0][2].hours,12);
});
test('actual weekly and generator handlers block mixed planned lengths before atomic commit',()=>{
 const draft={...dTimes[8],e1:'16:00'};const h=durationHandlers({draft});h.handlers.changeWeekTimes();h.handlers.regenerate();assert.equal(h.events.commits.length,0);assert.equal(h.events.generation,0);assert.ok(h.events.alerts.length);
});

test('actual atomic commit admission validates retained remote candidate and preserves collision gate',async()=>{
 const wk='2027-01-04',cfg={hours:8,times:dTimes[8],warehouse:'SP3',rotation:'P'},visible=generateWeek('P','SP3');
 const mapCode=durationRuntime.slice(durationRuntime.indexOf('  const shiftMapToWeek ='),durationRuntime.indexOf('  useEffect(',durationRuntime.indexOf('  const weekToShiftMap =')));
 const commitCode=durationRuntime.slice(durationRuntime.indexOf('  const commitMainWeek='),durationRuntime.indexOf('  const setWeek ='));
 const date=(k,i)=>{const x=new Date(k+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+i);return x.toISOString().slice(0,10)};
 for(const scenario of ['remote-mismatch','collision','valid','retired-open','retired-availability']){
  const guardHarness=durationHandlers({week:visible});const captureGuard=guardHarness.handlers.captureGuard();const events=[],ref=x=>({current:x}),weeks={[wk]:visible},map=new Function('cloneWeek','weekDateKey','warehouse',mapCode+';return weekToShiftMap;')(cloneWeek,date,'SP3');
  const prior=map(visible,wk);if(scenario==='remote-mismatch')prior['shift_2027-01-05_1']={...prior['shift_2027-01-05_1'],startTime:'06:00',endTime:'16:00'};
  const next=cloneWeek(visible);Object.assign(next[0].shifts[0],{startTime:'22:00',endTime:'06:00'});
  const bindings={...weeklyDuration,weekDateKey:date,warehouse:'SP3',currentWeekWarehouse:'SP3',canViewKamag:true,cloudSettingsReady:true,mainWriteLockRef:ref(false),rangeLogoutPendingRef:ref(0),scheduleExportOwnerRef:ref('fixture'),cloudUser:{uid:'fixture'},currentCloudUidRef:ref('fixture'),remoteShiftMapByWeekRef:ref({[wk]:prior}),remoteWeekConfigByWeekRef:ref({[wk]:cfg}),weeksRef:ref(weeks),weeks,hours:8,DEFAULT_TIMES:dTimes,weekTimeValidationMessage:()=> 'duration mismatch',setMainBlock:x=>events.push('blocked:'+x),showMainBlock:e=>events.push(e.message),setMainWriteBusy:()=>{},setScheduleConfirmation:()=>{},setCloudError:()=>{},setWeeks:()=>{},setWeekConfigs:()=>{},committedRevisionByWeekRef:ref({}),cloudUpdatedAtByWeekRef:ref({}),
   openKamagSession:async()=>{events.push('open');if(scenario==='retired-open')guardHarness.bindings.remoteWeekConfigByWeekRef.current[wk]={hours:10,times:dTimes[10],warehouse:'DC2',rotation:'M'};return {patchMain:async(key,patch)=>{events.push('patch');return {ok:true,revision:1,data:{shifts:{...prior,...patch.slots},config:cfg}};}};},freshMainAvailability:async()=>{events.push('availability');if(scenario==='retired-availability')guardHarness.bindings.committedRevisionByWeekRef.current[wk]=2;if(scenario==='collision')throw Error('KAMAG_COLLISION');}};
  const run=new Function(...Object.keys(bindings),mapCode+commitCode+';return commitMainWeek;')(...Object.values(bindings));const result=await run(wk,next,cfg,captureGuard);
  if(scenario==='remote-mismatch'){assert.equal(result,false);assert.deepEqual(events,['blocked:duration mismatch']);}
  if(scenario==='collision'){assert.equal(result,false);assert.deepEqual(events,['open','availability','KAMAG_COLLISION']);}
  if(scenario==='valid'){assert.equal(result,true);assert.deepEqual(events,['open','availability','patch']);}
  if(scenario==='retired-open'){assert.equal(result,false);assert.deepEqual(events,['open','REVISION_CONFLICT']);}
  if(scenario==='retired-availability'){assert.equal(result,false);assert.deepEqual(events,['open','availability','REVISION_CONFLICT']);}
 }
});
test('central backup import remains blocked before parsing or any local mutation',()=>{
 const code=durationRuntime.slice(durationRuntime.indexOf('  const restoreBackup ='),durationRuntime.indexOf('  const shareFile ='));
 const messages=[];new Function('CENTRAL_API_ENABLED','readOnly','setMainBlock',code+';restoreBackup();')(true,false,x=>messages.push(x));assert.equal(messages.length,1);assert.match(messages[0],/zatwierdzenia na serwerze/);
});
test('weekly settings keep draft inputs in both modes and advertise all supported systems without rate changes',()=>{
 assert.match(durationRuntime,/System tygodnia: 8 h, 10 h albo 12 h/);
 assert.doesNotMatch(durationRuntime,/onChangeText=\{v=>CENTRAL_API_ENABLED\?setWeekTimesDraft/);
 assert.match(durationRuntime,/Stawka: 300 zł przy 10 h i 360 zł przy 12 h/);
});

test('multi-slot repair proposal retains people warehouses locks OFF/recovery and fixes all mismatches together',()=>{
 const w=generateWeek('P','SP3');Object.assign(w[0].shifts[0],{startTime:'06:00',endTime:'16:00',locked:true,off:true,recoveryDelta:1});
 Object.assign(w[1].shifts[0],{startTime:'22:00',endTime:'10:00',warehouse:'DC2',manual:true});
 const before=JSON.stringify(w),plan=weeklyDuration.planWeeklyDurationRepair({week:w,oldTimes:dTimes[8],newTimes:dTimes[8],hours:8});
 assert.equal(plan.ok,true);assert.equal(plan.repairs.length,2);assert.equal(plan.week[0].shifts[0].endTime,'14:00');assert.equal(plan.week[1].shifts[0].endTime,'06:00');
 assert.equal(plan.week[0].shifts[0].locked,true);assert.equal(plan.week[0].shifts[0].off,true);assert.equal(plan.week[0].shifts[0].recoveryDelta,1);assert.equal(plan.week[1].shifts[0].warehouse,'DC2');assert.equal(plan.week[1].shifts[0].manual,true);
 assert.equal(JSON.stringify(w),before);assert.equal(weeklyDuration.validateWeeklyTimes(dTimes[8],8,plan.week).ok,true);
});
test('actual multi-slot repair opens review, cancel performs no commit, confirm sends one valid candidate',async()=>{
 const w=generateWeek();Object.assign(w[0].shifts[0],{startTime:'06:00',endTime:'16:00'});Object.assign(w[1].shifts[0],{startTime:'22:00',endTime:'10:00'});
 const h=durationHandlers({week:w});h.handlers.changeHours(8);assert.ok(h.events.repair);assert.equal(h.events.commits.length,0);assert.match(h.events.repair.message,/06:00.*16:00.*06:00.*14:00/s);assert.match(h.events.repair.message,/22:00.*10:00.*22:00.*06:00/s);
 h.bindings.setDurationRepairDraft(null);assert.equal(h.events.commits.length,0);
 h.handlers.changeHours(8);await h.events.repair.apply();assert.equal(h.events.commits.length,1);assert.equal(weeklyDuration.validateWeeklyTimes(dTimes[8],8,h.events.commits[0][1]).ok,true);
});
test('stale native 8→12 confirmation rejects changed config, revision and session',()=>{
 for(const stale of ['config','revision','session','week']){
  const h=durationHandlers({platform:'android'});h.handlers.changeHours(12);assert.equal(typeof h.events.nativeConfirm,'function');
  if(stale==='config')h.bindings.remoteWeekConfigByWeekRef.current['2027-01-04']={hours:10,times:dTimes[10],warehouse:'DC2',rotation:'M'};
  if(stale==='revision')h.bindings.committedRevisionByWeekRef.current['2027-01-04']=2;
  if(stale==='session')h.bindings.exportSessionRef.current={uid:'fixture'};
  if(stale==='week')h.bindings.durationContextRef.current={...h.bindings.durationContextRef.current,key:'2027-01-11'};
  h.events.nativeConfirm();assert.equal(h.events.commits.length,0,stale);assert.ok(h.events.alerts.length,stale);
 }
});
test('failed reset keeps editor draft; successful reset only then updates displayed defaults',async()=>{
 let h=durationHandlers({updateResult:false});await h.handlers.resetShiftTimes();assert.equal(h.events.drafts.length,0);
 h=durationHandlers();await h.handlers.resetShiftTimes();assert.deepEqual(h.events.drafts,[{start:'06:00',end:'14:00'}]);
});
test('actual local setWeek rejects assigning into missing system, accepts explicit valid configuration',async()=>{
 const code=durationRuntime.slice(durationRuntime.indexOf('  const setWeek ='),durationRuntime.indexOf('  const notifyScheduleTime ='));
 const wkKey='2027-01-04',currentWeek=emptyWeek(),next=cloneWeek(currentWeek);next[0].shifts[0].person='P';
 for(const explicit of [false,true]){
  const writes=[],alerts=[],cfg=explicit?{hours:8,times:dTimes[8]}:{};
  const b={...weeklyDuration,CENTRAL_API_ENABLED:false,weeksRef:{current:{[wkKey]:currentWeek}},wkKey,currentWeek,weekConfigs:{[wkKey]:cfg},currentWeekConfig:cfg,currentWeekHours:8,currentWeekTimes:dTimes[8],DEFAULT_TIMES:dTimes,setWeeks:fn=>writes.push(fn({[wkKey]:currentWeek})),notifyScheduleTime:(...a)=>alerts.push(a),weekTimeValidationMessage:()=> 'system required'};
  const set=new Function(...Object.keys(b),code+';return setWeek;')(...Object.values(b));assert.equal(await set(next),explicit);
  assert.equal(writes.length,explicit?1:0);if(!explicit)assert.equal(alerts.length,1);
 }
});

test('duration confirmation context epoch retires A→B→A and same-data renders do not retire',()=>{
 const session={uid:'fixture'},start={key:'2027-01-04',uid:'fixture',session,readOnly:false,config:{hours:8},week:[],remoteConfig:{hours:8},remoteMap:{},revision:1};
 const a=weeklyDuration.advanceDurationConfirmationContext(null,start),same=weeklyDuration.advanceDurationConfirmationContext(a,{...start,config:{hours:8}});
 assert.equal(same.epoch,a.epoch);
 const b=weeklyDuration.advanceDurationConfirmationContext(same,{...start,key:'2027-01-11'});
 const again=weeklyDuration.advanceDurationConfirmationContext(b,start);assert.notEqual(again.epoch,a.epoch);
 const h=durationHandlers({platform:'android'});const ref=h.bindings.durationContextRef,initial=weeklyDuration.advanceDurationConfirmationContext(null,ref.current);ref.current=initial;
 h.handlers.changeHours(12);ref.current=weeklyDuration.advanceDurationConfirmationContext(initial,{...initial,key:'2027-01-11'});
 ref.current=weeklyDuration.advanceDurationConfirmationContext(ref.current,initial);
 h.events.nativeConfirm();assert.equal(h.events.commits.length,0);assert.ok(h.events.alerts.length);
});

test('stale repair draft is no longer authorized for display or apply after session retirement',async()=>{
 const w=generateWeek();Object.assign(w[0].shifts[0],{startTime:'06:00',endTime:'16:00'});
 const h=durationHandlers({week:w});h.handlers.changeHours(8);const draft=h.events.repair;
 assert.equal(draft.authorize(),true);h.bindings.exportSessionRef.current={uid:'fixture'};
 assert.equal(draft.authorize(),false);await draft.apply();assert.equal(h.events.commits.length,0);
 assert.match(durationRuntime,/const durationRepairVisible=durationRepairDraft\?\.authorize\(\)===true/);
 assert.match(durationRuntime,/if\(durationRepairDraft&&!durationRepairVisible\)setDurationRepairDraft\(current=>current===durationRepairDraft\?null:current\)/);
 assert.match(durationRuntime,/\{durationRepairVisible&&<Modal visible/);
});

function wireDurationRetirement(h){
 const code=durationRuntime.split('\n').find(line=>line.includes('const retireDurationReview='));
 const retire=new Function('durationContextRef','setDurationRepairDraft',code+';return retireDurationReview;')(h.bindings.durationContextRef,h.bindings.setDurationRepairDraft);
 h.bindings.rangeLogoutPendingRef.durationRetire=retire;h.bindings.reportIdentityRef.durationRetire=retire;
}
test('actual pending and failed logout retire duration draft before STOP and never resurrect it',async()=>{
 const w=generateWeek();Object.assign(w[0].shifts[0],{startTime:'06:00',endTime:'16:00'});
 const h=durationHandlers({week:w});wireDurationRetirement(h);h.handlers.changeHours(8);const draft=h.events.repair;assert.equal(draft.authorize(),true);
 const code=durationRuntime.slice(durationRuntime.indexOf('  const cloudLogout ='),durationRuntime.indexOf('  useEffect(',durationRuntime.indexOf('  const cloudLogout =')));
 let reject;const b={rangeLogoutPendingRef:h.bindings.rangeLogoutPendingRef,rangeAuthRef:{current:{}},setRangeLogoutPending:()=>{},setScheduleRangeSelection:()=>{},stopVehicleLocationTracking:()=>new Promise((_r,j)=>{reject=j;}),setCloudError:()=>{}};
 const logout=new Function(...Object.keys(b),code+';return cloudLogout;')(...Object.values(b));const pending=logout();assert.equal(b.rangeLogoutPendingRef.current,1);assert.equal(b.rangeLogoutPendingRef.globalReadGeneration,1);assert.equal(h.events.repair,null);
 assert.equal(draft.authorize(),false);await draft.apply();assert.equal(h.events.commits.length,0);
 reject(Error('STOP failed'));await pending;assert.equal(b.rangeLogoutPendingRef.current,0);assert.equal(b.rangeLogoutPendingRef.globalReadGeneration,1);assert.equal(draft.authorize(),false);await draft.apply();assert.equal(h.events.commits.length,0);
});
test('actual auth identity A→B→A before render retires old duration draft, even if same UID restored',async()=>{
 const w=generateWeek();Object.assign(w[0].shifts[0],{startTime:'06:00',endTime:'16:00'});
 const h=durationHandlers({week:w});wireDurationRetirement(h);const identity=user=>user?JSON.stringify([user.uid??null,user.role??null,user.personKey??null,user.disabled===true]):null;
 const A={uid:'fixture',role:'admin',personKey:'P'},B={uid:'other',role:'admin',personKey:'M'};
 h.bindings.reportIdentityRef.current=identity(A);h.handlers.changeHours(8);const draft=h.events.repair;assert.equal(draft.authorize(),true);
 const code=durationRuntime.slice(durationRuntime.indexOf('  const setCloudUser=next=>'),durationRuntime.indexOf('  if(!reportReadScopeRef.current'));
 let reportEpoch=0;const b={reportIdentityFor:identity,reportIdentityRef:h.bindings.reportIdentityRef,reportReadScopeRef:{current:{}},setReportReadEpoch:f=>{reportEpoch=f(reportEpoch);},setCloudUserState:()=>{},retireGlobalReads:()=>{},durationContextRef:h.bindings.durationContextRef,setDurationRepairDraft:()=>{},cloudRole:'admin',guestMode:false,cloudRoleRef:{current:'admin'},guestModeRef:{current:false},setCloudRoleState:()=>{},setGuestModeState:()=>{}};
 const set=new Function(...Object.keys(b),code+';return setCloudUser;')(...Object.values(b));set(B);set(A);assert.equal(reportEpoch,2);assert.equal(h.events.repair,null);
 assert.equal(draft.authorize(),false);await draft.apply();assert.equal(h.events.commits.length,0);
});
test('actual rotation without confirmed weekly system routes to explicit setup without implicit assignment or config in both modes',()=>{
 const code=durationRuntime.slice(durationRuntime.indexOf('  const changeRotation ='),durationRuntime.indexOf('  const openWeekSetup ='));
 const wkKey='2027-01-04';
 for(const central of [false,true]){
  const events=[],currentWeek=emptyWeek(),weekStart=new Date(wkKey+'T12:00Z');
  const b={...weeklyDuration,CENTRAL_API_ENABLED:central,readOnly:false,weekConfigs:{},wkKey,rotation:'P',weeks:{},currentWeek,currentWeekConfig:{},currentWeekHours:8,currentWeekTimes:dTimes[8],currentWeekWarehouse:'SP3',warehouse:'SP3',hours:8,times:dTimes[8],weekStart,rangeLogoutPendingRef:{current:0},openWeekSetup:x=>events.push(['setup',x]),notifyScheduleTime:(...x)=>events.push(['alert',...x]),weekTimeValidationMessage:()=> 'mismatch',setRotation:x=>events.push(['rotation',x]),setWeekConfigs:f=>events.push(['config',f({})]),setWeeks:f=>events.push(['week',f({})]),commitMainWeek:(...x)=>events.push(['commit',...x])};
  const rotate=new Function(...Object.keys(b),code+';return changeRotation;')(...Object.values(b));rotate('M');assert.deepEqual(events,[['setup',weekStart]]);
 }
});

test('actual role and guest transitions retire duration review before batched render without report epoch changes',()=>{
 for(const mode of ['role','guest']){
  const w=generateWeek();Object.assign(w[0].shifts[0],{startTime:'06:00',endTime:'16:00'});
  const h=durationHandlers({week:w});wireDurationRetirement(h);h.handlers.changeHours(8);const draft=h.events.repair;assert.equal(draft.authorize(),true);
  const code=durationRuntime.slice(durationRuntime.indexOf('  const setCloudUser=next=>'),durationRuntime.indexOf('  if(!reportReadScopeRef.current'));
  let reportEpoch=0;const b={reportIdentityFor:()=>null,reportIdentityRef:h.bindings.reportIdentityRef,reportReadScopeRef:{current:{}},setReportReadEpoch:f=>{reportEpoch=f(reportEpoch);},setCloudUserState:()=>{},retireGlobalReads:()=>{},cloudRoleRef:{current:'admin'},guestModeRef:{current:false},setCloudRoleState:()=>{},setGuestModeState:()=>{}};
  const setters=new Function(...Object.keys(b),code+';return {setCloudRole,setGuestMode};')(...Object.values(b));
  if(mode==='role'){setters.setCloudRole('employee');setters.setCloudRole('admin');}else{setters.setGuestMode(true);setters.setGuestMode(false);}
  assert.equal(reportEpoch,0);assert.equal(h.events.repair,null);assert.equal(draft.authorize(),false);
 }
});

test('settings actual subscription opts in to scoped polling and retains error retry',()=>{
 const f=settingsFixture(),l=f.listeners[0];assert.equal(l.options.globalReadSingleFlight,true);
 assert.equal(l.options.globalScopeCurrent(),true);assert.equal(l.options.globalScopeGeneration(),0);
 f.send(confirmedSettings);assert.equal(f.check(),true);l.error({});assert.equal(f.check(),false);assert.equal(l.options.globalScopeCurrent(),false);
 f.scope.retry();const next=f.listeners.at(-1);assert.equal(next.options.globalReadSingleFlight,true);assert.equal(next.options.globalScopeCurrent(),true);
});

test('KAMAG one-tile presentation never changes Friday night collision on Saturday or exact endpoint',()=>{
 const windows=[{personKey:'P',startsAt:'2027-01-08T17:00:00Z',endsAt:'2027-01-09T05:00:00Z'}];
 const slot=start=>({'shift_2027-01-09_1':{person:'P',startTime:start,endTime:'14:00'}});
 assert.throws(()=>checkMainAvailability(slot('05:00'),{hours:8},windows),/KAMAG_COLLISION/);
 assert.doesNotThrow(()=>checkMainAvailability(slot('06:00'),{hours:8},windows));
 assert.doesNotThrow(()=>checkMainAvailability(slot('06:30'),{hours:8},windows));
 assert.doesNotThrow(()=>checkMainAvailability({'shift_2027-01-09_1':{person:'M',startTime:'05:00',endTime:'14:00'}},{hours:8},windows));
 const month=[{personKey:'P',startsAt:'2027-01-31T17:00:00Z',endsAt:'2027-02-01T05:00:00Z'}];
 assert.throws(()=>checkMainAvailability({'shift_2027-02-01_1':{person:'P',startTime:'05:00',endTime:'14:00'}},{hours:8},month),/KAMAG_COLLISION/);
 assert.doesNotThrow(()=>checkMainAvailability({'shift_2027-02-01_1':{person:'P',startTime:'06:00',endTime:'14:00'}},{hours:8},month));
});

test('guest summary never selects remembered payroll and central employee uses only the current confirmed binding',async()=>{
 const fs=await import('node:fs');const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 // Execute the actual selection and day-list declarations with a synthetic
 // previous-account fixture. The older code selects fixture-old in guest mode.
 const start=app.indexOf('  const summaryAllowed=')>=0?app.indexOf('  const summaryAllowed='):app.indexOf('  const summaryViewPerson =');
 const end=app.indexOf('\n\nconst settings',start);
 assert.ok(start>=0&&end>start);
 const actual=app.slice(start,end);
 const personKeys=['fixture-old','fixture-current'];
 const week=[{shifts:[{person:personKeys[0]},{person:personKeys[1]}]}];
 const employee={uid:'fixture-B',role:'employee',personKey:personKeys[1]};
 const admin={uid:'fixture-A',role:'admin',personKey:personKeys[0]};
 const identity=u=>u?JSON.stringify([u.uid,u.role,u.personKey,u.disabled===true]):null;
 const evaluate=(overrides={})=>{
  const bindings={
   CENTRAL_API_ENABLED:true,guestMode:false,guestModeRef:{current:false},
   rangeLogoutPending:false,rangeLogoutPendingRef:{current:0},cloudRole:'employee',cloudRoleRef:{current:'employee'},
   personalAccess:true,cloudUser:employee,reportIdentityFor:identity,reportIdentityRef:{current:identity(employee)},
   summaryPerson:'all',myPerson:personKeys[0],PERSON_KEYS:personKeys,ACTIVE_PERSON_KEYS:personKeys,
   currentWeek:week,DAYS:['Poniedziałek'],shortDate:()=> '01.01',addDays:()=>new Date(0),weekStart:new Date(0),
   ...overrides
  };
  return new Function(...Object.keys(bindings),actual+';return {allowed:typeof summaryAllowed==="undefined"?true:summaryAllowed,summaryViewPerson,selectedSummaryKeys,selectedWorkDays};')(...Object.values(bindings));
 };
 const noPrivate=state=>{assert.equal(state.allowed,false);assert.equal(state.summaryViewPerson,null);assert.deepEqual(state.selectedSummaryKeys,[]);assert.deepEqual(state.selectedWorkDays,[]);};
 noPrivate(evaluate({guestMode:true,guestModeRef:{current:true},personalAccess:false,cloudUser:null,reportIdentityRef:{current:null}}));
 noPrivate(evaluate({guestModeRef:{current:true}}));
 noPrivate(evaluate({rangeLogoutPending:true}));
 noPrivate(evaluate({rangeLogoutPendingRef:{current:1}}));
 noPrivate(evaluate({personalAccess:false}));
 noPrivate(evaluate({cloudRoleRef:{current:'admin'}}));
 noPrivate(evaluate({reportIdentityRef:{current:identity(admin)}}));
 // Same UID with a newly authenticated role/binding must not authorize the
 // previous render; only the rebound, fully current account can disclose.
 const rebound={...employee,personKey:personKeys[0]};
 noPrivate(evaluate({reportIdentityRef:{current:identity(rebound)}}));
 assert.deepEqual(evaluate({cloudUser:rebound,reportIdentityRef:{current:identity(rebound)},myPerson:personKeys[1]}).selectedSummaryKeys,[personKeys[0]]);
 noPrivate(evaluate({reportIdentityRef:{current:identity({...employee,disabled:true})}}));
 noPrivate(evaluate({cloudUser:{...employee,personKey:null},reportIdentityRef:{current:identity({...employee,personKey:null})}}));
 noPrivate(evaluate({ACTIVE_PERSON_KEYS:[personKeys[0]]}));
 noPrivate(evaluate({cloudRole:'locator',cloudRoleRef:{current:'locator'},cloudUser:{...employee,role:'locator'},reportIdentityRef:{current:identity({...employee,role:'locator'})}}));
 const current=evaluate();assert.deepEqual(current.selectedSummaryKeys,[personKeys[1]]);
 assert.deepEqual(current.selectedWorkDays[0].shifts.map(x=>x.person),[personKeys[1]]);
 assert.deepEqual(evaluate({cloudRole:'admin',cloudRoleRef:{current:'admin'},cloudUser:admin,reportIdentityRef:{current:identity(admin)}}).selectedSummaryKeys,personKeys);
 assert.deepEqual(evaluate({cloudRole:'admin',cloudRoleRef:{current:'admin'},cloudUser:admin,reportIdentityRef:{current:identity(admin)},summaryPerson:personKeys[0]}).selectedSummaryKeys,[personKeys[0]]);
 assert.deepEqual(evaluate({CENTRAL_API_ENABLED:false,personalAccess:false,cloudUser:null,reportIdentityRef:{current:null}}).selectedSummaryKeys,[personKeys[0]]);
 noPrivate(evaluate({CENTRAL_API_ENABLED:false,guestMode:true,guestModeRef:{current:true},personalAccess:false,cloudUser:null,reportIdentityRef:{current:null}}));
 noPrivate(evaluate({CENTRAL_API_ENABLED:true,personalAccess:false,cloudUser:null,reportIdentityRef:{current:null}}));
 const summary=app.slice(app.indexOf("tab==='summary' ? ("),app.indexOf("{Platform.OS==='web' && <View style={S.webNav}>"));
 assert.match(summary,/\{!summaryAllowed\?<View testID="summary-access-notice"/);
 const protectedStart=summary.indexOf('</View>:<>');
 assert.ok(protectedStart>0);
 assert.doesNotMatch(summary.slice(0,protectedStart),/item\.money|selectedSummaryKeys\.map|currentWeek\.map|WYPŁATA|Wszyscy/);
 assert.match(summary.slice(protectedStart),/selectedSummaryKeys\.map\(key=>/);
 assert.match(summary.slice(protectedStart),/item\.money/);
 assert.match(summary.slice(protectedStart),/Kalendarz przepracowanych dni/);
 assert.match(summary.slice(0,protectedStart),/onPress=\{returnToLogin\}/);
 // Render the actual shared Android/WWW summary JSX, not a surrogate model.
 const {createRequire}=await import('node:module');const require=createRequire(import.meta.url),babel=require('@babel/core');
 const markupStart=summary.indexOf("tab==='summary' ? (")+"tab==='summary' ? (".length;
 const markupEnd=summary.indexOf("</ScrollView>) : cloudRole==='locator'")+ "</ScrollView>".length;
 assert.ok(markupEnd>markupStart);
 const jsx=summary.slice(markupStart,markupEnd);
 const renderedCode=babel.transformSync('function renderSummary(){return ('+jsx+');}',{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx']}).code;
 const React={Fragment:Symbol('Fragment'),createElement(type,props,...children){return {type,props:props||{},children}}};
 const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x&&typeof x==='object'?[x,...flatten(x.children)]:[];
 const allText=x=>Array.isArray(x)?x.flatMap(allText):x&&typeof x==='object'?allText(x.children):typeof x==='string'||typeof x==='number'?[String(x)]:[];
 let returnCalls=0;
 const mount=(os,selection,overrides={})=>{
  const bindings={React,View:'View',Text:'Text',ScrollView:'ScrollView',TouchableOpacity:'TouchableOpacity',S:{},header:null,
   Platform:{OS:os},summaryAllowed:selection.allowed,summaryWeekConfirmed:true,summaryViewPerson:selection.summaryViewPerson,
   selectedSummaryKeys:selection.selectedSummaryKeys,selectedWorkDays:selection.selectedWorkDays,
   cloudRole:'employee',guestMode:false,summaryPerson:'all',setSummaryPerson:()=>{},returnToLogin:()=>returnCalls++,
   PEOPLE:{[personKeys[0]]:{name:'FIXTURE OLD PRIVATE'},[personKeys[1]]:{name:'FIXTURE CURRENT'}},
   PERSON_KEYS:personKeys,currentWeek:week,totals:{[personKeys[0]]:{shifts:9,hours:90,money:720},[personKeys[1]]:{shifts:1,hours:10,money:300}},
   personColor:()=> '#111111',fullDate:()=> '01.01.2027',shortDate:()=> '01.01',addDays:()=>new Date(0),weekStart:new Date(0),DAYS:['Poniedziałek'],
   ...overrides};
  return new Function(...Object.keys(bindings),renderedCode+';return renderSummary();')(...Object.values(bindings));
 };
 for(const os of ['android','web']){
  // Deliberately pass stale private selection/totals to test the render barrier.
  const guest=mount(os,{...evaluate(),allowed:false},{guestMode:true,summaryViewPerson:personKeys[0],selectedSummaryKeys:[personKeys[0]]});
  const guestText=allText(guest).join(' ');
  assert.match(guestText,/Zaloguj się/);
  assert.doesNotMatch(guestText,/FIXTURE OLD PRIVATE|720|WYPŁATA|Kalendarz przepracowanych dni|Wszyscy/);
  flatten(guest).find(x=>x.props.accessibilityLabel==='Wróć do logowania').props.onPress();
  const unavailable=mount(os,current,{summaryWeekConfirmed:false,currentWeek:emptyWeek('SP3'),totals:{}});
  const unavailableText=allText(unavailable).join(' ');
  assert.match(unavailableText,/Nie można potwierdzić danych wybranego tygodnia/);
  assert.doesNotMatch(unavailableText,/0\s+h|0\s+zł|WOLNE|WYPŁATA|Kalendarz przepracowanych dni|nie ma przypisanych zmian/);
  const empty=mount(os,{...current,selectedWorkDays:[]},{summaryWeekConfirmed:true,currentWeek:emptyWeek('SP3'),totals:{}});
  const emptyText=allText(empty).join(' ');
  assert.match(emptyText,/0\s+h/);assert.match(emptyText,/0\s+zł/);assert.match(emptyText,/WOLNE/);
  assert.doesNotMatch(emptyText,/Nie można potwierdzić danych/);
  const employeeTree=mount(os,current);const employeeText=allText(employeeTree).join(' ');
  assert.match(employeeText,/FIXTURE CURRENT/);assert.match(employeeText,/300/);
  assert.doesNotMatch(employeeText,/FIXTURE OLD PRIVATE|720|Wszyscy/);
  const adminTree=mount(os,evaluate({cloudRole:'admin',cloudRoleRef:{current:'admin'},cloudUser:admin,reportIdentityRef:{current:identity(admin)}}),{cloudRole:'admin'});
  assert.match(allText(adminTree).join(' '),/FIXTURE OLD PRIVATE/);
 }
 assert.equal(returnCalls,2);
 const publicWrapper=fs.readFileSync(new URL('../App.js',import.meta.url),'utf8');
 assert.match(publicWrapper,/if \(\['P','M','L'\]\.includes\(publicPerson\)\) return <PublicScheduleView personKey=\{publicPerson\}\/>/);
});


function guestAuthHarness(app,options={}){
 const modernStart=app.indexOf('  const authScreenGeneration=');
 const start=modernStart>=0?modernStart:app.indexOf('  const cloudLogin = async () =>'),end=app.indexOf('  const cloudLogout = async () =>',start);
 assert.ok(start>=0&&end>start);
 const actual=app.slice(start,end),calls=[];
 const identity=u=>u?JSON.stringify([u.uid,u.role,u.personKey??null,u.disabled===true]):null;
 const state={ready:options.ready??true,user:options.user??null,role:options.user?.role??'employee'};
 const cloudReadyRef={current:state.ready},guestModeRef={current:false},authBusyRef={current:false};
 const reportIdentityRef={current:identity(state.user),durationGeneration:0},rangeLogoutPendingRef={current:0,durationGeneration:0};
 const record=key=>value=>calls.push([key,value]);
 const setGuestMode=v=>{if(guestModeRef.current!==v)reportIdentityRef.durationGeneration++;guestModeRef.current=v;calls.push(['guest',v]);};
 const setCloudUser=v=>{const next=identity(v);if(reportIdentityRef.current!==next)reportIdentityRef.durationGeneration++;reportIdentityRef.current=next;state.user=v;calls.push(['user',v]);};
 const setCloudRole=v=>{if(state.role!==v)reportIdentityRef.durationGeneration++;state.role=v;calls.push(['role',v]);};
 const setCloudReady=v=>{cloudReadyRef.current=v;state.ready=v;calls.push(['ready',v]);};
 let resolveLogin,resolveRegister;
 const loginDeferred=new Promise(resolve=>{resolveLogin=resolve;});
 const registerDeferred=new Promise(resolve=>{resolveRegister=resolve;});
 const render=()=>{
  const bindings={cloudReady:state.ready,cloudUser:state.user,cloudReadyRef,guestModeRef,authBusyRef,reportIdentityRef,rangeLogoutPendingRef,
   setGuestMode,setTab:record('tab'),setAuthEmail:record('email'),setAuthPassword:record('password'),setCloudError:record('error'),
   setAuthBusy:record('busy'),setRememberLogin:record('remember'),setCloudUser,setCloudRole,setCloudReady,
   AsyncStorage:{setItem:async(...args)=>calls.push(['storage',...args])},REMEMBER_LOGIN_KEY:'fixture',authEmail:'fixture@example.invalid',authPassword:'fixture-only',
   apiLogin:()=>{calls.push(['login']);return loginDeferred;},api:()=>{calls.push(['register']);return registerDeferred;}};
  return new Function(...Object.keys(bindings),actual+';return {cloudLogin,cloudRegister,enterGuestMode,returnToLogin};')(...Object.values(bindings));
 };
 const finishBoot=user=>{setCloudUser(user);setCloudRole(user?.role??'employee');setGuestMode(false);setCloudReady(true);};
 const beginLogout=()=>{rangeLogoutPendingRef.current++;rangeLogoutPendingRef.durationGeneration++;};
 const finishLogout=()=>{setCloudUser(null);setCloudRole('employee');setCloudReady(true);rangeLogoutPendingRef.current--;};
 return {calls,state,cloudReadyRef,guestModeRef,authBusyRef,reportIdentityRef,rangeLogoutPendingRef,render,resolveLogin,resolveRegister,finishBoot,beginLogout,finishLogout};
}

test('guest admission and visible return action do not race session verification or login/register',async()=>{
 const fs=await import('node:fs');const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 for(const options of [{ready:false},{user:{uid:'fixture',role:'employee'}}]){
  const h=guestAuthHarness(app,options);h.render().enterGuestMode();assert.deepEqual(h.calls,[]);
 }
 const busy=guestAuthHarness(app);busy.authBusyRef.current=true;busy.render().enterGuestMode();assert.deepEqual(busy.calls,[]);
 const h=guestAuthHarness(app),entry=h.render();entry.enterGuestMode();
 assert.deepEqual(h.calls,[['email',''],['password',''],['error',''],['guest',true],['tab','teraz']]);
 assert.equal(h.guestModeRef.current,true);
 const previous=h.calls.slice();entry.enterGuestMode();await entry.cloudLogin();await entry.cloudRegister();assert.deepEqual(h.calls,previous);
 const guest=h.render();guest.returnToLogin();assert.deepEqual(h.calls.slice(-5),[['email',''],['password',''],['error',''],['guest',false],['tab','grafik']]);
 assert.equal(h.guestModeRef.current,false);
 const ended=h.calls.slice();guest.returnToLogin();assert.deepEqual(h.calls,ended);
 const pending=guestAuthHarness(app),loginScreen=pending.render(),login=loginScreen.cloudLogin();assert.equal(pending.authBusyRef.current,true);
 const before=pending.calls.slice();loginScreen.enterGuestMode();assert.deepEqual(pending.calls,before);
 await loginScreen.cloudLogin();await loginScreen.cloudRegister();
 pending.resolveLogin({uid:'fixture',role:'employee'});await login;
 assert.equal(pending.calls.filter(x=>x[0]==='login').length,1);assert.equal(pending.calls.filter(x=>x[0]==='register').length,0);
 assert.equal(pending.authBusyRef.current,false);assert.equal(pending.guestModeRef.current,false);
 const registering=guestAuthHarness(app),registerScreen=registering.render(),registration=registerScreen.cloudRegister();assert.equal(registering.authBusyRef.current,true);
 const registerBefore=registering.calls.slice();registerScreen.enterGuestMode();assert.deepEqual(registering.calls,registerBefore);
 await registerScreen.cloudLogin();await registerScreen.cloudRegister();
 registering.resolveRegister({token:'fixture-token',user:{uid:'fixture',role:'employee'}});await registration;
 assert.equal(registering.calls.filter(x=>x[0]==='register').length,1);assert.equal(registering.calls.filter(x=>x[0]==='login').length,0);
 assert.equal(registering.authBusyRef.current,false);assert.equal(registering.guestModeRef.current,false);
 assert.equal(h.calls.some(x=>x[0]==='storage'||x[0]==='remember'),false);
 assert.equal((app.match(/accessibilityLabel="Wróć do logowania"[^>]+onPress=\{returnToLogin\}/g)||[]).length,2);
 for(const handler of ['cloudLogin','cloudRegister','enterGuestMode']){
  const button=app.match(new RegExp('<TouchableOpacity[^>]+onPress=\\{'+handler+'\\}'));
  assert.ok(button);assert.match(button[0],/disabled=\{!cloudReady\|\|authBusy\|\|rangeLogoutPending\}/);
 }
 assert.match(app,/if \(CENTRAL_API_ENABLED && \(!cloudUser \|\| !cloudReady\) && !guestMode\)/);
 assert.match(app,/\{!guestMode&&!guestModeRef\.current&&<>\s*<Text style=\{S\.section\}>Mój profil/);
});

test('completed auth and logout epochs retire stale login and guest callbacks, including A→logout→A',async()=>{
 const fs=await import('node:fs');const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const user={uid:'fixture-A',role:'admin',personKey:'fixture'};
 const h=guestAuthHarness(app),oldScreen=h.render(),login=oldScreen.cloudLogin();
 h.resolveLogin(user);h.resolveRegister({token:'fixture-token',user});await login;
 assert.ok(h.reportIdentityRef.current);
 // The old closure still captured null cloudUser, even though the
 // synchronous setter now knows the authenticated UID.
 let before=h.calls.slice();oldScreen.enterGuestMode();
 assert.equal(h.guestModeRef.current,false,'stale guest callback admitted an authenticated account');
 assert.deepEqual(h.calls,before);
 await oldScreen.cloudLogin();await oldScreen.cloudRegister();assert.deepEqual(h.calls,before);
 h.beginLogout();const duringLogout=h.render();before=h.calls.slice();
 duringLogout.enterGuestMode();await duringLogout.cloudLogin();await duringLogout.cloudRegister();assert.deepEqual(h.calls,before);
 h.finishLogout();before=h.calls.slice();
 assert.equal(h.reportIdentityRef.current,null);
 oldScreen.enterGuestMode();await oldScreen.cloudLogin();await oldScreen.cloudRegister();assert.deepEqual(h.calls,before,'old anonymous callback revived after logout');
 const anonymous=h.render();anonymous.enterGuestMode();assert.equal(h.guestModeRef.current,true);
 const firstGuest=h.render();firstGuest.returnToLogin();assert.equal(h.guestModeRef.current,false);
 const newAnonymous=h.render();newAnonymous.enterGuestMode();assert.equal(h.guestModeRef.current,true);
 before=h.calls.slice();firstGuest.returnToLogin();assert.deepEqual(h.calls,before,'old guest callback revived in a later guest session');
 h.render().returnToLogin();assert.equal(h.guestModeRef.current,false);
 const current=h.render();await current.cloudLogin();assert.ok(h.reportIdentityRef.current);assert.equal(h.guestModeRef.current,false);
 // The registration success path retires a captured guest callback too.
 const r=guestAuthHarness(app),registerScreen=r.render(),registration=registerScreen.cloudRegister();
 r.resolveRegister({token:'fixture-token',user});await registration;before=r.calls.slice();
 registerScreen.enterGuestMode();assert.equal(r.guestModeRef.current,false);assert.deepEqual(r.calls,before);
});

test('boot apiMe must settle before new authentication and its old render never becomes admissible',async()=>{
 const fs=await import('node:fs');const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const a={uid:'fixture-A',role:'admin'},b={uid:'fixture-B',role:'employee',personKey:'fixture'};
 const h=guestAuthHarness(app,{ready:false}),oldBoot=h.render();
 h.resolveLogin(b);h.resolveRegister({token:'fixture-token',user:b});
 await oldBoot.cloudLogin();await oldBoot.cloudRegister();oldBoot.enterGuestMode();
 assert.deepEqual(h.calls,[],'login/register sent before initial apiMe settled');
 h.finishBoot(a);const before=h.calls.slice();
 oldBoot.enterGuestMode();await oldBoot.cloudLogin();await oldBoot.cloudRegister();assert.deepEqual(h.calls,before);
 assert.equal(h.state.user,a);assert.equal(h.guestModeRef.current,false);
 // A boot that confirms no session allows the fresh login render, never
 // the disabled callback captured before that confirmation.
 const none=guestAuthHarness(app,{ready:false}),disabled=none.render();
 none.resolveLogin(b);none.resolveRegister({token:'fixture-token',user:b});none.finishBoot(null);
 const calls=none.calls.slice();await disabled.cloudLogin();await disabled.cloudRegister();disabled.enterGuestMode();assert.deepEqual(none.calls,calls);
 await none.render().cloudLogin();assert.equal(none.state.user,b);
 assert.match(app,/const \[cloudReady,setCloudReadyState\] = useState\(!CENTRAL_API_ENABLED\);/);
 assert.match(app,/const cloudReadyRef=useRef\(cloudReady\);/);
 assert.match(app,/const setCloudReady=next=>\{cloudReadyRef\.current=next;setCloudReadyState\(next\);\};/);
 const boot=app.slice(app.indexOf("const user=await apiMe();"),app.indexOf("  },[]);",app.indexOf("const user=await apiMe();")));
 assert.match(boot,/setCloudUser\(user\|\|null\)/);
 assert.match(boot,/finally\{\s*if\(mounted\)setCloudReady\(true\)/);
});


function swapSubmissionFixture({transport}={}){
 const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const block=app.slice(app.indexOf('  const submitSwap = async () => {'),app.indexOf('  const approveProposal ='));
 const scope={user:{uid:'fixture',role:'employee',personKey:'A'},role:'employee',guest:false};
 const modal={dayIndex:0,shiftIndex:0,person:'A'},entry={value:modal,scope,generation:0,weekKey:'2027-01-04',weekEpoch:0,failed:false};
 const modalRef={current:entry},submitRef={current:null},weekRef={current:'2027-01-04'},weekEpochRef={current:0},scopeRef={current:scope},logoutRef={current:0},guestRef={current:false};
 let generation=0,resolve,reject,events=[],writes=[];
 const gate=new Promise((a,b)=>{resolve=a;reject=b});
 const currentSource=app.split('\n').find(line=>line.includes('const swapModalCurrent='));
 const current=currentSource?new Function('swapModalRef','globalReadScopeRef','globalReadGeneration','swapWeekRef','swapWeekEpochRef','rangeLogoutPendingRef','guestModeRef',currentSource+';return swapModalCurrent')(modalRef,scopeRef,()=>generation,weekRef,weekEpochRef,logoutRef,guestRef):()=>true;
 const vars={swapModal:modal,swapTarget:'B',cloudUser:scope.user,swapTargetDay:1,swapTargetShift:2,currentWeek:[{shifts:[{person:'A'}]},{shifts:[{}, {person:'B'}]}],Alert:{alert:(...a)=>events.push(['alert',...a])},cloudRole:'employee',myPerson:'A',wkKey:'2027-01-04',CENTRAL_API_ENABLED:true,db:{},swapModalRef:modalRef,swapSubmitRef:submitRef,swapModalCurrent:current,setSwapBusy:v=>events.push(['busy',v]),setSwapError:v=>events.push(['error',v]),setSwapNotice:v=>events.push(['notice',v]),setSwapModal:v=>{events.push(['modal',v]);if(v===null)modalRef.current=null;},setSwapTarget:v=>events.push(['target',v]),setCloudError:v=>events.push(['cloud',v]),collection:()=>({}),setProposals:()=>{},addDoc:async(_r,p)=>{writes.push({payload:p});return gate},api:async(path,options)=>{writes.push({path,options,payload:options.body.payload});return transport?transport(path,options):gate}};
 const run=new Function(...Object.keys(vars),block+';return submitSwap')(...Object.values(vars));
 const setter=app.match(/  const setWeekStart=next=>\{[\s\S]*?\n  \};/)?.[0];
 const moveWeek=setter?new Function('swapWeekRef','swapWeekEpochRef','iso','setWeekStartState',setter+';return setWeekStart')(weekRef,weekEpochRef,x=>x,()=>{}):key=>{weekRef.current=key;};
 return {app,run,entry,modalRef,submitRef,weekRef,weekEpochRef,scopeRef,logoutRef,guestRef,events,writes,resolve,reject,moveWeek,retire:()=>generation++};
}
test('actual swap callback admits only one physical POST until settlement and closes once',async()=>{
 const x=swapSubmissionFixture(),first=x.run(),second=x.run();
 assert.equal(x.writes.length,1);assert.equal(x.writes[0].path,'/store/proposals');assert.equal(x.writes[0].options.method,'POST');
 assert.equal(x.writes[0].payload.fromUid,'fixture');assert.equal(x.writes[0].payload.weekKey,'2027-01-04');
 x.resolve({ok:true,id:'synthetic'});await Promise.all([first,second]);await x.run();
 assert.equal(x.writes.length,1);assert.equal(x.events.filter(e=>e[0]==='modal'&&e[1]===null).length,1);assert.equal(x.events.filter(e=>e[0]==='alert'&&e[1]==='Wysłano').length,1);
});
test('unconfirmed swap response cannot silently retry same draft and is not reported as success',async()=>{
 const x=swapSubmissionFixture(),first=x.run();x.reject(Error('synthetic response lost'));await first;await x.run();
 assert.equal(x.writes.length,1);assert.equal(x.events.some(e=>e[0]==='alert'&&e[1]==='Wysłano'),false);assert.equal(x.entry.failed,true);
 assert.ok(x.events.some(e=>e[0]==='error'&&/Sprawdź listę propozycji/.test(e[1])));
});
for(const mode of ['week','scope','logout','guest','generation'])test('proposal result from retired '+mode+' cannot close or notify a newer draft',async()=>{
 const x=swapSubmissionFixture(),p=x.run();
 if(mode==='week')x.moveWeek('2027-01-11');
 if(mode==='scope')x.scopeRef.current={...x.scopeRef.current};
 if(mode==='logout')x.logoutRef.current=1;
 if(mode==='guest')x.guestRef.current=true;
 if(mode==='generation')x.retire();
 assert.equal(x.writes[0].options.authorize(),false);
 x.resolve({ok:true,id:'synthetic'});await p;
 assert.equal(x.events.some(e=>e[0]==='modal'||e[0]==='alert'||e[0]==='notice'),false);
});
test('actual proposal modal disables repeat taps and edit/cancel while submission pending',()=>{
 const {app}=swapSubmissionFixture();
 assert.match(app,/onRequestClose=\{closeSwapProposal\}/);
 assert.match(app,/disabled=\{swapBusy\|\|!!swapError\} onPress=\{submitSwap\}/);
 assert.match(app,/disabled=\{swapBusy\} onPress=\{closeSwapProposal\}/);
});

test('actual API last synchronous admission blocks retired proposal after its token read',async()=>{
 const source=fs.readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
 const block=source.slice(source.indexOf('export async function api(path,'),source.indexOf('export async function apiLogin')).replace(/^export /gm,'');
 let release,fetches=0,current=true;const pendingToken=new Promise(r=>release=r);
 const call=new Function('API_BASE_URL','token','fetch',block+';return api')('https://synthetic.invalid',()=>pendingToken,async()=>{fetches++;return {ok:true,json:async()=>({ok:true,id:'fixture'})}});
 const pending=call('/store/proposals',{method:'POST',body:{payload:{fromUid:'fixture'}},authorize:()=>current});
 current=false;release('synthetic');await assert.rejects(pending,/API_REQUEST_STALE/);assert.equal(fetches,0);
});

test('actual proposal last transport admission rejects A→B→A week before deferred token resolves',async()=>{
 const source=fs.readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
 const block=source.slice(source.indexOf('export async function api(path,'),source.indexOf('export async function apiLogin')).replace(/^export /gm,'');
 let release,fetches=0;const deferredToken=new Promise(r=>release=r);
 const call=new Function('API_BASE_URL','token','fetch',block+';return api')('https://synthetic.invalid',()=>deferredToken,async()=>{fetches++;return {ok:true,json:async()=>({ok:true,id:'fixture'})}});
 const x=swapSubmissionFixture({transport:call}),pending=x.run();
 assert.equal(x.writes.length,1);assert.ok(x.submitRef.current);
 x.moveWeek('2027-01-11');x.moveWeek('2027-01-04');
 release('synthetic');await pending;
 assert.equal(fetches,0);assert.equal(x.events.some(e=>e[0]==='modal'||e[0]==='alert'||e[0]==='notice'),false);
 assert.equal(x.submitRef.current,null);
});
test('already dispatched proposal keeps slot while A→B→A retires completion and stale open callback',async()=>{
 const x=swapSubmissionFixture(),p=x.run();
 const openSource=x.app.slice(x.app.indexOf('  const openSwapProposal='),x.app.indexOf('  const closeSwapProposal='));
 const openVars={swapSubmitRef:x.submitRef,cloudUser:x.scopeRef.current.user,globalReadCurrent:()=>true,guestModeRef:x.guestRef,swapWeekRef:x.weekRef,swapWeekEpochRef:x.weekEpochRef,swapWeekEpoch:0,swapModalRef:x.modalRef,globalReadScope:x.scopeRef.current,globalReadGeneration:()=>0,wkKey:'2027-01-04',setSwapError:()=>{},setSwapNotice:()=>{},setSwapTarget:()=>{},setSwapTargetDay:()=>{},setSwapTargetShift:()=>{},setSwapModal:v=>x.events.push(['staleOpen',v])};
 const oldOpen=new Function(...Object.keys(openVars),openSource+';return openSwapProposal')(...Object.values(openVars));
 x.moveWeek('2027-01-11');x.moveWeek('2027-01-04');
 oldOpen(0,0,'A');assert.equal(x.events.some(e=>e[0]==='staleOpen'),false);assert.ok(x.submitRef.current);
 x.resolve({ok:true,id:'synthetic'});await p;
 assert.equal(x.events.some(e=>e[0]==='modal'||e[0]==='alert'||e[0]==='notice'),false);assert.equal(x.submitRef.current,null);
 x.modalRef.current=null;oldOpen(0,0,'A');assert.equal(x.modalRef.current,null);assert.equal(x.events.some(e=>e[0]==='staleOpen'),false);
});


test('actual weekly summary proof requires current account/scope/generation and explicit accepted week',()=>{
 const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const start=app.indexOf('  const summaryWeekConfirmed='),end=app.indexOf('  const summaryAllowed=',start);
 const actual=start<0?'const summaryWeekConfirmed=true;':app.slice(start,end);
 const scope={},other={},key='2027-01-04',user={uid:'employee-fixture'};
 const base={CENTRAL_API_ENABLED:true,cloudUser:user,wkKey:key,weeks:{[key]:emptyWeek('SP3')},
  scheduleExportOwnerRef:{current:user.uid},globalReadScope:scope,globalReadCurrent:()=>true,globalReadGeneration:()=>0,
  summaryWeekConfirmationRef:{current:{scope,generation:0,weeks:new Set([key])}},mainWriteBusy:false,mainWriteLockRef:{current:false},localDirtyShiftKeysRef:{current:{}},localDirtyWeekConfigRef:{current:{}}};
 const run=(o={})=>{const values={...base,...o};return new Function(...Object.keys(values),actual+';return summaryWeekConfirmed;')(...Object.values(values));};
 assert.equal(run(),true,'confirmed intentionally empty');
 assert.equal(run({weeks:{}}),false,'missing even if previous proof exists');
 assert.equal(run({summaryWeekConfirmationRef:{current:null}}),false,'initial loading or error');
 assert.equal(run({summaryWeekConfirmationRef:{current:{scope,generation:0,weeks:new Set()}}}),false,'week missing from read');
 assert.equal(run({scheduleExportOwnerRef:{current:null}}),false,'failed read');
 assert.equal(run({scheduleExportOwnerRef:{current:'another'}}),false,'different uid');
 assert.equal(run({globalReadScope:other}),false,'role/user A→B→A retires original scope');
 assert.equal(run({globalReadCurrent:()=>false}),false,'pending logout');
 assert.equal(run({globalReadGeneration:()=>1}),false,'failed logout still retires old proof');
 assert.equal(run({globalReadGeneration:()=>1,summaryWeekConfirmationRef:{current:{scope,generation:1,weeks:new Set([key])}}}),true,'fresh same week after logout failure');
 assert.equal(run({mainWriteBusy:true}),false,'pending main write');
 assert.equal(run({mainWriteLockRef:{current:true}}),false,'synchronous pending main write');
 assert.equal(run({localDirtyShiftKeysRef:{current:{[key]:['slot']}}}),false,'dirty local week');
 assert.equal(run({localDirtyWeekConfigRef:{current:{[key]:true}}}),false,'dirty config');
 assert.equal(run({CENTRAL_API_ENABLED:false,summaryWeekConfirmationRef:{current:null},weeks:{}}),true,'offline legacy policy unchanged');
});

test('actual schedule-only opt-in re-emits identical successful read after error or generation change without extra requests',async()=>{
 const api=fs.readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
 const actual=api.slice(api.indexOf('function onGlobalSnapshot('),api.indexOf('export function onSnapshot('));
 const key='2027-01-04',snap={docs:[{id:key,data:()=>({shifts:{}}),metadata:{hasPendingWrites:false},revision:1}]};
 const fixture=async(name,confirmation)=>{
  const target={name,kind:'collection',constraints:[]};let tick,reads=0,active=true,generation=0,fail=false,hold=null;
  const calls=[],errors=[],flush=()=>new Promise(r=>setImmediate(r));
  const read=async()=>{reads++;if(hold){const pending=hold;hold=null;await pending;}if(fail)throw Error('fixture failure');return snap;};
  const source=new Function('isGlobalReadTarget','getDocs','setInterval','clearInterval',actual+';return onGlobalSnapshot;')(()=>true,read,(fn,ms)=>{assert.equal(ms,4000);tick=fn;return 1},()=>{});
  const unsubscribe=source(target,{globalScopeCurrent:()=>active,globalScopeGeneration:()=>generation,globalScheduleConfirmation:confirmation},v=>calls.push(v),e=>errors.push(e));
  await flush();assert.equal(reads,1);assert.equal(calls.length,1);
  await tick();assert.equal(calls.length,1);assert.equal(reads,2);
  fail=true;await tick();assert.equal(errors.length,1);assert.equal(reads,3);
  fail=false;await tick();assert.equal(calls.length,confirmation&&name==='schedules'?2:1);assert.equal(reads,4);
  await tick();assert.equal(calls.length,confirmation&&name==='schedules'?2:1);assert.equal(reads,5);
  let release;hold=new Promise(r=>release=r);const pending=tick();generation++;release();await pending;
  assert.equal(calls.length,confirmation&&name==='schedules'?2:1);assert.equal(reads,6);
  await tick();assert.equal(calls.length,confirmation&&name==='schedules'?3:1);assert.equal(reads,7);
  snap.docs[0].revision=2;await tick();assert.equal(calls.length,confirmation&&name==='schedules'?4:1);assert.equal(reads,8);snap.docs[0].revision=1;
  unsubscribe();
 };
 await fixture('schedules',true);
 await fixture('schedules',false);
 await fixture('proposals',true);
});

test('actual schedules listener admits summary proof only from explicit current week docs and retires error or prior scope',async()=>{
 const app=fs.readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const at=app.indexOf("collection(db,'schedules')"),start=app.lastIndexOf('  useEffect(() => {',at),end=app.indexOf('  const recordExportSettings',at);
 const actual=app.slice(start,end),key='2027-01-04',other='2027-01-11',scope={};
 let subscription,cleanup,generation=0,current=true,rendered={},confirmationTicks=0;const errors=[];
 const ref=current=>({current});
 const dateKey=(week,i)=>{const d=new Date(week+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10)};
 const mapAt=app.indexOf('  const weekToShiftMap ='),mapEnd=app.indexOf('  useEffect(() => {',mapAt);
 const actualMap=new Function('weekDateKey','warehouse',app.slice(mapAt,mapEnd)+';return weekToShiftMap;')(dateKey,'SP3');
 const proof=ref(null),owner=ref(null);
 const b={CENTRAL_API_ENABLED:true,db:{},cloudUser:{uid:'fixture'},guestMode:false,ready:true,scheduleHydratedRef:ref(true),
  cloudRole:'employee',legacyMigrationRef:ref(false),currentCloudUidRef:ref('fixture'),globalReadScope:scope,
  globalReadCurrent:()=>current,globalReadGeneration:()=>generation,globalReadEpoch:0,
  summaryWeekConfirmationRef:proof,setSummaryWeekConfirmationTick:fn=>{confirmationTicks=fn(confirmationTicks);},scheduleExportOwnerRef:owner,committedRevisionByWeekRef:ref({}),remoteShiftMapByWeekRef:ref({}),remoteWeekConfigByWeekRef:ref({}),cloudUpdatedAtByWeekRef:ref({}),
  mainWriteLockRef:ref(false),cloudApplying:ref(false),legacyScheduleCacheRef:ref(null),localDirtyShiftKeysRef:ref({}),localDirtyWeekConfigRef:ref({}),cloudDirtyRef:ref(false),
  warehouse:'SP3',emptyWeek,shiftMapToWeek:(_,fallback)=>fallback,weekToShiftMap:actualMap,weekDateKey:dateKey,
  useEffect:fn=>{cleanup=fn();},onSnapshot:(_,options,callback,error)=>{subscription={options,callback,error};return()=>{}},collection:()=>({}),setWeeks:v=>rendered=v,setWeekConfigs:()=>{},setCloudUpdated:()=>{},setCloudError:error=>errors.push(error),setTimeout:()=>{}};
 new Function(...Object.keys(b),actual)(...Object.values(b));
 const row=(id,data,revision=1,pending=false)=>({id,data:()=>data,revision,metadata:{hasPendingWrites:pending}});
 const read=docs=>subscription.callback({docs});
 assert.equal(proof.current,null);
 await read([]);assert.equal(rendered[key],undefined);assert.equal(proof.current?.weeks.has(key),false);
 await read([row(key,{shifts:{}},'1'),row(other,{})]);assert.ok(rendered[key]);assert.equal(proof.current?.weeks.has(key),true);assert.equal(proof.current?.weeks.has(other),false);
 assert.equal(proof.current.scope,scope);assert.equal(proof.current.generation,0);
 assert.equal(subscription.options.globalScheduleConfirmation,true);
 subscription.error({code:'DENIED'});assert.equal(proof.current,null);assert.equal(owner.current,null);assert.equal(confirmationTicks,1);
 generation++;
 await read([row(key,{shifts:{}},'1')]);assert.equal(proof.current.generation,1);assert.equal(proof.current.weeks.has(key),true);
 subscription.error({code:'DENIED'});assert.equal(confirmationTicks,2,'repeat same error must rerender summary');
 await read([row(key,{shifts:{}},'1')]);assert.equal(proof.current.weeks.has(key),true);
 const validSlot='shift_'+key+'_1';
 const invalidShapes=[
  {shifts:{junk:{person:null}}},
  {shifts:{['shift_'+other+'_1']:{person:'P',shift:1}}},
  {shifts:{[validSlot]:{shift:1}}},
  {shifts:{[validSlot]:{person:42,shift:1}}},
  {shifts:{[validSlot]:{person:null,shift:2}}},
  {shifts:{[validSlot]:null}},
  {shifts:null,week:[]},
  {shifts:{},weekId:other},
  {week:[{}]},
  {week:[{shifts:[{}]}]},
  {week:[{shifts:[{person:null},{person:null},{person:null}]}]}
 ];
 for(const shape of invalidShapes){await read([row(key,shape,'1')]);assert.equal(proof.current.weeks.has(key),false,'malformed '+JSON.stringify(shape));}
 for(const shape of [{shifts:{}},{shifts:{[validSlot]:{person:'P',shift:1}}},{shifts:{[validSlot]:{person:null}}},{week:[]},{week:[{shifts:[{person:null}]}]}]){
  await read([row(key,shape,'1')]);assert.equal(proof.current.weeks.has(key),true,'authoritative explicit valid sparse or empty '+JSON.stringify(shape));
 }
 await read([row(key,{shifts:{}},2,true)]);assert.equal(proof.current.weeks.has(key),false);
 current=false;await read([row(key,{shifts:{}})]);assert.equal(proof.current.weeks.has(key),false);
 current=true;await read([row(key,{shifts:{}},'1')]);const ticksBefore=confirmationTicks;
 const previousMap=b.remoteShiftMapByWeekRef.current,previousConfig=b.remoteWeekConfigByWeekRef.current,previousRevision={...b.committedRevisionByWeekRef.current},previousUpdatedAt={...b.cloudUpdatedAtByWeekRef.current};
 await assert.doesNotReject(read([row(other,{shifts:{[('shift_'+other+'_1')]:{person:'P',shift:1}}},2),row(key,{week:[null]},'1')]));
 assert.equal(owner.current,null,'same invalidation as schedule read error');
 assert.equal(b.remoteShiftMapByWeekRef.current,previousMap);assert.equal(b.remoteWeekConfigByWeekRef.current,previousConfig);
 assert.deepEqual(b.committedRevisionByWeekRef.current,previousRevision);assert.deepEqual(b.cloudUpdatedAtByWeekRef.current,previousUpdatedAt);
 assert.equal(proof.current,null,'decode failure cannot keep prior confirmation');assert.equal(confirmationTicks,ticksBefore+1);
 assert.match(errors.at(-1),/Nie można potwierdzić danych wspólnego grafiku/);
 await read([row(key,{shifts:{}},'1')]);assert.equal(owner.current,'fixture');assert.equal(proof.current.weeks.has(key),true);
 cleanup();assert.equal(proof.current,null);
});
