import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

// Strict local fixture guard. Never execute against a connected production DB.
const safeDb=(()=>{
  if(!process.env.GPS_TEST_DATABASE_URL)return null;
  const u=new URL(process.env.GPS_TEST_DATABASE_URL);
  return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;
})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('single-route reversible suppression HTTP and isolated PostgreSQL preserve GPS source', {skip:!safeDb,timeout:60000},async t=>{
  const {default:pg}=await import('pg');
  const pool=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
  const schema='trip_preview_'+randomUUID().replaceAll('-','');
  await pool.query('CREATE SCHEMA '+schema);
  const local=new URL(safeDb);
  local.searchParams.set('sslmode','disable');
  local.searchParams.set('options','-c search_path='+schema);
  const db=new pg.Pool({connectionString:local.toString(),ssl:false});
  let child;
  t.after(async()=>{
    if(child&&!child.killed){child.kill();await Promise.race([new Promise(r=>child.once('exit',r)),delay(4000)]);}
    await db.end();await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();
  });
  const port=await new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  let log='';
  child=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:local.toString(),PORT:String(port),TZ:'UTC'}});
  child.stdout.on('data',v=>log+=v);child.stderr.on('data',v=>log+=v);
  for(let i=0;i<100;i++){if(child.exitCode!==null)throw new Error(log);try{if((await fetch('http://127.0.0.1:'+port+'/api/health')).ok)break;}catch{}await delay(60);}
  assert.match(log,/central API listening/);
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
  async function api(token,path,method='GET',body){
    const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
    const r=await fetch('http://127.0.0.1:'+port+'/api'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,json:await r.json()};
  }
  const check=(r,status,error)=>{assert.equal(r.status,status,JSON.stringify(r.json));if(error)assert.equal(r.json.error,error);return r.json;};
  const base='/gps/'+vehicle+'/trips',preview=base+'/trip-20/suppression-preview?range=recent';
  const count=async(table)=>(await db.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n; // fixed fixture names only
  assert.equal(await count('gps_trip_suppressions'),0);
  const before=await count('gps_history'),currentBefore=await count('gps_current');
  check(await api(employeeToken,preview),403,'ADMIN_REQUIRED');
  check(await api(null,preview),401,'AUTH_REQUIRED');
  const first=check(await api(adminToken,preview),200);
  assert.equal(first.eligibility,'CONFIRMABLE');assert.equal(first.mutationEnabled,true);assert.match(first.proofRevision,/^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(first),/51\.106|17\.1|latitude|longitude|sourceRevision|rawRows/);
  check(await api(adminToken,base+'/trip-20/suppression-preview'),400,'ROUTE_PREVIEW_CONTEXT_INVALID');
  // Legacy raw clear is deliberately not invoked: this fixture concerns reversible single-route state.
  assert.equal(await count('gps_history'),before);assert.equal(await count('gps_current'),currentBefore);
  assert.equal(await count('gps_trip_suppressions'),0);
  const listed=check(await api(adminToken,base),200);assert.ok(listed.trips.some(t=>t.id==='trip-20'));
  // Synthetic coordinate correction and unchanged default geofence payload
  // produce distinct server proof revisions even if exact membership remains.
  check(await api(adminToken,'/gps/'+vehicle+'/points/10','PATCH',{latitude:51.091,longitude:17.1,accuracy:5,speedKmh:0}),200);
  const corrected=check(await api(adminToken,preview),200);assert.notEqual(corrected.proofRevision,first.proofRevision);
  // Synthetic unusable predecessor/arrival observations never establish a boundary.
  for(const id of [10,23]){
    await db.query('UPDATE gps_history SET accuracy=99999 WHERE vehicle_id=$1 AND id=$2',[vehicle,id]);
    check(await api(adminToken,preview),409,'ROUTE_BOUNDARY_UNVERIFIED');
    await db.query('UPDATE gps_history SET accuracy=5 WHERE vehicle_id=$1 AND id=$2',[vehicle,id]);
  }
  await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('warehouseZones','main',$1)",[{warehouseGeo:{}}]);
  const geo=check(await api(adminToken,preview),200);assert.notEqual(geo.proofRevision,corrected.proofRevision);
  await point(99,-30,51.09,0,'M');
  const late=check(await api(adminToken,preview),200);assert.notEqual(late.proofRevision,geo.proofRevision);
  assert.equal(await count('gps_history'),before+1);
  assert.equal(await count('gps_trip_suppressions'),0);
  // Same confirmed group with a fleet history already larger than the former
  // whole-source cap. Telemetry is synthetic and strictly after the actual
  // dwell closure, within the ordinary recent window. The old proof must
  // remain current because the contiguous target context is unchanged.
  const extra=20001;
  await db.query(`INSERT INTO gps_history(id,vehicle_id,latitude,longitude,accuracy,speed,observed_at,received_at,driver_key,driver_name,shift_date,shift_number,point_id)
    SELECT 1000+n,$1,51.106,17.1,5,0,$2::timestamptz+n*INTERVAL '100 milliseconds',$2::timestamptz+n*INTERVAL '100 milliseconds','N','Fixture N',$3,1,'outside-context-'||n
    FROM generate_series(1,$4::integer) n`,[vehicle,at(3000),at(0).slice(0,10),extra]);
  assert.equal(await count('gps_history'),before+1+extra);
  const write=base+'/trip-20/suppress',key=randomUUID();
  const body={range:'recent',proofRevision:late.proofRevision,idempotencyKey:key,confirmation:'SUPPRESS_ONE_ROUTE'};
  check(await api(employeeToken,write,'POST',body),403,'ADMIN_REQUIRED');
  check(await api(adminToken,write,'POST',{...body,confirmation:'wrong'}),400,'ROUTE_CONFIRMATION_INVALID');
  const [a,b]=await Promise.all([api(adminToken,write,'POST',body),api(adminToken,write,'POST',body)]);
  check(a,200);check(b,200);assert.equal(a.json.id,key);assert.equal(b.json.id,key);
  assert.equal(await count('gps_trip_suppressions'),1);
  assert.equal(await count('gps_history'),before+1+extra);assert.equal(await count('gps_current'),currentBefore);
  let suppressed=check(await api(adminToken,base),200);
  assert.ok(!suppressed.trips.some(t=>t.id==='trip-20'));assert.equal(suppressed.suppressedRoutes[0].id,key);
  check(await api(adminToken,base+'/trip-20'),410,'TRIP_SUPPRESSED');
  // ABA: restoring changes immutable generation even with identical raw source.
  const firstRestore='/gps/'+vehicle+'/trip-suppressions/'+key+'/restore';
  const restoreBody={expectedRevision:'1',confirmation:'RESTORE_ONE_ROUTE'};
  check(await api(adminToken,firstRestore,'POST',restoreBody),200);
  const afterRestore=check(await api(adminToken,base),200);
  assert.notEqual(afterRestore.suppressionRevision,listed.suppressionRevision);
  assert.ok(afterRestore.trips.some(t=>t.id==='trip-20'));
  const secondKey=randomUUID();
  check(await api(adminToken,write,'POST',{...body,idempotencyKey:secondKey}),409,'ROUTE_SELECTION_STALE');
  assert.equal(await count('gps_trip_suppressions'),1);
  const fresh=check(await api(adminToken,preview),200);
  check(await api(adminToken,write,'POST',{...body,idempotencyKey:secondKey,proofRevision:fresh.proofRevision}),200);
  assert.equal(await count('gps_trip_suppressions'),2);
  // Unrelated later source remains visible, and the original stays suppressed.
  await point(100,2000,51.106,0,'N');
  suppressed=check(await api(adminToken,base),200);
  assert.ok(!suppressed.trips.some(t=>t.id==='trip-20'));
  // Change an actual group-context predecessor: exact membership is no longer
  // sufficient; show the route with explicit review instead of hiding it.
  await db.query('UPDATE gps_history SET latitude=51.092 WHERE vehicle_id=$1 AND id=99',[vehicle]);
  const review=check(await api(adminToken,base),200);
  assert.equal(review.suppressionReviewRequired,true);assert.ok(review.trips.some(t=>t.id==='trip-20'));
  check(await api(adminToken,base+'/trip-20'),200);
  const restore='/gps/'+vehicle+'/trip-suppressions/'+secondKey+'/restore';
  check(await api(employeeToken,restore,'POST',restoreBody),403,'ADMIN_REQUIRED');
  const restored=check(await api(adminToken,restore,'POST',restoreBody),200);assert.equal(restored.revision,'2');
  assert.equal(check(await api(adminToken,restore,'POST',restoreBody),200).replayed,true);
  assert.equal(await count('gps_history'),before+2+extra);assert.equal(await count('gps_current'),currentBefore);
  assert.ok(check(await api(adminToken,base),200).trips.some(t=>t.id==='trip-20'));
  const audited=(await db.query('SELECT created_by,restored_by,revision FROM gps_trip_suppressions WHERE id=$1',[secondKey])).rows[0];
  assert.equal(audited.created_by,admin);assert.equal(audited.restored_by,admin);assert.equal(audited.revision,'2');
  // Synthetic ledger audit dependency only: proves the existing #223 guard
  // recognizes the reviewed relation; no production test is performed.
  const candidate=check(await api(adminToken,'/users','POST',{email:'ledger-fixture@fixture.invalid',password:'fixture-secret',displayName:'Fixture locator',role:'locator',personKey:''}),201).user;
  check(await api(adminToken,'/users/'+candidate.uid,'PATCH',{disabled:true}),200);
  const f='0'.repeat(64),auditId=randomUUID();
  await db.query('INSERT INTO gps_trip_suppressions(id,vehicle_id,trip_anchor_id,started_at,ended_at,evidence,membership_fingerprint,selection_fingerprint,source_snapshot_revision,group_source_revision,geofence_revision,generator_revision,created_by) VALUES($1,$2,20,$3,$4,$5,$6,$6,$6,$6,$6,$6,$7)',[auditId,vehicle,at(0),at(70),{fixture:true},f,candidate.uid]);
  const blocked=check(await api(adminToken,'/users/'+candidate.uid+'/permanent-delete','POST',{confirmation:candidate.uid}),409,'USER_DELETE_BLOCKED');
  assert.ok(blocked.categories.includes('DOCUMENTS_AUDIT_LEDGER'));
  assert.equal((await db.query('SELECT created_by FROM gps_trip_suppressions WHERE id=$1',[auditId])).rows[0].created_by,candidate.uid);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE id=$1',[candidate.uid])).rows[0].n,1);
});
