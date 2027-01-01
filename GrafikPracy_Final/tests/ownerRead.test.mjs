import test from 'node:test';
import assert from 'node:assert/strict';
import {readOnce,formatRange} from '../ownerRead.mjs';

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

function mountedOwner(initialGrant=false){
  let cursor=0,now=0,grant=initialGrant,revision='r1',appListener,token='session-a';
  let user={uid:'employee-a',role:'employee'},me=user;
  const cells=[],effects=[],timers=new Map(),calls=[];
  const same=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
  const react={
    useState(initial){const i=cursor++;if(!(i in cells))cells[i]=typeof initial==='function'?initial():initial;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){let next={deps};cells[i]=next;effects.push(()=>{old?.cleanup?.();next.cleanup=fn();});}},
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const native={Text:'Text',View:'View',TouchableOpacity:'TouchableOpacity',AppState:{currentState:'active',addEventListener(_evt,fn){appListener=fn;return {remove(){appListener=null;}};}}};
  const data={main:[{warehouse:'FIXTURE MAG',shift:1,startsAt:'2027-01-04T07:00Z',endsAt:'2027-01-04T17:00Z'}],kamag:[{
    startsAt:'2027-01-05T05:00Z',endsAt:'2027-01-05T17:00Z',actualStartsAt:'2027-01-05T05:15Z',actualEndsAt:'2027-01-05T16:30Z'}]};
  const api=async(path,options)=>{
    calls.push(path);
    assert.equal(options.expectedToken,token);
    if(path==='/me')return {user:me};
    if(!grant)throw Error('403');
    if(path==='/owner-read/check?week=2027-01-04')return {ok:true,revision};
    if(path==='/owner-read?week=2027-01-04')return data;
    throw Error('unexpected path '+path);
  };
  const clock={now:()=>now,set:(fn,delay)=>{timers.set(fn,now+delay);return fn;},clear:id=>timers.delete(id)};
  const mods={react,'react-native':native,'@react-native-async-storage/async-storage':{getItem:async()=>token},
    './apiClient':{api,API_TOKEN_KEY:'fixture'},'./ownerRead.mjs':{readOnce,formatRange,watchOwner:args=>watchOwner({...args,clock})}};
  const out={};new Function('exports','require',ownerComponent)(out,name=>mods[name]);
  const render=()=>{cursor=0;const r=out.default({user,week:'2027-01-04'});effects.splice(0).forEach(fn=>fn());return r;};
  const tick=()=>new Promise(r=>setImmediate(r));
  const settle=async()=>{let tree=render();for(let i=0;i<5;i++){await tick();tree=render();}return tree;};
  function flat(x){if(Array.isArray(x))return x.flatMap(flat);if(!x||typeof x!=='object')return [];return [x,...flat(x.children)];}
  function textOf(x){if(Array.isArray(x))return x.map(textOf).join(' ');if(!x)return '';if(typeof x==='object')return textOf(x.children);return String(x);}
  const button=(tree,label)=>flat(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
  return {render,settle,button,textOf,calls,readCount:()=>calls.filter(x=>x.startsWith('/owner-read?')).length,
    grant:value=>{grant=value;revision+='x';}, advance:async ms=>{now+=ms;for(const [fn,time] of [...timers])if(time<=now&&timers.delete(fn))fn();return settle();},
    lifecycle:state=>{native.AppState.currentState=state;appListener?.(state);},
    switchSession:()=>{token='session-b';user={uid:'employee-b',role:'employee'};me={uid:'different',role:'employee'};},
    stop:()=>{for(const cell of cells)cell?.cleanup?.();}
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
    assert.match(h.textOf(tree),/FIXTURE MAG/);
    assert.match(h.textOf(tree),/KAMAG plan.*05\.01 06:00.*05\.01 18:00/);
    assert.match(h.textOf(tree),/KAMAG wykonanie.*05\.01 06:15.*05\.01 17:30/);
    assert.equal(h.readCount(),1);
    h.grant(false);tree=await h.advance(5000);
    assert.doesNotMatch(h.textOf(tree),/FIXTURE MAG|KAMAG plan|KAMAG wykonanie/);
    assert.ok(h.button(tree,'Sprawdź dostęp do grafiku właściciela i KAMAG'));
  }finally{h.stop();}
});

test('mounted initial grant is discoverable but reads only on intentional open; background and identity change clear projection',async()=>{
  const h=mountedOwner(true);
  try {
    let tree=await h.settle();assert.equal(h.readCount(),0);
    const open=h.button(tree,'Grafik właściciela i KAMAG');assert.ok(open);open.props.onPress();tree=await h.settle();
    assert.match(h.textOf(tree),/KAMAG plan/);assert.equal(h.readCount(),1);
    h.lifecycle('background');tree=h.render();assert.doesNotMatch(h.textOf(tree),/KAMAG plan|FIXTURE MAG/);
    h.lifecycle('active');tree=await h.settle();assert.equal(h.readCount(),1,'foreground does not reopen without intent');
    const again=h.button(tree,'Grafik właściciela i KAMAG');assert.ok(again);again.props.onPress();tree=await h.settle();
    assert.match(h.textOf(tree),/KAMAG wykonanie/);
    h.switchSession();tree=h.render();assert.doesNotMatch(h.textOf(tree),/KAMAG plan|FIXTURE MAG/);
    tree=await h.settle();assert.doesNotMatch(h.textOf(tree),/KAMAG plan|FIXTURE MAG/);
  }finally{h.stop();}
});
