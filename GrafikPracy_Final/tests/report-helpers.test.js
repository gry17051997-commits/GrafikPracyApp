import test from 'node:test';
import assert from 'node:assert/strict';
import {compactWarehouse,parseReportDurationMinutes,formatReportDuration,parseHM,getLastReportForStatus} from '../reportHelpers.js';

test('compactWarehouse preserves the existing whitespace removal and uppercase behavior',()=>{
  assert.equal(compactWarehouse('  glp   b '),'GLPB');
  assert.equal(compactWarehouse('PNT A'),'PNTA');
  assert.equal(compactWarehouse(null),'');
});

test('parseReportDurationMinutes handles hours, decimal hours and minutes',()=>{
  assert.equal(parseReportDurationMinutes('2 h 15 min'),135);
  assert.equal(parseReportDurationMinutes('1,5 h'),90);
  assert.equal(parseReportDurationMinutes('45 min'),45);
  assert.equal(parseReportDurationMinutes('0 h'),0);
  assert.equal(parseReportDurationMinutes(''),0);
});

test('formatReportDuration keeps Polish report duration formatting',()=>{
  assert.equal(formatReportDuration(135),'2 h 15 min');
  assert.equal(formatReportDuration(120),'2 h');
  assert.equal(formatReportDuration(45),'45 min');
  assert.equal(formatReportDuration(-5),'0 min');
  assert.equal(formatReportDuration('invalid'),'0 min');
});

test('parseHM converts valid 24-hour clock values and rejects malformed input',()=>{
  assert.equal(parseHM('00:00'),0);
  assert.equal(parseHM('9:05'),545);
  assert.equal(parseHM('23:59'),1439);
  assert.equal(parseHM('24:00'),1440);
  assert.equal(parseHM('9:5'),0);
  assert.equal(parseHM('abc'),0);
  assert.equal(parseHM(null),0);
});

test('getLastReportForStatus filters by person and selects the newest matching report', () => {
  const history = [
    {id:'old',status:'W drodze',person:'P',createdAt:'2026-12-15T08:00:00.000Z'},
    {id:'other',status:'W drodze',person:'M',createdAt:'2026-12-16T10:00:00.000Z'},
    {id:'shared',status:'W drodze',createdAt:'2026-12-16T09:00:00.000Z'},
    {id:'new',status:'W drodze',person:'P',createdAt:'2026-12-16T11:00:00.000Z'},
    {id:'wrong-status',status:'Załadunek',person:'P',createdAt:'2026-12-16T12:00:00.000Z'}
  ];
  assert.equal(getLastReportForStatus(history,'W drodze','P')?.id,'new');
  assert.equal(getLastReportForStatus(history,'W drodze','M')?.id,'other');
  assert.equal(getLastReportForStatus(history,'Nieznany','P'),null);
  assert.equal(getLastReportForStatus(null,'W drodze','P'),null);
});

test('getLastReportForStatus does not mutate the stored history order', () => {
  const history = [
    {id:'older',status:'W drodze',person:'P',createdAt:'2026-12-15T08:00:00.000Z'},
    {id:'newer',status:'W drodze',person:'P',createdAt:'2026-12-16T08:00:00.000Z'}
  ];
  const originalOrder = history.map(report => report.id);
  assert.equal(getLastReportForStatus(history,'W drodze','P')?.id,'newer');
  assert.deepEqual(history.map(report => report.id),originalOrder);
});

test('getLastReportForStatus uses a shared report when no person-specific report exists', () => {
  const history = [
    {id:'shared',status:'Załadunek',createdAt:'2026-12-16T09:00:00.000Z'},
    {id:'other-person',status:'Załadunek',person:'M',createdAt:'2026-12-16T10:00:00.000Z'}
  ];
  assert.equal(getLastReportForStatus(history,'Załadunek','P')?.id,'shared');
});

import {readFileSync} from 'node:fs';
import {timestampMillis} from '../scheduleDates.js';

const reportsClientSource=()=>readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
const reportsRuntimeSource=()=>readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
const flushReports=()=>new Promise(resolve=>setImmediate(resolve));
function reportPollingHarness({holdToken=false,abortController=undefined}={}){
 const ticks=new Map(),fetches=[],tokenReads=[];
 let timerId=0;
 const source=reportsClientSource().replace(/^import AsyncStorage from [^;]+;\s*/,'').replace(/^export /gm,'');
 const storage={getItem:()=>holdToken?new Promise(resolve=>tokenReads.push(resolve)):Promise.resolve('fixture-token')};
 const transport=(url,options)=>new Promise((resolve,reject)=>fetches.push({url,options,resolve,reject,body:null}));
 const api=Function('AsyncStorage','fetch','process','setInterval','clearInterval','AbortController',source+'\nreturn {onSnapshot,getDocs,collection,doc,query,where,orderBy,limit};')(
  storage,transport,{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},
  (fn,ms)=>{const id=++timerId;ticks.set(id,{fn,ms});return id;},id=>ticks.delete(id),abortController
 );
 const headers=async(index,{ok=true,status=200}={})=>{
  const request=fetches[index];assert.ok(request,'physical request '+index);
  request.resolve({ok,status,json:()=>new Promise((resolve,reject)=>{request.body={resolve,reject};})});
  await flushReports();assert.ok(request.body,'body reader entered');
  return request.body;
 };
 const respond=async(index,data,options)=>{const body=await headers(index,options);body.resolve(data);await flushReports();};
 const tick=async()=>{for(const t of [...ticks.values()]){assert.equal(t.ms,4000);t.fn();}await flushReports();};
 const reportTarget=(uid='fixture-user')=>api.query(api.collection(null,'whatsappReports'),api.where('uid','==',uid),api.limit(50));
 const subscribe=(target=reportTarget(),current=()=>true)=>{
  const values=[],errors=[];
  const unsubscribe=api.onSnapshot(target,{reportReadSingleFlight:true,reportScopeCurrent:current},snapshot=>values.push(snapshot.docs.map(d=>({id:d.id,...d.data()}))),err=>errors.push(err));
  return {values,errors,unsubscribe};
 };
 return {api,ticks,fetches,tokenReads,headers,respond,tick,reportTarget,subscribe};
}
const reportRow=(id,createdAt='2026-12-30T12:00:00.000Z')=>({id,createdAt,status:'W drodze',person:'P'});
test('reports opt-in sends immediate first read and skips ticks until both physical fetch and JSON body settle',async()=>{
 for(const abortController of [undefined,class IgnoredAbort{constructor(){this.signal={};}abort(){}}]){
  const h=reportPollingHarness({abortController}),s=h.subscribe();
  await flushReports();assert.equal(h.fetches.length,1);assert.equal(h.ticks.size,1);
  assert.match(h.fetches[0].url,/\/api\/store\/whatsappReports\?whereField=uid&whereValue=fixture-user&limit=50$/);
  for(let i=0;i<4;i++)await h.tick();assert.equal(h.fetches.length,1,'waiting on physical headers');
  const body=await h.headers(0);
  for(let i=0;i<4;i++)await h.tick();assert.equal(h.fetches.length,1,'waiting on physical JSON body');
  body.resolve({docs:[reportRow('one')]});await flushReports();
  assert.equal(s.values.length,1);assert.equal(h.fetches.length,1,'no extra read on settlement');
  await h.tick();assert.equal(h.fetches.length,2);
  await h.respond(1,{docs:[reportRow('one')]});assert.equal(s.values.length,1,'unchanged report snapshot must not re-deliver');
  await h.tick();assert.equal(h.fetches.length,3);
  await h.respond(2,{docs:[reportRow('two')]});assert.equal(s.values.at(-1)[0].id,'two');
  assert.equal(s.errors.length,0);s.unsubscribe();assert.equal(h.ticks.size,0);
 }
});
test('unsubscribe while token is pending prevents a physical reports request',async()=>{
 const h=reportPollingHarness({holdToken:true}),s=h.subscribe();assert.equal(h.tokenReads.length,1);
 await h.tick();assert.equal(h.tokenReads.length,1,'no overlapping token read');
 s.unsubscribe();h.tokenReads[0]('retired-token');await flushReports();assert.equal(h.fetches.length,0);
 assert.deepEqual(s.values,[]);assert.deepEqual(s.errors,[]);assert.equal(h.ticks.size,0);
});
test('reports scope retirement before cleanup prevents physical dispatch after pending token',async()=>{
 const h=reportPollingHarness({holdToken:true});let active=true;
 const s=h.subscribe(h.reportTarget(),()=>active);assert.equal(h.tokenReads.length,1);
 active=false;h.tokenReads[0]('retired-token');await flushReports();assert.equal(h.fetches.length,0);
 await h.tick();assert.equal(h.tokenReads.length,1);
 assert.deepEqual(s.errors,[]);assert.deepEqual(s.values,[]);s.unsubscribe();
});
for(const [label,bodyResult,status] of [['success',{docs:[reportRow('retired')]},200],['ordinary HTTP error',{error:'TEST_ERROR'},500],['JSON rejection',null,200]]){
 test('unsubscribe during physical reports JSON suppresses late '+label,async()=>{
  const h=reportPollingHarness(),s=h.subscribe();await flushReports();const body=await h.headers(0,{ok:status===200,status});
  s.unsubscribe();if(label==='JSON rejection')body.reject(Error('synthetic JSON failure'));else body.resolve(bodyResult);
  await flushReports();assert.deepEqual(s.values,[]);assert.deepEqual(s.errors,[]);assert.equal(h.ticks.size,0);
 });
}
test('retired A→B→A subscriptions never deliver success or error to new report scope',async()=>{
 const h=reportPollingHarness();const firstA={id:'a'},b={id:'b'},secondA={id:'a'};let current=firstA;
 const a=h.subscribe(h.reportTarget('a'),()=>current===firstA);await flushReports();const oldA=await h.headers(0);
 current=b;
 const other=h.subscribe(h.reportTarget('b'),()=>current===b);await flushReports();const oldB=await h.headers(1,{ok:false,status:500});
 current=secondA;
 const next=h.subscribe(h.reportTarget('a'),()=>current===secondA);await flushReports();
 oldA.resolve({docs:[reportRow('old-a')]});oldB.resolve({error:'RETIRED'});await flushReports();
 assert.deepEqual(a.values,[]);assert.deepEqual(a.errors,[]);assert.deepEqual(other.values,[]);assert.deepEqual(other.errors,[]);
 await h.respond(2,{docs:[reportRow('new-a')]});assert.equal(next.values.at(-1)[0].id,'new-a');
 a.unsubscribe();other.unsubscribe();next.unsubscribe();
});
test('genuine empty reports array is delivered; HTTP and malformed envelopes never masquerade as empty',async()=>{
 const h=reportPollingHarness(),s=h.subscribe();await flushReports();
 await h.respond(0,{docs:[reportRow('last-good')]});
 await h.tick();await h.respond(1,{error:'TEST_ERROR'},{ok:false,status:500});
 assert.equal(s.errors.length,1);assert.equal(s.values.length,1);
 for(const malformed of [{},null,{docs:null},{docs:'not-an-array'}]){
  await h.tick();await h.respond(h.fetches.length-1,malformed);
  assert.equal(s.values.length,1);
 }
 assert.equal(s.errors.length,5);assert.equal(s.values[0][0].id,'last-good');
 await h.tick();await h.respond(h.fetches.length-1,{docs:[]});
 assert.deepEqual(s.values.at(-1),[]);s.unsubscribe();
});
test('report-only opt-in rejects non-report targets without dispatching',async()=>{
 const h=reportPollingHarness();
 for(const target of [h.api.doc(null,'settings','main'),h.api.collection(null,'proposals'),h.api.doc(null,'whatsappReports','one')]){
  const s=h.subscribe(target);await flushReports();assert.equal(h.fetches.length,0);assert.equal(h.ticks.size,0);
  assert.equal(s.values.length,0);assert.equal(s.errors.length,1);s.unsubscribe();
 }
});
test('default schedule/settings/warehouse/proposals polling remains on existing cadence and decoder without report opt-in',async()=>{
 for(const spec of [['schedules','collection'],['settings','doc'],['warehouseZones','doc'],['proposals','collection']]){
  const h=reportPollingHarness();const [name,kind]=spec;
  const target=kind==='doc'?h.api.doc(null,name,'main'):name==='proposals'?h.api.query(h.api.collection(null,name),h.api.where('fromUid','==','fixture-user')):h.api.collection(null,name);
  const values=[],errors=[];
  const callback=s=>values.push(kind==='doc'?s.data():s.docs.map(d=>d.data()));
  const stop=name==='schedules'?h.api.onSnapshot(target,{includeMetadataChanges:true},callback,error=>errors.push(error)):h.api.onSnapshot(target,callback,error=>errors.push(error));await flushReports();assert.equal(h.fetches.length,1);
  await h.tick();assert.equal(h.fetches.length,2,'legacy default retains existing independent ticks');
  assert.equal(h.fetches[0].url,'https://fixture.invalid/api/store/'+name+(kind==='doc'?'/main':name==='proposals'?'?whereField=fromUid&whereValue=fixture-user':''));
  for(let i=0;i<2;i++)await h.respond(i,kind==='doc'?{exists:true,data:{x:i},revision:i}:{docs:[{id:'one',x:i}]});
  assert.equal(values.length,2);assert.equal(errors.length,0);stop();
 }
 const h=reportPollingHarness();const direct=h.api.getDocs(h.api.collection(null,'proposals'));await flushReports();
 await h.respond(0,{});assert.deepEqual((await direct).docs,[],'legacy getDocs default decoding preserved');
});
function mountedReportConsumerHarness(){
 const source=reportsRuntimeSource(),qIndex=source.indexOf("? query(collection(db,'whatsappReports')");
 assert.ok(qIndex>=0);
 const start=source.lastIndexOf('  useEffect(() => {',qIndex),end=source.indexOf('\n  },[cloudUser,cloudRole',qIndex);
 assert.ok(start>=0&&end>start,'actual reports useEffect boundary');
 const consumer=source.slice(start,source.indexOf(']);',end)+3);
 const marker='  const reportReadScopeRef=useRef(null);',scopeAt=source.indexOf(marker);
 const scopeEnd=scopeAt<0?-1:source.indexOf('  const reportReadScope=reportReadScopeRef.current;',scopeAt);
 const scope=scopeAt<0?'':source.slice(scopeAt,scopeEnd)+'  const reportReadScope=reportReadScopeRef.current;';
 const subscriptions=[],history=[],errors=[],refs=[],rangeLogoutPendingRef={current:0};
 let setter=()=>{},previousUser=null,hasRendered=false,epoch=0,authState=null;
 return {
  subscriptions,history,errors,rangeLogoutPendingRef,reportReadScopeRef:()=>refs[0],
  setCloudUser:next=>setter(next),epoch:()=>epoch,authState:()=>authState,
  render(cloudUser,cloudRole){
   if(hasRendered&&previousUser!==cloudUser)setter(cloudUser);
   previousUser=cloudUser;hasRendered=true;authState=cloudUser;
   let effect,dependencies,cursor=0;
   const args={
    CENTRAL_API_ENABLED:true,db:{},cloudUser,cloudRole,rangeLogoutPendingRef,retireGlobalReads:()=>{},
    setCloudUserState:next=>{authState=next;},
    useState:()=>[epoch,next=>{epoch=typeof next==='function'?next(epoch):next;}],
    useRef:value=>{const i=cursor++;return refs[i]??={current:value};},useEffect:(fn,deps)=>{effect=fn;dependencies=deps;},
    collection:(_db,name)=>({kind:'collection',name}),query:(base,...constraints)=>({...base,constraints}),
    where:(field,op,value)=>({type:'where',field,op,value}),orderBy:(field,direction)=>({type:'orderBy',field,direction}),limit:value=>({type:'limit',value}),
    onSnapshot:(q,options,callback,errorCallback)=>{
     if(typeof options==='function'){errorCallback=callback;callback=options;options={};}
     const sub={q,options,callback,errorCallback,stopped:false};subscriptions.push(sub);return()=>{sub.stopped=true;};
    },timestampMillis,setReportHistory:rows=>history.push(rows),setCloudError:error=>errors.push(error)
   };
   setter=Function(...Object.keys(args),scope+'\n'+consumer+'\nreturn typeof setCloudUser==="function"?setCloudUser:setCloudUserState;')(...Object.values(args));
   return {commit:()=>effect(),dependencies};
  }
 };
}
const reportSnapshot=rows=>({docs:rows.map(row=>({id:row.id,data:()=>({...row})}))});
test('actual report consumer opts in, preserves admin/employee query and sorting, accepts genuine empty',()=>{
 const h=mountedReportConsumerHarness(),a=h.render({uid:'a'},'admin'),cleanup=a.commit(),s=h.subscriptions[0];
 assert.equal(s.options.reportReadSingleFlight,true);
 assert.deepEqual(s.q,{kind:'collection',name:'whatsappReports',constraints:[{type:'orderBy',field:'createdAt',direction:'desc'},{type:'limit',value:100}]});
 const rows=[reportRow('first','2026-12-30T08:00:00Z'),reportRow('second','2026-12-30T09:00:00Z')];
 s.callback(reportSnapshot(rows));assert.deepEqual(h.history.at(-1).map(x=>x.id),['second','first']);assert.deepEqual(rows.map(x=>x.id),['first','second']);
 s.errorCallback({code:'NETWORK'});assert.match(h.errors.at(-1),/NETWORK/);assert.equal(h.history.length,1);
 s.callback(reportSnapshot([]));assert.deepEqual(h.history.at(-1),[]);cleanup();
 const employee=h.render({uid:'a'},'employee').commit();const t=h.subscriptions.at(-1);
 assert.deepEqual(t.q.constraints,[{type:'where',field:'uid',op:'==',value:'a'},{type:'limit',value:50}]);employee();
});
test('actual report effect retires stale callbacks before cleanup on A→B→A and after duplicate-effect cleanup',()=>{
 const h=mountedReportConsumerHarness(),userA={uid:'a'},userB={uid:'b'};
 const cleanupA=h.render(userA,'employee').commit(),oldA=h.subscriptions[0];
 const nextB=h.render(userB,'admin'); // render is newer; old effect cleanup not yet executed.
 oldA.callback(reportSnapshot([reportRow('retired')]));oldA.errorCallback({code:'RETIRED'});
 assert.equal(h.history.length,0);assert.equal(h.errors.length,0);
 assert.equal(oldA.options.reportScopeCurrent(),false);
 cleanupA();const cleanupB=nextB.commit(),oldB=h.subscriptions[1];
 const nextA=h.render(userA,'employee');
 oldB.callback(reportSnapshot([reportRow('retired-b')]));oldB.errorCallback({code:'RETIRED'});assert.equal(h.history.length,0);assert.equal(h.errors.length,0);
 cleanupB();const cleanupNewA=nextA.commit(),newA=h.subscriptions[2];
 oldA.callback(reportSnapshot([reportRow('retired-old-a')]));assert.equal(h.history.length,0);
 newA.callback(reportSnapshot([reportRow('fresh-a')]));assert.equal(h.history.at(-1)[0].id,'fresh-a');
 h.rangeLogoutPendingRef.current=1;newA.callback(reportSnapshot([reportRow('pending-logout')]));newA.errorCallback({code:'RETIRED'});assert.equal(h.history.length,1);assert.equal(h.errors.length,0);
 h.rangeLogoutPendingRef.current=0;cleanupNewA();const duplicate=h.render(userA,'employee').commit(),fresh=h.subscriptions[3];
 newA.callback(reportSnapshot([reportRow('cleaned-up')]));newA.errorCallback({code:'STALE'});assert.equal(h.history.length,1);assert.equal(h.errors.length,0);
 fresh.callback(reportSnapshot([reportRow('fresh-duplicate')]));assert.equal(h.history.at(-1)[0].id,'fresh-duplicate');duplicate();
});

function actualReportLogout(h,{stopFailure=false,apiFailure=false,holdApi=false}={}){
 const app=reportsRuntimeSource(),start=app.indexOf('  const cloudLogout = async () => {'),end=app.indexOf('\n  useEffect(',start);
 assert.ok(start>=0&&end>start,'actual logout source boundary');
 const calls=[];let releaseApi;
 const args={rangeLogoutPendingRef:h.rangeLogoutPendingRef,rangeAuthRef:{current:{}},reportReadScopeRef:h.reportReadScopeRef(),
  setRangeLogoutPending:v=>calls.push(['pending',v]),setScheduleRangeSelection:()=>{},
  stopVehicleLocationTracking:async()=>{calls.push(['STOP']);if(stopFailure)throw Error('STOP failed');},
  AsyncStorage:{setItem:async()=>{calls.push(['remember disk']);}},REMEMBER_LOGIN_KEY:'fixture-remember',
  setRememberLogin:()=>{},apiLogout:async()=>{calls.push(['logout']);if(apiFailure)throw Error('logout failed');if(holdApi)await new Promise(resolve=>{releaseApi=resolve;});},
  setCloudUser:v=>{h.setCloudUser(v);calls.push(['user',v]);},setCloudRole:()=>{},setCloudReady:()=>{},setScheduleConfirmation:()=>{},setSettingsConfirmation:()=>{},setScheduleExportWarning:()=>{},
  setExportModal:()=>{},setWeeks:()=>{},setWeekConfigs:()=>{},receiveLayerSnapshot:()=>{},setMainBlock:()=>{},setCloudError:error=>calls.push(['logout error',error])
 };
 const logout=Function(...Object.keys(args),app.slice(start,end)+'\nreturn cloudLogout;')(...Object.values(args));
 return {logout,calls,release:()=>releaseApi()};
}
test('successful actual logout retires report admission even before the null-user render',async()=>{
 const h=mountedReportConsumerHarness(),cleanup=h.render({uid:'a'},'employee').commit(),s=h.subscriptions[0];
 const transport=reportPollingHarness({holdToken:true}),old=transport.subscribe(transport.reportTarget('a'),s.options.reportScopeCurrent);
 assert.equal(transport.tokenReads.length,1);const l=actualReportLogout(h,{holdApi:true}),work=l.logout();await flushReports();
 assert.equal(h.rangeLogoutPendingRef.current,1);assert.equal(s.options.reportScopeCurrent(),false);
 l.release();await work;
 assert.equal(h.rangeLogoutPendingRef.current,0);assert.deepEqual(l.calls.filter(x=>['STOP','remember disk','logout','user'].includes(x[0])),[['STOP'],['remember disk'],['logout'],['user',null]]);
 // No render/cleanup yet: both consumer callback and the deferred token admission must still be retired.
 assert.equal(s.options.reportScopeCurrent(),false);s.callback(reportSnapshot([reportRow('old')]));s.errorCallback({code:'OLD'});
 assert.deepEqual(h.history,[]);assert.deepEqual(h.errors,[]);
 transport.tokenReads[0]('retired-token');await flushReports();assert.equal(transport.fetches.length,0);
 cleanup();old.unsubscribe();
});
test('failed actual logout preserves the same report scope and original retry cadence without clearing report history',async()=>{
 for(const failure of [{stopFailure:true},{apiFailure:true}]){
  const h=mountedReportConsumerHarness(),cleanup=h.render({uid:'a'},'employee').commit(),s=h.subscriptions[0];
  s.callback(reportSnapshot([reportRow('last-good')]));const l=actualReportLogout(h,failure);await l.logout();
  assert.equal(h.rangeLogoutPendingRef.current,0);assert.equal(s.options.reportScopeCurrent(),true);
  assert.equal(l.calls.some(x=>x[0]==='user'),false);assert.equal(h.history.length,1);
  assert.equal(l.calls.some(x=>x[0]==='logout error'),true);
  if(failure.stopFailure)assert.equal(l.calls.some(x=>x[0]==='logout'),false);
  s.callback(reportSnapshot([reportRow('fresh')]));assert.equal(h.history.at(-1)[0].id,'fresh');cleanup();
 }
});

test('actual cloud-user setter retires report scope synchronously only for identity transition; same identity refresh remains eligible',()=>{
 const h=mountedReportConsumerHarness(),a={uid:'a',role:'employee',personKey:'P'},b={uid:'b',role:'admin',personKey:'M'};
 const cleanup=h.render(a,'employee').commit(),s=h.subscriptions[0],initialEpoch=h.epoch();
 h.setCloudUser(a);assert.equal(s.options.reportScopeCurrent(),true);assert.equal(h.epoch(),initialEpoch);assert.equal(h.authState(),a);
 const refreshed={...a,displayName:'refreshed'};
 h.setCloudUser(refreshed);assert.equal(s.options.reportScopeCurrent(),true);assert.equal(h.epoch(),initialEpoch);assert.equal(h.authState(),refreshed);
 const next=h.render(refreshed,'employee');assert.equal(s.options.reportScopeCurrent(),false);cleanup();const cleanupNext=next.commit(),fresh=h.subscriptions[1];
 h.setCloudUser(b);assert.equal(fresh.options.reportScopeCurrent(),false);assert.equal(h.authState(),b);assert.equal(h.epoch(),initialEpoch+1);
 fresh.callback(reportSnapshot([reportRow('retired')])) ;assert.equal(h.history.length,0);cleanupNext();
});
test('batched A→B→A without intermediate render still retires old scope and forces a new report subscription epoch',()=>{
 const h=mountedReportConsumerHarness(),a={uid:'a',role:'employee',personKey:'P'},b={uid:'b',role:'employee',personKey:'M'};
 const first=h.render(a,'employee'),cleanup=first.commit(),old=h.subscriptions[0],initialEpoch=h.epoch();
 h.setCloudUser(b);h.setCloudUser(a);assert.equal(h.authState(),a);assert.equal(h.epoch(),initialEpoch+2);
 assert.equal(old.options.reportScopeCurrent(),false);old.callback(reportSnapshot([reportRow('retired')]));assert.equal(h.history.length,0);
 const freshRender=h.render(a,'employee');assert.notDeepEqual(freshRender.dependencies,first.dependencies);
 cleanup();const dispose=freshRender.commit(),fresh=h.subscriptions[1];
 assert.equal(fresh.options.reportScopeCurrent(),true);fresh.callback(reportSnapshot([reportRow('fresh')]));
 assert.equal(h.history.at(-1)[0].id,'fresh');dispose();
});


const globalTargets=h=>[
 h.api.collection(null,'schedules'),h.api.doc(null,'settings','main'),h.api.doc(null,'warehouseZones','main'),
 h.api.query(h.api.collection(null,'proposals'),h.api.where('fromUid','==','fixture-user'))];
const globalSubscribe=(h,target,current=()=>true,generation=()=>0)=>{
 const values=[],errors=[];
 const unsubscribe=h.api.onSnapshot(target,{globalReadSingleFlight:true,globalScopeCurrent:current,globalScopeGeneration:generation,includeMetadataChanges:true},
  snapshot=>values.push(snapshot),error=>errors.push(error));
 return {values,errors,unsubscribe};
};
const globalData=(target,rev=1)=>target.kind==='doc'?{exists:true,id:'main',data:{fixture:rev},revision:rev,updatedAt:'2027-01-02T00:00:00Z'}:{docs:[{id:'one',fixture:rev,_revision:rev}]};
test('four global opt-in reads retain 4s cadence and exact legacy decoder but never overlap slow headers or JSON',async()=>{
 const h=reportPollingHarness(),targets=globalTargets(h),s=targets.map(t=>globalSubscribe(h,t));await flushReports();assert.equal(h.fetches.length,4);
 assert.deepEqual(h.fetches.map(r=>r.url),['https://fixture.invalid/api/store/schedules','https://fixture.invalid/api/store/settings/main','https://fixture.invalid/api/store/warehouseZones/main','https://fixture.invalid/api/store/proposals?whereField=fromUid&whereValue=fixture-user']);
 for(let i=0;i<2;i++)await h.tick();assert.equal(h.fetches.length,4,'no overlapping physical headers');
 const bodies=await Promise.all(targets.map((_,i)=>h.headers(i)));
 for(let i=0;i<2;i++)await h.tick();assert.equal(h.fetches.length,4,'no overlapping JSON');
 bodies.forEach((b,i)=>b.resolve(globalData(targets[i])));await flushReports();
 assert.equal(h.fetches.length,4,'no catch-up read on settlement');
 assert.equal(s.every(x=>x.values.length===1),true);
 assert.equal(s[0].values[0].docs[0].revision,1);assert.deepEqual(s[0].values[0].docs[0].data(),{fixture:1});
 assert.deepEqual(s[0].values[0].docs[0].metadata,{hasPendingWrites:false});assert.equal(s[1].values[0].revision,1);
 assert.equal(s[1].values[0].updatedAt,'2027-01-02T00:00:00Z');assert.deepEqual(s[1].values[0].metadata,{hasPendingWrites:false});
 await h.tick();assert.equal(h.fetches.length,8,'next normal tick');
 for(let i=0;i<4;i++)await h.respond(4+i,globalData(targets[i]));assert.equal(s.every(x=>x.values.length===1),true,'identical dedupe');
 await h.tick();assert.equal(h.fetches.length,12,'fast normal cadence');
 for(let i=0;i<4;i++)await h.respond(8+i,globalData(targets[i],2));
 assert.equal(s.every(x=>x.values.length===2&&x.errors.length===0),true);s.forEach(x=>x.unsubscribe());assert.equal(h.ticks.size,0);
});
test('global opt-in retires pending token before dispatch and suppresses late success/error on unsubscribe or scope change',async()=>{
 for(const retirement of ['stop','scope','generation']){
  const h=reportPollingHarness({holdToken:true});let active=true,generation=0;const targets=globalTargets(h);
  const a=targets.map(t=>globalSubscribe(h,t,()=>active,()=>generation));assert.equal(h.tokenReads.length,4);
  await h.tick();assert.equal(h.tokenReads.length,4);
  if(retirement==='stop')a.forEach(s=>s.unsubscribe());if(retirement==='scope')active=false;if(retirement==='generation')generation++;
  h.tokenReads.forEach(r=>r('fixture-only'));await flushReports();assert.equal(h.fetches.length,0);
  assert.equal(a.every(s=>s.values.length===0&&s.errors.length===0),true);a.forEach(s=>s.unsubscribe());
 }
 const h=reportPollingHarness();const firstA={},b={},secondA={};let current=firstA,generation=0;
 const a=globalSubscribe(h,globalTargets(h)[0],()=>current===firstA,()=>generation);await flushReports();const oldA=await h.headers(0);
 current=b;const other=globalSubscribe(h,globalTargets(h)[0],()=>current===b,()=>generation);await flushReports();const oldB=await h.headers(1,{ok:false,status:500});
 current=secondA;const next=globalSubscribe(h,globalTargets(h)[0],()=>current===secondA,()=>generation);await flushReports();
 oldA.resolve({docs:[]});oldB.resolve({error:'RETIRED'});await flushReports();assert.deepEqual(a.values,[]);assert.deepEqual(other.errors,[]);
 const old=await h.headers(2);generation++;old.resolve({docs:[]});await flushReports();assert.deepEqual(next.values,[]);assert.deepEqual(next.errors,[]);
 await h.tick();assert.equal(h.fetches.length,4);await h.respond(3,{docs:[{id:'fresh',x:1}]});assert.equal(next.values[0].docs[0].id,'fresh');
 a.unsubscribe();other.unsubscribe();next.unsubscribe();
});
test('global opt-in validates exact four targets only, preserves ordinary errors and missing default decoding',async()=>{
 const h=reportPollingHarness();
 for(const target of [h.api.collection(null,'whatsappReports'),h.api.doc(null,'settings','other'),h.api.collection(null,'warehouseZones')]){
  const s=globalSubscribe(h,target);await flushReports();assert.equal(h.fetches.length,0);assert.equal(h.ticks.size,0);assert.equal(s.errors.length,1);s.unsubscribe();
 }
 const settings=globalSubscribe(h,globalTargets(h)[1]);await flushReports();
 await h.respond(0,{error:'TEST_ERROR'},{ok:false,status:500});assert.equal(settings.errors[0].status,500);
 await h.tick();await h.respond(1,{exists:false});assert.equal(settings.values[0].exists(),false);assert.equal(settings.values[0].id,'main');
 await h.tick();await h.respond(2,{exists:false});assert.equal(settings.values.length,1);
 settings.unsubscribe();
 const proposals=globalSubscribe(h,globalTargets(h)[3]);await flushReports();await h.respond(3,{});assert.deepEqual(proposals.values[0].docs,[]);proposals.unsubscribe();
});

function mountedGlobalScopeHarness(){
 const source=reportsRuntimeSource(),begin=source.indexOf('  const globalReadScopeRef=useRef(null);'),end=source.indexOf('  // A fresh object retires callbacks',begin);
 assert.ok(begin>=0&&end>begin,'dedicated global polling scope');
 const scope=source.slice(begin,end);
 const setStart=source.indexOf('  const setCloudUser=next=>'),setEnd=source.indexOf('  if(!reportReadScopeRef.current',setStart);
 assert.ok(setStart>=0&&setEnd>setStart);
 const setters=source.slice(setStart,setEnd);
 let ref=null,epoch=0;const rangeLogoutPendingRef={current:0},reportIdentityRef={current:null},reportReadScopeRef={current:null},cloudRoleRef={current:'employee'},guestModeRef={current:false};
 const identity=user=>user?.uid??null;
 return {rangeLogoutPendingRef,epoch:()=>epoch,render(cloudUser,cloudRole='employee',guestMode=false){
  const args={cloudUser,cloudRole,guestMode,rangeLogoutPendingRef,reportIdentityRef,reportReadScopeRef,cloudRoleRef,guestModeRef,
   reportIdentityFor:identity,setReportReadEpoch:()=>{},setCloudUserState:()=>{},setCloudRoleState:()=>{},setGuestModeState:()=>{},
   useRef:v=>ref??={current:v},useState:()=>[epoch,f=>{epoch=f(epoch)}]};
  reportIdentityRef.current=identity(cloudUser);cloudRoleRef.current=cloudRole;guestModeRef.current=guestMode;
  return Function(...Object.keys(args),scope+setters+';return {globalReadCurrent,globalReadGeneration,setCloudUser,setCloudRole,setGuestMode};')(...Object.values(args));
 }};
}
test('actual global polling scope retires A→B→A, same UID object, role/guest toggles before React cleanup and logout pending',()=>{
 const h=mountedGlobalScopeHarness(),a={uid:'a'},b={uid:'b'};let first=h.render(a);assert.equal(first.globalReadCurrent(),true);
 first.setCloudUser(b);first.setCloudUser(a);assert.equal(first.globalReadCurrent(),false);
 let fresh=h.render(a);assert.equal(fresh.globalReadCurrent(),true);assert.equal(first.globalReadCurrent(),false);assert.ok(h.epoch()>=2);
 fresh.setCloudUser({...a});assert.equal(fresh.globalReadCurrent(),false);
 fresh=h.render(a);fresh.setCloudRole('admin');fresh.setCloudRole('employee');assert.equal(fresh.globalReadCurrent(),false);
 fresh=h.render(a);fresh.setGuestMode(true);fresh.setGuestMode(false);assert.equal(fresh.globalReadCurrent(),false);
 fresh=h.render(a);h.rangeLogoutPendingRef.current=1;assert.equal(fresh.globalReadCurrent(),false);h.rangeLogoutPendingRef.current=0;assert.equal(fresh.globalReadCurrent(),true);
 const prior=fresh.globalReadGeneration();h.rangeLogoutPendingRef.globalReadGeneration=(h.rangeLogoutPendingRef.globalReadGeneration??0)+1;assert.notEqual(fresh.globalReadGeneration(),prior);
});
test('exact four AppRuntime legacy subscription callsites opt in while report remains separate',()=>{
 const s=reportsRuntimeSource();
 const markers=["collection(db,'schedules'),","onSnapshot(doc(db,'settings','main'),","onSnapshot(doc(db,'warehouseZones','main'),","const q = cloudRole === 'admin'\n      ? collection(db,'proposals')"];
 for(const marker of markers){const at=s.indexOf(marker);assert.ok(at>=0,marker);const chunk=s.slice(at,at+500);assert.match(chunk,/globalReadSingleFlight:true/);assert.match(chunk,/globalScopeCurrent:/);assert.match(chunk,/globalScopeGeneration:globalReadGeneration/);}
 const report=s.slice(s.indexOf("query(collection(db,'whatsappReports')"),s.indexOf("const shiftMapToWeek"));
 assert.match(report,/reportReadSingleFlight:true/);assert.doesNotMatch(report,/globalReadSingleFlight/);
});
