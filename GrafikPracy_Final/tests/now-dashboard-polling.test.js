
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),babel=require('@babel/core');
const source=readFileSync(new URL('../NowDashboard.js',import.meta.url),'utf8');
const code=babel.transformSync(source,{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
const apiSource=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8').replace(/^import AsyncStorage from [^;]+;\s*/,'').replace(/^export /gm,'');
const flush=async()=>{for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));};
function mountedFleet({enabled=true,initialState='active',platform='android'}={}){
 let now=0,tick=0,cursor=0,cells=[],effects=[],mounted=true,physical=0,peak=0;
 let holdToken=false;const tokenWaiters=[],requests=[],publications=[],errors=[],timers=new Map(),listeners=new Set(),webListeners=new Set();
 const slotRef={current:null};
 const storage={getItem:()=>holdToken?new Promise(r=>tokenWaiters.push(r)):Promise.resolve('fixture-token')};
 const fakeFetch=(url,options)=>{
  let headersResolve,headersReject,bodyResolve;
  const body=new Promise(r=>bodyResolve=r),headers=new Promise((r,j)=>{headersResolve=r;headersReject=j;});
  const rec={url,options,start:now,headers:false,body:false,resolveHeaders(){
    if(!rec.headers){rec.headers=true;headersResolve({ok:true,json:()=>body});}
   },failHeaders(){if(!rec.headers){rec.headers=true;rec.body=true;physical--;headersReject(Error('retired network error'));}},resolveBody(){if(!rec.body){rec.body=true;physical--;bodyResolve({vehicles:[{id:'fixture-'+requests.indexOf(rec),registration:'SYNTHETIC'}]});}},
   complete(){rec.resolveHeaders();rec.resolveBody();}};
  requests.push(rec);physical++;peak=Math.max(peak,physical);return headers;
 };
 const timer=(fn,ms)=>{const id={};timers.set(id,{fn,at:now+ms});return id;};
 const api=new Function('AsyncStorage','fetch','process','AbortController','setTimeout','clearTimeout',apiSource+';return {apiGetGps,apiGetGpsSingleFlight,api};')(
  storage,fakeFetch,{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},AbortController,timer,id=>timers.delete(id));
 const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  useState(initial){const i=cursor++,target=cells;if(!(i in target))target[i]=typeof initial==='function'?initial():initial;return [target[i],value=>{
   target[i]=typeof value==='function'?value(target[i]):value;
   if(i===0&&Array.isArray(target[i])&&target[i].length)publications.push({at:now,rows:target[i]});
   if(i===1&&typeof target[i]==='string'&&target[i])errors.push({at:now,message:target[i]});
  }];},
  useRef(value){const i=cursor++;return cells[i]??={current:value};},
  useMemo(fn,deps){const i=cursor++,prior=cells[i];if(!same(prior?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value;},
  useEffect(fn,deps){const i=cursor++,prior=cells[i];if(!same(prior?.deps,deps)){const next={deps};cells[i]=next;effects.push(()=>{prior?.cleanup?.();next.cleanup=fn();});}},
  useLayoutEffect(fn,deps){return react.useEffect(fn,deps);},
  Fragment:'Fragment',createElement:(type,props,...children)=>({type,props:props||{},children})
 };
 const appState={currentState:initialState,addEventListener:(_event,fn)=>{listeners.add(fn);return {remove:()=>listeners.delete(fn)};}};
 const doc=platform==='web'?{hidden:false,addEventListener:(_e,fn)=>webListeners.add(fn),removeEventListener:(_e,fn)=>webListeners.delete(fn)}:undefined;
 const native={Platform:{OS:platform},AppState:appState,Linking:{},StyleSheet:{create:x=>x},View:'View',Text:'Text',ScrollView:'ScrollView',TouchableOpacity:'TouchableOpacity'};
 const modules={react,'react-native':native,'react-native-webview':{WebView:'WebView'},'./hooks/useSecondTicker':{default:ms=>ms===10000?tick:0,__esModule:true},'./apiClient':api,'./webMiniMap':{}};
 const out={};new Function('exports','require','document',code)(out,n=>modules[n],doc);
 let user={uid:'employee-a',role:'employee'},authority={active:true};
 const bind=scope=>()=>scope.active;
 let parentCurrent=bind(authority);
 const render=()=>{
  if(!mounted)return null;cursor=0;
  const tree=out.default({weeks:{},rotation:'P',warehouse:'SYNTHETIC',times:{},personColors:{},weekConfigs:{},cloudUser:user,people:{},fleetEnabled:enabled,fleetCurrent:parentCurrent,fleetSlotRef:slotRef});
  effects.splice(0).forEach(fn=>fn());return tree;
 };
 const settle=async()=>{await flush();render();await flush();};
 const start=async()=>{render();await settle();};
 const advance=async (ms,{nextTick=false,completeDelay}={})=>{
  now=ms;
  for(const [id,t] of [...timers])if(t.at<=now&&timers.delete(id))t.fn();
  if(completeDelay!==undefined)for(const r of requests)if(!r.body&&now-r.start>=completeDelay)r.complete();
  await flush();
  if(nextTick)tick++;
  render();await settle();
 };
 const cleanup=()=>{for(const cell of cells)cell?.cleanup?.();mounted=false;};
 return {start,advance,render,settle,requests,publications,errors,slotRef,peak:()=>peak,physical:()=>physical,
  holdToken:()=>{holdToken=true;},releaseTokens:()=>{holdToken=false;for(const f of tokenWaiters.splice(0))f('fixture-token');},tokenWaiters,
  lifecycle:async state=>{appState.currentState=state;for(const f of [...listeners])f(state);await settle();},
  hideWeb:async value=>{doc.hidden=value;for(const f of [...webListeners])f();await settle();},
  retire:()=>{authority.active=false;},remount:async()=>{authority.active=false;cleanup();cells=[];effects=[];mounted=true;authority={active:true};parentCurrent=bind(authority);user={uid:'employee-b',role:'employee'};await start();},
  cleanup,api};
}
test('actual mounted Teraz slow physical responses never overlap and publish instead of disappearing',async()=>{
 const h=mountedFleet();try{await h.start();for(let sec=1;sec<60;sec++)await h.advance(sec*1000,{nextTick:sec%10===0,completeDelay:15000});
  assert.deepEqual(h.requests.map(r=>r.start),[0,20000,40000]);assert.deepEqual(h.publications.map(r=>r.at),[15000,35000,55000]);assert.equal(h.peak(),1);
 }finally{h.cleanup();}
});
test('actual mounted fast fleet retains existing normal 10 second cadence, no additional reads',async()=>{
 const h=mountedFleet();try{await h.start();for(let sec=1;sec<60;sec++)await h.advance(sec*1000,{nextTick:sec%10===0,completeDelay:1000});
  assert.deepEqual(h.requests.map(r=>r.start),[0,10000,20000,30000,40000,50000]);assert.deepEqual(h.publications.map(r=>r.at),[1000,11000,21000,31000,41000,51000]);assert.equal(h.peak(),1);
 }finally{h.cleanup();}
});
test('guest or retired parent scope must not dispatch fleet API',async()=>{
 const h=mountedFleet({enabled:false});try{await h.start();await h.advance(10000,{nextTick:true});assert.equal(h.requests.length,0);}finally{h.cleanup();}
});

test('20s logical timeout holds physical fetch and JSON slot until underlying transport settles',async()=>{
 for(const phase of ['headers','json']){
  const h=mountedFleet();try{await h.start();const first=h.requests[0];if(phase==='json'){first.resolveHeaders();await h.settle();}
   await h.advance(10000,{nextTick:true});await h.advance(20000,{nextTick:true});
   assert.equal(h.requests.length,1);assert.equal(first.options.signal.aborted,true);assert.ok(h.slotRef.current);
   assert.ok(h.errors.some(e=>/Przekroczono czas/.test(e.message)));
   await h.advance(30000,{nextTick:true});assert.equal(h.requests.length,1);
   await h.advance(35000);first.complete();await h.settle();assert.equal(h.slotRef.current,null);assert.equal(h.publications.length,0);
   await h.advance(40000,{nextTick:true});assert.deepEqual(h.requests.map(r=>r.start),[0,40000]);assert.equal(h.peak(),1);
   await h.advance(41000,{completeDelay:1000});assert.equal(h.publications.length,1);
  }finally{h.cleanup();}
 }
});
test('timeout before deferred token admission releases logical slot but never dispatches late expired request',async()=>{
 const h=mountedFleet();h.holdToken();try{await h.start();assert.equal(h.tokenWaiters.length,1);assert.equal(h.requests.length,0);
  await h.advance(10000,{nextTick:true});assert.equal(h.tokenWaiters.length,1);
  await h.advance(20000,{nextTick:true});assert.equal(h.tokenWaiters.length,2);
  h.releaseTokens();await h.settle();assert.equal(h.requests.length,1);assert.equal(h.requests[0].start,20000);
  assert.equal(h.requests[0].options.signal.aborted,false);assert.equal(h.requests[0].options.headers.Authorization,'Bearer fixture-token');
  await h.advance(21000,{completeDelay:1000});assert.equal(h.publications.length,1);
 }finally{h.cleanup();}
});
test('tab/account scope retirement holds admitted slot across remount and discards old headers/JSON',async()=>{
 const h=mountedFleet();try{await h.start();const old=h.requests[0];old.resolveHeaders();await h.settle();
  await h.advance(1000);h.retire();await h.remount();assert.equal(h.requests.length,1);
  await h.advance(10000,{nextTick:true});assert.equal(h.requests.length,1);
  old.resolveBody();await h.settle();assert.equal(h.publications.length,0);assert.equal(h.slotRef.current,null);
  await h.advance(20000,{nextTick:true});assert.equal(h.requests.length,2);
  await h.advance(21000,{completeDelay:1000});assert.equal(h.publications.length,1);assert.equal(h.peak(),1);
 }finally{h.cleanup();}
});
test('strict native foreground and WWW visibility pause reads and suppress background results',async()=>{
 for(const initialState of [null,'background']){
  const h=mountedFleet({initialState});try{await h.start();await h.advance(10000,{nextTick:true});assert.equal(h.requests.length,0);
   await h.lifecycle('active');await h.advance(20000,{nextTick:true});assert.equal(h.requests.length,1);
   await h.lifecycle('background');await h.advance(21000,{completeDelay:1000});assert.equal(h.publications.length,0);
   await h.advance(30000,{nextTick:true});assert.equal(h.requests.length,1);
   await h.lifecycle('active');await h.advance(40000,{nextTick:true});assert.equal(h.requests.length,2);
  }finally{h.cleanup();}
 }
 const web=mountedFleet({platform:'web'});try{await web.start();await web.hideWeb(true);await web.advance(1000,{completeDelay:1000});assert.equal(web.publications.length,0);
  await web.advance(10000,{nextTick:true});assert.equal(web.requests.length,1);await web.hideWeb(false);await web.advance(20000,{nextTick:true});assert.equal(web.requests.length,2);
 }finally{web.cleanup();}
});
test('actual parent tab A→B→A retires prior scope before render, global logout generation remains monotonic',()=>{
 const app=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const start=app.indexOf('  const [tab,setTabState]'),end=app.indexOf('  const fleetSlotRef=useRef(null);',start)+'  const fleetSlotRef=useRef(null);'.length;
 assert.ok(start>=0&&end>start);
 let values=[];const useState=v=>[v,fn=>values.push(fn)],useRef=current=>({current});
 const tab=new Function('useState','useRef',app.slice(start,end)+';return {setTab,tabScopeRef,fleetSlotRef};')(useState,useRef);
 tab.setTab('teraz');const first=tab.tabScopeRef.current;tab.setTab('grafik');tab.setTab('teraz');assert.notEqual(tab.tabScopeRef.current,first);assert.equal(tab.tabScopeRef.current.value,'teraz');
 const a=app.indexOf('  const fleetTabScope='),b=app.indexOf('\n',app.indexOf('  const fleetKey=',a));
 assert.ok(a>=0&&b>a);let generation=0,active=true;
 const scope={tabScopeRef:tab.tabScopeRef,globalReadGeneration:()=>generation,globalReadCurrent:()=>active,personalAccess:true,cloudUser:{uid:'fixture',role:'employee'},cloudRole:'employee',tab:'teraz',rangeLogoutPending:false,rangeLogoutPendingRef:{current:0},globalReadEpoch:0,tabEpoch:0,guestMode:false};
 const make=()=>new Function(...Object.keys(scope),app.slice(a,b)+';return {fleetCurrent,fleetEnabled};')(...Object.values(scope));
 let firstScope=make();assert.equal(firstScope.fleetCurrent(),true);
 tab.setTab('grafik');tab.setTab('teraz');assert.equal(firstScope.fleetCurrent(),false);
 firstScope=make();generation++;assert.equal(firstScope.fleetCurrent(),false,'failed logout generation never revives older guard');
 firstScope=make();active=false;assert.equal(firstScope.fleetCurrent(),false);
 assert.match(app,/<NowDashboard key=\{fleetKey\} fleetEnabled=\{fleetEnabled\} fleetCurrent=\{fleetCurrent\} fleetSlotRef=\{fleetSlotRef\}/);
});

test('retired deferred token never dispatches, retired physical error never publishes into replacement scope',async()=>{
 const token=mountedFleet();token.holdToken();try{await token.start();token.retire();token.releaseTokens();await token.settle();assert.equal(token.requests.length,0);assert.equal(token.slotRef.current,null);assert.equal(token.errors.length,0);}finally{token.cleanup();}
 const h=mountedFleet();try{await h.start();const old=h.requests[0];h.retire();await h.remount();assert.equal(h.requests.length,1);const before=h.errors.length;
  old.failHeaders();await h.settle();assert.equal(h.errors.length,before);assert.equal(h.publications.length,0);assert.equal(h.slotRef.current,null);
  await h.advance(10000,{nextTick:true});assert.equal(h.requests.length,2);
 }finally{h.cleanup();}
});
test('default GPS callers retain existing transport and lifecycle opt-in is exact GET vehicles only',async()=>{
 const h=mountedFleet();try{
  const ordinary=h.api.apiGetGps();await flush();const first=h.requests[0];assert.equal(first.url,'https://fixture.invalid/api/gps/vehicles');assert.equal(first.options.method,'GET');assert.equal(first.options.headers.Authorization,'Bearer fixture-token');assert.equal(Object.hasOwn(first.options,'cache'),false);assert.ok(first.options.signal);
  first.complete();assert.equal((await ordinary)[0].registration,'SYNTHETIC');
  const lifecycle=[];const other=h.api.api('/gps/mine',{timeoutMs:20000,authorize:()=>true,gpsVehiclesTransport:{onDispatch:()=>lifecycle.push('start'),onSettled:()=>lifecycle.push('end')}});
  await flush();h.requests[1].complete();await other;assert.deepEqual(lifecycle,[]);
 }finally{h.cleanup();}
});
