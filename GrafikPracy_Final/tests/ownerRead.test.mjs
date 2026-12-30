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
