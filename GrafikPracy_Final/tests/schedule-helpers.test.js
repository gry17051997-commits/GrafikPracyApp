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
    onSnapshot:(_,next,error)=>{listeners.push({next,error});return noop;},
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
