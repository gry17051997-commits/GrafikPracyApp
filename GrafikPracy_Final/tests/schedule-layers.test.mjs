import test from 'node:test';
import assert from 'node:assert/strict';
import {project,windows,readLayer} from '../scheduleLayers.mjs';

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
 assert.equal(result['0:gap'][0].time,'00:00–03:00');
 assert.equal(result['6:1'][0].time,'23:00–04:00 +1');
 assert.equal(result['0:0'],undefined);
});
test('admin neutral fetch includes next week, no duplicate midnight split',async()=>{
 const calls=[];
 const rows=await readLayer('availability',{admin:true,uid:'u',week},async()=>({unavailability:async w=>{
   calls.push(w);return {unavailable:[w===week?row('10T23:00','11T00:00'):row('11T00:00','11T01:00')]};
 }}));
 assert.deepEqual(calls,[week,'2027-01-11']);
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
   {person:'KAMAG',time:'07:00–08:00'},{person:'KAMAG · fakt',time:'07:15–08:00'}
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

test('JSX switches respect the role and exports have no provider for badges',async()=>{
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
});
