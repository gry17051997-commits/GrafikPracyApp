import test from 'node:test';
import assert from 'node:assert/strict';
import {emptyWeek,generateWeek,cloneWeek,shiftTime,hexToRgb,contrastText} from '../scheduleHelpers.js';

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

// Exercise the real runtime edit handlers with isolated state and alert adapters.
import {readFileSync} from 'node:fs';
import * as scheduleHelpers from '../scheduleHelpers.js';
const runtime=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
const sliceHandler=(name,next)=>runtime.slice(runtime.indexOf('  const '+name+' ='),runtime.indexOf('  const '+next+' ='));
const extractStart=runtime.includes('  const notifyScheduleTime =')?'notifyScheduleTime':'changeHours';
const timeHandlers=sliceHandler(extractStart,'changeWeekWarehouse')+'\n'+sliceHandler('saveShiftTimes','resetShiftTimes');
const defaultTimes={10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
function timeEdit({hours=10,times=defaultTimes[hours],draft=times,editDraft={start:'20:00',end:'06:00'},week=emptyWeek(),platform='web',confirm=true,readOnly=false,explicit=true}={}){
  const events={alerts:[],confirmations:[],config:[],draft:[],shift:[],edit:[]};
  const wkKey='2026-12-28';
  const state={[wkKey]:{hours,times,rotation:'P',warehouse:'SP3',other:'preserve'}};
  const bindings={...scheduleHelpers,readOnly,currentWeekHours:hours,currentWeekConfig:explicit?state[wkKey]:{},currentWeekTimes:times,currentWeek:week,weekTimesDraft:draft,edit:{dayIndex:1,shiftIndex:0},editShiftTimesDraft:editDraft,wkKey,weekStart:new Date('2026-12-28T00:00:00Z'),fullDate:d=>d.toISOString().slice(0,10),addDays:(d,n)=>new Date(d.getTime()+n*86400000),rotation:'P',currentWeekWarehouse:'SP3',DEFAULT_TIMES:defaultTimes,
    Platform:{OS:platform},window:{alert:msg=>events.alerts.push(msg),confirm:msg=>{events.confirmations.push(msg);return confirm;}},Alert:{alert:(title,msg,buttons)=>{if(platform==='web')return;if(buttons){events.confirmations.push(msg);if(confirm)buttons.at(-1)?.onPress?.();}else events.alerts.push(title+': '+msg);}},
    setWeekConfigs:fn=>events.config.push(fn(state)),setWeekTimesDraft:value=>events.draft.push(value),updateShift:(...args)=>events.shift.push(args),setEdit:value=>events.edit.push(value)
  };
  const api=new Function(...Object.keys(bindings),timeHandlers+';return {changeHours,changeWeekTimes,saveShiftTimes};')(...Object.values(bindings));
  return {api,events,state};
}

for(const [start,end] of [['06:00','14:00'],['14:00','02:00'],['08:00','08:00'],['08:75','18:00']]){
  test(`individual edit refuses ${start}–${end} in 10h system and preserves data`,()=>{
    const {api,events}=timeEdit({editDraft:{start,end}});api.saveShiftTimes();
    assert.deepEqual(events.shift,[]);assert.deepEqual(events.edit,[]);assert.ok(events.alerts.length);
  });
}
for(const [hours,start,end] of [[10,'08:00','18:00'],[10,'20:00','06:00'],[12,'18:00','06:00']]){
  test(`individual edit accepts ${hours}h ${start}–${end}`,()=>{
    const {api,events}=timeEdit({hours,editDraft:{start,end}});api.saveShiftTimes();
    assert.deepEqual(events.shift,[[1,0,{startTime:start,endTime:end}]]);assert.deepEqual(events.edit,[null]);assert.equal(events.alerts.length,0);
  });
}

test('week time edit rejects mixed 8h/12h defaults under a common 10h plan',()=>{
  const {api,events}=timeEdit({draft:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'02:00'}});api.changeWeekTimes();
  assert.deepEqual(events.config,[]);assert.deepEqual(events.draft,[]);assert.ok(events.alerts.length);
});
test('week time edit preserves 10h common length with different start times, including midnight',()=>{
  const draft={s1:'08:00',e1:'18:00',s2:'20:00',e2:'06:00'};
  const {api,events}=timeEdit({draft});api.changeWeekTimes();
  assert.equal(events.config.length,1);assert.deepEqual(events.config[0]['2026-12-28'].times,draft);assert.equal(events.config[0]['2026-12-28'].other,'preserve');
});
test('week time edit does not create mismatch with a partial per-slot override',()=>{
  const week=emptyWeek();Object.assign(week[0].shifts[0],{person:'P',startTime:'06:00'});
  const draft={s1:'08:00',e1:'18:00',s2:'20:00',e2:'06:00'};
  const {api,events}=timeEdit({draft,week});api.changeWeekTimes();assert.deepEqual(events.config,[]);assert.ok(events.alerts.length);
});
test('switch system rejects previous explicit 10h override instead of rewriting history',()=>{
  const week=emptyWeek();Object.assign(week[0].shifts[0],{person:'P',startTime:'06:00',endTime:'16:00'});
  const before=JSON.stringify(week);const {api,events}=timeEdit({week});api.changeHours(12);
  assert.deepEqual(events.config,[]);assert.ok(events.alerts.length);assert.equal(JSON.stringify(week),before);
});
test('switch system cancellation changes nothing; explicit confirmation updates only config',()=>{
  const week=generateWeek();const no=timeEdit({week,confirm:false});no.api.changeHours(12);
  assert.equal(no.events.confirmations.length,1);assert.deepEqual(no.events.config,[]);
  const before=JSON.stringify(week);const yes=timeEdit({week});yes.api.changeHours(12);
  assert.equal(yes.events.confirmations.length,1);assert.equal(yes.events.config[0]['2026-12-28'].hours,12);assert.deepEqual(yes.events.config[0]['2026-12-28'].times,defaultTimes[12]);assert.equal(JSON.stringify(week),before);
});
test('native invalid individual duration visibly rejects without changing the shift',()=>{
  const {api,events}=timeEdit({platform:'android',editDraft:{start:'06:00',end:'18:00'}});api.saveShiftTimes();assert.ok(events.alerts.length);assert.deepEqual(events.shift,[]);
});

test('native system change requires approval, cancelling leaves existing config untouched',()=>{
  const no=timeEdit({platform:'android',week:generateWeek(),confirm:false});no.api.changeHours(12);
  assert.equal(no.events.confirmations.length,1);assert.deepEqual(no.events.config,[]);
  const yes=timeEdit({platform:'android',week:generateWeek(),confirm:true});yes.api.changeHours(12);
  assert.equal(yes.events.config[0]['2026-12-28'].hours,12);
});
test('read-only view cannot modify any planned time or hours',()=>{
  const {api,events}=timeEdit({readOnly:true});api.changeHours(12);api.changeWeekTimes();api.saveShiftTimes();
  assert.deepEqual(events.config,[]);assert.deepEqual(events.shift,[]);assert.deepEqual(events.confirmations,[]);
});
test('empty or unstaffed week permits valid system and does not invent an assignment',()=>{
  const week=emptyWeek();const before=JSON.stringify(week);
  const {api,events}=timeEdit({week});api.changeHours(12);assert.equal(events.config.length,1);assert.equal(JSON.stringify(week),before);
});
test('malformed current system and unsupported 8h system do not get silently converted',()=>{
  assert.equal(scheduleHelpers.validateShiftLength('06:00','14:00',8).ok,false);
  assert.equal(scheduleHelpers.validateShiftLength('06:00','16:00',undefined).ok,false);
});

const regenCode=sliceHandler('regenerate','updateShift');
function generatorHarness({draft=defaultTimes[10],source=generateWeek(),generated=cloneWeek(source),applyTimes=false,confirm=true,explicit=true}={}){
  const events={alerts:[],confirmations:[],config:[],draft:[],week:[],generation:0};const wkKey='2026-12-28';
  const state={[wkKey]:{hours:10,times:defaultTimes[10],rotation:'P',warehouse:'SP3'}};
  const bindings={...scheduleHelpers,readOnly:false,currentWeekHours:10,currentWeekTimes:defaultTimes[10],currentWeekConfig:explicit?state[wkKey]:{},weekTimesDraft:draft,currentWeek:source,wkKey,rotation:'P',currentWeekWarehouse:'SP3',DEFAULT_TIMES:defaultTimes,
    Platform:{OS:'web'},window:{confirm:msg=>{events.confirmations.push(msg);return confirm;}},Alert:{alert:()=>{}},notifyScheduleTime:(title,msg)=>events.alerts.push(title+': '+msg),weekTimeValidationMessage:(v,h)=>v.reason+' '+h,
    generateAdvancedWeek:()=>{events.generation++;return generated;},validateGeneratedWeek:()=>[],setWeek:w=>events.week.push(w),setWeekConfigs:fn=>events.config.push(fn(state)),setWeekTimesDraft:value=>events.draft.push(value)};
  const regen=new Function(...Object.keys(bindings),regenCode+';return regenerate;')(...Object.values(bindings));regen(applyTimes);return events;
}
test('apply-and-generate rejects mixed draft before generator or either state mutation',()=>{
  const e=generatorHarness({applyTimes:true,draft:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'02:00'}});assert.ok(e.alerts.length);assert.equal(e.generation,0);assert.deepEqual(e.config,[]);assert.deepEqual(e.week,[]);
});
test('apply-and-generate commits both equal-length draft and valid generated plan only after confirmation',()=>{
  const draft={s1:'08:00',e1:'18:00',s2:'20:00',e2:'06:00'};const e=generatorHarness({applyTimes:true,draft});assert.equal(e.confirmations.length,1);assert.equal(e.generation,1);assert.equal(e.week.length,1);assert.deepEqual(e.config[0]['2026-12-28'].times,draft);
});
test('generator output with an invalid explicit override cannot commit configuration or week',()=>{
  const generated=generateWeek();Object.assign(generated[0].shifts[0],{startTime:'06:00',endTime:'14:00'});const e=generatorHarness({applyTimes:true,generated});assert.equal(e.generation,1);assert.ok(e.alerts.length);assert.deepEqual(e.week,[]);assert.deepEqual(e.config,[]);
});
test('ordinary regenerate rejects populated legacy week without explicit system',()=>{
  const e=generatorHarness({explicit:false});assert.ok(e.alerts.length);assert.equal(e.generation,0);assert.deepEqual(e.week,[]);
});
const restoreCode=sliceHandler('restoreBackup','shareFile');
function restoreHarness(data){
  const changes=[],alerts=[];const bindings={...scheduleHelpers,readOnly:false,backupText:JSON.stringify(data),DEFAULT_TIMES:defaultTimes,DEFAULT_PEOPLE:{P:{color:'#000'},M:{color:'#000'},L:{color:'#000'}},DEFAULT_BUSINESS_CONDITIONS:[{},{}],PERSON_KEYS:['P','M','L'],isValidWeekIdMap:()=>true,isValidScheduleWeekMap:()=>true,isValidScheduleConditions:()=>true,normalizeRecoveryBalances:x=>x,normalizeRecoveryLedger:x=>x,notifyScheduleTime:(a,b)=>alerts.push(a+': '+b),Alert:{alert:(a,b)=>alerts.push(a+': '+b)}};
  for(const name of ['Hours','Rotation','Warehouse','Weeks','WeekConfigs','AutoGenerateWeeks','Allow24h','Pin','PinEnabled','Dark','CustomPeople','PersonColors','Conditions','Proposals','MyPerson','VehicleRegistration','ReportGroupLink','ReportsEnabled','ReportHistory','WarehouseGeo','RecoveryBalances','RecoveryLedger','Times','BackupModal'])bindings['set'+name]=value=>changes.push([name,value]);
  new Function(...Object.keys(bindings),restoreCode+';restoreBackup();')(...Object.values(bindings));return {changes,alerts};
}
const backup={app:'Grafik Pracy',version:5,hours:10,rotation:'P',warehouse:'SP3',weeks:{'2026-12-28':generateWeek()},weekConfigs:{'2026-12-28':{hours:10,times:defaultTimes[10]}}};
test('backup with mixed override is rejected before any setters and existing state stays intact',()=>{
  const data=JSON.parse(JSON.stringify(backup));Object.assign(data.weeks['2026-12-28'][0].shifts[0],{startTime:'06:00',endTime:'14:00'});const {changes,alerts}=restoreHarness(data);assert.deepEqual(changes,[]);assert.ok(alerts.length);
});
test('backup populated legacy week without explicit system is rejected without guessing',()=>{
  const data={...backup,weekConfigs:{}};const {changes,alerts}=restoreHarness(data);assert.deepEqual(changes,[]);assert.ok(alerts.length);
});
test('backup with two different individually uniform weekly systems can be restored',()=>{
  const data={...backup,weeks:{...backup.weeks,'2027-01-04':generateWeek()},weekConfigs:{...backup.weekConfigs,'2027-01-04':{hours:12,times:defaultTimes[12]}}};const {changes}=restoreHarness(data);assert.ok(changes.some(([name,v])=>name==='Weeks'&&v['2027-01-04']));
});

test('automatic generation refuses populated unconfirmed base week and returns no additions',()=>{
  const key='2026-12-28',baseConfig={hours:10,times:defaultTimes[10],warehouse:'SP3',rotation:'P'};
  const plan=scheduleHelpers.planAutomaticWeeks({keys:['2027-01-04'],weeks:{[key]:generateWeek()},configs:{},baseKey:key,baseConfig,defaults:defaultTimes});assert.equal(plan.ok,false);assert.equal(plan.reason,'SYSTEM_REQUIRED');assert.equal(plan.additions,undefined);
});
test('automatic generation preserves valid future 12h config and refuses a partial bad batch',()=>{
  const baseKey='2026-12-28',a='2027-01-04',b='2027-01-11',cfg={hours:10,times:defaultTimes[10],warehouse:'SP3',rotation:'P'},existing={hours:12,times:defaultTimes[12]};
  const input={keys:[a,b],weeks:{[baseKey]:generateWeek()},configs:{[baseKey]:cfg,[a]:existing},baseKey,baseConfig:cfg,defaults:defaultTimes};
  const good=scheduleHelpers.planAutomaticWeeks(input);assert.equal(good.ok,true);assert.ok(good.additions[a]);assert.ok(good.additions[b]);assert.equal(good.nextConfigs[a],undefined);assert.equal(good.nextConfigs[b].hours,10);
  const bad=scheduleHelpers.planAutomaticWeeks({...input,configs:{...input.configs,[b]:{hours:10,times:{...defaultTimes[10],e1:'14:00'}}}});assert.equal(bad.ok,false);assert.equal(bad.weekId,b);assert.equal(bad.additions,undefined);
});
test('backup with invalid default settings cannot partially restore a valid plan',()=>{
  const data={...backup,times:{10:{...defaultTimes[10],e1:'14:00'}}};const {changes,alerts}=restoreHarness(data);assert.deepEqual(changes,[]);assert.ok(alerts.length);
});
test('generator confirmation cancel leaves both draft config and existing plan unchanged',()=>{
  const e=generatorHarness({applyTimes:true,confirm:false});assert.equal(e.confirmations.length,1);assert.equal(e.generation,0);assert.deepEqual(e.config,[]);assert.deepEqual(e.week,[]);
});
test('falsy malformed explicit slot time is rejected instead of silently using the default',()=>{
  const week=generateWeek();week[0].shifts[0].startTime=0;assert.equal(scheduleHelpers.validateWeeklyTimes(defaultTimes[10],10,week).ok,false);
});

test('exported flat v5 default times with inconsistent duration are rejected',()=>{
  const data={...backup,times:{...defaultTimes[10],e1:'14:00'}};const {changes,alerts}=restoreHarness(data);assert.deepEqual(changes,[]);assert.ok(alerts.length);
});
test('exported valid flat v5 times preserve custom equal-length defaults on restore',()=>{
  const times={s1:'08:00',e1:'18:00',s2:'20:00',e2:'06:00'};const {changes}=restoreHarness({...backup,times});assert.deepEqual(changes.find(([name])=>name==='Times')?.[1],times);
});

test('legacy populated week cannot save inferred hours without explicit system confirmation',()=>{
  const {api,events}=timeEdit({week:generateWeek(),explicit:false});api.saveShiftTimes();api.changeWeekTimes();assert.deepEqual(events.shift,[]);assert.deepEqual(events.config,[]);assert.equal(events.alerts.length,2);
});
test('legacy populated week may explicitly confirm the same valid displayed system without rewriting shifts',()=>{
  const week=generateWeek(),before=JSON.stringify(week);const {api,events}=timeEdit({week,explicit:false});api.changeHours(10);assert.match(events.confirmations[0],/potwierdzenie brakującego systemu/);assert.equal(events.config[0]['2026-12-28'].hours,10);assert.equal(JSON.stringify(week),before);
});

test('automatic future weeks preserve the base custom equal-length times, not hardcoded defaults',()=>{
  const baseKey='2026-12-28',future='2027-01-04',times={s1:'08:00',e1:'18:00',s2:'18:00',e2:'04:00'},cfg={hours:10,times,rotation:'P',warehouse:'SP3'};const plan=scheduleHelpers.planAutomaticWeeks({keys:[future],weeks:{[baseKey]:generateWeek()},configs:{[baseKey]:cfg},baseKey,baseConfig:cfg,defaults:defaultTimes});assert.equal(plan.ok,true);assert.deepEqual(plan.nextConfigs[future].times,times);
});
