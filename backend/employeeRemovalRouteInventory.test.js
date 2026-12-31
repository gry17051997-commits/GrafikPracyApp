import test from 'node:test';
import assert from 'node:assert/strict';
import * as actual from './employeeRemovalSchema.js';
const {verifiedRemovalSchema,verifiedRouteDefaults}=actual;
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

test('command-v1 exact reviewed defaults deny revived provenance and all altered route-table defaults',async()=>{
 const rows=[
  {relname:'users',attname:'deletion_eligible',expression:'false'},
  {relname:'gps_trip_suppressions',attname:'created_at',expression:'now()'},
  {relname:'gps_trip_suppressions',attname:'revision',expression:'1'},
  {relname:'gps_trip_suppression_commands',attname:'state',expression:"'pending'::text"},
  {relname:'gps_trip_suppression_commands',attname:'created_at',expression:'clock_timestamp()'}
 ];
 const check=rows=>verifiedRouteDefaults({query:async()=>({rows})});
 assert.equal(await check(rows),true);
 assert.equal(await check(rows.map(r=>r.attname==='deletion_eligible'?{...r,expression:'true'}:r)),false);
 assert.equal(await check(rows.map(r=>r.attname==='revision'?{...r,expression:'99'}:r)),false);
 assert.equal(await check(rows.slice(1)),false);
 assert.equal(await check([...rows,{relname:'gps_trip_suppression_commands',attname:'intent',expression:"'{}'::jsonb"}]),false);
});
