import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {issueOpaqueRestoreManagement,reserveOpaqueRestore} from './tripOpaqueRestore.js';
import {getOwnRouteCommand,findOwnPendingRouteCommand} from './tripSuppressionCommand.js';
import {clearLegacyRouteHistory} from './tripLegacyClear.js';
import {setTimeout as delay} from 'node:timers/promises';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('authoritative opaque reserve receipts, lock race and final DB expiry rollback in isolated PostgreSQL', {skip:!safeDb,timeout:60000},async t=>{
  const {default:pg}=await import('pg');
  const pool=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
  const schema='trip_preview_'+randomUUID().replaceAll('-','');
  await pool.query('CREATE SCHEMA '+schema);
  const local=new URL(safeDb);
  local.searchParams.set('sslmode','disable');
  local.searchParams.set('options','-c search_path='+schema);
  const db=new pg.Pool({connectionString:local.toString(),ssl:false});

  const secondUrl=new URL(local);const appName=schema+'_second';secondUrl.searchParams.set('application_name',appName);
 const otherDb=new pg.Pool({connectionString:secondUrl.toString(),ssl:false});
  t.after(async()=>{await otherDb.end();await db.end();await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();});
  for(const path of ['./schema.sql','./migrations/181-employee-removal.sql','./migrations/224-trip-suppressions.sql','./migrations/224-trip-suppression-commands.sql','./migrations/224-trip-suppression-command-actors.sql'])
   await db.query(await readFile(new URL(path,import.meta.url),'utf8'));
  const admin=randomUUID(),employee=randomUUID(),vehicle=randomUUID(),adminToken=randomUUID(),employeeToken=randomUUID();
  for(const [id,role,key,token] of [[admin,'admin','',adminToken],[employee,'employee','P',employeeToken]]){
    await db.query('INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,$3,$4,$5,$6)',[id,id+'@fixture.invalid','fixture',role,role,key]);
    await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(token),id]);
  }
  await db.query('INSERT INTO vehicles(id,registration) VALUES($1,$2)',[vehicle,'FIXTURE-224']);
  const start=Date.now()-86400000,at=s=>new Date(start+s*1000).toISOString();
  const point=async(id,s,lat,speed,driver='P')=>db.query(
    'INSERT INTO gps_history(id,vehicle_id,latitude,longitude,accuracy,speed,observed_at,received_at,driver_key,driver_name,shift_date,shift_number,point_id) VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8,$8,$9,$10,$11)',
    [id,vehicle,lat,17.1,5,speed,at(s),driver,at(0).slice(0,10),1,'fixture-'+id]);
  await point(10,-60,51.09,0,'M');
  await point(20,0,51.1,10);
  await point(21,60,51.106,10);
  for(const [i,s] of [0,100,200,300,400,500,600].entries())await point(22+i,70+s,51.106,0);
  await db.query('INSERT INTO gps_current(vehicle_id,latitude,longitude,observed_at) VALUES($1,51.106,17.1,$2)',[vehicle,at(670)]);



  const key=randomBytes(32),foreign=randomUUID(),foreignToken=randomUUID(),otherSession=randomUUID();
  await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,'fixture','fixture','admin','')",[foreign,foreign+'@fixture.invalid']);
  for(const token of [foreignToken,otherSession])await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(token),foreign]);
  const adminScope={actorId:admin,vehicleId:vehicle,tokenHash:hash(adminToken)};
  const foreignScope={actorId:foreign,vehicleId:vehicle,tokenHash:hash(foreignToken)};
  const command=s=>({...s,commandId:randomUUID(),confirmation:'RESERVE_ONE_ROUTE_COMMAND'});
  const count=async table=>(await db.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  const generation=async()=>(await db.query('SELECT generation::text AS n FROM gps_trip_legacy_fences WHERE vehicle_id=$1',[vehicle])).rows[0]?.n;
  const rawBefore=await count('gps_history');
  const hide=async()=>{
    const s=command(adminScope),p=await previewVerifiedRoute(db,s,{tripId:'trip-20',range:'recent'});
    assert.equal(p.status,200,JSON.stringify(p));
    assert.equal((await reserveVerifiedRoute(db,s,{kind:'hide',tripId:'trip-20',range:'recent',proofRevision:p.body.proofRevision})).status,200);
    assert.equal((await executeVerifiedRoute(db,{...s,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).status,200);
    return s.commandId;
  };
  const issue=async(pool=db,s=foreignScope)=>{
    const r=await issueOpaqueRestoreManagement(pool,s,{range:'recent'},key);
    assert.equal(r.status,200,JSON.stringify(r));assert.equal(r.body.items.length,1);
    const i=r.body.items[0];return {request:{tripId:i.tripId,range:'recent',handle:i.handle},expiresAt:i.expiresAt};
  };
  const pauseInsert=pool=>{
    let enter,resume;const entered=new Promise(r=>enter=r),released=new Promise(r=>resume=r);
    return {entered,resume,wrapped:{connect:async()=>{
      const c=await pool.connect();return {release:d=>c.release(d),query:async(sql,args)=>{
        if(typeof sql==='string'&&sql.startsWith('INSERT INTO gps_trip_suppression_commands')&&sql.includes('clock_timestamp()<to_timestamp')){enter();await released;}
        return c.query(sql,args);
      }};
    }}};
  };
  const waiting=async()=>{
    for(let i=0;i<60;i++){
      const rows=(await pool.query("SELECT query FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[appName])).rows;
      if(rows.some(r=>r.query.includes('FOR NO KEY UPDATE')))return true;
      await delay(15);
    }
    return false;
  };
  const noLeak=(r,rawId,receiptDigest)=>{
    const body=JSON.stringify(r);
    assert.ok(!body.includes(rawId));assert.ok(!body.includes('suppressionId'));assert.ok(!body.includes('requestDigest'));
    if(receiptDigest)assert.ok(!body.includes(receiptDigest));
  };
  const original=await hide(),handle=await issue(),s=command(foreignScope);
  const paused=pauseInsert(db),freshPromise=reserveOpaqueRestore(paused.wrapped,s,handle.request,key);
  await paused.entered;
  const clearPromise=clearLegacyRouteHistory(otherDb,{...adminScope,method:'DELETE'});
  try{assert.equal(await waiting(),true);}finally{paused.resume();}
  const receipt=await freshPromise;
  assert.equal(receipt.status,200,JSON.stringify(receipt));
  assert.deepEqual(receipt.body.command,{id:s.commandId,state:'pending',kind:'restore',vehicleId:vehicle,tripId:'trip-20',range:'recent',expectedRevision:'1'});
  assert.deepEqual(await clearPromise,{status:409,body:{error:'ROUTE_COMMAND_PENDING'}});
  assert.equal(await generation(),'2');assert.equal(await count('gps_history'),rawBefore);
  const stored=(await db.query('SELECT intent FROM gps_trip_suppression_commands WHERE id=$1',[s.commandId])).rows[0].intent;
  assert.equal(stored.suppressionId,original);assert.match(stored.requestDigest,/^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(stored).includes(handle.request.handle));assert.ok(!JSON.stringify(stored).includes(s.tokenHash));
  noLeak(receipt,original,stored.requestDigest);
  // Treat first response as lost: exact same session/request/command receives
  // the same durable receipt, without new generation or another write.
  assert.deepEqual(await reserveOpaqueRestore(otherDb,s,handle.request,key),receipt);
  assert.equal(await generation(),'2');
  const different={...handle.request,handle:handle.request.handle.slice(0,-1)+(handle.request.handle.endsWith('a')?'b':'a')};
  assert.deepEqual(await reserveOpaqueRestore(otherDb,s,different,key),{status:409,body:{error:'ROUTE_COMMAND_CONFLICT'}});
  const newSession={...s,tokenHash:hash(otherSession)};
  assert.deepEqual(await reserveOpaqueRestore(otherDb,newSession,handle.request,key),{status:409,body:{error:'ROUTE_COMMAND_CONFLICT'}});
  const recovery=await getOwnRouteCommand(otherDb,newSession);
  assert.deepEqual(recovery,receipt);noLeak(recovery,original,stored.requestDigest);
  const pending=await findOwnPendingRouteCommand(otherDb,newSession);
  assert.deepEqual(pending.body,{pending:true,command:receipt.body.command});noLeak(pending,original,stored.requestDigest);
  assert.deepEqual(await reserveOpaqueRestore(otherDb,{...s,...adminScope},handle.request,key),{status:409,body:{error:'ROUTE_COMMAND_CONFLICT'}});
  const executed=await executeVerifiedRoute(otherDb,{...newSession,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'});
  assert.equal(executed.status,200,JSON.stringify(executed));assert.equal(executed.body.command.state,'committed');
  assert.deepEqual(executed.body.command.outcome,{ok:true,vehicleId:vehicle,tripId:'trip-20',revision:'2',restored:true});noLeak(executed,original,stored.requestDigest);
  assert.deepEqual(await reserveOpaqueRestore(otherDb,s,handle.request,key),executed);
  // Actual short-lived authentic handle: only the issuance clock is shifted,
  // so its signed expiry is ~3s ahead of the actual DB clock.
  const second=await hide();
  const clockShift={connect:async()=>{
    const c=await db.connect();return {release:d=>c.release(d),query:async(sql,args)=>{
      const actual=await c.query(sql,args);
      if(typeof sql==='string'&&sql.startsWith('SELECT floor(extract(epoch FROM clock_timestamp())'))return {rows:[{now:String(Number(actual.rows[0].now)-117000)}]};
      return actual;
    }};
  }};
  const short=await issue(clockShift),expiredScope=command(foreignScope),beforeGen=await generation(),beforeCommands=await count('gps_trip_suppression_commands');
  const expiryPause=pauseInsert(db),expiredPromise=reserveOpaqueRestore(expiryPause.wrapped,expiredScope,short.request,key);
  await expiryPause.entered;
  try{
    while(!(await otherDb.query('SELECT clock_timestamp()>=$1::timestamptz AS expired',[short.expiresAt])).rows[0].expired)await delay(15);
  }finally{expiryPause.resume();}
  assert.deepEqual(await expiredPromise,{status:409,body:{error:'ROUTE_RESTORE_HANDLE_STALE'}});
  assert.equal(await generation(),beforeGen);assert.equal(await count('gps_trip_suppression_commands'),beforeCommands);
  assert.deepEqual(await reserveOpaqueRestore(otherDb,expiredScope,short.request,key),{status:409,body:{error:'ROUTE_RESTORE_HANDLE_STALE'}});
  // Session also expires after the final preceding actor recheck, before
  // the actual guarded INSERT. No queue row or generation may survive.
  const expiringToken=randomUUID();
  const expires=(await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,clock_timestamp()+INTERVAL '3 seconds') RETURNING expires_at",[hash(expiringToken),foreign])).rows[0].expires_at;
  const expiringScope=command({...foreignScope,tokenHash:hash(expiringToken)}),normal=await issue(db,expiringScope);
  const authPause=pauseInsert(db),authPromise=reserveOpaqueRestore(authPause.wrapped,expiringScope,normal.request,key);
  await authPause.entered;
  try{
    while(!(await otherDb.query('SELECT clock_timestamp()>=$1::timestamptz AS expired',[expires])).rows[0].expired)await delay(15);
  }finally{authPause.resume();}
  assert.deepEqual(await authPromise,{status:403,body:{error:'ADMIN_REQUIRED'}});
  assert.equal(await generation(),beforeGen);assert.equal(await count('gps_trip_suppression_commands'),beforeCommands);
  assert.equal(await count('gps_history'),rawBefore);
  assert.equal(await count('gps_current'),1);
  assert.equal((await db.query('SELECT revision::text AS n FROM gps_trip_suppressions WHERE id=$1',[second])).rows[0].n,'1');
});
