import test from 'node:test';
import assert from 'node:assert/strict';
import {kamagOwner,overlaps,kamagPay} from './kamagPolicy.js';
const id='12345678-1234-1234-1234-123456789abc';
test('identity from authenticated DB row, never body or personKey',()=>{
  assert.equal(kamagOwner({id,role:'admin',disabled:false,person_key:''}),id);
  assert.equal(kamagOwner({id,role:'employee',disabled:false}),id);
  for(const u of [null,{id,role:'locator',disabled:false},{id,role:'employee',disabled:true},{id,role:'employee'},{id:'P',role:'employee',disabled:false}]) assert.equal(kamagOwner(u),null);
});
test('half-open overlap symmetric, adjacent allowed, cross-midnight',()=>{
  const a={start:Date.UTC(2026,11,27,22),end:Date.UTC(2026,11,28,6)};
  const b={start:Date.UTC(2026,11,28,5),end:Date.UTC(2026,11,28,7)};
  assert.equal(overlaps(a,b),true);assert.equal(overlaps(b,a),true);
  assert.equal(overlaps(a,{start:a.end,end:a.end+1}),false);
  assert.throws(()=>overlaps(a,{start:NaN,end:1}),/INVALID_INTERVAL/);
});
test('individual snapshot integer grosz and explicit overtime only',()=>{
  assert.equal(kamagPay({shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:90}),42500);
  assert.equal(kamagPay({shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:0}),38000);
  assert.throws(()=>kamagPay({shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:-1}),/INVALID_OVERTIME/);
});
