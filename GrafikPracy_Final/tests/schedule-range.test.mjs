import test from 'node:test';
import assert from 'node:assert/strict';
const mod=()=>import('../scheduleRange.mjs');
const uid='synthetic-owner',PERSON='P';
const defaultPeople={P:{name:'Pracownik testowy',color:'#123456'}};
const scope={uid,role:'admin',personKey:PERSON};
const cfg={hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}};
const stamp='fixture-token';
function weekDoc(week,overrides={}){
 const shifts={};
 for(let i=0;i<7;i++){
  const d=new Date(week+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+i);
  const day=d.toISOString().slice(0,10);
  for(const slot of [1,2])shifts['shift_'+day+'_'+slot]={shift:slot,person:i===0&&slot===1?'P':null,warehouse:'FIXTURE'};
 }
 return {exists:true,id:week,revision:7,data:{weekId:week,config:cfg,shifts},...overrides};
}
function fixture(opts={}){
 const calls=[];const currentScope=opts.scope||scope;let current=true,token=stamp;const handle={calls,stop:()=>current=false,rotate:()=>token='different'};
 const request=async(path,options)=>{
  calls.push(path);
  assert.equal(options.expectedToken,stamp);assert.equal(options.authorize(),true);assert.equal(options.method,'GET');
  if(opts.hook){const value=await opts.hook(path,handle);if(value!==undefined)return value;}
  if(path==='/me')return{user:{...currentScope,disabled:false}};
  if(path==='/store/settings/main')return{exists:true,id:'main',revision:4,data:{customPeople:{},personColors:{P:'#123456'}}};
  if(path.startsWith('/store/schedules/'))return weekDoc(path.split('/').at(-1));
  throw new Error('unexpected path '+path);
 };
 return {...handle,read:({plan,layers={kamag:false,availability:false}})=>mod().then(m=>m.readScheduleRange({plan,scope:currentScope,layers,defaultPeople,readToken:async()=>token,isCurrent:()=>current,request}))};
}
test('range week, 2 weeks and calendar month incl year/leap/partial Monday boundaries',async()=>{
 const {planScheduleRange}=await mod();
 const two=planScheduleRange('two','2026-12-30');assert.equal(two.start,'2026-12-28');assert.equal(two.end,'2027-01-11');assert.equal(two.weeks.length,2);
 const month=planScheduleRange('month','2028-02-20');assert.equal(month.start,'2028-02-01');assert.equal(month.end,'2028-03-01');assert.equal(month.dayCount,29);assert.equal(month.weeks[0].dates[0],'2028-02-01');assert.equal(month.weeks.at(-1).dates.at(-1),'2028-02-29');
 assert.equal(planScheduleRange('month','2027-05-01').weeks.length,6);
 assert.equal(planScheduleRange('week','2027-01-01').start,'2026-12-28');
 assert.throws(()=>planScheduleRange('month','2027-02-30'));
});
test('confirmed scoped range gets explicit rows, revisions and neutral unknown for missing week',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 const h=fixture();let result=await h.read({plan});assert.equal(result.ready,true);assert.equal(result.weeks.length,2);assert.equal(result.weeks[0].days[0].shifts[0].name,'Pracownik testowy');assert.equal(result.weeks[0].days[0].shifts[1].person,null);assert.equal(result.weeks[0].revision,7);assert.doesNotMatch(JSON.stringify(result),/fixture-token/);
 const missing=fixture({hook:path=>path.endsWith('2027-01-11')?{exists:false}:undefined});result=await missing.read({plan});assert.equal(result.ready,false);assert.equal(result.weeks[1].status,'unavailable');assert.deepEqual(result.weeks[1].days,[]);
});
test('malformed or foreign week identity and missing explicit slot cannot authorize export',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 for(const bad of [weekDoc('2027-01-11',{id:'2027-01-04'}),weekDoc('2027-01-11',{data:{...weekDoc('2027-01-11').data,weekId:'2027-01-04'}}),weekDoc('2027-01-11',{data:{...weekDoc('2027-01-11').data,shifts:{}}})]){
  const h=fixture({hook:path=>path.endsWith('2027-01-11')?bad:undefined});const result=await h.read({plan});assert.equal(result.ready,false);assert.deepEqual(result.weeks[1].days,[]);
 }
});
test('current session, role, token and settings proof fail closed',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 const rotated=fixture({hook:(path,h)=>{if(path.endsWith('2027-01-04'))h.rotate();}});await assert.rejects(rotated.read({plan}),/RANGE_STALE/);
 const unmounted=fixture({hook:(path,h)=>{if(path.endsWith('2027-01-04'))h.stop();}});await assert.rejects(unmounted.read({plan}),/RANGE_STALE/);
 for(const hook of [path=>path==='/me'?{user:{...scope,role:'employee'}}:undefined,path=>path==='/store/settings/main'?{exists:false}:undefined]){
  await assert.rejects(fixture({hook}).read({plan}));
 }
});

test('enabled layer must be explicitly confirmed, no private reason or rate projection',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 const h=fixture({hook:path=>path.startsWith('/kamag/unavailability?weekId=')?{unavailable:path.endsWith('2027-01-04')?[{personKey:'P',startsAt:'2027-01-04T06:00:00Z',endsAt:'2027-01-04T07:00:00Z',reason:'PRIVATE',shiftGrosz:98765}]:[]}:undefined});
 const result=await h.read({plan,layers:{kamag:false,availability:true}});assert.equal(result.ready,true);
 assert.match(JSON.stringify(result),/N · Pracownik testowy/);assert.doesNotMatch(JSON.stringify(result),/PRIVATE|98765/);
 const broken=fixture({hook:path=>path.startsWith('/kamag/unavailability?')?{unavailable:null}:undefined});const unavailable=await broken.read({plan,layers:{kamag:false,availability:true}});assert.equal(unavailable.ready,false);
});

test('admin KAMAG binding is owner-scoped separate from /me key; missing actual binding rejects rows',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 const row={id:'12345678-1234-4234-8234-123456789abc',startsAt:'2027-01-04T05:00:00Z',endsAt:'2027-01-04T17:00:00Z',revision:1,shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,corrections:[]};
 for(const personKey of [null,'M','P']){
  const linked=fixture({scope:{...scope,personKey},hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:[row],mainShifts:[]}:undefined});
  const result=await linked.read({plan,layers:{kamag:true,availability:false}});assert.equal(result.ready,true);assert.match(JSON.stringify(result),/"kind":"kamag","ownerKey":"P"/);assert.doesNotMatch(JSON.stringify(result),/38000|overtimeHourGrosz/);
 }
 const noBinding=fixture({scope:{...scope,personKey:null},hook:path=>path==='/kamag'?{personKey:null,rates:null,shifts:[],mainShifts:[]}:undefined});
 assert.equal((await noBinding.read({plan,layers:{kamag:true,availability:false}})).ready,true);
 const wrong=fixture({scope:{...scope,personKey:null},hook:path=>path==='/kamag'?{personKey:null,rates:null,shifts:[row],mainShifts:[]}:undefined});
 const blocked=await wrong.read({plan,layers:{kamag:true,availability:false}});assert.equal(blocked.ready,false);assert.ok(blocked.weeks.every(w=>!w.layerReady));
 assert.doesNotMatch(JSON.stringify(blocked),/38000|"kind":"kamag"/);
});

test('generic store canonical BIGINT settings and week revisions produce the identical numeric range proof',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 const expected=await fixture().read({plan});let settingsReads=0;
 const actual=await fixture({hook:path=>{
  if(path==='/store/settings/main')return{exists:true,id:'main',revision:++settingsReads===1?'4':4,data:{customPeople:{},personColors:{P:'#123456'}}};
  if(path.startsWith('/store/schedules/'))return weekDoc(path.split('/').at(-1),{revision:'7'});
 }}).read({plan});
 assert.deepEqual(actual,expected);assert.equal(actual.ready,true);assert.equal(actual.settingsRevision,4);
 assert.ok(actual.weeks.every(week=>week.revision===7));
 const changed=fixture({hook:path=>path==='/store/settings/main'?{exists:true,id:'main',revision:++settingsReads===3?'4':'5',data:{customPeople:{},personColors:{P:'#123456'}}}:undefined});
 await assert.rejects(changed.read({plan}),/RANGE_SETTINGS_CHANGED/);
});
test('malformed or unsafe store revisions stay unavailable; canonical maximum safe integer stays exact',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 for(const revision of ['0','07','7.0','+7',' 7','7e0','9007199254740992',0,-1,true,null,[],{},7.5]){
  await assert.rejects(fixture({hook:path=>path==='/store/settings/main'?{exists:true,id:'main',revision,data:{}}:undefined}).read({plan}),/RANGE_SETTINGS/);
  const badWeek=await fixture({hook:path=>path.endsWith('2027-01-11')?weekDoc('2027-01-11',{revision}):undefined}).read({plan});
  assert.equal(badWeek.ready,false);assert.equal(badWeek.weeks[1].status,'unavailable');assert.deepEqual(badWeek.weeks[1].days,[]);
 }
 const max='9007199254740991';
 const good=await fixture({hook:path=>path==='/store/settings/main'?{exists:true,id:'main',revision:max,data:{}}:path.startsWith('/store/schedules/')?weekDoc(path.split('/').at(-1),{revision:max}):undefined}).read({plan});
 assert.equal(good.ready,true);assert.equal(good.settingsRevision,Number.MAX_SAFE_INTEGER);
 assert.ok(good.weeks.every(week=>week.revision===Number.MAX_SAFE_INTEGER));
});

test('verified overnight KAMAG retains original Warsaw endpoints on both dated segments',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 const row={id:'12345678-1234-4234-8234-123456789abc',startsAt:'2027-01-04T17:00:00Z',endsAt:'2027-01-05T05:00:00Z',revision:1,shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,corrections:[]};
 const result=await fixture({hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:[row],mainShifts:[]}:undefined}).read({plan,layers:{kamag:true,availability:false}});
 assert.equal(result.ready,true);const [first,next]=result.weeks[0].days;
 const interval={startDate:'2027-01-04',startTime:'18:00',endDate:'2027-01-05',endTime:'06:00'};
 assert.deepEqual(first.layers[0].interval,interval);assert.deepEqual(next.layers[0].interval,interval);assert.equal(next.layers[0].continued,true);
 assert.doesNotMatch(JSON.stringify(result),/12345678|38000|overtimeHourGrosz/);
});

test('verified selected KAMAG fact replaces plan as one full II tile, unfiltered retains legacy strips',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('two','2027-01-04');
 const row={id:'12345678-1234-4234-8234-123456789abc',startsAt:'2027-01-09T17:00:00Z',endsAt:'2027-01-10T05:00:00Z',revision:1,shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0,actualStartsAt:'2027-01-09T17:15:00Z',actualEndsAt:'2027-01-10T04:30:00Z',cancelledAt:null,corrections:[]};
 const config={hours:12,times:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}};
 const result=await fixture({hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:[row],mainShifts:[]}:path.startsWith('/store/schedules/')?
  weekDoc(path.split('/').at(-1),{data:{...weekDoc(path.split('/').at(-1)).data,config}}):undefined}).read({plan,layers:{kamag:true,availability:false}});
 assert.equal(result.ready,true);
 const sat=result.weeks[0].days[5],sun=result.weeks[0].days[6];
 assert.deepEqual(sat.kamagCells.slots[0],[]);
 assert.deepEqual(sat.kamagCells.slots[1].map(x=>[x.label,x.time]),[['KAMAG · fakt','18:15–05:30 +1']]);assert.equal(sat.layers.length,2);
 assert.deepEqual(sat.kamagCells.outside,[]);assert.deepEqual(sun.kamagCells.slots,[[],[]]);assert.deepEqual(sun.kamagCells.outside,[]);
 assert.doesNotMatch(JSON.stringify(sat.kamagCells),/12345678|38000|overtimeHourGrosz/);
});

test('filtered range omits prior-month source start, unfiltered still carries true interval',async()=>{
 const {planScheduleRange}=await mod();const plan=planScheduleRange('month','2027-05-01');
 const row={id:'12345678-1234-4234-8234-123456789abc',startsAt:'2027-04-30T16:00:00Z',endsAt:'2027-05-01T04:00:00Z',revision:1,shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,corrections:[]};
 const config={hours:12,times:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}};
 const result=await fixture({hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:[row],mainShifts:[]}:path.startsWith('/store/schedules/')?
  weekDoc(path.split('/').at(-1),{data:{...weekDoc(path.split('/').at(-1)).data,config}}):undefined}).read({plan,layers:{kamag:true,availability:false}});
 assert.equal(result.ready,true);const first=result.weeks[0].days[0];assert.equal(first.date,'2027-05-01');
 assert.deepEqual(first.kamagCells.slots,[[],[]]);assert.deepEqual(first.kamagCells.outside,[]);assert.equal(first.layers[0].continued,true);assert.equal(first.layers[0].time,'00:00–06:00');
 assert.ok(result.weeks[0].days[1].kamagCells.outside.length===0);
});

test('overlapping main slot geometry preserves weekly unfiltered intersections and selected N source tile independently valid',async()=>{
 const {planScheduleRange}=await mod();const {buildScheduleExportPresentation}=await import('../scheduleExportPresentation.mjs');const plan=planScheduleRange('two','2027-01-04');
 const row={id:'12345678-1234-4234-8234-123456789abc',startsAt:'2027-01-09T17:00:00Z',endsAt:'2027-01-10T05:00:00Z',revision:1,shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,corrections:[]};
 const config={hours:12,times:{s1:'08:00',e1:'22:00',s2:'20:00',e2:'08:00'}};
 const result=await fixture({hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:[row],mainShifts:[]}:path.startsWith('/store/schedules/')?
  weekDoc(path.split('/').at(-1),{data:{...weekDoc(path.split('/').at(-1)).data,config}}):undefined}).read({plan,layers:{kamag:true,availability:false}});
 assert.equal(result.ready,true);assert.equal(result.weeks[0].layerReady,true);
 const sat=result.weeks[0].days[5];assert.deepEqual(sat.kamagCells.slots[0],[]);assert.equal(sat.kamagCells.slots[1][0].time,'18:00–06:00 +1');assert.equal(sat.layers[0].label,'KAMAG');
 const all=buildScheduleExportPresentation(result);assert.deepEqual(all.pages[0].days[5].allKamagMarks?.slots,[[{label:'KAMAG',time:'18:00–22:00'}],[{label:'KAMAG',time:'20:00–06:00 +1'}]]);assert.ok(!all.pages[0].days[5].layers.some(l=>l.kind==='kamag'));
 assert.equal(buildScheduleExportPresentation(result,{person:'P',personLabel:'Fixture'}).pages[0].days[5].kamagCells.slots[1].length,1);
});

test('native Dec1 daytime fact remains full one I tile despite hidden prior main shift; all scopes ready',async()=>{
 const {planScheduleRange}=await mod();const {buildScheduleExportPresentation}=await import('../scheduleExportPresentation.mjs');const plan=planScheduleRange('month','2026-12-28');
 const row={id:'12345678-1234-4234-8234-123456789abc',startsAt:'2026-12-01T05:00:00Z',endsAt:'2026-12-01T17:00:00Z',revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,actualStartsAt:'2026-12-01T05:15:00Z',actualEndsAt:'2026-12-01T16:30:00Z',cancelledAt:null,corrections:[]};
 const config={hours:12,times:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}};
 const result=await fixture({hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:[row],mainShifts:[]}:path.startsWith('/store/schedules/')?
  weekDoc(path.split('/').at(-1),{data:{...weekDoc(path.split('/').at(-1)).data,config}}):undefined}).read({plan,layers:{kamag:true,availability:false}});
 assert.equal(result.ready,true);assert.equal(result.weeks[0].days[0].date,'2026-12-01');
 const first=result.weeks[0].days[0];assert.deepEqual(first.kamagCells.slots[0].map(x=>[x.label,x.time]),[['KAMAG · fakt','06:15–17:30']]);
 assert.deepEqual(first.kamagCells.outside,[]);assert.deepEqual(first.kamagCells.slots[1],[]);
 assert.equal(buildScheduleExportPresentation(result).dayCount,31);assert.equal(buildScheduleExportPresentation(result,{person:'P',personLabel:'Fixture'}).dayCount,31);
 const other=buildScheduleExportPresentation(result,{person:'R',personLabel:'Other'});assert.equal(other.dayCount,31);assert.doesNotMatch(JSON.stringify(other),/KAMAG D|06:00–08:00/);
});

test('selected KAMAG N is one full start-day II tile irrespective of main geometry; fact replaces plan on actual start day',async()=>{
 const {planScheduleRange}=await mod();const {buildScheduleExportPresentation}=await import('../scheduleExportPresentation.mjs');const plan=planScheduleRange('two','2027-01-04');
 const row={id:'12345678-1234-4234-8234-123456789abc',startsAt:'2027-01-08T17:00:00Z',endsAt:'2027-01-09T05:00:00Z',revision:1,shiftGrosz:0,overtimeHourGrosz:0,overtimeMinutes:0,actualStartsAt:null,actualEndsAt:null,cancelledAt:null,corrections:[]};
 const config={hours:12,times:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}};
 const read=()=>fixture({hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:[row],mainShifts:[]}:path.startsWith('/store/schedules/')?
  weekDoc(path.split('/').at(-1),{data:{...weekDoc(path.split('/').at(-1)).data,config}}):undefined}).read({plan,layers:{kamag:true,availability:false}});
 let result=await read(),m=buildScheduleExportPresentation(result,{person:'P',personLabel:'Fixture'}),fri=m.pages[0].days[4],sat=m.pages[0].days[5];
 assert.deepEqual(fri.kamagCells.slots[0],[]);assert.deepEqual(fri.kamagCells.slots[1].map(x=>[x.label,x.time]),[['KAMAG N','18:00–06:00 +1']]);
 assert.deepEqual(sat.kamagCells.slots,[[],[]]);assert.deepEqual(sat.kamagCells.outside,[]);
 row.actualStartsAt='2027-01-08T23:15:00Z';row.actualEndsAt='2027-01-09T06:30:00Z';
 result=await read();m=buildScheduleExportPresentation(result,{person:'P',personLabel:'Fixture'});fri=m.pages[0].days[4];sat=m.pages[0].days[5];
 assert.deepEqual(fri.kamagCells.slots,[[],[]]);assert.deepEqual(sat.kamagCells.slots[1].map(x=>[x.label,x.time]),[['KAMAG · fakt N','00:15–07:30']]);
 assert.deepEqual(sat.kamagCells.slots[0],[]);assert.deepEqual(sat.kamagCells.outside,[]);
});

test('all-person long range projects weekly slot chips rather than civil midnight strips; Sunday carry deduplicated and selected stays effective',async()=>{
 const {planScheduleRange}=await mod();
 const config={hours:12,times:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}};
 const row=(id,day,next,fact=false)=>({id,startsAt:day+'T17:00:00Z',endsAt:next+'T05:00:00Z',revision:1,shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0,
  actualStartsAt:fact?day+'T17:15:00Z':null,actualEndsAt:fact?next+'T04:30:00Z':null,cancelledAt:null,corrections:[]});
 const rows=[row('12345678-1234-4234-8234-123456789ab1','2027-01-08','2027-01-09',true),row('12345678-1234-4234-8234-123456789ab2','2027-01-10','2027-01-11')];
 for(const mode of ['two','month']){
  const result=await fixture({hook:path=>path==='/kamag'?{personKey:'P',rates:null,shifts:rows,mainShifts:[]}:path.startsWith('/store/schedules/')?
   weekDoc(path.split('/').at(-1),{data:{...weekDoc(path.split('/').at(-1)).data,config}}):undefined}).read({plan:planScheduleRange(mode,'2027-01-04'),layers:{kamag:true,availability:false}});
  const day=d=>result.weeks.flatMap(w=>w.days).find(x=>x.date===d);
  assert.equal(result.ready,true);
  assert.deepEqual(day('2027-01-08').allKamagMarks?.slots,[[{label:'KAMAG',time:'18:00–20:00'},{label:'KAMAG · fakt',time:'18:15–20:00'}],[{label:'KAMAG',time:'20:00–06:00 +1'},{label:'KAMAG · fakt',time:'20:00–05:30 +1'}]]);
  assert.deepEqual(day('2027-01-09').allKamagMarks,{slots:[[],[]],outside:[]});
  assert.deepEqual(day('2027-01-11').allKamagMarks,{slots:[[],[]],outside:[]});
  assert.equal(day('2027-01-08').kamagCells.slots[1][0].time,'18:15–05:30 +1');
  assert.doesNotMatch(JSON.stringify(day('2027-01-08').allKamagMarks),/ownerKey|12345678|38000|overtimeHourGrosz/);
 }
});
test('all-person boundary retains only genuine unseen carry and real gap; no invented shift slot',async()=>{
 const {projectAllKamagRangeMarks}=await mod();
 const {localIso}=await import('../kamagViewModel.mjs');
 const start=(d,t)=>Date.parse(localIso(d,t));
 const row={ownerKey:'P',person:'KAMAG',start:start('2027-01-10','18:00'),end:start('2027-01-11','06:00')};
 const times={s1:'08:00',e1:'20:00',s2:'20:00',e2:'02:00'};
 const days=Array.from({length:7},()=>({shifts:[{},{}]}));
 const seen=new Map();
 const previous=projectAllKamagRangeMarks('2027-01-04',days,times,[row],['2027-01-10'],seen);
 assert.deepEqual(previous['2027-01-10'].slots,[[{label:'KAMAG',time:'18:00–20:00'}],[{label:'KAMAG',time:'20:00–02:00 +1'}]]);
 const monday=projectAllKamagRangeMarks('2027-01-11',days,times,[row],['2027-01-11'],seen)['2027-01-11'];
 assert.deepEqual(monday,{slots:[[],[]],outside:[{label:'KAMAG',time:'02:00–06:00',reason:'carry',continuation:'10.01/11.01'}]});
 const unseen=projectAllKamagRangeMarks('2027-01-11',days,times,[row],['2027-01-11'])['2027-01-11'];
 assert.deepEqual(unseen.outside,[{label:'KAMAG',time:'00:00–06:00',reason:'carry',continuation:'10.01/11.01'}]);
 const hiddenDay={ownerKey:'P',person:'KAMAG',start:start('2027-01-05','06:00'),end:start('2027-01-05','18:00')};
 const normal={s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'};
 const hidden=projectAllKamagRangeMarks('2027-01-04',days,normal,[hiddenDay],['2027-01-05'])['2027-01-05'];
 assert.deepEqual(hidden,{slots:[[{label:'KAMAG',time:'08:00–18:00'}],[]],outside:[{label:'KAMAG',time:'06:00–08:00',reason:'hidden'}]});
 const gap={ownerKey:'P',person:'KAMAG',start:start('2027-01-05','06:00'),end:start('2027-01-05','18:00')};
 const gaps=projectAllKamagRangeMarks('2027-01-04',days,times,[gap],['2027-01-05'])['2027-01-05'];
 assert.deepEqual(gaps.outside,[{label:'KAMAG',time:'06:00–08:00',reason:'gap'}]);
});
