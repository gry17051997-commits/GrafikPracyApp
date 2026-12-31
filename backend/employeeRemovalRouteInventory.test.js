import test from 'node:test';
import assert from 'node:assert/strict';
import * as actual from './employeeRemovalSchema.js';
const {verifiedRemovalSchema,verifiedRouteDefaults,verifiedRouteChecks}=actual;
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

test('command-v1 reviewed ledger and command CHECK inventory rejects missing/altered/unvalidated constraints',async()=>{
const rows=[["gps_trip_legacy_fences","gps_trip_legacy_fences_generation_check","generation > 0"],["gps_trip_suppressions","gps_trip_suppressions_trip_anchor_id_check","trip_anchor_id > 0"],["gps_trip_suppressions","gps_trip_suppressions_evidence_check","jsonb_typeof(evidence) = 'object'::text"],["gps_trip_suppressions","gps_trip_suppressions_membership_fingerprint_check","membership_fingerprint ~ '^[0-9a-f]{64}$'::text"],["gps_trip_suppressions","gps_trip_suppressions_selection_fingerprint_check","selection_fingerprint ~ '^[0-9a-f]{64}$'::text"],["gps_trip_suppressions","gps_trip_suppressions_source_snapshot_revision_check","source_snapshot_revision ~ '^[0-9a-f]{64}$'::text"],["gps_trip_suppressions","gps_trip_suppressions_group_source_revision_check","group_source_revision ~ '^[0-9a-f]{64}$'::text"],["gps_trip_suppressions","gps_trip_suppressions_geofence_revision_check","geofence_revision ~ '^[0-9a-f]{64}$'::text"],["gps_trip_suppressions","gps_trip_suppressions_generator_revision_check","generator_revision ~ '^[0-9a-f]{64}$'::text"],["gps_trip_suppressions","gps_trip_suppressions_revision_check","revision > 0"],["gps_trip_suppressions","gps_trip_suppressions_check","ended_at >= started_at"],["gps_trip_suppressions","gps_trip_suppressions_check1","restored_by IS NULL AND restored_at IS NULL OR restored_by IS NOT NULL AND restored_at IS NOT NULL AND restored_at >= created_at"],["gps_trip_suppression_commands","gps_trip_suppression_commands_intent_check","jsonb_typeof(intent) = 'object'::text"],["gps_trip_suppression_commands","gps_trip_suppression_commands_command_digest_check","command_digest ~ '^[0-9a-f]{64}$'::text"],["gps_trip_suppression_commands","gps_trip_suppression_commands_state_check","state = ANY (ARRAY['pending'::text, 'committed'::text, 'rejected'::text, 'cancelled'::text])"],["gps_trip_suppression_commands","gps_trip_suppression_commands_outcome_check","outcome IS NULL OR jsonb_typeof(outcome) = 'object'::text"],["gps_trip_suppression_commands","gps_trip_suppression_commands_check","state = 'pending'::text AND outcome IS NULL AND terminal_at IS NULL OR state <> 'pending'::text AND outcome IS NOT NULL AND terminal_at IS NOT NULL AND terminal_at >= created_at"],["gps_trip_suppression_commands","gps_trip_suppression_commands_terminal_audit","state = 'pending'::text AND terminal_actor_id IS NULL AND terminal_reason IS NULL OR state <> 'pending'::text AND terminal_actor_id IS NOT NULL AND terminal_reason IS NOT NULL AND (terminal_reason = 'origin-command'::text AND terminal_actor_id = actor_id OR terminal_reason = 'orphan-inactive'::text AND state = 'cancelled'::text AND terminal_actor_id <> actor_id)"]].map(([relname,conname,expression])=>({relname,conname,expression,convalidated:true,conislocal:true,connoinherit:false,coninhcount:0,condeferrable:false,condeferred:false}));
const check=rows=>verifiedRouteChecks({query:async()=>({rows})});
assert.equal(await check(rows),true);assert.equal(await check(rows.slice(0,-1)),false);assert.equal(await check(rows.map(r=>r.conname.endsWith('terminal_audit')?{...r,expression:'true'}:r)),false);assert.equal(await check(rows.map(r=>r.conname.endsWith('terminal_audit')?{...r,convalidated:false}:r)),false);assert.equal(await check([...rows,{...rows[0],conname:'unexpected'}]),false);
});