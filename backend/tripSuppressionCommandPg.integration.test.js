import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import * as actual from './tripSuppressionCommand.js';
const safeDb=(()=>{
  if(!process.env.GPS_TEST_DATABASE_URL)return null;
  const u=new URL(process.env.GPS_TEST_DATABASE_URL);
  return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;
})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('durable command reservation and atomic fence in isolated PostgreSQL', {skip:!safeDb,timeout:60000},async t=>{
  const {default:pg}=await import('pg'),root=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
  const schema='route_command_'+randomUUID().replaceAll('-','');
  await root.query('CREATE SCHEMA '+schema);const u=new URL(safeDb);
  u.searchParams.set('sslmode','disable');u.searchParams.set('options','-c search_path='+schema);
  const bUrl=new URL(u);const applicationName=schema+'_second';bUrl.searchParams.set('application_name',applicationName);
  const a=new pg.Pool({connectionString:u.toString(),ssl:false}),b=new pg.Pool({connectionString:bUrl.toString(),ssl:false});
  t.after(async()=>{await a.end();await b.end();await root.query('DROP SCHEMA '+schema+' CASCADE');await root.end();});
  await a.query(`CREATE TABLE users(id UUID PRIMARY KEY,role TEXT NOT NULL,disabled BOOLEAN NOT NULL DEFAULT false);
    CREATE TABLE vehicles(id UUID PRIMARY KEY,active BOOLEAN NOT NULL DEFAULT true);
    CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES users(id),expires_at TIMESTAMPTZ NOT NULL);
    CREATE TABLE fixture_effects(command_id UUID PRIMARY KEY, value TEXT NOT NULL);`);
  const migration=await readFile(new URL('./migrations/224-trip-suppression-commands.sql',import.meta.url),'utf8');
  await a.query(migration);
  const owner=randomUUID(),other=randomUUID(),emp=randomUUID(),vehicleId=randomUUID(),otherVehicle=randomUUID(),tok1=hash('a'),tok2=hash('b'),otherTok=hash('other'),empTok=hash('employee');
  for(const [id,role] of [[owner,'admin'],[other,'admin'],[emp,'employee']])await a.query('INSERT INTO users(id,role) VALUES($1,$2)',[id,role]);
  for(const id of [vehicleId,otherVehicle])await a.query('INSERT INTO vehicles(id) VALUES($1)',[id]);
  for(const [id,tok] of [[owner,tok1],[owner,tok2],[other,otherTok],[emp,empTok]])
    await a.query("INSERT INTO sessions VALUES($1,$2,NOW()+INTERVAL '1 day')",[tok,id]);
  const historic=randomUUID(),historicIntent={kind:'hide',tripId:'trip-20',range:'recent',selectionRevision:hash('historic')};
  const historicCanonical=actual.canonicalCommand({commandId:historic,actorId:owner,vehicleId:otherVehicle},historicIntent);
  await a.query("INSERT INTO gps_trip_suppression_commands(id,actor_id,vehicle_id,intent,command_digest,state,outcome,created_at,terminal_at) VALUES($1,$2,$3,$4::jsonb,$5,'cancelled','{\"error\":\"ROUTE_COMMAND_CANCELLED\"}'::jsonb,NOW(),NOW())",[historic,owner,otherVehicle,JSON.stringify(historicIntent),historicCanonical.digest]);
  const actorMigration=await readFile(new URL('./migrations/224-trip-suppression-command-actors.sql',import.meta.url),'utf8');
  await a.query(actorMigration);await a.query(migration);await a.query(actorMigration);
  const old=(await a.query('SELECT terminal_actor_id,terminal_reason,state FROM gps_trip_suppression_commands WHERE id=$1',[historic])).rows[0];
  assert.deepEqual(old,{terminal_actor_id:owner,terminal_reason:'origin-command',state:'cancelled'});
  const ctx=(commandId,tokenHash=tok1,actorId=owner,vehicle=vehicleId)=>({commandId,tokenHash,actorId,vehicleId:vehicle});
  const gate=()=>actual.readCommandGate((q,p)=>a.query(q,p),vehicleId);
  const intent={kind:'hide',tripId:'trip-20',range:'recent',selectionRevision:hash('server-evidence')};
  const verified=async(_query,_ctx,proposed)=>proposed; // Trusted synthetic proof verifier, not public API.
  const reserve=(pool,c,proposal=intent,verify=verified)=>actual.reserveRouteCommand(pool,{...c,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},proposal,verify);
  const cancel=(pool,c)=>actual.cancelRouteCommand(pool,{...c,confirmation:'CANCEL_ONE_ROUTE_COMMAND'});
  const execute=(pool,c,apply)=>actual.executeRouteCommand(pool,{...c,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'},apply);
  const count=async()=>Number((await a.query('SELECT COUNT(*) AS n FROM fixture_effects')).rows[0].n);
  const result=async(query,command,scope)=>{await query('INSERT INTO fixture_effects VALUES($1,$2)',[scope.commandId,'applied']);
    return {status:200,body:{ok:true,id:command.kind==='hide'?scope.commandId:command.suppressionId,vehicleId:scope.vehicleId,tripId:command.tripId||'trip-20',revision:command.kind==='hide'?'1':'2',restored:command.kind==='restore'}};};
  const key1=randomUUID(),c1=ctx(key1),second=ctx(key1,tok2);
  assert.deepEqual(await gate(),{pending:false,revision:'0'});
  assert.equal((await actual.reserveRouteCommand(a,{...c1,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},intent)).status,400);
  assert.deepEqual(await gate(),{pending:false,revision:'0'});
  assert.equal((await reserve(a,c1)).status,200); // ACK intentionally discarded, second session discovers durable command.
  assert.deepEqual(await gate(),{pending:true,revision:'1'});assert.equal(await count(),0);
  const own=await actual.findOwnPendingRouteCommand(b,second);assert.equal(own.body.command.id,key1);assert.equal(own.body.command.state,'pending');
  assert.doesNotMatch(JSON.stringify(own),/tokenHash|selectionRevision|commandDigest|server-evidence/);
  const foreign=await actual.findOwnPendingRouteCommand(b,ctx(key1,otherTok,other));assert.deepEqual(foreign.body,{pending:true,command:null});
  assert.equal((await actual.findOwnPendingRouteCommand(b,ctx(key1,empTok,emp))).status,403);
  assert.equal((await actual.getOwnRouteCommand(b,ctx(key1,otherTok,other))).status,404);
  assert.equal((await reserve(a,ctx(randomUUID()))).status,409);
  assert.equal((await reserve(b,second,{...intent,range:'older'})).status,409);
  assert.equal((await reserve(b,second)).body.command.id,key1);
  assert.equal((await execute(a,c1,undefined)).status,400);
  const applySlow=async(...args)=>{await delay(60);return result(...args);};
  const both=await Promise.all([execute(a,c1,applySlow),execute(b,second,result)]);
  assert.equal(both[0].body.command.state,'committed');assert.equal(both[1].body.command.state,'committed');assert.equal(await count(),1);
  assert.deepEqual(await gate(),{pending:false,revision:'2'});
  assert.equal((await cancel(b,second)).body.command.state,'committed');
  const key2=randomUUID(),c2=ctx(key2);
  assert.equal((await reserve(a,c2)).status,200);
  assert.equal((await cancel(b,ctx(key2,tok2))).body.command.state,'cancelled');
  assert.equal((await execute(a,c2,result)).body.command.state,'cancelled');assert.equal(await count(),1);
  assert.deepEqual(await gate(),{pending:false,revision:'4'});
  const key3=randomUUID(),c3=ctx(key3);
  assert.equal((await reserve(a,c3)).status,200);
  const racing=await Promise.all([execute(a,c3,applySlow),cancel(b,ctx(key3,tok2))]);
  assert.equal(racing[0].body.command.state,racing[1].body.command.state);
  assert.ok(['committed','cancelled'].includes(racing[0].body.command.state));
  const n=await count();assert.equal(n,racing[0].body.command.state==='committed'?2:1);
  const key4=randomUUID(),c4=ctx(key4);
  assert.equal((await reserve(a,c4)).status,200);
  await assert.rejects(execute(a,c4,async(query,command,scope)=>{await result(query,command,scope);return {status:503,body:{error:'UNAVAILABLE'}};}),/ROUTE_COMMAND_OUTCOME_UNVERIFIED/);
  assert.equal(await count(),n);assert.deepEqual(await gate(),{pending:true,revision:'7'});
  const rejected=await execute(a,c4,async(query,command,scope)=>{await result(query,command,scope);return {status:409,body:{error:'ROUTE_SELECTION_STALE'}};});
  assert.equal(rejected.body.command.state,'rejected');assert.equal(await count(),n);assert.deepEqual(await gate(),{pending:false,revision:'8'});
  const key5=randomUUID(),c5=ctx(key5);
  assert.equal((await reserve(a,c5,intent,async(query)=>{await query('INSERT INTO fixture_effects VALUES($1,$2)',[key5,'accidental verifier effect']);return null;})).status,409);
  assert.equal(await count(),n);assert.deepEqual(await gate(),{pending:false,revision:'8'});
  const restore={kind:'restore',suppressionId:key1,expectedRevision:'1',tripId:'trip-20'};
  assert.equal((await reserve(a,c5,restore)).status,200);
  await assert.rejects(execute(b,ctx(key5,tok2),async(...args)=>{const ack=await result(...args);return {...ack,body:{...ack.body,tripId:'trip-21'}};}),/ROUTE_COMMAND_OUTCOME_UNVERIFIED/);
  assert.equal(await count(),n);assert.deepEqual(await gate(),{pending:true,revision:'9'});
  assert.equal((await execute(b,ctx(key5,tok2),result)).body.command.outcome.revision,'2');
  assert.equal((await execute(a,c1,result)).body.command.state,'committed');
  assert.equal((await a.query('SELECT COUNT(*)::int AS n FROM gps_trip_suppression_commands WHERE vehicle_id=$1',[vehicleId])).rows[0].n,5);
  await assert.rejects(a.query("UPDATE gps_trip_suppression_commands SET state='cancelled',outcome='{\"error\":\"ROUTE_COMMAND_CANCELLED\"}'::jsonb WHERE id=$1",[key1]),/ROUTE_COMMAND_IMMUTABLE/);
  await assert.rejects(a.query('DELETE FROM gps_trip_suppression_commands WHERE id=$1',[key2]),/ROUTE_COMMAND_IMMUTABLE/);
  await assert.rejects(a.query('TRUNCATE gps_trip_suppression_commands'),/ROUTE_COMMAND_IMMUTABLE/);
  assert.equal((await actual.getOwnRouteCommand(b,second)).body.command.state,'committed');
  assert.deepEqual(await gate(),{pending:false,revision:'10'});
  assert.deepEqual(await actual.readCommandGate((q,p)=>b.query(q,p),otherVehicle),{pending:false,revision:'2'});
  // Prove expiry really occurs DURING a vehicle row-lock wait, not before
  // initial session admission. Observe the second physical connection waiting
  // on the exact vehicle-lock query in pg_stat_activity.
  const key6=randomUUID();assert.equal((await reserve(a,ctx(key6))).status,200);
  const endEffects=await count();
  async function expireDuringVehicleWait(id,action){
    const locker=await a.connect();let pending;
    try{
      await locker.query('BEGIN');
      await locker.query('SELECT id FROM vehicles WHERE id=$1 FOR NO KEY UPDATE',[vehicleId]);
      const expiring=hash(randomUUID());
      const expires=(await a.query("INSERT INTO sessions VALUES($1,$2,clock_timestamp()+INTERVAL '1 second') RETURNING expires_at",[expiring,owner])).rows[0].expires_at;
      pending=action(ctx(id,expiring));let waiting=false;
      for(let i=0;i<35;i++){
        const observed=(await root.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%FOR NO KEY UPDATE%') AS waiting",[applicationName])).rows[0].waiting;
        if(observed){waiting=true;break;}await delay(15);
      }
      assert.equal(waiting,true,'second connection must enter actual vehicle row lock wait');
      while(!(await root.query('SELECT clock_timestamp()>=$1::timestamptz AS expired',[expires])).rows[0].expired)await delay(15);
      await locker.query('COMMIT');
      const denied=await pending;assert.equal(denied.status,403,JSON.stringify(denied));
      assert.deepEqual(denied.body,{error:'ADMIN_REQUIRED'});
    }finally{
      try{await locker.query('ROLLBACK');}catch{}
      locker.release();if(pending)await pending.catch(()=>{});
    }
  }
  await expireDuringVehicleWait(key6,c=>actual.findOwnPendingRouteCommand(b,c));
  await expireDuringVehicleWait(key6,c=>actual.getOwnRouteCommand(b,c));
  await expireDuringVehicleWait(key6,c=>reserve(b,c));
  await expireDuringVehicleWait(key1,c=>execute(b,c,result));
  await expireDuringVehicleWait(key1,c=>cancel(b,c));
  assert.equal(await count(),endEffects);assert.deepEqual(await gate(),{pending:true,revision:'11'});
  assert.equal((await cancel(a,ctx(key6))).body.command.state,'cancelled');
  assert.deepEqual(await gate(),{pending:false,revision:'12'});
  const key7=randomUUID();assert.equal((await reserve(a,ctx(key7))).status,200);
  const orphanScope={actorId:other,tokenHash:otherTok,vehicleId,expectedRevision:'13',confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND'};
  assert.equal((await actual.cancelOrphanRouteCommand(b,orphanScope)).status,409);
  await a.query("UPDATE users SET role='employee' WHERE id=$1",[owner]);
  // Restore origin admin while the other transaction waits on deterministic user lock.
  const ownerLock=await a.connect();let restoration;
  try{
   await ownerLock.query('BEGIN');await ownerLock.query("UPDATE users SET role='admin' WHERE id=$1",[owner]);
   restoration=actual.cancelOrphanRouteCommand(b,orphanScope);let waiting=false;
   for(let i=0;i<35;i++){if((await root.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%ORDER BY id FOR SHARE%') AS waiting",[applicationName])).rows[0].waiting){waiting=true;break;}await delay(15);}
   assert.equal(waiting,true);await ownerLock.query('COMMIT');assert.equal((await restoration).status,409);
  }finally{try{await ownerLock.query('ROLLBACK');}catch{}ownerLock.release();if(restoration)await restoration.catch(()=>{});}
  assert.deepEqual(await gate(),{pending:true,revision:'13'});
  await a.query("UPDATE users SET disabled=true WHERE id=$1",[owner]);
  const vlock=await a.connect();let expiredCancel;
  try{
   await vlock.query('BEGIN');await vlock.query('SELECT id FROM vehicles WHERE id=$1 FOR NO KEY UPDATE',[vehicleId]);
   const expiredTok=hash(randomUUID()),expires=(await a.query("INSERT INTO sessions VALUES($1,$2,clock_timestamp()+INTERVAL '1 second') RETURNING expires_at",[expiredTok,other])).rows[0].expires_at;
   expiredCancel=actual.cancelOrphanRouteCommand(b,{...orphanScope,tokenHash:expiredTok});let waiting=false;
   for(let i=0;i<35;i++){if((await root.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%FOR NO KEY UPDATE%') AS waiting",[applicationName])).rows[0].waiting){waiting=true;break;}await delay(15);}
   assert.equal(waiting,true);while(!(await root.query('SELECT clock_timestamp()>=$1::timestamptz AS expired',[expires])).rows[0].expired)await delay(15);
   await vlock.query('COMMIT');assert.equal((await expiredCancel).status,403);
  }finally{try{await vlock.query('ROLLBACK');}catch{}vlock.release();if(expiredCancel)await expiredCancel.catch(()=>{});}
  assert.deepEqual(await gate(),{pending:true,revision:'13'});
  const two=await Promise.all([actual.cancelOrphanRouteCommand(a,orphanScope),actual.cancelOrphanRouteCommand(b,orphanScope)]);
  assert.deepEqual(two.map(x=>x.status).sort(),[200,409]);
  assert.deepEqual(two.find(x=>x.status===200).body,{pending:false,revision:'14',cancelled:true});
  assert.deepEqual((await a.query('SELECT terminal_actor_id,terminal_reason,state FROM gps_trip_suppression_commands WHERE id=$1',[key7])).rows[0],{terminal_actor_id:other,terminal_reason:'orphan-inactive',state:'cancelled'});
  await a.query("UPDATE users SET role='admin',disabled=false WHERE id=$1",[owner]);
  assert.equal((await execute(a,ctx(key7),result)).body.command.state,'cancelled');
  assert.equal(await count(),endEffects);
});
