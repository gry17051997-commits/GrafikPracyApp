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
