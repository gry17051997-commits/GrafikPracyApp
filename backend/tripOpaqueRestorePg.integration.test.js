import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {issueOpaqueRestoreManagement,deriveOpaqueRestoreIntent} from './tripOpaqueRestore.js';
import {withSuppressionWrite} from './tripSuppressionWrite.js';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('opaque restore management on isolated PG: exact anchor, actor/session/vehicle/revision/expiry', {skip:!safeDb,timeout:60000},async t=>{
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


  const key=randomBytes(32),foreign=randomUUID(),foreignToken=randomUUID(),secondToken=randomUUID();
  await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,'fixture','fixture','admin','')",[foreign,foreign+'@fixture.invalid']);
  for(const [id,t] of [[foreign,foreignToken],[admin,secondToken]])await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(t),id]);
  const scope={actorId:admin,vehicleId:vehicle,tokenHash:hash(adminToken),commandId:randomUUID()};
  const foreignScope={...scope,actorId:foreign,tokenHash:hash(foreignToken),commandId:randomUUID()};
  const count=async table=>(await db.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  const before=await count('gps_history');
  const issue=(scope=foreignScope,range='recent',k=key)=>issueOpaqueRestoreManagement(otherDb,scope,{range},k);
  const empty=(reviewRequired=false,unselectableCount=0)=>({status:200,body:{vehicleId:vehicle,range:'recent',items:[],reviewRequired,unselectableCount}});
  assert.deepEqual(await issue(),empty());
  const proof=await previewVerifiedRoute(db,scope,{tripId:'trip-20',range:'recent'});
  assert.equal(proof.status,200,JSON.stringify(proof));
  const reserved=await reserveVerifiedRoute(db,{...scope,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},{kind:'hide',tripId:'trip-20',range:'recent',proofRevision:proof.body.proofRevision});
  assert.equal(reserved.status,200,JSON.stringify(reserved));
  assert.deepEqual(await issue(),{status:409,body:{error:'ROUTE_COMMAND_PENDING'}});
  assert.equal((await executeVerifiedRoute(db,{...scope,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).status,200);
  const management=await issue();
  assert.equal(management.status,200,JSON.stringify(management));assert.equal(management.body.items.length,1);
  assert.deepEqual(Object.keys(management.body).sort(),['vehicleId','range','items','reviewRequired','unselectableCount'].sort());
  assert.equal(management.body.vehicleId,vehicle);assert.equal(management.body.range,'recent');assert.equal(management.body.reviewRequired,false);assert.equal(management.body.unselectableCount,0);
  const item=management.body.items[0];
  assert.deepEqual(Object.keys(item).sort(),['expiresAt','handle','tripId','summary'].sort());
  assert.deepEqual(Object.keys(item.summary).sort(),['startedAt','endedAt','startWarehouse','endWarehouse','distanceMeters'].sort());
  assert.equal(item.summary.startedAt,proof.body.startedAt);assert.equal(item.summary.endedAt,proof.body.endedAt);
  assert.equal(item.summary.startWarehouse,null);assert.equal(item.summary.endWarehouse,null);assert.ok(item.summary.distanceMeters>=500);
  assert.equal(item.tripId,'trip-20');
  assert.match(item.handle,/^v1\.[0-9]{13}\.[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(management.body),new RegExp(scope.commandId+'|'+scope.actorId+'|'+scope.tokenHash));
  const request={tripId:item.tripId,range:'recent',handle:item.handle};
  const resolve=(s=foreignScope,r=request,k=key)=>withSuppressionWrite(otherDb,q=>deriveOpaqueRestoreIntent(q,s,r,k));
  const fresh=await resolve();
  assert.equal(fresh.status,200,JSON.stringify(fresh));
  // Internal trusted intent only, never HTTP serialization.
  assert.deepEqual(fresh.intent,{kind:'restore',suppressionId:scope.commandId,expectedRevision:'1',tripId:'trip-20'});
  const stale={status:409,body:{error:'ROUTE_RESTORE_HANDLE_STALE'}};
  assert.deepEqual(await resolve({...scope,commandId:randomUUID()}),stale);
  const renewedForeign=randomUUID();await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(renewedForeign),foreign]);
  assert.deepEqual(await resolve({...foreignScope,tokenHash:hash(renewedForeign)}),stale);
  const otherVehicle=randomUUID();await db.query('INSERT INTO vehicles(id,registration) VALUES($1,$2)',[otherVehicle,'FIXTURE-OPAQUE-OTHER']);
  assert.deepEqual(await resolve({...foreignScope,vehicleId:otherVehicle}),stale);
  assert.deepEqual(await resolve(foreignScope,{...request,range:'older'}),stale);
  assert.deepEqual(await resolve(foreignScope,{...request,tripId:'trip-21'}),stale);
  assert.deepEqual(await resolve(foreignScope,request,randomBytes(32)),stale);
  assert.deepEqual(await resolve(foreignScope,{...request,handle:item.handle.slice(0,-1)+'x'}),stale);
  assert.deepEqual(await issue({...foreignScope,actorId:employee,tokenHash:hash(employeeToken)}),{status:403,body:{error:'ADMIN_REQUIRED'}});
  assert.deepEqual(await issue(foreignScope,'recent',Buffer.alloc(10)),{status:503,body:{error:'ROUTE_RESTORE_UNAVAILABLE'}});
  // Advance only the test clock read, preserving real PostgreSQL locking,
  // source/ledger/gate verification and an authentic unmodified MAC.
  const expired=await withSuppressionWrite(otherDb,q=>deriveOpaqueRestoreIntent(async(sql,args)=>{
    const actual=await q(sql,args);
    return sql.startsWith('SELECT floor(extract(epoch FROM clock_timestamp())')?{rows:[{now:String(Date.parse(item.expiresAt))}]}:actual;
  },foreignScope,request,key));
  assert.deepEqual(expired,stale);
  // Ledger timestamps must exactly match the proof, not merely the driver's
  // millisecond-truncated Date. A nonselectable exact hidden item carries no ID/handle.
  await db.query("UPDATE gps_trip_suppressions SET started_at=started_at+INTERVAL '1 microsecond' WHERE id=$1",[scope.commandId]);
  assert.deepEqual(await issue(),empty(true,1));assert.deepEqual(await resolve(),stale);
  await db.query("UPDATE gps_trip_suppressions SET started_at=started_at-INTERVAL '1 microsecond' WHERE id=$1",[scope.commandId]);
  assert.equal((await issue()).body.items.length,1);
  await db.query('UPDATE gps_history SET accuracy=6 WHERE vehicle_id=$1 AND id=21',[vehicle]);
  assert.deepEqual(await issue(),empty(true,0));
  assert.deepEqual(await resolve(),stale);
  await db.query('UPDATE gps_history SET accuracy=5 WHERE vehicle_id=$1 AND id=21',[vehicle]);
  const renewed=await issue();assert.equal(renewed.body.items.length,1);
  const restoreReq={...request,handle:renewed.body.items[0].handle};
  const restoreIntent=await resolve(foreignScope,restoreReq);
  assert.equal(restoreIntent.status,200);
  // A real restore advances the ledger revision. The obsolete opaque handle
  // is rejected, and the original raw history/current row is preserved.
  const rid={...scope,commandId:randomUUID()};
  assert.equal((await reserveVerifiedRoute(db,{...rid,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},{kind:'restore',suppressionId:scope.commandId,expectedRevision:'1'})).status,200);
  assert.equal((await executeVerifiedRoute(db,{...rid,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).status,200);
  assert.deepEqual(await resolve(foreignScope,restoreReq),stale);
  assert.deepEqual(await issue(),empty());
  assert.equal(await count('gps_history'),before);assert.equal(await count('gps_current'),1);
  assert.equal(await count('gps_trip_suppressions'),1);
  await db.query('DELETE FROM sessions WHERE token_hash=$1',[hash(foreignToken)]);
  assert.deepEqual(await issue(),{status:403,body:{error:'ADMIN_REQUIRED'}});
  assert.deepEqual(await resolve(),{status:403,body:{error:'ADMIN_REQUIRED'}});
});
