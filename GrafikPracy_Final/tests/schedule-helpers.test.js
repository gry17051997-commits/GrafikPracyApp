import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {emptyWeek,generateWeek,cloneWeek,shiftTime,hexToRgb,contrastText,canExportConfirmedSchedule} from '../scheduleHelpers.js';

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
