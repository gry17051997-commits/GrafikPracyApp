import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {findOwnPendingRouteCommand,getOwnRouteCommand,cancelRouteCommand,cancelOrphanRouteCommand,readCommandGate} from './tripSuppressionCommand.js';
import {clearLegacyRouteHistory} from './tripLegacyClear.js';
import {setTimeout as delay} from 'node:timers/promises';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('legacy clear and reservation both lock orders on isolated PostgreSQL', {skip:!safeDb,timeout:60000},async t=>{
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


  const scope={actorId:admin,vehicleId:vehicle,tokenHash:hash(adminToken)};
  const clearScope={...scope,method:'DELETE'};
  const command=()=>({...scope,commandId:randomUUID()});
  const count=async v=>Number((await db.query('SELECT count(*) AS n FROM gps_history WHERE vehicle_id=$1',[v])).rows[0].n);
  const generation=async v=>(await db.query('SELECT generation::text AS n FROM gps_trip_legacy_fences WHERE vehicle_id=$1',[v])).rows[0]?.n;
  const before=await count(vehicle);
  const vehicleBefore=(await db.query('SELECT to_jsonb(v) AS data FROM vehicles v WHERE id=$1',[vehicle])).rows[0].data;
  const input=async cmd=>{
    const p=await previewVerifiedRoute(db,cmd,{tripId:'trip-20',range:'recent'});
    assert.equal(p.status,200,JSON.stringify(p));
    return {kind:'hide',tripId:'trip-20',range:'recent',proofRevision:p.body.proofRevision};
  };
  const reserve=(pool,c,i)=>reserveVerifiedRoute(pool,{...c,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},i);
  // Pause one actual client immediately before its chosen SQL, retaining the
  // row locks. The other pool must demonstrably wait in PostgreSQL.
  const pause=(pool,sqlPrefix)=>{
    let enter,resume;const entered=new Promise(r=>enter=r),released=new Promise(r=>resume=r);
    const wrapped={connect:async()=>{
      const c=await pool.connect();return {release:d=>c.release(d),query:async(sql,args)=>{
        if(typeof sql==='string'&&sql.startsWith(sqlPrefix)){enter();await released;}
        return c.query(sql,args);
      }};
    }};
    return {wrapped,entered,resume};
  };
  const waiting=async()=>{
    for(let i=0;i<60;i++){
      const rows=(await pool.query("SELECT query FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'",[appName])).rows;
      if(rows.some(r=>r.query.includes('FOR NO KEY UPDATE')))return true;
      await delay(15);
    }
    return false;
  };
  const first=command(),firstInput=await input(first),reservation=pause(db,'INSERT INTO gps_trip_suppression_commands');
  const reservedPromise=reserve(reservation.wrapped,first,firstInput);
  await reservation.entered;
  const blockedPromise=clearLegacyRouteHistory(otherDb,clearScope);
  try{assert.equal(await waiting(),true);}finally{reservation.resume();}
  assert.equal((await reservedPromise).status,200);
  assert.deepEqual(await blockedPromise,{status:409,body:{error:'ROUTE_COMMAND_PENDING'}});
  assert.equal(await count(vehicle),before);
  assert.equal(await generation(vehicle),'1');
  const otherVehicle=randomUUID();await db.query('INSERT INTO vehicles(id,registration,active) VALUES($1,$2,false)',[otherVehicle,'FIXTURE-OTHER']);
  await db.query('INSERT INTO gps_history(vehicle_id,latitude,longitude,observed_at) VALUES($1,51,17,NOW())',[otherVehicle]);
  assert.deepEqual(await clearLegacyRouteHistory(otherDb,{...clearScope,vehicleId:otherVehicle,method:'POST'}),{status:200,body:{ok:true,deletedCount:1,vehicleId:otherVehicle,method:'POST'}});
  assert.equal(await generation(otherVehicle),'1');
  assert.equal((await clearLegacyRouteHistory(otherDb,{...clearScope,actorId:employee,tokenHash:hash(employeeToken)})).status,403);
  assert.equal((await clearLegacyRouteHistory(otherDb,{...clearScope,vehicleId:randomUUID()})).status,404);
  assert.equal((await cancelRouteCommand(db,{...first,confirmation:'CANCEL_ONE_ROUTE_COMMAND'})).status,200);
  const second=command(),secondInput=await input(second),clearing=pause(db,'DELETE FROM gps_history');
  let serializableBegins=0;
  const tracked={connect:async()=>{
    const c=await otherDb.connect();return {release:d=>c.release(d),query:(sql,args)=>{
      if(sql==='BEGIN ISOLATION LEVEL SERIALIZABLE')serializableBegins++;
      return c.query(sql,args);
    }};
  }};
  const clearedPromise=clearLegacyRouteHistory(clearing.wrapped,clearScope);
  await clearing.entered;
  const stalePromise=reserve(tracked,second,secondInput);
  try{assert.equal(await waiting(),true);}finally{clearing.resume();}
  assert.deepEqual(await clearedPromise,{status:200,body:{ok:true,deletedCount:before,vehicleId:vehicle,method:'DELETE'}});
  const stale=await stalePromise;
  assert.equal(stale.status,409,JSON.stringify(stale));
  assert.equal(serializableBegins>=3,true,'pre-clear reserve snapshot must retry after explicit fence version conflict');
  assert.equal(await count(vehicle),0);assert.equal(await generation(vehicle),'2');
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM gps_trip_suppression_commands WHERE id=$1',[second.commandId])).rows[0].n,0);
  assert.deepEqual((await db.query('SELECT to_jsonb(v) AS data FROM vehicles v WHERE id=$1',[vehicle])).rows[0].data,vehicleBefore);
  assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM gps_current WHERE vehicle_id=$1',[vehicle])).rows[0].n,1);
});
