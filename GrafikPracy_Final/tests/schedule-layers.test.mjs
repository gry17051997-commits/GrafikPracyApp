import test from 'node:test';
import assert from 'node:assert/strict';
import {project,windows,readLayer,projectKamagCells} from '../scheduleLayers.mjs';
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

const dstWeeks=[
 {week:'2027-03-22',startsAt:'2027-03-27T18:00:00+01:00',endsAt:'2027-03-28T06:00:00+02:00',reason:'NONEXISTENT_LOCAL_TIME',elapsed:660},
 {week:'2027-10-25',startsAt:'2027-10-30T18:00:00+02:00',endsAt:'2027-10-31T06:00:00+01:00',reason:'AMBIGUOUS_LOCAL_TIME',elapsed:780}
];
const ownShift=(d)=>({id:'11111111-1111-4111-8111-111111111111',startsAt:d.startsAt,endsAt:d.endsAt,actualStartsAt:d.startsAt,actualEndsAt:d.endsAt,
 shiftGrosz:98765,overtimeHourGrosz:1234,overtimeMinutes:0,revision:1,corrections:[]});
const ownSnapshot=d=>({personKey:'A',rates:null,shifts:[ownShift(d)]});
const dstScope=d=>({uid:'private-owner',admin:true,personKey:'A',week:d.week});
test('2027 spring/fall 10h DST projection reason preserves only own confirmed plan interval, never marks or money',async()=>{
 for(const d of dstWeeks){
  const scope=dstScope(d),rows=await readLayer('kamag',scope,async()=>({read:async()=>ownSnapshot(d)}));
  const result=layerModel.layerPresentation('kamag',scope,days,times,rows);
  assert.equal(result.reason,d.reason);assert.equal(result.marks,null);
  assert.deepEqual(result.intervals,[{startDate:d.startsAt.slice(0,10),startTime:'18:00',endDate:d.endsAt.slice(0,10),endTime:'06:00',kind:'N',nominalWallMinutes:720,elapsedMinutes:d.elapsed}]);
  assert.doesNotMatch(JSON.stringify(result.intervals),/98765|1234|Grosz|ownerKey|private-owner|11111111/);
  const text=layerModel.layerProjectionMessage(result.reason);assert.match(text,d.reason==='NONEXISTENT_LOCAL_TIME'?/nie istnieje/:/występuje dwa razy/);assert.match(text,/Eksport.*zablokowany.*Wyłączenie warstwy.*pomija.*nie wyłącza blokady kolizji/);
  assert.deepEqual(layerModel.layerPresentation('availability',scope,days,times,rows).intervals,[]);
  assert.deepEqual(layerModel.confirmedOwnKamagIntervals({...scope,admin:false},rows),[]);
  assert.deepEqual(layerModel.confirmedOwnKamagIntervals({...scope,personKey:'B'},rows),[]);
  assert.deepEqual(layerModel.confirmedOwnKamagIntervals(scope,[{...rows[0],start:rows[0].start+1000}]),[]);
 }
});
test('ambiguous enabled overlay blocks export; disabling it omits the fallback and never alters marks or pay',async()=>{
 for(const d of dstWeeks){
  const scope=dstScope(d),rows=await readLayer('kamag',scope,async()=>({read:async()=>ownSnapshot(d)})),p=layerModel.layerPresentation('kamag',scope,days,times,rows);
  const blocked=layerModel.makeLayerSnapshot(scope,days,times,[layer('kamag',true,p.marks,false),layer('availability',false,{})]);
  assert.equal(layerModel.layerExportReady(blocked,scope,days,times),false);assert.deepEqual(blocked.projected,[]);
  const omitted=layerModel.makeLayerSnapshot(scope,days,times,[layer('kamag',false,{},false),layer('availability',false,{})]);
  assert.equal(layerModel.layerExportReady(omitted,scope,days,times),true);assert.deepEqual(omitted.projected,[]);
  assert.doesNotMatch(JSON.stringify(blocked),/nominalWallMinutes|elapsedMinutes|98765/);
  const invalid=layerModel.layerPresentation('kamag',scope,days,{...times,s1:'06:00',e1:'06:00'},rows);
  assert.equal(invalid.reason,'INVALID_LAYER_PROJECTION');assert.deepEqual(invalid.intervals,[]);
 }
});
test('2027 transition weeks 8h and 12h geometry still project exact rows; outgoing Sunday carry unchanged and +1 export explicit',async()=>{
 const alternatives=[{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}];
 for(const d of dstWeeks){
  const scope=dstScope(d),rows=await readLayer('kamag',scope,async()=>({read:async()=>ownSnapshot(d)}));
  for(const geometry of alternatives){
   const result=layerModel.layerPresentation('kamag',scope,days,geometry,rows);
   assert.equal(result.reason,null);assert.deepEqual(result.intervals,[]);assert.deepEqual(result.marks,project(scope.week,days,geometry,rows));assert.ok(Object.keys(result.marks).length>0);
   assert.equal(layerModel.layerExportReady(layerModel.makeLayerSnapshot(scope,days,geometry,[layer('kamag',true,result.marks),layer('availability',false,{})]),scope,days,geometry),true);
  }
  const next=layerModel.project((d.week==='2027-03-22'?'2027-03-29':'2027-11-01'),days,alternatives[1],rows);
  // A Saturday night interval has ended Sunday; it must not appear above next Monday.
  assert.equal(next['0:carry'],undefined);
 }
 assert.equal(layerModel.layerBadgeText({kind:'kamag',label:'KAMAG',time:'23:00–04:00 +1'}),'KAMAG · 23:00–04:00 +1 (+1 = następny dzień)');
 assert.equal(layerModel.layerBadgeText({kind:'kamag',label:'KAMAG',time:'06:00–07:00'}),'KAMAG · 06:00–07:00');
 const carried=project('2027-03-29',days,alternatives[1],windows([{startsAt:'2027-03-28T18:00:00+02:00',endsAt:'2027-03-29T06:00:00+02:00',personKey:'A'}]));
 assert.deepEqual(carried['0:carry'].map(row=>row.continuation),['28.03/29.03']);assert.equal(carried['0:0'],undefined);
});
test('actual ScheduleLayers mounted DST status/card, scoped snapshot blocked then off omits overlay',async()=>{
 const {createRequire}=await import('node:module'),{readFileSync}=await import('node:fs'),require=createRequire(import.meta.url);
 const source=readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8'),code=require('@babel/core').transformSync(source,{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 for(const d of dstWeeks){
  const cells=[],effects=[],snapshots=[];let cursor=0;
  let props={scope:dstScope(d),days,times,people:{},onSnapshot:v=>snapshots.push(v)};
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
  const effect=(fn,deps)=>{const i=cursor++,old=cells[i];if(!equal(old?.deps,deps)){cells[i]={deps,effect:true};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()});}};
  const react={createContext:()=>({Provider:'Provider'}),useContext:()=>null,useRef(value){const i=cursor++;return cells[i]??={current:value};},useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}]},
   useMemo:fn=>fn(),useEffect:effect,useLayoutEffect:effect,createElement(type,props,...children){if(typeof type==='function')return type({...props,children});return {type,props:props||{},children}} ,Fragment:'Fragment'};
  const storage={getItem:async k=>k.startsWith('kamag-')?'1':'0',setItem:async()=>{}};
  const modules={react,'react-native':{View:'View',Text:'Text',TouchableOpacity:'TouchableOpacity',StyleSheet:{create:x=>x},Platform:{OS:'android'},AppState:{currentState:'active',addEventListener:()=>({remove(){}})}},
   './scheduleLayers.mjs':layerModel,'./apiClient':{openKamagSession:async()=>({read:async()=>ownSnapshot(d)})},'@react-native-async-storage/async-storage':storage};
  const out={};new Function('exports','require','setInterval','clearInterval',code)(out,n=>modules[n],()=>1,()=>{});
  const render=()=>{cursor=0;const tree=out.default(props);effects.splice(0).forEach(f=>f());return tree};
  const textOf=n=>Array.isArray(n)?n.map(textOf).join(' '):n&&typeof n==='object'?textOf(n.children):typeof n==='string'||typeof n==='number'?String(n):'';
  const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
  const settle=async()=>{let tree;for(let i=0;i<5;i++){tree=render();await new Promise(r=>setImmediate(r));}return render();};
  const tree=await settle(),text=textOf(tree).replace(/\s+/g,' ');assert.match(text,/Zmiana czasu.*Nie rozmieszczono oznaczeń/);assert.match(text,/KAMAG · potwierdzone własne przedziały/);
  assert.match(text,new RegExp(d.startsAt.slice(0,10)+' 18:00'));assert.match(text,new RegExp(d.endsAt.slice(0,10)+' 06:00'));
  assert.match(text,/N · nocna/);assert.match(text,/Nominalny plan zegarowy: 12 h/);assert.match(text,new RegExp('Upływ czasu między godzinami planu.*'+d.elapsed/60+' h'));
  assert.doesNotMatch(text,/98765|1234|private-owner|11111111/);
  const latest=JSON.parse(snapshots.filter(Boolean).at(-1));assert.equal(latest.ready,false);assert.deepEqual(latest.projected,[]);
  const originalScope=props.scope;props={...props,scope:{...originalScope,uid:'other-owner',personKey:'B'}};
  assert.doesNotMatch(textOf(render()),/potwierdzone własne przedziały|Nominalny plan zegarowy/);
  assert.doesNotMatch(textOf(await settle()),/potwierdzone własne przedziały|Nominalny plan zegarowy/);
  props={...props,scope:originalScope};const restored=await settle();assert.match(textOf(restored),/potwierdzone własne przedziały/);
  const toggle=flatten(restored).find(n=>n.props.testID==='kamag-overlay-toggle');assert.ok(toggle);toggle.props.onPress();
  const off=await settle();assert.doesNotMatch(textOf(off),/potwierdzone własne przedziały|Nominalny plan zegarowy/);assert.equal(JSON.parse(snapshots.filter(Boolean).at(-1)).ready,true);
  for(const c of cells)if(c?.effect)c.cleanup?.();
 }
});

test('actual weekly availability preference missing defaults ON only for existing authorized scope',async()=>{
 const {createRequire}=await import('node:module'),{readFileSync}=await import('node:fs'),require=createRequire(import.meta.url);
 const code=require('@babel/core').transformSync(readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 for(const admin of [true,false])for(const stored of [null,'0'])for(const initialState of ['active','background',null]){
  const cells=[],effects=[],reads=[];let cursor=0,appListener;
  const equal=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
  const effect=(fn,deps)=>{const i=cursor++,old=cells[i];if(!equal(old?.deps,deps)){cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()});}};
  const react={createContext:()=>({Provider:'Provider'}),useContext:()=>null,useRef(value){const i=cursor++;return cells[i]??={current:value};},useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}]},
   useMemo:fn=>fn(),useEffect:effect,useLayoutEffect:effect,createElement(type,props,...children){if(typeof type==='function')return type({...props,children});return {type,props:props||{},children}},Fragment:'Fragment'};
  const storage={getItem:async k=>k.startsWith('availability-')?stored:'0',setItem:async()=>{}};
  const modules={react,'react-native':{View:'View',Text:'Text',TouchableOpacity:'TouchableOpacity',StyleSheet:{create:x=>x},Platform:{OS:'android'},AppState:{currentState:initialState,addEventListener:(_event,fn)=>{appListener=fn;return {remove(){}};}}},
    './scheduleLayers.mjs':{...layerModel,readLayer:async(kind,scope)=>{reads.push({kind,scope});return [];}},'./apiClient':{},'@react-native-async-storage/async-storage':storage};
  const out={};new Function('exports','require','setInterval','clearInterval',code)(out,n=>modules[n],()=>1,()=>{});
  const props={scope:{uid:'fixture',admin,personKey:'A',week},days,times,people:{}};
  const render=()=>{cursor=0;const tree=out.default(props);effects.splice(0).forEach(f=>f());return tree};
  const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
  let tree;for(let i=0;i<5;i++){tree=render();await new Promise(r=>setImmediate(r));}
  const toggle=flatten(tree).find(n=>n.props.testID==='availability-overlay-toggle');
  assert.equal(toggle.props.accessibilityState.checked,stored===null);
  assert.equal(reads.length,stored===null&&initialState==='active'?1:0);
  if(stored===null&&initialState!=='active'){appListener('active');for(let i=0;i<3;i++){tree=render();await new Promise(r=>setImmediate(r));}assert.equal(reads.length,1);}
  assert.ok(reads.every(r=>r.kind==='availability'&&r.scope.admin===admin&&r.scope.personKey==='A'));
  for(const c of cells)c?.cleanup?.();
 }
});

test('actual shared layer preference waits latest durable choice, isolates keys and fails closed on write/read failure',async()=>{
 const {createRequire}=await import('node:module'),{readFileSync}=await import('node:fs'),require=createRequire(import.meta.url);
 const code=require('@babel/core').transformSync(readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 const values=new Map(),pending=[];
 const storage={getItem:async key=>{if(key==='invalid-read')throw Error('storage');return values.get(key)??null;},setItem:(key,value)=>new Promise((resolve,reject)=>pending.push({key,value,resolve:()=>{values.set(key,value);resolve();},reject}))};
 const modules={react:{createContext:()=>({})},'react-native':{StyleSheet:{create:x=>x}},'./scheduleLayers.mjs':layerModel,'./apiClient':{},'@react-native-async-storage/async-storage':storage};
 const out={};new Function('exports','require',code)(out,n=>modules[n]);const read=out.readScheduleLayerPreference,write=out.writeScheduleLayerPreference;
 const tick=()=>new Promise(r=>setImmediate(r)),key='availability-overlay-v1:fixture-a';
 const first=write(key,'1');const firstFailed=assert.rejects(first);await tick();let done=false;const reading=read(key).then(x=>{done=true;return x;});
 await tick();assert.equal(done,false);const newest=write(key,'0');assert.deepEqual(await read('availability-overlay-v1:fixture-b'),{value:null,error:false});
 pending[0].reject(Error('previous write failure'));await firstFailed;await tick();assert.equal(done,false);
 pending[1].resolve();await newest;assert.deepEqual(await reading,{value:'0',error:false});
 const fail=write(key,'1'),failed=assert.rejects(fail);await tick();pending[2].reject(Error('latest write failed'));await failed;
 assert.deepEqual(await read(key),{value:'0',error:true});await assert.rejects(read('invalid-read'),/storage/);
 const retry=write(key,'1');await tick();pending[3].resolve();await retry;assert.deepEqual(await read(key),{value:'1',error:false});
});

test('canonical selected KAMAG exact 8/10/12h geometry, gap and partial month incoming carry never invents columns',()=>{
 const rows=windows([{startsAt:'2027-04-30T18:00:00+02:00',endsAt:'2027-05-01T06:00:00+02:00'}],'KAMAG').map(r=>({...r,ownerKey:'A'}));
 for(const geometry of [{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}]){
  const exact=projectKamagCells('2027-04-26',days,geometry,rows,['2027-04-30','2027-05-01','2027-05-02']);
  const pieces=Object.values(exact).flatMap(d=>[...d.slots.flat(),...d.outside]);
  assert.equal(pieces.reduce((n,r)=>n+Date.parse(r.endsAt)-Date.parse(r.startsAt),0),12*3600000);
  const partial=projectKamagCells('2027-04-26',days,geometry,rows,['2027-05-01','2027-05-02']);
  const carry=partial['2027-05-01'];assert.equal([...carry.slots.flat(),...carry.outside].reduce((n,r)=>n+Date.parse(r.endsAt)-Date.parse(r.startsAt),0),6*3600000);
  assert.ok(carry.outside.every(r=>['carry','gap'].includes(r.reason)));assert.doesNotMatch(JSON.stringify(partial),/private|98765/);
 }
 const exact=projectKamagCells('2027-04-26',days,{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'},rows,['2027-04-30','2027-05-01']);
 assert.equal(exact['2027-04-30'].slots[0][0].time,'18:00–20:00');assert.equal(exact['2027-04-30'].slots[1][0].time,'20:00–06:00 +1');
 assert.deepEqual(exact['2027-05-01'].slots,[[],[]]);assert.deepEqual(exact['2027-05-01'].outside,[]);
 assert.throws(()=>projectKamagCells('2027-04-26',days,{s1:'08:00',e1:'22:00',s2:'20:00',e2:'08:00'},rows,['2027-04-30','2027-05-01']),/INVALID_LAYER_PROJECTION/);
});
test('actual selected weekly export SlotMarks uses full distinct tile only explicit selected KAMAG, default remains small yellow',async()=>{
 const {createRequire}=await import('node:module'),{readFileSync}=await import('node:fs'),require=createRequire(import.meta.url);
 const code=require('@babel/core').transformSync(readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 const react={createContext:()=>({}),useContext:()=>null,createElement:(type,props,...children)=>({type,props:props||{},children})};
 const modules={react,'react-native':{View:'View',Text:'Text',StyleSheet:{create:x=>x}},'./scheduleLayers.mjs':layerModel,'./apiClient':{},'@react-native-async-storage/async-storage':{}};
 const out={};new Function('exports','require',code)(out,n=>modules[n]);
 const snapshot={projected:[{kind:'kamag',marks:{'0:0':[{ownerKey:'A',person:'KAMAG',time:'18:00–20:00'},{ownerKey:'B',person:'KAMAG',time:'08:00–09:00'}]}}]};
 const selected=out.SlotMarks({day:0,slot:0,snapshot,personFilter:'A',fullKamag:true});
 const tile=selected.children[1][0];assert.equal(tile.props.testID,'selected-kamag-cell-0-0-0');assert.equal(tile.props.style.backgroundColor,'#5b21b6');assert.equal(tile.children[1].props.accessibilityLabel,'KAMAG 18:00–20:00');
 assert.equal(selected.children[1].length,1);
 const all=out.SlotMarks({day:0,slot:0,snapshot,personFilter:'all',fullKamag:true});assert.equal(all.children[1][0].props.style[1].backgroundColor,'#fef3c7');
 const app=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');assert.match(app,/selectedKamag=forExport&&personFilter!=='all'/);assert.match(app,/\(!selectedKamag\|\|p\)&&<>/);assert.match(app,/renderExportMarks\(i,si,personFilter,true\)/);
});

test('weekly all/selected JPG/text/share use one full source-day II and fact replaces plan',async()=>{
 const raw={id:'11111111-1111-4111-8111-111111111111',startsAt:'2027-01-08T17:00:00Z',endsAt:'2027-01-09T05:00:00Z',actualStartsAt:null,actualEndsAt:null,cancelledAt:null,revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,corrections:[]};
 const cfg={s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'};
 async function snapshot(){
  const rows=await readLayer('kamag',scope,async()=>({read:async()=>({personKey:'A',rates:null,shifts:[raw],mainShifts:[]})}));
  const dates=Array.from({length:7},(_,i)=>'2027-01-'+String(i+4).padStart(2,'0'));
  const selectedKamag=layerModel.projectEffectiveKamagTiles?layerModel.projectEffectiveKamagTiles(week,rows,dates):layerModel.projectKamagCells(week,days,cfg,rows,dates);
  return layerModel.makeLayerSnapshot(scope,days,cfg,[{kind:'kamag',enabled:true,ready:true,marks:project(week,days,cfg,rows),selectedKamag},{kind:'availability',enabled:false,ready:true,marks:{}}]);
 }
 let data=await snapshot();const badges=(day,slot,person='A')=>layerModel.layerBadges(data,day,slot,people,person);
 assert.deepEqual(badges(4,0),[]);assert.deepEqual(badges(4,1).map(x=>[x.label,x.time]),[['KAMAG N','18:00–06:00 +1']]);
 assert.deepEqual(badges(5,0),[]);assert.deepEqual(badges(5,1),[]);assert.deepEqual(badges(5,'gap'),[]);assert.deepEqual(badges(4,1,'B'),[]);
 assert.deepEqual(badges(4,0,'all'),[]);assert.deepEqual(badges(4,1,'all'),badges(4,1));assert.deepEqual(badges(5,0,'all'),[]);assert.deepEqual(badges(5,'carry','all'),[]);
 raw.actualStartsAt='2027-01-08T23:15:00Z';raw.actualEndsAt='2027-01-09T06:30:00Z';data=await snapshot();
 assert.deepEqual(badges(4,1),[]);assert.deepEqual(badges(5,1).map(x=>[x.label,x.time]),[['KAMAG · fakt N','00:15–07:30']]);
 assert.match(layerModel.layerBadgeText(badges(5,1)[0]),/00:15–07:30.*Plan: 2027-01-08 18:00/);assert.deepEqual(badges(5,1,'all'),badges(5,1));assert.deepEqual(badges(4,1,'all'),[]);
 assert.doesNotMatch(JSON.stringify(data),/11111111|Grosz|private/);
});

test('selected legacy start-day interval remains a single neutral row; Warsaw DST night full label not elapsed-hour guess',async()=>{
 const make=(id,startsAt,endsAt)=>({id,startsAt,endsAt,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,corrections:[]});
 const rows=await readLayer('kamag',{...scope,week:'2027-03-22'},async()=>({read:async()=>({personKey:'A',rates:null,shifts:[
  make('11111111-1111-4111-8111-111111111111','2027-03-26T17:00:00+01:00','2027-03-26T21:00:00+01:00'),
  make('22222222-2222-4222-8222-222222222222','2027-03-27T18:00:00+01:00','2027-03-28T06:00:00+02:00')],mainShifts:[]})}));
 const dates=Array.from({length:7},(_,i)=>'2027-03-'+String(22+i));
 const cells=layerModel.projectEffectiveKamagTiles?layerModel.projectEffectiveKamagTiles('2027-03-22',rows,dates):layerModel.projectKamagCells('2027-03-22',days,{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'},rows,dates);
 assert.deepEqual(cells['2027-03-26'].slots,[[],[]]);assert.deepEqual(cells['2027-03-26'].outside.map(x=>[x.reason,x.time]),[['legacy','17:00–21:00']]);
 assert.deepEqual(cells['2027-03-27'].slots[1].map(x=>[x.planKind,x.time]),[['night','18:00–06:00 +1']]);
 assert.deepEqual(cells['2027-03-28'],{slots:[[],[]],outside:[]});
});


test('selected 24-hour spring DST fact ends two Warsaw dates later in weekly badge and text, never on a second row',async()=>{
 const raw={id:'11111111-1111-4111-8111-111111111111',startsAt:'2027-03-27T18:00:00+01:00',endsAt:'2027-03-28T06:00:00+02:00',actualStartsAt:'2027-03-27T23:30:00+01:00',actualEndsAt:'2027-03-29T00:30:00+02:00',cancelledAt:null,revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,corrections:[]};
 const active={...scope,week:'2027-03-22'},cfg={s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'};
 const rows=await readLayer('kamag',active,async()=>({read:async()=>({personKey:'A',rates:null,shifts:[raw],mainShifts:[]})}));
 assert.equal((Date.parse(raw.actualEndsAt)-Date.parse(raw.actualStartsAt))/60000,1440);
 const selectedKamag=layerModel.projectEffectiveKamagTiles(active.week,rows);
 const snap=layerModel.makeLayerSnapshot(active,days,cfg,[{kind:'kamag',enabled:true,ready:true,marks:{},selectedKamag},{kind:'availability',enabled:false,ready:true,marks:{}}]);
 const b=layerModel.layerBadges(snap,5,1,people,'A');
 assert.equal(b.length,1);assert.equal(b[0].time,'23:30–00:30 +2');assert.deepEqual(layerModel.layerBadges(snap,5,1,people,'all'),b);
 assert.match(layerModel.layerBadgeText(b[0]),/23:30–00:30 \+2 \(\+2 = dwa dni po rozpoczęciu\).*Plan: 2027-03-27 18:00/);
 assert.deepEqual(layerModel.layerBadges(snap,6,1,people,'A'),[]);
 assert.deepEqual(layerModel.projectEffectiveKamagTiles('2027-03-29',rows)['2027-03-29'].slots,[[],[]]);
});

test('actual all-person weekly Saturday/Sunday N and D amber SlotMarks use exactly one full source tile and no continuation; invalid proof blocks export',async()=>{
 const {createRequire}=await import('node:module'),{readFileSync}=await import('node:fs'),require=createRequire(import.meta.url);
 const code=require('@babel/core').transformSync(readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
 const react={createContext:()=>({}),useContext:()=>null,createElement:(type,props,...children)=>({type,props:props||{},children})};
 const modules={react,'react-native':{View:'View',Text:'Text',StyleSheet:{create:x=>x}},'./scheduleLayers.mjs':layerModel,'./apiClient':{},'@react-native-async-storage/async-storage':{}};
 const out={};new Function('exports','require',code)(out,n=>modules[n]);
 const make=(id,startsAt,endsAt)=>({id,startsAt,endsAt,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,corrections:[]});
 const raw=[make('11111111-1111-4111-8111-111111111111','2027-01-09T17:00:00Z','2027-01-10T05:00:00Z'),
  make('22222222-2222-4222-8222-222222222222','2027-01-10T17:00:00Z','2027-01-11T05:00:00Z'),
  make('33333333-3333-4333-8333-333333333333','2027-01-08T05:00:00Z','2027-01-08T17:00:00Z')];
 const rows=await readLayer('kamag',scope,async()=>({read:async()=>({personKey:'A',rates:null,shifts:raw,mainShifts:[]})}));
 const cfg={s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'};
 const makeSnapshot=(w,proof)=>layerModel.makeLayerSnapshot({...scope,week:w},days,cfg,[{kind:'kamag',enabled:true,ready:true,marks:project(w,days,cfg,rows),selectedKamag:proof},{kind:'availability',enabled:false,ready:true,marks:{}}]);
 const snap=makeSnapshot(week,layerModel.projectEffectiveKamagTiles(week,rows));
 for(const day of [5,6]){
  assert.equal(out.SlotMarks({day,slot:0,snapshot:snap,personFilter:'all',fullKamag:true}),null);
  const mark=out.SlotMarks({day,slot:1,snapshot:snap,personFilter:'all',fullKamag:true});
  assert.equal(mark.children[1].length,1);assert.equal(mark.children[1][0].props.style[1].backgroundColor,'#fef3c7');
  assert.equal(mark.children[1][0].props.accessibilityLabel,'KAMAG N 18:00–06:00 +1');
 }
 assert.deepEqual(layerModel.layerBadges(snap,4,0,people,'all').map(x=>[x.label,x.time]),[['KAMAG D','06:00–18:00']]);
 const next=makeSnapshot('2027-01-11',layerModel.projectEffectiveKamagTiles('2027-01-11',rows));
 for(const slot of [0,1,'carry','gap'])assert.deepEqual(layerModel.layerBadges(next,0,slot,people,'all'),[]);
 const bad=makeSnapshot(week,null);assert.equal(bad.ready,false);assert.equal(layerModel.layerExportReady(bad,scope,days,cfg),false);
});
