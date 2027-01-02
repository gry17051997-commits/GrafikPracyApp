import test from 'node:test';
import assert from 'node:assert/strict';
import {readOnce,formatRange} from '../ownerRead.mjs';
import * as actualOwner from '../ownerRead.mjs';

test('Warsaw Sunday into Monday and summer time',()=>{
  assert.equal(formatRange('2027-01-10T21:00Z','2027-01-11T05:00Z'),'10.01 22:00 – 11.01 06:00');
  assert.equal(formatRange('2027-06-10T20:00Z','2027-06-11T04:00Z'),'10.06 22:00 – 11.06 06:00');
});
for(const event of ['logout','switch','relogin','revoke','week','continuous']){
  test('owner read '+event,async()=>{
    let token='first',live=true;
    const run=readOnce('first',async()=>token,async()=>{
      if(event==='revoke')throw Error('403');
      if(event==='week')live=false;
      if(event==='logout')token=null;
      if(['switch','relogin'].includes(event))token='second';
      return {main:[],kamag:[]};
    },()=>live);
    if(event==='continuous')assert.deepEqual(await run,{main:[],kamag:[]});
    else await assert.rejects(run);
  });
}

import {watchOwner} from '../ownerRead.mjs';

function fixture(){
  let now=0;
  const timers=new Map(),seen=[];
  const clock={now:()=>now,set:(fn,delay)=>{timers.set(fn,now+delay);return fn;},clear:id=>timers.delete(id)};
  const advance=async ms=>{
    now+=ms;
    for(const [fn,time] of [...timers])if(time<=now&&timers.delete(fn))fn();
    await new Promise(resolve=>setImmediate(resolve));
  };
  const state={revision:'first',reads:0,checks:0,closed:0};
  const stop=watchOwner({
    clock,revision:state.revision,
    read:async()=>{
      state.reads++;
      if(state.fail)throw Error('offline');
      if(state.pending)return state.pending;
      return {main:[{warehouse:'A',shift:1,date:'2027-01-11',startsAt:state.reads===1?'2027-01-11T07:00Z':'2027-01-11T09:00Z',endsAt:'2027-01-11T19:00Z'}],
        kamag:[{actualStartsAt:state.reads===1?'2027-01-11T02:00Z':'2027-01-11T02:15Z',actualEndsAt:'2027-01-11T05:00Z'}]};
    },
    check:async()=>{state.checks++;return {ok:!state.revoked,revision:state.revision};},
    publish:data=>seen.push(data),close:()=>state.closed++
  });
  return {state,advance,seen,stop};
}
test('open view reads both current plan and fact on each tick with one grant',async()=>{
  const {state,advance,seen,stop}=fixture();
  await advance(0);
  for(let n=0;n<3;n++)await advance(5000);
  assert.equal(state.reads,4);
  assert.equal(state.checks,4);
  assert.equal(seen.length,4);
  assert.equal(seen[1].main[0].startsAt,'2027-01-11T09:00Z');
  assert.equal(seen[1].kamag[0].actualStartsAt,'2027-01-11T02:15Z');
  stop();
});
for(const event of ['offline','revoke','regrant','expiry','week switch','malformed']){
  test('no stale publication on '+event,async()=>{
    const {state,advance,seen,stop}=fixture();
    await advance(0);
    let resolve;
    state.pending=new Promise(done=>{resolve=done;});
    state.fail=event==='offline';
    await advance(5000);
    if(event==='week switch')stop();
    if(event==='expiry')await advance(5000);
    if(event==='revoke')state.revoked=true;
    if(event==='regrant')state.revision='other';
    resolve(event==='malformed'?{}:seen[0]);
    await advance(0);
    await advance(15000);
    assert.equal(state.reads,2);
    assert.equal(seen.length,1);
    assert.equal(state.closed,event==='week switch'?0:1);
  });
}


import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire(import.meta.url),babel=require('@babel/core');
const ownerComponent=babel.transformSync(readFileSync(new URL('../OwnerRead.js',import.meta.url),'utf8'),{
  babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']
}).code;

function mountedOwner(initialGrant=false,mode='normal',platform='android',options={}){
  let cursor=0,now=0,grant=initialGrant,revision='r1',appListener,token='session-a';
  let user={uid:'employee-a',role:'employee'},me=user;
  const preferences=options.preferences||new Map([['owner-read-overlay-v1:employee-a',Object.hasOwn(options,'preference')?options.preference:'0']]),preferenceWrites=[],preferenceReads=[];
  const cells=[],effects=[],timers=new Map(),calls=[],transport=[];let releaseRead,releaseCheck;let started=false;
  const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){let next={deps};cells[i]=next;effects.push(()=>{old?.cleanup?.();next.cleanup=fn();});}},
    useLayoutEffect(fn,deps){return react.useEffect(fn,deps);},
    Fragment:'Fragment',
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const native={Platform:{OS:platform},Text:'Text',View:'View',TouchableOpacity:'TouchableOpacity',AppState:{currentState:Object.hasOwn(options,'initialState')?options.initialState:'active',addEventListener(_evt,fn){appListener=fn;return {remove(){appListener=null;}};}}};
  const data={main:[{date:'2027-01-04',warehouse:'FIXTURE MAG',shift:1,startsAt:'2027-01-04T07:00Z',endsAt:'2027-01-04T17:00Z'}],kamag:[{
    startsAt:'2027-01-05T05:00Z',endsAt:'2027-01-05T17:00Z',actualStartsAt:'2027-01-05T05:15Z',actualEndsAt:'2027-01-05T16:30Z'}]};
  const api=async(path,options)=>{
    calls.push(path);transport.push({path,options});
    assert.equal(options.expectedToken,token);
    if(path==='/me')return {user:me};
    if(!grant)throw Error('403');
    if(path==='/owner-read/check?week=2027-01-04'){if(started&&mode==='lease'){started=false;return new Promise(r=>releaseCheck=r);}if(started&&mode==='revision'){started=false;return {ok:true,revision:''};}return {ok:true,revision};}
    if(path==='/owner-read?week=2027-01-04'){started=true;if(mode==='timeout')throw Error('GPS_READ_TIMEOUT');if(mode==='lease')return new Promise(r=>releaseRead=r);if(mode==='empty')return {main:[],kamag:[]};if(mode==='malformed')return {main:[],kamag:[{startsAt:'invalid',endsAt:'missing'}]};return data;}
    throw Error('unexpected path '+path);
  };
  const clock={now:()=>now,set:(fn,delay)=>{timers.set(fn,now+delay);return fn;},clear:id=>timers.delete(id)};
  const mods={react,'react-native':native,'@react-native-async-storage/async-storage':{getItem:async key=>{if(key==='fixture')return token;preferenceReads.push(key);if(options.holdPreference)await options.holdPreference;if(options.preferenceError)throw Error('storage');return preferences.get(key)??null;},setItem:async(key,value)=>{preferenceWrites.push([key,value]);if(options.writeError)throw Error('storage');preferences.set(key,value);}},
    './apiClient':{api,API_TOKEN_KEY:'fixture'},'./ScheduleLayers':{OwnerKamagDisplay:'OwnerKamagDisplay'},'./ownerRead.mjs':{...actualOwner,readOnce,formatRange,watchOwner:args=>watchOwner({...args,clock})}};
  const out={};new Function('exports','require',ownerComponent)(out,name=>mods[name]);
  let parentCurrent=true,captureOwner=null,captureGeneration=0;
  const authorizeParent=()=>parentCurrent;
  const onOverlayIntent=(owner,active)=>{if(active&&captureOwner!==owner){captureOwner=owner;captureGeneration++;}else if(!active&&captureOwner===owner){captureOwner=null;captureGeneration++;}};
  const render=()=>{cursor=0;const r=out.default({user,week:'2027-01-04',children:{type:'MainGrid',children:['Dzień','I ZMIANA','II ZMIANA','FIXTURE SHARED WORKER']},onOverlayIntent,authorizeParent});effects.splice(0).forEach(fn=>fn());return r;};
  const tick=()=>new Promise(r=>setImmediate(r));
  const settle=async()=>{let tree=render();for(let i=0;i<5;i++){await tick();tree=render();}return tree;};
  function flat(x){if(Array.isArray(x))return x.flatMap(flat);if(!x||typeof x!=='object')return [];return [x,...flat(x.children)];}
  function textOf(x){if(Array.isArray(x))return x.map(textOf).join(' ');if(!x)return '';if(typeof x==='object')return textOf(x.children);return String(x);}
  const button=(tree,label)=>flat(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
  const layer=tree=>flat(tree).find(n=>n.type==='OwnerKamagDisplay')?.props.rows;
  return {render,settle,button,textOf,layer,capture:()=>({owner:captureOwner,generation:captureGeneration}),retireParent:()=>{parentCurrent=false;},calls,transport,preferences,preferenceWrites,preferenceReads,readCount:()=>calls.filter(x=>x.startsWith('/owner-read?')).length,
    grant:value=>{grant=value;revision+='x';}, advance:async ms=>{now+=ms;for(const [fn,time] of [...timers])if(time<=now&&timers.delete(fn))fn();return settle();},
    lifecycle:state=>{native.AppState.currentState=state;appListener?.(state);},
    switchSession:()=>{token='session-b';user={uid:'employee-b',role:'employee'};me={uid:'different',role:'employee'};},
    resolveRead:()=>releaseRead?.(data),resolveCheck:()=>releaseCheck?.({ok:true,revision}),mode:value=>{mode=value;started=false;},stop:()=>{for(const cell of cells)cell?.cleanup?.();}
  };
}

test('mounted eligible employee can recheck newly granted KAMAG access in same week without relogin',async()=>{
  const h=mountedOwner(false);
  try {
    let tree=await h.settle();
    assert.equal(h.readCount(),0);
    const retry=h.button(tree,'Sprawdź dostęp do grafiku właściciela i KAMAG');
    assert.ok(retry,'denied initial check must not remove the only retry control');
    assert.equal(retry.props.disabled,false);
    assert.doesNotMatch(h.textOf(tree),/FIXTURE MAG|KAMAG plan|KAMAG wykonanie/);
    const before=h.calls.length;await h.advance(30000);assert.equal(h.calls.length,before,'no passive denial polling');
    h.grant(true);retry.props.onPress();tree=await h.settle();
    assert.match(h.textOf(tree),/FIXTURE SHARED WORKER/);
    assert.deepEqual(h.layer(tree),[
      {date:'2027-01-05',slot:0,label:'KAMAG · fakt D',time:'06:15–17:30',planText:'Plan: 2027-01-05 06:00 – 2027-01-05 18:00'}]);
    assert.ok(h.capture().owner);
    assert.equal(h.readCount(),1);
    h.grant(false);tree=await h.advance(5000);assert.equal(h.layer(tree),null);assert.match(h.textOf(tree),/FIXTURE SHARED WORKER/);assert.equal(h.capture().owner,null);
    assert.doesNotMatch(h.textOf(tree),/FIXTURE MAG|KAMAG plan|KAMAG wykonanie/);
    assert.ok(h.button(tree,'Sprawdź dostęp do grafiku właściciela i KAMAG'));
  }finally{h.stop();}
});

test('stored opt-out remains discoverable; explicit enable persists, foreground revalidates and identity change clears projection',async()=>{
  const h=mountedOwner(true);
  try {
    let tree=await h.settle();assert.equal(h.readCount(),0);
    const open=h.button(tree,'Grafik właściciela i KAMAG');assert.ok(open);open.props.onPress();tree=await h.settle();
    assert.equal(h.layer(tree)?.[0]?.label,'KAMAG · fakt D');assert.equal(h.readCount(),1);
    h.lifecycle('background');tree=h.render();assert.equal(h.layer(tree),null);assert.match(h.textOf(tree),/FIXTURE SHARED WORKER/);assert.doesNotMatch(h.textOf(tree),/KAMAG plan|FIXTURE MAG/);
    h.lifecycle('active');tree=await h.settle();assert.equal(h.readCount(),2,'explicit enable persisted and fresh foreground proof reopens');
    assert.equal(h.layer(tree)?.length,1);
    h.switchSession();tree=h.render();assert.equal(h.layer(tree),null);assert.doesNotMatch(h.textOf(tree),/KAMAG plan|FIXTURE MAG/);
    tree=await h.settle();assert.doesNotMatch(h.textOf(tree),/KAMAG plan|FIXTURE MAG/);
  }finally{h.stop();}
});

test('graphical owner week uses seven Warsaw days, combined main and KAMAG blocks, overnight carry and no private fields',()=>{
 const fixture={main:[{date:'2027-01-03',shift:2,warehouse:'FIXTURE MAG',startsAt:'2027-01-03T19:00Z',endsAt:'2027-01-04T05:00Z',pay:123,notes:'PRIVATE'}],kamag:[
  {startsAt:'2027-01-04T17:00Z',endsAt:'2027-01-05T05:00Z',actualStartsAt:'2027-01-04T17:15Z',actualEndsAt:'2027-01-05T04:30Z',rate:456,id:'PRIVATE'}
 ]};
 const days=actualOwner.buildOwnerWeek('2027-01-04',fixture);
 assert.deepEqual(days.map(d=>d.date),['2027-01-04','2027-01-05','2027-01-06','2027-01-07','2027-01-08','2027-01-09','2027-01-10']);
 assert.deepEqual(days[0].blocks.map(b=>[b.kind,b.start,b.end,b.continued]),[['main','00:00','06:00',true],['plan','18:00','24:00',false],['actual','18:15','24:00',false]]);
 assert.deepEqual(days[1].blocks.map(b=>[b.kind,b.start,b.end,b.continued]),[['plan','00:00','06:00',true],['actual','00:00','05:30',true]]);
 assert.equal(days[0].blocks[0].warehouse,'FIXTURE MAG');assert.equal(days.slice(2).every(d=>d.blocks.length===0),true);assert.doesNotMatch(JSON.stringify(days),/PRIVATE|123|456/);
 const dst=actualOwner.buildOwnerWeek('2027-03-22',{main:[],kamag:[{startsAt:'2027-03-27T17:00Z',endsAt:'2027-03-28T04:00Z',actualStartsAt:null,actualEndsAt:null}]});
 assert.deepEqual(dst.at(-1).blocks.map(b=>[b.start,b.end,b.continued]),[['00:00','06:00',true]]);
 for(const [week,bad] of [['2027-01-05',fixture],['2027-01-04',{main:[],kamag:[{startsAt:'invalid',endsAt:'missing'}]}],['2027-01-04',{main:[],kamag:[{startsAt:null,endsAt:null,actualStartsAt:'2027-01-04T09:00Z',actualEndsAt:null}]}]])
  assert.throws(()=>actualOwner.buildOwnerWeek(week,bad));
});
test('mounted delegated owner keeps original main grid, gives rows only to display provider, and genuine empty only after fresh grant',async()=>{
 for(const mode of ['normal','empty']){
  const h=mountedOwner(true,mode);
  try{let tree=await h.settle();h.button(tree,'Grafik właściciela i KAMAG').props.onPress();tree=await h.settle();
   assert.match(h.textOf(tree),/Dzień.*I ZMIANA.*II ZMIANA.*FIXTURE SHARED WORKER/);assert.doesNotMatch(h.textOf(tree),/Poniedziałek.*04\.01\.2027|KAMAG plan|KAMAG wykonanie/);
   if(mode==='normal'){assert.match(h.textOf(tree),/FIXTURE SHARED WORKER/);assert.equal(h.layer(tree)?.[0]?.label,'KAMAG · fakt D');assert.equal(h.layer(tree)?.length,1);}
   else{assert.deepEqual(h.layer(tree),[]);assert.match(h.textOf(tree),/Brak zmian/);assert.doesNotMatch(h.textOf(tree),/FIXTURE MAG|KAMAG plan|KAMAG wykonanie/);}
  }finally{h.stop();}
 }
});
test('mounted failed owner open stays explicit retry, does not auto recheck, and never shows false empty/stale data',async()=>{
 for(const mode of ['timeout','lease','revision','malformed']){
  const h=mountedOwner(true,mode);
  try{
   let tree=await h.settle();h.button(tree,'Grafik właściciela i KAMAG').props.onPress();tree=await h.settle();
   if(mode==='lease'){assert.match(h.textOf(tree),/Wczytuję grafik/);await h.advance(4900);h.resolveRead();await h.settle();tree=await h.advance(5100);h.resolveCheck();tree=await h.settle();}
   assert.match(h.textOf(tree),/Nie udało się potwierdzić grafiku/);
   assert.equal(h.layer(tree),null);assert.doesNotMatch(h.textOf(tree),/FIXTURE MAG|KAMAG plan|KAMAG wykonanie|Brak zmian/);
   const before=h.calls.length;await h.advance(30000);assert.equal(h.calls.length,before,'no passive recheck after failed open');
   const retry=h.button(tree,'Sprawdź dostęp do grafiku właściciela i KAMAG');assert.ok(retry);
   h.mode('normal');retry.props.onPress();tree=await h.settle();assert.equal(h.layer(tree)?.[0]?.label,'KAMAG · fakt D');
  }finally{h.stop();}
 }
});

test('actual mounted owner-read opts out of cache query mutation only on native week GETs',async()=>{
 for(const platform of ['android','ios','web']){
  const h=mountedOwner(true,'normal',platform);
  try{
   let tree=await h.settle();h.button(tree,'Grafik właściciela i KAMAG').props.onPress();tree=await h.settle();assert.equal(h.layer(tree)?.[0]?.label,'KAMAG · fakt D');
   assert.equal(h.transport.length,5,'initial me/check and explicit me/read/check');
   for(const {path,options} of h.transport){
    assert.equal(options.expectedToken,'session-a');assert.equal(options.timeoutMs,5000);assert.equal(options.headers['Cache-Control'],'no-store');
    assert.equal(options.ownerReadNativeCacheHeaderOnly===true,platform!=='web'&&path.startsWith('/owner-read'),platform+' '+path);
   }
  }finally{h.stop();}
 }
});
test('actual api transport omits cache field for narrowly opted-in owner week GET only, preserves token/header/URL and default web',async()=>{
 const source=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8').replace(/^import AsyncStorage from [^;]+;\s*/,'').replace(/^export /gm,'');
 const transport=[],storage={getItem:async()=>'fixture-token'};
 const api=new Function('AsyncStorage','fetch','process','AbortController',source+'\nreturn api;')(storage,async(url,options)=>{
   // RN native cache:'no-store' may append a cachebuster; the strict owner
   // endpoint accepts only the caller's single week query parameter.
   transport.push({url,options,simulatedNativeUrl:options.cache==='no-store'?url+'&_=1':url});
   return {ok:true,json:async()=>({ok:true})};
 },{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},AbortController);
 const base={expectedToken:'fixture-token',headers:{'Cache-Control':'no-store'},timeoutMs:5000};
 for(const path of ['/owner-read/check?week=2027-01-04','/owner-read?week=2027-01-04']){
  await api(path,{...base,ownerReadNativeCacheHeaderOnly:true});
  const native=transport.at(-1);assert.equal(native.url,'https://fixture.invalid/api'+path);assert.equal(native.simulatedNativeUrl,native.url);
  assert.equal(Object.hasOwn(native.options,'cache'),false);assert.equal(native.options.headers.Authorization,'Bearer fixture-token');
  assert.equal(native.options.headers['Cache-Control'],'no-store');assert.ok(native.options.signal);
  await api(path,base);assert.equal(transport.at(-1).options.cache,'no-store');
 }
 for(const path of ['/me','/kamag','/owner-read/grants','/owner-read/check?week=2027-01-04&other=1']){
  await api(path,{...base,ownerReadNativeCacheHeaderOnly:true});assert.equal(transport.at(-1).options.cache,'no-store');
 }
 await api('/owner-read?week=2027-01-04',{...base,method:'PUT',ownerReadNativeCacheHeaderOnly:true});assert.equal(transport.at(-1).options.cache,'no-store');
 const before=transport.length;await assert.rejects(api('/owner-read?week=2027-01-04',{...base,expectedToken:'wrong',ownerReadNativeCacheHeaderOnly:true}));assert.equal(transport.length,before);
});

test('delegated display uses existing half-open main cells and redacted plan/fact only',async()=>{
 const {project}=await import('../scheduleLayers.mjs');
 const week='2027-01-04',days=Array.from({length:7},()=>({shifts:[{},{}]})),times={s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'};
 const rows=actualOwner.buildOwnerLayerRows(week,{main:[{shift:1,warehouse:'PRIVATE',startsAt:'2027-01-04T07:00Z',endsAt:'2027-01-04T19:00Z'}],kamag:[
  {startsAt:'2027-01-03T17:00Z',endsAt:'2027-01-04T05:00Z'},
  {startsAt:'2027-01-04T17:00Z',endsAt:'2027-01-05T05:00Z',actualStartsAt:'2027-01-04T17:15Z',actualEndsAt:'2027-01-05T04:30Z',rate:123,id:'PRIVATE'},
  {startsAt:'2027-01-06T05:00Z',endsAt:'2027-01-06T17:00Z'}
 ]});
 assert.doesNotMatch(JSON.stringify(rows),/PRIVATE|ownerKey/);
 assert.ok(rows.every(row=>JSON.stringify(Object.keys(row).sort())===JSON.stringify(['end','person','start'])));
 const marks=project(week,days,times,rows);
 assert.deepEqual(marks['0:0'].map(x=>[x.person,x.time]),[['KAMAG','18:00–20:00'],['KAMAG · fakt','18:15–20:00']]);
 assert.deepEqual(marks['0:1'].map(x=>[x.person,x.time]),[['KAMAG','20:00–06:00 +1'],['KAMAG · fakt','20:00–05:30 +1']]);
 assert.equal(marks['0:carry'][0].time,'00:00–06:00');
 assert.equal(marks['1:1'][0].time,'06:00–08:00 +1');
 assert.equal(marks['2:0'][0].time,'08:00–18:00');
});
test('delegated owner layer is display only and never captured by ordinary JPG while active',()=>{
 const app=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const marks=readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8');
 assert.match(marks,/snapshot===undefined[\s\S]*delegated/);
 assert.match(app,/ownerOverlayCaptureRef/);
 assert.match(app,/ownerOverlayCaptureCurrent/);
 assert.match(app,/<OwnerRead[\s\S]*>\{scheduleLayerGrid\}<\/OwnerRead>/);
});

test('actual delegated display provider and SlotMarks share existing yellow cell style and ignore explicit exports',async()=>{
 const actualLayers=await import('../scheduleLayers.mjs'),actualKamag=await import('../kamagViewModel.mjs');
 const source=babel.transformSync(readFileSync(new URL('../ScheduleLayers.js',import.meta.url),'utf8'),{babelrc:false,configFile:false,plugins:['@babel/plugin-transform-react-jsx','@babel/plugin-transform-modules-commonjs']}).code;
 for(const platform of ['android','web']){
 const react={createContext:value=>({value,Provider:'Provider'}),useContext:ctx=>ctx.value,useMemo:fn=>fn(),createElement:(type,props,...children)=>({type,props:props||{},children})};
 const native={Platform:{OS:platform},Text:'Text',View:'View',TouchableOpacity:'TouchableOpacity',StyleSheet:{create:x=>x}};
 const mods={react,'react-native':native,'@react-native-async-storage/async-storage':{},'./apiClient':{},'./scheduleLayers.mjs':actualLayers,'./kamagViewModel.mjs':actualKamag};
 const contexts=[];react.createContext=value=>{const ctx={value,Provider:'Provider'};contexts.push(ctx);return ctx;};
 const out={};new Function('exports','require',source)(out,name=>mods[name]);
 const week='2027-01-04',days=Array.from({length:7},()=>({shifts:[{},{}]})),times={s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'};
 const rows=actualOwner.buildOwnerEffectiveTileRows(week,{main:[],kamag:[{startsAt:'2027-01-04T17:00Z',endsAt:'2027-01-05T05:00Z',actualStartsAt:'2027-01-04T17:30Z',actualEndsAt:'2027-01-05T05:30Z'},{actualStartsAt:'2027-01-05T05:00Z',actualEndsAt:'2027-01-05T17:00Z'}]});
 const grid={type:'MainGrid'};
 let provider=out.OwnerKamagDisplay({week,days,times,rows,geometryConfirmed:true,children:grid});
 contexts[1].value=provider.props.value;
 assert.equal(provider.children.at(-1),grid);
 assert.equal(out.SlotMarks({day:0,slot:0}),null);
 const night=out.SlotMarks({day:0,slot:1});
 assert.equal(night.children[1].length,1);
 assert.equal(night.children[1][0].props.accessibilityLabel,'KAMAG · fakt N 18:30–06:30 +1 Plan: 2027-01-04 18:00 – 2027-01-05 06:00');
 assert.equal(night.children[1][0].props.style[1].backgroundColor,'#fef3c7');
 assert.equal(out.SlotMarks({day:1,slot:0}),null);assert.equal(out.SlotMarks({day:1,slot:1}),null);
 const neutral=out.SlotMarks({day:1,slot:'gap'});
 assert.equal(neutral.children[0].children[0],'KAMAG · bez przypisania do I/II');
 assert.equal(neutral.children[1][0].props.accessibilityLabel,'KAMAG · fakt 06:00–18:00');
 assert.equal(out.SlotMarks({day:0,slot:1,snapshot:null}),null);
 assert.equal(out.SlotMarks({day:0,slot:1,personFilter:'some-other-person'}),null);
 // Ordinary #284 all-person and selected-person rows remain unchanged.
 const ordinary={projected:[{kind:'kamag',selectedKamag:{'2027-01-04':{slots:[[],[{ownerKey:'fixture',label:'KAMAG',planKind:'night',time:'18:00–06:00 +1',startsAt:'2027-01-04T17:00Z',endsAt:'2027-01-05T05:00Z',planStartsAt:'2027-01-04T17:00Z',planEndsAt:'2027-01-05T05:00Z'}]],outside:[]}},marks:{}}]};
 for(const personFilter of ['all','fixture']){
 const cell=out.SlotMarks({day:0,slot:1,snapshot:ordinary,personFilter});
 assert.equal(cell.children[1].length,1);assert.equal(cell.children[1][0].props.accessibilityLabel,'KAMAG N 18:00–06:00 +1');
 }
 provider=out.OwnerKamagDisplay({week,days,times,rows,geometryConfirmed:false,children:grid});
 contexts[1].value=provider.props.value;assert.equal(out.SlotMarks({day:0,slot:1}),null);
 provider=out.OwnerKamagDisplay({week,days,times:{...times,s2:'invalid'},rows,geometryConfirmed:true,children:grid});
 contexts[1].value=provider.props.value;assert.equal(out.SlotMarks({day:0,slot:1}),null);
 provider=out.OwnerKamagDisplay({week,days,times,rows:null,geometryConfirmed:true,children:grid});
 contexts[1].value=provider.props.value;assert.equal(out.SlotMarks({day:0,slot:1}),null);
 // Use the actual mounted reader's granted rows, not a reconstruction, as
 // the real provider input; revoke must immediately remove every delegated tile.
 const h=mountedOwner(true,'normal',platform,{preference:null});
 try{
  let tree=await h.settle();assert.ok(h.capture().owner);assert.equal(h.readCount(),1);
  provider=out.OwnerKamagDisplay({week,days,times,rows:h.layer(tree),geometryConfirmed:true,children:grid});
  contexts[1].value=provider.props.value;
  const day=out.SlotMarks({day:1,slot:0});assert.equal(day.children[1].length,1);
  assert.match(day.children[1][0].props.accessibilityLabel,/KAMAG · fakt D 06:15–17:30 Plan:/);
  assert.equal(out.SlotMarks({day:1,slot:1}),null);assert.equal(out.SlotMarks({day:1,slot:'gap'}),null);
  h.grant(false);tree=await h.advance(5000);assert.equal(h.layer(tree),null);assert.equal(h.capture().owner,null);
  provider=out.OwnerKamagDisplay({week,days,times,rows:h.layer(tree),geometryConfirmed:true,children:grid});
  contexts[1].value=provider.props.value;assert.equal(out.SlotMarks({day:1,slot:0}),null);
 }finally{h.stop();}
 }
});
test('mounted explicit visibility retires capture generation and prevents parent-retired publication',async()=>{
 const h=mountedOwner(true);
 try{let tree=await h.settle();const before=h.capture().generation;
  h.button(tree,'Grafik właściciela i KAMAG').props.onPress();assert.equal(h.capture().generation,before+1);
  tree=await h.settle();assert.ok(h.layer(tree));assert.ok(h.capture().owner);
  h.button(tree,'Grafik właściciela i KAMAG').props.onPress();tree=await h.settle();assert.equal(h.layer(tree),null);assert.equal(h.capture().owner,null);assert.equal(h.capture().generation,before+2);
  h.retireParent();tree=h.render();assert.equal(h.layer(tree),null);assert.match(h.textOf(tree),/FIXTURE SHARED WORKER/);
 }finally{h.stop();}
});

test('actual quick JPG handler rejects active overlay and open-close during capture or save',async()=>{
 const app=readFileSync(new URL('../AppRuntime.js',import.meta.url),'utf8');
 const start=app.indexOf('  const ownerOverlayCaptureRef='),end=app.indexOf('  const saveWeeklySummaryJpg',start);
 const source=app.slice(start,end);
 for(const scenario of ['normal','active','capture','save']){
  const layerExportStateRef={ownerOverlayCapture:{owner:scenario==='active'?{}:null,generation:0}};
  const calls=[];
  const setOverlay=()=>{layerExportStateRef.ownerOverlayCapture={owner:{},generation:1};layerExportStateRef.ownerOverlayCapture={owner:null,generation:2};};
  const scope={layerExportStateRef,layerExportState:{},requireConfirmedLayerExport:()=>true,Alert:{alert:()=>calls.push('alert')},
    scheduleGraphicRef:{current:{}},Dimensions:{get:()=>({width:320})},weekStart:new Date(0),iso:String,
    captureRef:async()=>{calls.push('capture');if(scenario==='capture')setOverlay();return 'file';},
    saveFileToDevice:async(_uri,_mime,_name,{authorize})=>{if(scenario==='save')setOverlay();if(authorize())calls.push('write');}};
  const handler=new Function(...Object.keys(scope),source+';return saveScheduleJpg;')(...Object.values(scope));
  await handler();
  assert.equal(calls.includes('capture'),scenario!=='active',scenario);
  assert.equal(calls.includes('write'),scenario==='normal',scenario);
 }
});

test('fresh granted reader defaults KAMAG ON only after current proof, while absent/denied grant never reads projection',async()=>{
 for(const granted of [true,false]){
  const h=mountedOwner(granted,'normal','android',{preference:null});
  try{const tree=await h.settle();
   assert.equal(h.readCount(),granted?1:0);
   assert.equal(!!h.layer(tree),granted);
   assert.equal(!!h.capture().owner,granted);
   assert.equal(h.preferenceWrites.length,0);
   assert.deepEqual(h.calls.slice(0,2),['/me','/owner-read/check?week=2027-01-04']);
   if(!granted){assert.equal(h.preferenceReads.length,1);const n=h.calls.length;await h.advance(30000);assert.equal(h.calls.length,n);}
  }finally{h.stop();}
 }
});

test('default grant auto-open respects explicit opt-out persisted by UID, revocation and foreground',async()=>{
 const preferences=new Map();
 const h=mountedOwner(true,'normal','android',{preferences});
 try{
  let tree=await h.settle();assert.equal(h.readCount(),1);
  h.button(tree,'Grafik właściciela i KAMAG').props.onPress();tree=await h.settle();
  assert.equal(h.layer(tree),null);assert.equal(h.capture().owner,null);assert.equal(preferences.get('owner-read-overlay-v1:employee-a'),'0');
  h.lifecycle('background');h.render();h.lifecycle('active');tree=await h.settle();assert.equal(h.readCount(),1);
  assert.equal(h.layer(tree),null);
  const reopened=mountedOwner(true,'normal','android',{preferences});
  try{tree=await reopened.settle();assert.equal(reopened.readCount(),0);reopened.button(tree,'Grafik właściciela i KAMAG').props.onPress();tree=await reopened.settle();assert.equal(reopened.readCount(),1);assert.equal(preferences.get('owner-read-overlay-v1:employee-a'),'1');
   reopened.grant(false);tree=await reopened.advance(5000);assert.equal(reopened.layer(tree),null);assert.equal(reopened.capture().owner,null);
   const calls=reopened.calls.length;await reopened.advance(30000);assert.equal(reopened.calls.length,calls);
  }finally{reopened.stop();}
 }finally{h.stop();}
});
test('default preference read or write failure is visible and fail closed for automatic reopening',async()=>{
 for(const error of ['preferenceError','writeError']){
  const h=mountedOwner(true,'normal','android',{preference:null,[error]:true});
  try{let tree=await h.settle();
   if(error==='writeError'){assert.equal(h.readCount(),1);h.button(tree,'Grafik właściciela i KAMAG').props.onPress();tree=await h.settle();}
   else assert.equal(h.readCount(),0);
   assert.match(h.textOf(tree),/Automatyczny podgląd wyłączony/);
   assert.equal(h.layer(tree),null);assert.equal(h.capture().owner,null);
   const before=h.readCount();h.lifecycle('background');h.render();h.lifecycle('active');tree=await h.settle();assert.equal(h.readCount(),before);assert.equal(h.layer(tree),null);
  }finally{h.stop();}
 }
});
test('hidden or unknown native initial grant does not dispatch until foreground and then rechecks before auto-open',async()=>{
 for(const initialState of ['background',null]){
 const h=mountedOwner(true,'normal','android',{preference:null,initialState});
 try{let tree=await h.settle();assert.equal(h.calls.length,0);assert.equal(h.layer(tree),null);
  h.lifecycle('active');tree=await h.settle();assert.equal(h.readCount(),1);assert.deepEqual(h.calls.slice(0,2),['/me','/owner-read/check?week=2027-01-04']);
 }finally{h.stop();}
 }
});

test('actual owner preference queue waits for durable newest write, isolates UID and fails closed on rejection/remount',async()=>{
 const writes=[],reads=[],stored=new Map(),deferred=[];
 const storage={getItem:async key=>{reads.push(key);return stored.get(key)??null;},setItem:(key,value)=>new Promise((resolve,reject)=>{writes.push([key,value]);deferred.push({resolve:()=>{stored.set(key,value);resolve();},reject});})};
 const modules={react:{},'react-native':{},'@react-native-async-storage/async-storage':storage,'./apiClient':{},'./ScheduleLayers':{},'./ownerRead.mjs':actualOwner};
 const out={};new Function('exports','require',ownerComponent+';exports.preferenceFixture={readOwnerPreference,writeOwnerPreference};')(out,n=>modules[n]);
 const {readOwnerPreference:read,writeOwnerPreference:write}=out.preferenceFixture;
 const tick=()=>new Promise(r=>setImmediate(r));
 const first=write('fixture-a',true);await tick();
 let appeared=false;const remount=read('fixture-a').then(v=>{appeared=true;return v;});
 await tick();assert.equal(appeared,false,'undurable enable must not open');
 const second=write('fixture-a',false);assert.deepEqual(await read('fixture-b'),{enabled:true,error:false});
 assert.deepEqual(reads,['owner-read-overlay-v1:fixture-b']);
 deferred[0].resolve();await first;await tick();assert.equal(appeared,false,'newer queued opt-out dominates');
 assert.deepEqual(writes,[['owner-read-overlay-v1:fixture-a','1'],['owner-read-overlay-v1:fixture-a','0']]);
 deferred[1].resolve();await second;assert.deepEqual(await remount,{enabled:false,error:false});
 const failed=write('fixture-a',true);const failedCheck=assert.rejects(failed);await tick();
 const afterFailure=read('fixture-a');deferred[2].reject(Error('storage failure'));await failedCheck;
 assert.deepEqual(await afterFailure,{enabled:false,error:true});
 assert.deepEqual(await read('fixture-a'),{enabled:false,error:true});
});

test('slow local durable preference resolves before fresh automatic grant check, without extra normal calls',async()=>{
 let release;const holdPreference=new Promise(r=>release=r);
 const h=mountedOwner(true,'normal','android',{preference:null,holdPreference});
 try{let tree=await h.settle();assert.deepEqual(h.calls,['/me']);assert.equal(h.readCount(),0);assert.equal(h.capture().owner,null);
  await h.advance(15000);assert.deepEqual(h.calls,['/me'],'no stale grant proof while local preference waits');
  release();tree=await h.settle();
  assert.deepEqual(h.calls,['/me','/owner-read/check?week=2027-01-04','/me','/owner-read?week=2027-01-04','/owner-read/check?week=2027-01-04']);
  assert.equal(h.readCount(),1);assert.ok(h.layer(tree));assert.ok(h.capture().owner);
 }finally{h.stop();}
});

test('delegated effective tile is one original row, with visible changed plan and no carry or private data',()=>{
 const week='2027-01-04';
 const row={startsAt:'2027-01-04T17:00Z',endsAt:'2027-01-05T05:00Z',actualStartsAt:'2027-01-04T17:30Z',actualEndsAt:'2027-01-05T05:30Z',uid:'private-uid',rates:999,notes:'PRIVATE',ownerKey:'private-key'};
 assert.deepEqual(actualOwner.buildOwnerEffectiveTileRows(week,{main:[{shift:1,warehouse:'PRIVATE',startsAt:'2027-01-04T07:00Z',endsAt:'2027-01-04T19:00Z'}],kamag:[row]}),[
  {date:'2027-01-04',slot:1,label:'KAMAG · fakt N',time:'18:30–06:30 +1',planText:'Plan: 2027-01-04 18:00 – 2027-01-05 06:00'}
 ]);
});
test('delegated effective plan-only, fact-only and legacy stay distinct; never infer or rejoin associations',()=>{
 const week='2027-01-04';
 const plan={startsAt:'2027-01-04T05:00Z',endsAt:'2027-01-04T17:00Z',actualStartsAt:null,actualEndsAt:null};
 const actual={startsAt:null,endsAt:null,actualStartsAt:'2027-01-04T05:00Z',actualEndsAt:'2027-01-04T17:00Z'};
 const legacy={startsAt:'2027-01-05T12:00Z',endsAt:'2027-01-05T13:00Z',actualStartsAt:'2027-01-05T12:00Z',actualEndsAt:'2027-01-05T14:00Z'};
 assert.deepEqual(actualOwner.buildOwnerEffectiveTileRows(week,{main:[],kamag:[plan,actual,legacy]}),[
  {date:'2027-01-04',slot:0,label:'KAMAG D',time:'06:00–18:00'},
  {date:'2027-01-04',slot:'gap',label:'KAMAG · fakt',time:'06:00–18:00'},
  {date:'2027-01-05',slot:'gap',label:'KAMAG · fakt',time:'13:00–15:00',planText:'Plan: 2027-01-05 13:00 – 2027-01-05 14:00'}
 ]);
 const both={...plan,actualStartsAt:plan.startsAt,actualEndsAt:plan.endsAt};
 assert.deepEqual(actualOwner.buildOwnerEffectiveTileRows(week,{main:[],kamag:[both,both]}),Array(2).fill({date:'2027-01-04',slot:0,label:'KAMAG · fakt D',time:'06:00–18:00'}));
});
test('delegated effective date is actual civil start, no carry into next week, DST and redaction remain valid',()=>{
 const week='2027-03-22';
 const prior={startsAt:'2027-03-21T17:00Z',endsAt:'2027-03-22T05:00Z'};
 const shifted={startsAt:'2027-03-26T17:00Z',endsAt:'2027-03-27T05:00Z',actualStartsAt:'2027-03-27T17:00Z',actualEndsAt:'2027-03-28T04:00Z'};
 const sunday={startsAt:null,endsAt:null,actualStartsAt:'2027-03-28T16:00Z',actualEndsAt:'2027-03-29T04:00Z'};
 assert.deepEqual(actualOwner.buildOwnerEffectiveTileRows(week,{main:[],kamag:[prior,shifted,sunday]}),[
  {date:'2027-03-27',slot:1,label:'KAMAG · fakt N',time:'18:00–06:00 +1',planText:'Plan: 2027-03-26 18:00 – 2027-03-27 06:00'},
  {date:'2027-03-28',slot:'gap',label:'KAMAG · fakt',time:'18:00–06:00 +1'}
 ]);
 assert.deepEqual(actualOwner.buildOwnerEffectiveTileRows(week,{main:[],kamag:[]}),[]);
});
test('delegated effective tile rejects invalid or incomplete visible ranges before any display',()=>{
 const week='2027-01-04',base={startsAt:'2027-01-04T05:00Z',endsAt:'2027-01-04T17:00Z'};
 for(const row of [{...base,actualStartsAt:'2027-01-04T06:00Z'},{...base,actualStartsAt:'2027-01-04T06:00Z',actualEndsAt:'2027-01-04T05:00Z'},{startsAt:null,endsAt:null},{...base,startsAt:'invalid'},null]){
  assert.throws(()=>actualOwner.buildOwnerEffectiveTileRows(week,{main:[],kamag:[row]}),/OWNER_READ_INVALID_DATA/);
 }
});
