import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
    assert.match(source.slice(0,200),/if\(!requireConfirmedScheduleExport\(\)\)return;/,name);
  }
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
    section('const exportJpg =','const listExport =');
  const slots={a:{person:'A'}},config={hours:10,warehouse:'W'};
  const calls=[],ref=current=>({current});
  const scope={
    canExportConfirmedSchedule,CENTRAL_API_ENABLED:true,cloudUser:{uid:'u'},cloudRole:'admin',guestMode:false,
    ready:true,cloudSettingsReady:true,mainWriteBusy:false,mainWriteLockRef:ref(false),scheduleConfirmation:'',
    settingsConfirmation:'pending',cloudSettingsDirtyRef:ref(true),offSaveLockRef:ref(false),
    localDirtyShiftKeysRef:ref({}),localDirtyWeekConfigRef:ref({}),scheduleExportOwnerRef:ref('u'),
    scheduleExportGuardRef:ref(null),wkKey:'w',weekConfigs:{w:config},remoteWeekConfigByWeekRef:ref({w:config}),
    remoteShiftMapByWeekRef:ref({w:slots}),weekToShiftMap:()=>slots,currentWeek:[{shifts:Object.values(slots)}],
    currentWeekHours:10,currentWeekWarehouse:'W',currentWeekTimes:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
    exportSettingsRef:ref({uid:'u',hours:10,warehouse:'W',customPeople:{A:{name:'Alpha'}}}),
    PEOPLE:{A:{name:'Alpha'}},DEFAULT_TIMES:{10:{}},DEFAULT_PEOPLE:{},PERSON_KEYS:['A'],sharePerson:'all',shareFormat:'table',
    setScheduleExportWarning:()=>{},setExportModal:()=>calls.push('modal'),Platform:{OS:os},Alert:{alert:()=>calls.push('alert')},
    exportRef:ref({}),captureRef:async()=>'fixture',Dimensions:{get:()=>({width:320})},
    weekStart:0,iso:String,fullDate:String,shortDate:String,addDays:(_,n)=>n,DAYS:['Mon'],shiftTime,
    Print:{printToFileAsync:async()=>({uri:'fixture'})},shareFile:async(_,mime)=>calls.push(mime),
    ...overrides
  };
  const handlers=new Function(...Object.keys(scope),source+';return {openReadyScheduleExport,exportJpg,exportPdf,checkScheduleExport};')(...Object.values(scope));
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
