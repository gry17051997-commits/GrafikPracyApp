import test from 'node:test';
import assert from 'node:assert/strict';
import * as rangeModel from '../scheduleRange.mjs';
import * as layerModel from '../scheduleLayers.mjs';
import {localIso,kamagPlanKind,warsawFields} from '../kamagViewModel.mjs';
import {buildScheduleExportPresentation,renderSchedulePrintHtml,planScheduleJpgCapture,SCHEDULE_PRINT_PRESETS,initialScheduleExportPages,splitScheduleExportPages} from '../scheduleExportPresentation.mjs';
const date=(s,i)=>{const d=new Date(s+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+i);return d.toISOString().slice(0,10)};
function fixture(start='2027-01-04',count=14,mode='two'){
 const weeks=[];for(let i=0;i<count;i++){const day=date(start,i);const dow=(new Date(day+'T00:00:00Z').getUTCDay()+6)%7;const week=date(day,-dow);let w=weeks.at(-1);if(w?.week!==week){w={week,status:'confirmed',revision:7,hours:weeks.length%2?12:10,dates:[],days:[],layerReady:true};weeks.push(w)}
 w.dates.push(day);w.days.push({date:day,shifts:[{shift:1,person:'P',name:'Żaneta Testowa-Długa',color:'#123456',archived:false,warehouse:'Magazyn <test>',startTime:'06:00',endTime:'16:00'},{shift:2,person:null,name:null,color:null,archived:false,warehouse:'',startTime:'16:00',endTime:'02:00'}],layers:[{kind:'availability',ownerKey:'P',label:'N · Pracownik testowy',time:'07:00–08:00',continued:false}]})}
 return {plan:{mode,anchor:start,start,end:date(start,count),dayCount:count,weeks:weeks.map(w=>({week:w.week,dates:w.dates.slice()}))},settingsRevision:1,layerSelection:{kamag:false,availability:true},ready:true,weeks};
}
function withCells(f){
 const rows=new Map();
 for(const w of f.weeks)for(const d of w.days)for(const l of d.layers)if(l.kind==='kamag'&&l.interval){
  const x=l.interval,key=JSON.stringify([l.ownerKey,l.label,x]);rows.set(key,{ownerKey:l.ownerKey,person:l.label==='FOREIGN_KAMAG'?'KAMAG':l.label,start:Date.parse(localIso(x.startDate,x.startTime)),end:Date.parse(localIso(x.endDate,x.endTime))});
 }
 const effective=[];
 const all=[...rows.values()];
 for(const plan of all.filter(r=>r.person==='KAMAG')){
  const fact=all.find(r=>r.person==='KAMAG · fakt'&&r.ownerKey===plan.ownerKey&&warsawFields(r.start).date===warsawFields(plan.start).date);
  const meta={planKind:kamagPlanKind(new Date(plan.start).toISOString(),new Date(plan.end).toISOString()),plannedStart:plan.start,plannedEnd:plan.end};
  effective.push({...plan,...meta,effective:!fact});if(fact)effective.push({...fact,...meta,effective:true});
 }
 const allSeen=new Map();
 for(const w of f.weeks){
  const sample=w.days[0].shifts,times={s1:sample[0].startTime,e1:sample[0].endTime,s2:sample[1].startTime,e2:sample[1].endTime};
  const days=Array.from({length:7},(_,i)=>w.days.find(d=>d.date===date(w.week,i))||{shifts:sample});
  const cells=layerModel.projectEffectiveKamagTiles?layerModel.projectEffectiveKamagTiles(w.week,effective,w.dates):layerModel.projectKamagCells(w.week,days,times,all,w.dates);
  let legacy=null;try{legacy=rangeModel.projectAllKamagRangeMarks?.(w.week,days,times,all,w.dates,allSeen);}catch{}
  for(const d of w.days){d.kamagCells=cells[d.date];if(legacy)d.allKamagMarks=legacy[d.date];}
 }
 return f;
}
test('new explicit print presets preserve all 14 dates, per-week hours and deterministic content',()=>{
 for(const preset of Object.keys(SCHEDULE_PRINT_PRESETS)){const m=buildScheduleExportPresentation(fixture(),{preset});assert.equal(m.pages.length,2);assert.equal(m.dayCount,14);assert.deepEqual(m.pages.map(x=>x.hours),[10,12]);assert.equal(m.pages.flatMap(x=>x.days).length,14);assert.equal(m.pages[0].days[0].shifts[0].name,'Żaneta Testowa-Długa');assert.equal(m.pages[0].days[0].shifts[1].status,'free');assert.ok(Object.isFrozen(m.pages[0].days[0].shifts[0]));assert.doesNotMatch(JSON.stringify(m),/"person"|"revision"|"archived"/)}
});
test('all calendar months incl 28–31 days and a six-week month retain exact chronology',()=>{
 for(const [start,count] of [['2027-02-01',28],['2028-02-01',29],['2027-04-01',30],['2027-05-01',31]]){const m=buildScheduleExportPresentation(fixture(start,count,'month'));assert.deepEqual(m.pages.flatMap(w=>w.days.map(d=>d.date)),Array.from({length:count},(_,i)=>date(start,i)));assert.equal(m.pages.at(-1).end,date(start,count-1));if(count===31)assert.equal(m.pages.length,6)}
});
test('unavailable/malformed/incomplete range or layer does not render a partial export',()=>{
 const bad=[x=>x.ready=false,x=>x.weeks[1].status='unavailable',x=>x.weeks[1].layerReady=false,x=>x.weeks[1].days.pop(),x=>x.weeks[1].days[0].date=x.weeks[0].days[0].date,x=>x.weeks[0].days[0].shifts.pop(),x=>x.weeks[0].days[0].layers[0].kind='kamag',x=>x.plan.end='2027-01-25',x=>x.weeks[0].days[0].shifts[0].name=null];for(const mutate of bad){const f=fixture();mutate(f);assert.throws(()=>buildScheduleExportPresentation(f),/SCHEDULE_EXPORT_UNAVAILABLE/)}
});
test('selected person is explicitly filtered, no foreign details or mistaken free label',()=>{
 const f=fixture();f.weeks[0].days[0].shifts[1]={...f.weeks[0].days[0].shifts[1],person:'R',name:'OTHER_PRIVATE',color:'#abcdef',warehouse:'OTHER_WAREHOUSE'};
 // Missing bindings fail closed; verified other-person layer is filtered.
 const original=f.weeks[0].days[0].layers[0];delete original.ownerKey;
 assert.throws(()=>buildScheduleExportPresentation(f,{person:'P',personLabel:'Żaneta Testowa-Długa'}),/SCHEDULE_EXPORT_UNAVAILABLE/);
 original.ownerKey='P';f.weeks[0].days[0].layers.push({kind:'availability',ownerKey:'R',label:'OTHER_LAYER',time:'09:00–10:00',continued:false});
 const filtered=buildScheduleExportPresentation(f,{person:'P',personLabel:'Żaneta Testowa-Długa'});assert.equal(filtered.pages[0].days[0].layers.length,1);assert.doesNotMatch(JSON.stringify(filtered),/OTHER_LAYER|ownerKey/);
 f.layerSelection.availability=false;for(const w of f.weeks)for(const d of w.days)d.layers=[];
 const m=buildScheduleExportPresentation(f,{person:'P',personLabel:'Żaneta Testowa-Długa'});assert.equal(m.pages[0].days[0].shifts[1].status,'filtered');assert.doesNotMatch(JSON.stringify(m),/OTHER_PRIVATE|OTHER_WAREHOUSE/);
});
test('print HTML has full dates, repeated headers, page breaks, escaped labels and no raw data',()=>{
 const f=fixture();f.weeks[0].days[0].layers=[{kind:'availability',ownerKey:'P',label:'N · <script>alert(1)</script>',time:'18:00–06:00',continued:true}];const m=buildScheduleExportPresentation(f,{preset:'print-clear'}),html=renderSchedulePrintHtml(m);assert.match(html,/@page\{size:A4 landscape/);assert.equal((html.match(/<section class="week-page"/g)||[]).length,2);assert.equal((html.match(/<thead>/g)||[]).length,2);assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);assert.doesNotMatch(html,/<script>|OTHER_PRIVATE/);assert.match(html,/kontynuacja/);assert.match(html,/2027-01-04/);assert.match(html,/Magazyn &lt;test&gt;/);
});
test('capture measured dimensions respect fixed width, height/pixel cap or require paging without clipping',()=>{
 assert.deepEqual(planScheduleJpgCapture({width:480,height:900}),{ok:true,width:1440,height:2700});assert.equal(planScheduleJpgCapture({width:480,height:1500}).ok,false);assert.equal(planScheduleJpgCapture({width:0,height:800}).ok,false);assert.equal(planScheduleJpgCapture({width:480,height:Infinity}).ok,false);
});

test('print accepts only models created by this module; a detached frozen clone is not provenance',()=>{
 const m=buildScheduleExportPresentation(fixture());assert.throws(()=>renderSchedulePrintHtml(Object.freeze({...m})),/SCHEDULE_EXPORT_UNAVAILABLE/);
});

test('native bitmap size is bounded before output scaling',()=>{
 assert.equal(planScheduleJpgCapture({width:320,height:800,pixelRatio:4}).ok,true);
 assert.deepEqual(planScheduleJpgCapture({width:800,height:1500,pixelRatio:3}),{ok:false,reason:'PAGE_REQUIRED'});
 assert.deepEqual(planScheduleJpgCapture({width:320,height:800,pixelRatio:5}),{ok:false,reason:'PAGE_REQUIRED'});
 assert.deepEqual(planScheduleJpgCapture({width:320,height:800,pixelRatio:NaN}),{ok:false,reason:'INVALID_MEASUREMENT'});
});

test('measured oversized week chunks split into exact contiguous whole-month coverage',()=>{
 const model=buildScheduleExportPresentation(fixture('2027-05-01',31,'month'));
 const original=initialScheduleExportPages(model);
 assert.equal(original.length,6);
 const split=splitScheduleExportPages(model,original,original.filter(p=>p.days.length>1).map(p=>p.chunkId));
 assert.ok(split.length>6);assert.deepEqual(split.flatMap(p=>p.days.map(d=>d.date)),model.pages.flatMap(p=>p.days.map(d=>d.date)));
 assert.equal(split[0].start,'2027-05-01');assert.equal(split.at(-1).end,'2027-05-31');assert.equal(new Set(split.map(p=>p.chunkId)).size,split.length);
 assert.ok(split.every((p,i)=>p.pageNumber===i+1&&p.totalPages===split.length));
 let all=split;for(let i=0;i<5;i++)all=splitScheduleExportPages(model,all,all.filter(p=>p.days.length>1).map(p=>p.chunkId));
 assert.equal(all.length,31);assert.equal(splitScheduleExportPages(model,all,all.map(p=>p.chunkId)),all);
 assert.throws(()=>splitScheduleExportPages(model,split.slice(1),[]),/SCHEDULE_EXPORT_UNAVAILABLE/);
});

test('personal weekly fridge print suppresses unrelated tiles and repeats the name only as page heading',()=>{
 const f=fixture('2027-01-04',7,'week');f.weeks[0].days[0].shifts[1]={...f.weeks[0].days[0].shifts[1],person:'R',name:'OTHER_PRIVATE',warehouse:'OTHER_WAREHOUSE'};
 f.layerSelection.kamag=true;
 f.weeks[0].days[0].layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:'18:00–00:00 +1',continued:false,interval:{startDate:'2027-01-04',startTime:'18:00',endDate:'2027-01-05',endTime:'06:00'}});
 const m=buildScheduleExportPresentation(withCells(f),{person:'P',personLabel:'Żaneta Testowa-Długa',preset:'print-modern'});
 assert.equal(m.personal,true);assert.equal(initialScheduleExportPages(m).length,1);
 const html=renderSchedulePrintHtml(m);
 assert.equal((html.match(/Żaneta Testowa-Długa/g)||[]).length,1);
 assert.doesNotMatch(html,/Poza wybraną osobą|OTHER_PRIVATE|OTHER_WAREHOUSE|>Wolna</);
 assert.match(html,/KAMAG N/);assert.match(html,/2027-01-04 18:00/);assert.match(html,/2027-01-05 06:00/);
 assert.equal(m.pages.flatMap(p=>p.days).length,7);
});

test('seven-day personal export uses full own intervals with one ordered row per calendar day',()=>{
 const f=fixture('2027-01-04',7,'week');f.layerSelection.kamag=true;
 for(const [i,d] of f.weeks[0].days.entries()){
  d.shifts[1]={...d.shifts[1],person:'R',name:'FOREIGN_PRIVATE',warehouse:'FOREIGN_WAREHOUSE'};
  if(i<2)d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:i?'00:00–06:00':'18:00–00:00 +1',continued:!!i,interval:{startDate:'2027-01-04',startTime:'18:00',endDate:'2027-01-05',endTime:'06:00'}});
 }
 const m=buildScheduleExportPresentation(withCells(f),{person:'P',personLabel:'Fixture personal'});const rows=initialScheduleExportPages(m).flatMap(p=>p.days);
 assert.deepEqual(rows.map(d=>d.date),Array.from({length:7},(_,i)=>date('2027-01-04',i)));
 assert.equal(rows[0].layers.at(-1).intervalText,'2027-01-04 18:00 – 2027-01-05 06:00');assert.ok(!rows[1].layers.some(l=>l.kind==='kamag'));
 const html=renderSchedulePrintHtml(m);assert.equal((html.match(/<tr>/g)||[]).length,7);assert.match(html,/KAMAG N/);assert.doesNotMatch(html,/FOREIGN_PRIVATE|FOREIGN_WAREHOUSE|18:00–00:00/);
});

test('multi-range filtered JPG retains each semantic calendar week independently',()=>{
 for(const [start,count,mode] of [['2027-01-04',14,'two'],['2027-02-01',28,'month'],['2028-02-01',29,'month'],['2027-04-01',30,'month'],['2027-05-01',31,'month']]){
  const m=buildScheduleExportPresentation(fixture(start,count,mode),{person:'P',personLabel:'Fixture personal'});
  const pages=initialScheduleExportPages(m);
  assert.equal(pages.length,m.pages.length);
  assert.deepEqual(pages.map(p=>p.days.map(d=>d.date)),m.pages.map(p=>p.days.map(d=>d.date)));
  assert.ok(pages.every(p=>p.days.length<=7));
  const html=renderSchedulePrintHtml(m);assert.equal((html.match(/<thead>/g)||[]).length,pages.length);assert.equal((html.match(/<th scope="col">Dzień<\/th>/g)||[]).length,pages.length);
  const split=splitScheduleExportPages(m,pages,pages.filter(p=>p.days.length>1).map(p=>p.chunkId));
  assert.deepEqual(split.flatMap(p=>p.days.map(d=>d.date)),Array.from({length:count},(_,i)=>date(start,i)));
  assert.ok(split.every(p=>p.days.every(d=>m.pages.find(w=>w.week===p.week).days.includes(d))));
 }
});

test('selected model keeps normal shift and one full fact II tile with planned interval in same record',()=>{
 const f=fixture();f.layerSelection.kamag=true;
 for(const w of f.weeks)for(const d of w.days){
  Object.assign(d.shifts[0],{startTime:'08:00',endTime:'20:00'});Object.assign(d.shifts[1],{startTime:'20:00',endTime:'08:00'});
 }
 const interval={startDate:'2027-01-09',startTime:'18:00',endDate:'2027-01-10',endTime:'06:00'};
 const fact={...interval,startTime:'18:15',endTime:'05:30'};
 for(const d of f.weeks[0].days.slice(5)){
  d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:d.date.endsWith('09')?'18:00–00:00 +1':'00:00–06:00',continued:d.date.endsWith('10'),interval},
   {kind:'kamag',ownerKey:'P',label:'KAMAG · fakt',time:'18:15–05:30',continued:d.date.endsWith('10'),interval:fact});
 }
 const m=buildScheduleExportPresentation(withCells(f),{person:'P',personLabel:'FIXTURE'});
 const sat=m.pages[0].days[5],sun=m.pages[0].days[6];
 assert.equal(sat.shifts[0].status,'occupied');
 assert.deepEqual(sat.kamagCells.slots[0],[]);
 assert.deepEqual(sat.kamagCells.slots[1].map(x=>[x.label,x.time]),[['KAMAG · fakt N','18:15–05:30 +1']]);
 assert.deepEqual(sat.kamagCells.outside,[]);assert.deepEqual(sun.kamagCells.slots,[[],[]]);assert.deepEqual(sun.kamagCells.outside,[]);
 assert.equal(sat.kamagCells.slots[1][0].intervalText,'2027-01-09 18:15 – 2027-01-10 05:30');assert.equal(sat.kamagCells.slots[1][0].planText,'Plan: 2027-01-09 18:00 – 2027-01-10 06:00');
 assert.equal(sat.layers.filter(x=>x.kind==='kamag').length,1);assert.equal(sun.layers.filter(x=>x.kind==='kamag').length,0);
 const all=buildScheduleExportPresentation(f);assert.equal(all.pages[0].days[5].kamagCells,undefined);
 assert.deepEqual(all.pages[0].days[5].allKamagMarks?.slots.map(xs=>xs.map(x=>x.time)),[[],['18:15–05:30 +1']]);
 assert.ok(!all.pages[0].days[5].layers.some(x=>x.kind==='kamag'));
 assert.doesNotMatch(renderSchedulePrintHtml(all),/18:00–00:00/);
 const bad=structuredClone(f);bad.weeks[0].days[5].kamagCells.slots[1][0].time='09:00–10:00';
 assert.throws(()=>buildScheduleExportPresentation(bad,{person:'P',personLabel:'FIXTURE'}),/SCHEDULE_EXPORT_UNAVAILABLE/);
});

test('Sunday N is one full source-day II, Monday shows no selected carry regardless of main system',()=>{
 for(const end of ['08:00','02:00']){
  const f=fixture();f.layerSelection.kamag=true;
  for(const w of f.weeks)for(const d of w.days){Object.assign(d.shifts[0],{startTime:'08:00',endTime:'20:00'});Object.assign(d.shifts[1],{startTime:'20:00',endTime:end});}
  const interval={startDate:'2027-01-10',startTime:'18:00',endDate:'2027-01-11',endTime:'06:00'};
  for(const d of [f.weeks[0].days[6],f.weeks[1].days[0]])d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:'18:00–06:00 +1',continued:d.date.endsWith('11'),interval});
  const m=buildScheduleExportPresentation(withCells(f),{person:'P',personLabel:'Fixture'});
  assert.deepEqual(m.pages[0].days[6].kamagCells.slots[0],[]);
  assert.equal(m.pages[0].days[6].kamagCells.slots[1][0].time,'18:00–06:00 +1');
  assert.deepEqual(m.pages[1].days[0].kamagCells,{slots:[[],[]],outside:[]});
 }
});

test('Monday D fact stays one full I tile, never preceding Sunday II or gap',()=>{
 for(const end of ['08:00','07:00']){
  const f=fixture();f.layerSelection.kamag=true;
  for(const w of f.weeks)for(const d of w.days){Object.assign(d.shifts[0],{startTime:'08:00',endTime:'20:00'});Object.assign(d.shifts[1],{startTime:'20:00',endTime:end});}
  const day=f.weeks[1].days[0],interval={startDate:day.date,startTime:'06:00',endDate:day.date,endTime:'18:00'};
  day.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:'06:00–18:00',continued:false,interval},{kind:'kamag',ownerKey:'P',label:'KAMAG · fakt',time:'06:15–17:30',continued:false,interval:{...interval,startTime:'06:15',endTime:'17:30'}});
  const m=buildScheduleExportPresentation(withCells(f),{person:'P',personLabel:'Fixture'});
  assert.deepEqual(m.pages[0].days[6].kamagCells.slots[1],[]);
  assert.deepEqual(m.pages[1].days[0].kamagCells.slots[0].map(x=>x.time),['06:15–17:30']);
  assert.deepEqual(m.pages[1].days[0].kamagCells.outside,[]);
  const duplicate=structuredClone(f);duplicate.weeks[1].days[0].kamagCells.slots[0].push({...duplicate.weeks[1].days[0].kamagCells.slots[0][0]});
  assert.throws(()=>buildScheduleExportPresentation(duplicate,{person:'P',personLabel:'Fixture'}),/SCHEDULE_EXPORT_UNAVAILABLE/);
 }
});


test('selected range export confirms 24-hour spring DST fact ends on +2 civil day and rejects incorrect +1',()=>{
 const f=fixture('2027-03-22',14,'two');f.layerSelection.kamag=true;
 const d=f.weeks[0].days[5];
 d.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:'18:00–06:00 +1',continued:false,interval:{startDate:'2027-03-27',startTime:'18:00',endDate:'2027-03-28',endTime:'06:00'}},
 {kind:'kamag',ownerKey:'P',label:'KAMAG · fakt',time:'23:30–00:30',continued:false,interval:{startDate:'2027-03-27',startTime:'23:30',endDate:'2027-03-29',endTime:'00:30'}});
 withCells(f);
 const m=buildScheduleExportPresentation(f,{person:'P',personLabel:'Fixture'}),rows=initialScheduleExportPages(m).flatMap(p=>p.days);
 assert.equal(rows[5].kamagCells.slots[1][0].time,'23:30–00:30 +2');
 assert.equal(rows[5].kamagCells.slots[1][0].intervalText,'2027-03-27 23:30 – 2027-03-29 00:30');
 assert.deepEqual(rows[6].kamagCells.slots,[[],[]]);assert.deepEqual(rows[7].kamagCells.slots,[[],[]]);
 assert.match(renderSchedulePrintHtml(m),/23:30–00:30 \+2/);
 const bad=structuredClone(f);bad.weeks[0].days[5].kamagCells.slots[1][0].time='23:30–00:30 +1';
 assert.throws(()=>buildScheduleExportPresentation(bad,{person:'P',personLabel:'Fixture'}),/SCHEDULE_EXPORT_UNAVAILABLE/);
});

test('all-person range print uses one full amber source tile in II with main shift preserved; malformed proof never exports',()=>{
 const f=fixture();f.layerSelection.kamag=true;
 const day=f.weeks[0].days[0];day.layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:'18:00–00:00 +1',continued:false,interval:{startDate:'2027-01-04',startTime:'18:00',endDate:'2027-01-05',endTime:'06:00'}});
 for(const w of f.weeks)for(const d of w.days){Object.assign(d.shifts[0],{startTime:'08:00',endTime:'20:00'});Object.assign(d.shifts[1],{startTime:'20:00',endTime:'08:00'});}
 withCells(f);const model=buildScheduleExportPresentation(f),row=model.pages[0].days[0];
 assert.deepEqual(row.allKamagMarks?.slots.map(xs=>xs.map(x=>[x.label,x.time])),[[],[['KAMAG N','18:00–06:00 +1']]]);
 assert.equal(row.shifts[1].status,'free');assert.ok(!row.layers.some(x=>x.kind==='kamag'));
 const html=renderSchedulePrintHtml(model);assert.match(html,/<td class="shift free"><b>Wolna<\/b><div class="kamag-slot"><b>KAMAG N<\/b><br>18:00–06:00 \+1<\/div><\/td>/);
 assert.doesNotMatch(html,/18:00–00:00|18:00–20:00|20:00–06:00|ownerKey|38000/);
 const missing=structuredClone(f);delete missing.weeks[0].days[0].kamagCells;assert.throws(()=>buildScheduleExportPresentation(missing),/SCHEDULE_EXPORT_UNAVAILABLE/);
 const bad=structuredClone(f);bad.weeks[0].days[0].kamagCells.slots[1][0].time='18:00–20:00';assert.throws(()=>buildScheduleExportPresentation(bad),/SCHEDULE_EXPORT_UNAVAILABLE/);
 const selected=buildScheduleExportPresentation(f,{person:'P',personLabel:'Fixture'});assert.equal(selected.pages[0].days[0].allKamagMarks,undefined);
 assert.equal(selected.pages[0].days[0].kamagCells.slots[1][0].time,'18:00–06:00 +1');
});

test('all-person weekly/14/month PDF model has one source tile per shift incl actual plan secondary description, no prior hidden carry',()=>{
 for(const [start,count,mode] of [['2027-01-04',14,'two'],['2027-01-01',31,'month'],['2027-01-04',7,'week']]){
  const f=fixture(start,count,mode);f.layerSelection.kamag=true;
  const day=d=>f.weeks.flatMap(w=>w.days).find(x=>x.date===d);
  const p={startDate:'2027-01-09',startTime:'18:00',endDate:'2027-01-10',endTime:'06:00'};
  const a={...p,startTime:'18:15',endTime:'05:30'};
  day('2027-01-09').layers.push({kind:'kamag',ownerKey:'P',label:'KAMAG',time:'18:00–00:00 +1',continued:false,interval:p},{kind:'kamag',ownerKey:'P',label:'KAMAG · fakt',time:'18:15–00:00 +1',continued:false,interval:a});
  const m=buildScheduleExportPresentation(withCells(f)),d=m.pages.flatMap(p=>p.days).find(x=>x.date==='2027-01-09');
  assert.deepEqual(d.allKamagMarks?.slots.map(xs=>xs.map(x=>[x.label,x.time])),[[],[['KAMAG · fakt N','18:15–05:30 +1']]]);
  const html=renderSchedulePrintHtml(m);
  assert.equal((html.match(/<div class="kamag-slot">/g)||[]).length,1);
  assert.match(html,/18:15–05:30 \+1.*Plan: 2027-01-09 18:00/);
  assert.doesNotMatch(html,/18:00–00:00|20:00–05:30/);
 }
});
