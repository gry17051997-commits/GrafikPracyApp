import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {findOwnPendingRouteCommand,getOwnRouteCommand,cancelRouteCommand} from './tripSuppressionCommand.js';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('real isolated PG command proof and actual route ledger atomic integration', {skip:!safeDb,timeout:60000},async t=>{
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
  for(const path of ['./schema.sql','./migrations/224-trip-suppressions.sql','./migrations/224-trip-suppression-commands.sql','./migrations/224-trip-suppression-command-actors.sql'])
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

  const token2=hash('second-'+randomUUID());await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[token2,admin]);
  const scope=(id,tokenHash=hash(adminToken))=>({commandId:id,actorId:admin,vehicleId:vehicle,tokenHash});
  const count=async(table)=>(await db.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  const before=await count('gps_history'),id=randomUUID(),s1=scope(id),s2=scope(id,token2);
  async function expiryDuringPreview(lockSql,params=[]){
   const locker=await db.connect();let pending;
   try{
    await locker.query('BEGIN');await locker.query(lockSql,params);
    const expToken=hash(randomUUID());
    const expires=(await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,clock_timestamp()+INTERVAL '1 second') RETURNING expires_at",[expToken,admin])).rows[0].expires_at;
    pending=previewVerifiedRoute(otherDb,scope(randomUUID(),expToken),{tripId:'trip-20',range:'recent'});
    let waiting=false;
    for(let i=0;i<35;i++){
     if((await pool.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock') AS waiting",[appName])).rows[0].waiting){waiting=true;break;}
     await new Promise(r=>setTimeout(r,15));
    }
    assert.equal(waiting,true,'actual second preview connection must wait on fixture lock');
    while(!(await pool.query('SELECT clock_timestamp()>=$1::timestamptz AS expired',[expires])).rows[0].expired)await new Promise(r=>setTimeout(r,15));
    await locker.query('COMMIT');
    const denied=await pending;assert.equal(denied.status,403,JSON.stringify(denied));assert.deepEqual(denied.body,{error:'ADMIN_REQUIRED'});
   }finally{try{await locker.query('ROLLBACK');}catch{}locker.release();if(pending)await pending.catch(()=>{});}
  }
  await expiryDuringPreview('LOCK TABLE gps_history IN ACCESS EXCLUSIVE MODE');
  await expiryDuringPreview('SELECT id FROM vehicles WHERE id=$1 FOR NO KEY UPDATE',[vehicle]);

  const p=await previewVerifiedRoute(db,s1,{tripId:'trip-20',range:'recent'});assert.equal(p.status,200,JSON.stringify(p));
  const req={kind:'hide',tripId:'trip-20',range:'recent',proofRevision:p.body.proofRevision};
  assert.equal((await reserveVerifiedRoute(otherDb,{...s2,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},req)).status,409);
  const reservation=await reserveVerifiedRoute(db,{...s1,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},req);assert.equal(reservation.status,200,JSON.stringify(reservation));
  assert.equal((await findOwnPendingRouteCommand(otherDb,s2)).body.command.id,id);
  const stored=(await db.query('SELECT intent FROM gps_trip_suppression_commands WHERE id=$1',[id])).rows[0].intent;
  assert.notEqual(stored.selectionRevision,p.body.proofRevision);assert.doesNotMatch(JSON.stringify(stored),new RegExp(s1.tokenHash));
  await db.query('DELETE FROM sessions WHERE token_hash=$1',[s1.tokenHash]);
  const committed=await executeVerifiedRoute(otherDb,{...s2,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'});assert.equal(committed.body.command.state,'committed',JSON.stringify(committed));
  assert.equal((await executeVerifiedRoute(otherDb,{...s2,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).body.command.state,'committed');
  assert.equal(await count('gps_trip_suppressions'),1);
  const rid=randomUUID(),rs=scope(rid,token2);
  assert.equal((await reserveVerifiedRoute(db,{...rs,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},{kind:'restore',suppressionId:id,expectedRevision:'1'})).status,200);
  assert.equal((await executeVerifiedRoute(otherDb,{...rs,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).body.command.outcome.revision,'2');
  const stale=randomUUID(),ss=scope(stale,token2),np=await previewVerifiedRoute(db,ss,{tripId:'trip-20',range:'recent'});
  assert.equal(np.status,200);assert.equal((await reserveVerifiedRoute(db,{...ss,confirmation:'RESERVE_ONE_ROUTE_COMMAND'},{kind:'hide',tripId:'trip-20',range:'recent',proofRevision:np.body.proofRevision})).status,200);
  await db.query('UPDATE gps_history SET accuracy=6 WHERE id=21 AND vehicle_id=$1',[vehicle]);
  assert.equal((await executeVerifiedRoute(otherDb,{...ss,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).body.command.state,'rejected');
  assert.equal(await count('gps_trip_suppressions'),1);assert.equal(await count('gps_history'),before);assert.equal(await count('gps_current'),1);
});
