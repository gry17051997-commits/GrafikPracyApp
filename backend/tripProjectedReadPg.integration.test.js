import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('projected reads retain one actual PostgreSQL RR snapshot and hide exact route only', {skip:!safeDb,timeout:60000},async t=>{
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


  const {createTripReadDb}=await import('./tripReadDb.js');
  const {createProjectedTripReads}=await import('./tripProjectedRead.js');
  const readDb=createTripReadDb(pg.Pool,{connectionString:local.toString(),ssl:false},{budgetMs:25000});
  t.after(()=>readDb.close());
  const user={role:'employee',id:employee};
  // The trusted ordinary authorization collaborator receives the real snapshot.
  const allowed=async(u,v,q)=>(await q('SELECT role FROM users WHERE id=$1',[u.id])).rows[0]?.role==='employee'&&v===vehicle;
  const reader=createProjectedTripReads({tripReadDb:readDb,canReadGpsVehicle:allowed});
  const visible=await reader.list(user,vehicle,'recent');
  assert.equal(visible.status,200,JSON.stringify(visible));
  assert.deepEqual(visible.body.trips.map(x=>x.id),['trip-20']);
  const distance=visible.body.trips.reduce((n,x)=>n+x.distanceKm,0);
  assert.ok(distance>0);
  assert.equal((await reader.detail(user,vehicle,'trip-20')).status,200);
  assert.equal((await reader.list({id:randomUUID()},vehicle,'recent')).status,403);
  const scope={commandId:randomUUID(),actorId:admin,vehicleId:vehicle,tokenHash:hash(adminToken)};
  const proof=await previewVerifiedRoute(otherDb,scope,{tripId:'trip-20',range:'recent'});
  assert.equal(proof.status,200,JSON.stringify(proof));
  const reserved=await reserveVerifiedRoute(otherDb,{...scope,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},{kind:'hide',tripId:'trip-20',range:'recent',proofRevision:proof.body.proofRevision});
  assert.equal(reserved.status,200,JSON.stringify(reserved));
  const pending=await reader.list(user,vehicle,'recent');
  assert.equal(pending.body.routeCommandPending,true);
  assert.deepEqual(pending.body.trips,visible.body.trips);
  const pausedReader=createProjectedTripReads({tripReadDb:readDb,canReadGpsVehicle:async(u,v,q)=>{
    const permit=await allowed(u,v,q);
    assert.deepEqual((await q("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS readonly")).rows[0],{isolation:'repeatable read',readonly:'on'});
    // Writer commits while the first pool holds a snapshot established by
    // vehicle lookup/auth. Old rows, gate and projection must agree.
    const committed=await executeVerifiedRoute(otherDb,{...scope,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'});
    assert.equal(committed.status,200,JSON.stringify(committed));
    return permit;
  }});
  const old=await pausedReader.list(user,vehicle,'recent');
  assert.equal(old.status,200,JSON.stringify(old));
  assert.deepEqual(old.body.trips,pending.body.trips);
  assert.equal(old.body.routeCommandPending,true);
  const after=await reader.list(user,vehicle,'recent');
  assert.equal(after.status,200,JSON.stringify(after));
  assert.deepEqual(after.body.trips,[]);
  assert.equal(after.body.trips.reduce((n,x)=>n+x.distanceKm,0),0);
  assert.equal(after.body.routeCommandPending,false);
  assert.equal(after.body.routeReviewRequired,false);
  assert.deepEqual(after.body.warehouseStops,visible.body.warehouseStops);
  assert.deepEqual(await reader.detail(user,vehicle,'trip-20'),{status:410,body:{error:'TRIP_HIDDEN'}});
  for(const output of [visible,pending,old,after]) {
    const serialized=JSON.stringify(output);
    assert.ok(!serialized.includes(scope.commandId));
    assert.deepEqual(Object.keys(output.body).sort(),['name','registration','routeCommandPending','routeReviewRequired','routeProjectionContract','range','trips','vehicleId','warehouseStops'].sort());
  }
  // Mutation of a member invalidates exact proof, so route remains visible.
  await otherDb.query('UPDATE gps_history SET accuracy=6 WHERE vehicle_id=$1 AND id=21',[vehicle]);
  const review=await reader.list(user,vehicle,'recent');
  assert.equal(review.status,200,JSON.stringify(review));
  assert.equal(review.body.routeReviewRequired,true);
  assert.deepEqual(review.body.trips.map(x=>x.id),['trip-20']);
  assert.equal((await reader.detail(user,vehicle,'trip-20')).status,200);
  await otherDb.query('DROP TABLE gps_trip_suppression_commands CASCADE');
  assert.deepEqual(await reader.list(user,vehicle,'recent'),{status:503,body:{error:'GPS_TRIP_READ_UNAVAILABLE'}});
});
