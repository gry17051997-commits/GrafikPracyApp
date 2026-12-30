import test from 'node:test';
import assert from 'node:assert/strict';
import {project,windows,readLayer} from '../scheduleLayers.mjs';
import * as layerModel from '../scheduleLayers.mjs';

const week='2027-01-04';
const days=Array.from({length:7},()=>({shifts:[{person:null},{person:'A'}]}));
const times={s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'};
const row=(a,b)=>({startsAt:'2027-01-'+a+':00+01:00',endsAt:'2027-01-'+b+':00+01:00',personKey:'A',reason:'private',shiftGrosz:98765});
const marks=rows=>project(week,days,times,windows(rows));
test('free stays free, partial overlaps, touching edges, multiple entries, privacy',()=>{
 const result=marks([row('04T05:30','04T07:00'),row('04T15:00','04T16:00'),row('04T16:00','04T17:00')]);
 assert.deepEqual(result['0:0'].map(x=>x.time),['06:00–07:00','15:00–16:00']);
 assert.equal(result['0:1'].length,1);
 assert.equal(result['0:gap'][0].time,'05:30–06:00');
 assert.doesNotMatch(JSON.stringify(result),/private|98765/);
 assert.equal(days[0].shifts[0].person,null);
});
test('incoming Sunday and outgoing Monday, overnight override and cancellation',()=>{
 const custom=structuredClone(days);
 custom[6].shifts[1].endTime='04:00';
 const result=project(week,custom,times,windows([row('03T21:00','04T03:00'),row('10T23:00','11T05:00'),{...row('04T06:00','04T12:00'),cancelledAt:'yes'}]));
 assert.equal(result['0:carry'][0].time,'00:00–03:00');
 assert.equal(result['0:gap'],undefined);
 assert.equal(result['0:carry'][0].continuation,'03.01/04.01');
 assert.equal(result['6:1'][0].time,'23:00–04:00 +1');
 assert.equal(result['0:0'],undefined);
});
test('admin neutral fetch includes next week, no duplicate midnight split',async()=>{
 const calls=[];
 const rows=await readLayer('availability',{admin:true,uid:'u',week},async()=>({unavailability:async w=>{
   calls.push(w);return {unavailable:w===week?[row('10T23:00','11T00:00')]:w==='2027-01-11'?[row('11T00:00','11T01:00')]:[]};
 }}));
 assert.deepEqual(calls,['2026-12-28',week,'2027-01-11']);
 assert.equal(project(week,days,times,rows)['6:1'].length,1);
});
test('no employee KAMAG, no other employee data, invalid responses fail closed',async()=>{
 const scope={admin:false,uid:'u',personKey:'A',week};
 let calls=0;
 const admin=async()=>{calls++;};
 await assert.rejects(readLayer('kamag',scope,admin));
 await assert.rejects(readLayer('availability',scope,admin,async()=>({read:async()=>({personKey:'B',intervals:[]})})));
 assert.equal(calls,0);
 assert.throws(()=>windows([row('04T12:00','04T06:00')]));
});

test('admin plan and actual stay distinct without rates or correction data',async()=>{
 const shift={...row('04T07:00','04T08:00'),id:'11111111-1111-4111-8111-111111111111',
  actualStartsAt:'2027-01-04T06:15:00Z',actualEndsAt:'2027-01-04T07:00:00Z',
  overtimeHourGrosz:0,overtimeMinutes:0,revision:1,corrections:[]};
 const data={personKey:'A',rates:null,shifts:[shift]};
 const read=()=>readLayer('kamag',{admin:true,uid:'u',week},async()=>({read:async()=>data}));
 const rows=await read();
 assert.deepEqual(project(week,days,times,rows)['0:0'],[
   {person:'KAMAG',time:'07:00–08:00',ownerKey:'A'},{person:'KAMAG · fakt',time:'07:15–08:00',ownerKey:'A'}
 ]);
 assert.doesNotMatch(JSON.stringify(rows),/98765|private|Grosz/);
 shift.cancelledAt='2027-01-05T00:00:00Z';
 assert.deepEqual(await read(),[]);
});

test('wrong week rejected and ambiguous Warsaw slot never guessed',async()=>{
 await assert.rejects(readLayer('availability',{admin:true,uid:'u',week},async()=>({
   unavailability:async()=>({unavailable:[row('04T05:30','04T07:00')]})
 })),/WRONG_WEEK/);
 assert.throws(()=>project('2026-10-19',days,{...times,s1:'02:10'},windows([row('04T05:30','04T07:00')])),/AMBIGUOUS/);
});

test('JSX switches respect role, detached export uses explicit scoped snapshot',async()=>{
 const {createRequire}=await import('node:module');
 const {readFileSync}=await import('node:fs');
 const require=createRequire(import.meta.url);
 const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
 const source=readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8');
 const code=require('@babel/core').transformSync(source,{babelrc:false,configFile:false,
   plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
 const host=({children})=>React.createElement('div',null,children);
 const modules={react:React,'react-native':{View:host,Text:host,TouchableOpacity:host,StyleSheet:{create:x=>x}},
   './scheduleLayers.mjs':await import('../scheduleLayers.mjs'),'./apiClient':{},'@react-native-async-storage/async-storage':{}};
 const out={};
 new Function('exports','require',code)(out,id=>modules[id]);
 const render=admin=>renderToStaticMarkup(React.createElement(out.default,{
   scope:{admin,uid:'u',personKey:'A',week},days,times,people:{}
 },React.createElement(out.SlotMarks,{day:0,slot:0})));
 assert.match(render(true),/Widoczność w grafiku.*KAMAG.*Niedostępność/);
 assert.doesNotMatch(render(false),/KAMAG/);
 assert.match(render(false),/moja niedostępność/);
 assert.equal(renderToStaticMarkup(React.createElement(out.SlotMarks,{day:0,slot:0})),'');
 const snapshot=layerModel.makeLayerSnapshot(scope,days,times,[layer('kamag',true,km),layer('availability',true,av)]);
 const card=(slot,personFilter)=>renderToStaticMarkup(React.createElement(out.SlotMarks,{day:0,slot,snapshot,people,personFilter}));
 assert.match(card('carry','A'),/Kontynuacja zmiany 03.01\/04.01[\s\S]*KAMAG[\s\S]*00:00–08:00/);
 assert.equal(card('carry','B'),'');
 assert.match(card(0,'A'),/Ala/);assert.doesNotMatch(card(0,'A'),/Bartek|ownerKey|Grosz/);
});

const scope={uid:'one',admin:true,personKey:null,week};
const people={A:{name:'Ala'},B:{name:'Bartek'}};
const km=project(week,days,times,[{...windows([row('03T18:00','04T08:00')],'KAMAG')[0],ownerKey:'A'}]);
const av=marks([row('04T07:00','04T08:00'),{...row('04T07:00','04T08:00'),personKey:'B'}]);
const layer=(kind,enabled,marks,ready=true)=>({kind,enabled,marks,ready});
test('export marks reflect each toggle, filter person and never carry private fields',()=>{
 for(const a of [false,true])for(const b of [false,true]){
  const snap=layerModel.makeLayerSnapshot(scope,days,times,[layer('kamag',a,km),layer('availability',b,av)]);
  assert.equal(layerModel.layerExportReady(snap,scope,days,times),true);
  const carry=layerModel.layerBadges(snap,0,'carry',people,'all');
  assert.equal(carry.length,a?1:0);
  if(a){assert.equal(carry[0].time,'00:00–08:00');assert.equal(carry[0].continuation,'03.01/04.01');}
  assert.equal(layerModel.layerBadges(snap,0,'carry',people,'B').length,0);
  const listed=layerModel.layerBadges(snap,0,0,people,'A');
  assert.equal(listed.length,b?1:0);
  assert.ok(listed.every(x=>x.label==='N · Ala'));
  assert.doesNotMatch(JSON.stringify(listed),/Bartek|private|98765|ownerKey/);
 }
});
test('export snapshot must match scope and complete data, and employee can see only own availability',()=>{
 const employee={...scope,admin:false,personKey:'A'};
 const snap=layerModel.makeLayerSnapshot(employee,days,times,[layer('kamag',true,km),layer('availability',true,av)]);
 assert.equal(layerModel.layerExportReady(snap,employee,days,times),true);
 assert.deepEqual(layerModel.layerBadges(snap,0,0,people).map(x=>x.label),['N · Ala']);
 assert.equal(layerModel.layerBadges(snap,0,'carry',people).length,0);
 assert.equal(layerModel.layerExportReady(snap,{...employee,uid:'two'},days,times),false);
 assert.equal(layerModel.layerExportReady(snap,{...employee,week:'2027-01-11'},days,times),false);
 assert.equal(layerModel.layerExportReady(snap,employee,days,{...times,s1:'07:00'}),false);
 assert.equal(layerModel.layerExportReady(layerModel.makeLayerSnapshot(employee,days,times,[layer('availability',true,av,false)]),employee,days,times),false);
 assert.equal(layerModel.layerExportReady(layerModel.makeLayerSnapshot(employee,days,times,[layer('availability',null,{},false)]),employee,days,times),false);
});
test('admin availability carries a contiguous neutral window from previous Sunday above Monday, not duplicate in cells',async()=>{
 const data=await readLayer('availability',scope,async()=>({unavailability:async w=>({unavailable:w==='2026-12-28'?[row('03T18:00','04T00:00')]:w===week?[row('04T00:00','04T08:00')]:[]})}));
 const m=project(week,days,times,data);
 assert.deepEqual(m['0:carry'].map(x=>x.time),['00:00–08:00']);
 assert.equal(m['0:0'],undefined);assert.equal(m['0:gap'],undefined);
});

test('export paths use shared confirmed layer snapshot and carry before each Monday heading',async()=>{
 const {readFileSync}=await import('node:fs');
 const s=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 for(const name of ['saveScheduleJpg','exportJpg','exportPdf','exportTextList']){
  const start=s.indexOf('const '+name+' ='); const end=s.indexOf('\n  const ',start+1);
  const part=s.slice(start,end);
  assert.match(part,/requireConfirmedLayerExport\(guard\)/,name);
  if(name!=='exportTextList')assert.ok((part.match(/requireConfirmedLayerExport\(guard\)/g)||[]).length>=2,name);
 }
 assert.match(s,/scope=\{layerScope\}.*onSnapshot=\{receiveLayerSnapshot\}/s);
 assert.match(s,/renderExportMarks\(i,'carry',personFilter\)/);
 const list=s.slice(s.indexOf('const scheduleListView ='),s.indexOf('const scheduleGrid ='));
 const cards=s.slice(s.indexOf('const scheduleGrid ='),s.indexOf('const schedule ='));
 for(const view of [list,cards]){
  assert.equal((view.match(/slot="carry"/g)||[]).length,1);
  assert.ok(view.indexOf('slot="carry"')<view.indexOf('S.dayTitleRow'));
 }
 assert.match(s,/layerLines\(i,'carry'\)/);
 assert.match(s,/layerHtml\(i,'carry'\)/);
 assert.match(s,/original\.person!==personFilter/);
 const summary=s.slice(s.indexOf('const saveWeeklySummaryJpg ='),s.indexOf('const exportJpg ='));
 assert.doesNotMatch(summary,/requireConfirmedLayerExport/);
});
