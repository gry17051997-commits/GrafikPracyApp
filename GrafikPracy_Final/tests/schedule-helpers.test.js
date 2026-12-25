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
function timeEdit({hours=10,times=defaultTimes[hours],draft=times,editDraft={start:'20:00',end:'06:00'},week=emptyWeek(),platform='web',confirm=true,readOnly=false}={}){
  const events={alerts:[],confirmations:[],config:[],draft:[],shift:[],edit:[]};
  const wkKey='2026-12-28';
  const state={[wkKey]:{hours,times,rotation:'P',warehouse:'SP3',other:'preserve'}};
  const bindings={...scheduleHelpers,readOnly,currentWeekHours:hours,currentWeekTimes:times,currentWeek:week,weekTimesDraft:draft,edit:{dayIndex:1,shiftIndex:0},editShiftTimesDraft:editDraft,wkKey,weekStart:new Date('2026-12-28T00:00:00Z'),fullDate:d=>d.toISOString().slice(0,10),addDays:(d,n)=>new Date(d.getTime()+n*86400000),rotation:'P',currentWeekWarehouse:'SP3',DEFAULT_TIMES:defaultTimes,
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
