import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
test('unrecognized internal inventory mode denies without catalog or DDL admission',async()=>{
 let queries=0;assert.equal(await verifiedRemovalSchema({query:async()=>{queries++;throw Error('must not query');}},'unreviewed'),false);assert.equal(queries,0);
});
test('explicit reviewed command mode locks ledger and command; default baseline does not',async()=>{
 for(const mode of [undefined,'command-v1']){
  let statements=[];const client={query:async sql=>{statements.push(sql);return {rows:[]};}};
  assert.equal(await verifiedRemovalSchema(client,mode),false);
  assert.equal(statements[0].includes('gps_trip_suppressions'),mode==='command-v1');
  assert.equal(statements[0].includes('gps_trip_suppression_commands'),mode==='command-v1');
 }
});
