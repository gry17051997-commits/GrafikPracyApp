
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
 let now=0,tick=0,cursor=0,cells=[],effects=[],mounted=true,physical=0,peak=0,parentActive=true;
 let holdToken=false;const tokenWaiters=[],requests=[],publications=[],errors=[],timers=new Map(),listeners=new Set(),webListeners=new Set();
 const slotRef={current:null};
 const storage={getItem:()=>holdToken?new Promise(r=>tokenWaiters.push(r)):Promise.resolve('fixture-token')};
 const fakeFetch=(url,options)=>{
  let headersResolve,bodyResolve;
  const body=new Promise(r=>bodyResolve=r),headers=new Promise(r=>headersResolve=r);
  const rec={url,options,start:now,headers:false,body:false,resolveHeaders(){
    if(!rec.headers){rec.headers=true;headersResolve({ok:true,json:()=>body});}
   },resolveBody(){if(!rec.body){rec.body=true;physical--;bodyResolve({vehicles:[{id:'fixture-'+requests.indexOf(rec),registration:'SYNTHETIC'}]});}},
   complete(){rec.resolveHeaders();rec.resolveBody();}};
  requests.push(rec);physical++;peak=Math.max(peak,physical);return headers;
 };
 const timer=(fn,ms)=>{const id={};timers.set(id,{fn,at:now+ms});return id;};
 const api=new Function('AsyncStorage','fetch','process','AbortController','setTimeout','clearTimeout',apiSource+';return {apiGetGps,api};')(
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
 let user={uid:'employee-a',role:'employee'},parentCurrent=()=>parentActive;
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
  retire:()=>{parentActive=false;},remount:async()=>{cleanup();cells=[];effects=[];mounted=true;parentActive=true;parentCurrent=()=>parentActive;user={uid:'employee-b',role:'employee'};await start();},
  cleanup};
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
