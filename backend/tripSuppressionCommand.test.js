import test from 'node:test';
import assert from 'node:assert/strict';
import * as actual from './tripSuppressionCommand.js';
const key='11111111-1111-4111-8111-111111111111',vehicle='22222222-2222-4222-8222-222222222222',actor='33333333-3333-4333-8333-333333333333',ledger='44444444-4444-4444-8444-444444444444';
const otherAdmin='55555555-5555-4555-8555-555555555555';
const hash='a'.repeat(64),hide={kind:'hide',tripId:'trip-20',range:'recent',selectionRevision:hash};
test('trusted canonical command exact keys, scope and no private fields',()=>{
 assert.equal(typeof actual.canonicalCommand,'function');
 const first=actual.canonicalCommand({commandId:key,actorId:actor,vehicleId:vehicle},hide);
 assert.equal(first?.digest?.length,64);assert.deepEqual(first?.intent,hide);
 assert.equal(actual.canonicalCommand({commandId:key,actorId:actor,vehicleId:vehicle},{...hide,tokenHash:hash}),null);
 assert.equal(actual.canonicalCommand({commandId:key,actorId:actor,vehicleId:vehicle},{...hide,selectionRevision:'client-only'}),null);
 assert.equal(actual.canonicalCommand({commandId:key,actorId:actor,vehicleId:vehicle},{...hide,tripId:'trip-0'}),null);
 const changed=actual.canonicalCommand({commandId:key,actorId:actor,vehicleId:vehicle},{...hide,range:'older'});
 assert.notEqual(changed.digest,first.digest);
 assert.notEqual(actual.canonicalCommand({commandId:key,actorId:vehicle,vehicleId:actor},hide).digest,first.digest);
});
test('restore needs exact distinct command ID and ledger CAS, not hide proof',()=>{
 const restore={kind:'restore',suppressionId:ledger,expectedRevision:'1',tripId:'trip-20'};
 assert.deepEqual(actual.canonicalCommand({commandId:key,actorId:actor,vehicleId:vehicle},restore)?.intent,restore);
 for(const wrong of [{...restore,expectedRevision:'2'},{...restore,suppressionId:key},{...restore,range:'older'},{...restore,tripId:'trip-0'}])
   assert.equal(actual.canonicalCommand({commandId:key,actorId:actor,vehicleId:vehicle},wrong),null);
});
test('neutral gate is monotonic, never exposes rows or guesses invalid database data',()=>{
 assert.deepEqual(actual.parseCommandGate({count:'0',generation:'0',pending:'0'}),{pending:false,revision:'0'});
 assert.deepEqual(actual.parseCommandGate({count:'1',generation:'1',pending:'1'}),{pending:true,revision:'1'});
 assert.deepEqual(actual.parseCommandGate({count:'1',generation:'2',pending:'0'}),{pending:false,revision:'2'});
 assert.deepEqual(actual.parseCommandGate({count:'2',generation:'3',pending:'1'}),{pending:true,revision:'3'});
 for(const wrong of [{count:'1',generation:'1',pending:'0'},{count:'2',generation:'2',pending:'2'},{count:'1',generation:2,pending:'0'},null])
  assert.throws(()=>actual.parseCommandGate(wrong),/ROUTE_COMMAND_GATE_UNVERIFIED/);
});
test('terminal outcome only whitelisted exact result; unknown or retry conflict never terminal',()=>{
 const row={id:key,vehicle_id:vehicle,intent:hide};
 const ack={status:200,body:{ok:true,id:key,vehicleId:vehicle,tripId:'trip-20',revision:'1',restored:false}};
 assert.deepEqual(actual.terminalCommandOutcome(row,ack),{state:'committed',outcome:ack.body});
 assert.equal(actual.terminalCommandOutcome(row,{...ack,body:{...ack.body,vehicleId:actor}}),null);
 assert.equal(actual.terminalCommandOutcome(row,{...ack,body:{...ack.body,token:hash}}),null);
 assert.deepEqual(actual.terminalCommandOutcome(row,{status:409,body:{error:'ROUTE_SELECTION_STALE'}}),{state:'rejected',outcome:{error:'ROUTE_SELECTION_STALE'}});
 for(const outcome of [{status:409,body:{error:'ROUTE_WRITE_CONFLICT'}},{status:429,body:{error:'ROUTE_LIMIT'}},{status:503,body:{error:'UNAVAILABLE'}},{status:409,body:{error:'ROUTE_SELECTION_STALE',token:hash}}])assert.equal(actual.terminalCommandOutcome(row,outcome),null);
});

// State-bearing transaction adapter for local deterministic control-flow checks.
// It deliberately does not emulate PostgreSQL concurrency; the separate PG
// fixture is authoritative for isolation, locks and unique-index behavior.
function fixture(){
 let committed={rows:new Map(),effects:0},tokens=new Set(['a'.repeat(64),'b'.repeat(64)]),calls=[],expireAtVehicle=null,roles=new Map([[actor,{role:'admin',disabled:false}],[otherAdmin,{role:'admin',disabled:false}]]);
 tokens.add('c'.repeat(64));
 const clone=value=>structuredClone(value);
 const pool={connect:async()=>{
  let state,save;
  return {release(){},async query(sql,p=[]){
   calls.push(sql);sql=sql.replace(/\s+/g,' ').trim();
   if(sql.startsWith('BEGIN ')){state=clone(committed);return {rows:[]};}
   if(sql==='COMMIT'){committed=clone(state);return {rows:[]};}
   if(sql==='ROLLBACK'||sql.startsWith('SET LOCAL '))return {rows:[]};
   if(sql.startsWith('SAVEPOINT ')){save=clone(state);return {rows:[]};}
   if(sql.startsWith('ROLLBACK TO SAVEPOINT ')){state=clone(save);return {rows:[]};}
   if(sql.startsWith('RELEASE SAVEPOINT '))return {rows:[]};
   if(sql.startsWith('SELECT u.id FROM users'))return {rows:roles.get(p[0])?.role==='admin'&&!roles.get(p[0]).disabled&&tokens.has(p[1])?[{id:p[0]}]:[]};
   if(sql.startsWith('SELECT id,role,disabled FROM users'))return {rows:p[0].map(id=>({id,...roles.get(id)}))};
   if(sql.startsWith('SELECT id,actor_id FROM gps_trip_suppression_commands'))return {rows:[...state.rows.values()].filter(r=>r.vehicle_id===p[0]&&r.state==='pending').map(r=>({id:r.id,actor_id:r.actor_id}))};
   if(sql.startsWith('SELECT COUNT(*)::text')){let rows=[...state.rows.values()].filter(r=>r.vehicle_id===p[0]),pending=rows.filter(r=>r.state==='pending').length;return {rows:[{count:String(rows.length),generation:String(rows.length*2-pending),pending:String(pending)}]};}
   if(sql.startsWith('SELECT id FROM vehicles')){if(expireAtVehicle){tokens.delete(expireAtVehicle);expireAtVehicle=null;}return {rows:p[0]===vehicle?[{id:vehicle}]:[]};}
   if(sql.startsWith('INSERT INTO gps_trip_legacy_fences'))return {rows:[{generation:'1'}]};
   if(sql.startsWith('SELECT * FROM gps_trip_suppression_commands WHERE id='))return {rows:state.rows.has(p[0])?[state.rows.get(p[0])]:[]};
   if(sql.startsWith('SELECT * FROM gps_trip_suppression_commands WHERE vehicle_id='))return {rows:[...state.rows.values()].filter(r=>r.vehicle_id===p[0]&&r.state==='pending')};
   if(sql.startsWith('INSERT INTO gps_trip_suppression_commands')){
    const row={id:p[0],actor_id:p[1],vehicle_id:p[2],intent:JSON.parse(p[3]),command_digest:p[4],state:'pending',outcome:null,terminal_at:null,terminal_actor_id:null,terminal_reason:null};
    state.rows.set(row.id,row);return {rows:[row]};
   }
   if(sql.startsWith('UPDATE gps_trip_suppression_commands')){
    const row=state.rows.get(p[0]);if(row.state!=='pending')return {rows:[]};
    Object.assign(row,{state:p[1],outcome:JSON.parse(p[2]),terminal_at:new Date(1),terminal_actor_id:p[3],terminal_reason:p[4]});return {rows:[row]};
   }
   if(sql==='fixture effect'){state.effects++;return {rows:[]};}
   throw Error('unexpected fixture query '+sql);
  }};
 }};
 const scope=(id=key,tokenHash='a'.repeat(64))=>({commandId:id,actorId:actor,vehicleId:vehicle,tokenHash});
 const reserve=(ctx=scope(),verify=async(_q,_s,p)=>p)=>actual.reserveRouteCommand(pool,{...ctx,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},hide,verify);
 const exec=(ctx=scope(),outcome)=>actual.executeRouteCommand(pool,{...ctx,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'},outcome);
 const cancel=ctx=>actual.cancelRouteCommand(pool,{...ctx,confirmation:'CANCEL_ONE_ROUTE_COMMAND'});
 const effect=async(q,_p,s)=>{await q('fixture effect');return {status:200,body:{ok:true,id:s.commandId,vehicleId:vehicle,tripId:'trip-20',revision:'1',restored:false}};};
 return {pool,scope,reserve,exec,cancel,effect,committed:()=>committed,calls,tokens,roles,expireAtVehicle:token=>expireAtVehicle=token};
}
test('reservation ACK loss, another current session recovers exact ID, execute replay once',async()=>{
 const f=fixture();assert.equal((await f.reserve()).body.command.state,'pending');
 const recovered=await actual.findOwnPendingRouteCommand(f.pool,f.scope(key,'b'.repeat(64)));
 assert.equal(recovered.body.command.id,key);assert.ok(!JSON.stringify(recovered).includes('selectionRevision'));
 assert.equal((await f.exec(f.scope(key,'b'.repeat(64)),f.effect)).body.command.state,'committed');
 assert.equal((await f.exec(f.scope(),f.effect)).body.command.state,'committed');assert.equal(f.committed().effects,1);
});
test('unknown outcome rolls back effect; cancellation fences all late attempts',async()=>{
 const f=fixture();await f.reserve();
 await assert.rejects(f.exec(f.scope(),async(q)=>{await q('fixture effect');return {status:503,body:{error:'UNAVAILABLE'}};}),/ROUTE_COMMAND_OUTCOME_UNVERIFIED/);
 assert.equal(f.committed().effects,0);assert.equal(f.committed().rows.get(key).state,'pending');
 assert.equal((await f.cancel(f.scope())).body.command.state,'cancelled');
 assert.equal((await f.exec(f.scope(),f.effect)).body.command.state,'cancelled');assert.equal(f.committed().effects,0);
});
test('verifier cannot persist effect on refusal; deterministic rejection rolls back effect before terminal',async()=>{
 const f=fixture();const rejected=await f.reserve(f.scope(),async(q)=>{await q('fixture effect');return null;});
 assert.equal(rejected.status,409);assert.equal(f.committed().effects,0);assert.equal(f.committed().rows.size,0);
 await f.reserve();const result=await f.exec(f.scope(),async(q)=>{await q('fixture effect');return {status:409,body:{error:'ROUTE_SELECTION_STALE'}};});
 assert.equal(result.body.command.state,'rejected');assert.equal(f.committed().effects,0);
});
test('expired actor after callback rolls back the effect and command remains pending',async()=>{
 const f=fixture();await f.reserve();
 await assert.rejects(f.exec(f.scope(),async(q,p,s)=>{const result=await f.effect(q,p,s);f.tokens.delete(s.tokenHash);return result;}),/ROUTE_COMMAND_AUTH_CHANGED/);
 assert.equal(f.committed().effects,0);assert.equal(f.committed().rows.get(key).state,'pending');
});

test('restore acknowledgement must match the server-verified original ledger trip anchor',()=>{
 const intent={kind:'restore',suppressionId:ledger,expectedRevision:'1',tripId:'trip-20'},row={id:key,vehicle_id:vehicle,intent};
 const ack={status:200,body:{ok:true,id:ledger,vehicleId:vehicle,tripId:'trip-21',revision:'2',restored:true}};
 assert.equal(actual.terminalCommandOutcome(row,ack),null);
 assert.deepEqual(actual.terminalCommandOutcome(row,{...ack,body:{...ack.body,tripId:'trip-20'}}),
 {state:'committed',outcome:{...ack.body,tripId:'trip-20'}});
});
for(const [name,terminal,action] of [
 ['find pending',false,(f,c)=>actual.findOwnPendingRouteCommand(f.pool,c)],
 ['get own command',false,(f,c)=>actual.getOwnRouteCommand(f.pool,c)],
 ['reserve existing replay',false,(f,c)=>f.reserve(c)],
 ['execute terminal replay',true,(f,c)=>f.exec(c,f.effect)],
 ['cancel terminal replay',true,(f,c)=>f.cancel(c)]
])test('expired session during vehicle lock denies '+name,async()=>{
 const f=fixture();await f.reserve();if(terminal)await f.exec(f.scope(),f.effect);
 const before=f.committed().effects,scope=f.scope(key,'b'.repeat(64));f.expireAtVehicle(scope.tokenHash);
 const result=await action(f,scope);assert.equal(result.status,403);assert.deepEqual(result.body,{error:'ADMIN_REQUIRED'});
 assert.equal(f.committed().effects,before);
});

test('neutral orphan cancellation rejects still eligible origin and fences inactive origin without private intent',async()=>{
 const f=fixture();await f.reserve();const scope={actorId:otherAdmin,vehicleId:vehicle,tokenHash:'c'.repeat(64),confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:'1'};
 assert.equal((await actual.cancelOrphanRouteCommand(f.pool,scope)).status,409);
 f.roles.set(actor,{role:'employee',disabled:false});
 assert.equal((await actual.cancelOrphanRouteCommand(f.pool,{...scope,expectedRevision:'0'})).status,409);
 const done=await actual.cancelOrphanRouteCommand(f.pool,scope);assert.deepEqual(done,{status:200,body:{pending:false,revision:'2',cancelled:true}});
 assert.equal(f.committed().rows.get(key).terminal_actor_id,otherAdmin);assert.equal(f.committed().rows.get(key).terminal_reason,'orphan-inactive');
 f.roles.set(actor,{role:'admin',disabled:false});
 assert.equal((await f.exec(f.scope(),f.effect)).body.command.state,'cancelled');assert.equal(f.committed().effects,0);
});
test('foreign command id rejected and expired canceller cannot fence',async()=>{
 const f=fixture();await f.reserve();f.roles.set(actor,{role:'admin',disabled:true});
 const scope={actorId:otherAdmin,vehicleId:vehicle,tokenHash:'c'.repeat(64),confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:'1'};
 assert.equal((await actual.cancelOrphanRouteCommand(f.pool,{...scope,commandId:key})).status,400);
 f.expireAtVehicle(scope.tokenHash);
 assert.equal((await actual.cancelOrphanRouteCommand(f.pool,scope)).status,403);
 assert.equal(f.committed().rows.get(key).state,'pending');
});
