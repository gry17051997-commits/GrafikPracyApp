import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {mountRouteCommandHttp} from './tripSuppressionCommandHttp.js';
import {createOpaqueRouteOps} from './tripOpaqueCommandOps.js';
import {readCommandGate} from './tripSuppressionCommand.js';
import {createReviewedLegacyClear} from './tripLegacyClear.js';
import {mountLegacyTripClearHttp} from './tripProjectedHttp.js';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('same-transaction reviewed schema admission holds DDL locks through journal mutation on actual PG HTTP', {skip:!safeDb,timeout:60000},async t=>{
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




  const key=randomBytes(32),foreign=randomUUID(),foreignToken=randomUUID(),otherVehicle=randomUUID();
  await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,'fixture','fixture','admin','')",[foreign,foreign+'@fixture.invalid']);
  await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(foreignToken),foreign]);
  await db.query('INSERT INTO vehicles(id,registration) VALUES($1,$2)',[otherVehicle,'FIXTURE-ADMISSION-OTHER']);
  const opUrl=new URL(local),opName=schema+'_operation';opUrl.searchParams.set('application_name',opName);
  const opDb=new pg.Pool({connectionString:opUrl.toString(),ssl:false});
  const ddlUrl=new URL(local),ddlName=schema+'_ddl';ddlUrl.searchParams.set('application_name',ddlName);
  const ddlDb=new pg.Pool({connectionString:ddlUrl.toString(),ssl:false});
  t.after(async()=>{await opDb.end();await ddlDb.end();});
  const trace=[];let pause=null;
  // Actual COMMIT pause wrapper must intercept before forwarding the COMMIT.
  const traced={connect:async()=>{
    const c=await opDb.connect();let inserted=false;
    const calls=[];trace.push(calls);
    return {release:d=>c.release(d),query:async(sql,args)=>{
      calls.push(sql);
      if(inserted&&sql==='COMMIT'&&pause){pause.enter();await pause.wait;}
      const result=await c.query(sql,args);
      if(typeof sql==='string'&&sql.startsWith('INSERT INTO gps_trip_suppression_commands'))inserted=true;
      return result;
    }};
  }};
  const {default:express}=await import('express'),app=express();app.use(express.json({limit:'16kb'}));
  const auth=async(req,res,next)=>{
    const raw=req.headers.authorization;
    if(!raw?.startsWith('Bearer '))return res.status(401).json({error:'AUTH_REQUIRED'});
    const r=await db.query("SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp() AND NOT u.disabled",[hash(raw.slice(7).trim())]);
    if(!r.rows[0])return res.status(401).json({error:'AUTH_INVALID'});req.user=r.rows[0];next();
  };
  const adminOnly=(req,res,next)=>req.user.role==='admin'?next():res.status(403).json({error:'ADMIN_REQUIRED'});
  const rate=(req,res,next)=>next(),slot=handler=>handler,ready=async()=>true;
  // Process/key readiness deliberately returns true. The authoritative
  // schema proof must instead live inside each operation transaction.
  mountRouteCommandHttp(app,{auth,admin:adminOnly,rate,slot,...createOpaqueRouteOps({pool:traced,key,ready})});
  mountLegacyTripClearHttp(app,{auth,admin:adminOnly,rate,slot,ready,clear:createReviewedLegacyClear(traced)});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const request=async(v,path,token,method='GET',body)=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/gps/'+v+path,{method,headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    assert.match(response.headers.get('cache-control')??'',/no-store/);
    return {status:response.status,body:await response.json(),clear:response.headers.get('x-gps-history-clear')};
  };
  const cmd=(v,path,token,body)=>request(v,'/route-commands'+path,token,body===undefined?'GET':'POST',body);
  const count=async(v)=>(await db.query('SELECT COUNT(*)::int AS n FROM gps_history WHERE vehicle_id=$1',[v])).rows[0].n;
  const gen=async(v)=>(await db.query('SELECT generation::text AS n FROM gps_trip_legacy_fences WHERE vehicle_id=$1',[v])).rows[0]?.n??null;
  const commands=async()=>(await db.query('SELECT COUNT(*)::int AS n FROM gps_trip_suppression_commands')).rows[0].n;
  const gate=v=>readCommandGate((sql,args)=>db.query(sql,args),v);
  const rawBefore=await count(vehicle),id=randomUUID(),p=await cmd(vehicle,'/'+id+'/preview?tripId=trip-20&range=recent',adminToken);
  assert.equal(p.status,200,JSON.stringify(p));
  const reserve={kind:'hide',tripId:'trip-20',range:'recent',proofRevision:p.body.proofRevision,confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  trace.length=0;
  let entered,release;const held=new Promise(r=>entered=r),wait=new Promise(r=>release=r);pause={enter:entered,wait};
  const pending=cmd(vehicle,'/'+id+'/reserve',adminToken,reserve);
  await Promise.race([held,pending.then(r=>{throw Error('reserve returned before commit pause: '+JSON.stringify(r));})]);
  let ddlClient;
  try{
    // All admission locks are still held by the operation transaction,
    // after command INSERT and before its response/COMMIT.
    const locked=(await pool.query(`SELECT c.relname FROM pg_locks l JOIN pg_class c ON c.oid=l.relation JOIN pg_stat_activity a ON a.pid=l.pid
      WHERE a.application_name=$1 AND l.granted AND l.mode='ShareUpdateExclusiveLock' ORDER BY c.relname`,[opName])).rows.map(r=>r.relname);
    for(const table of ['users','vehicles','gps_history','gps_trip_suppressions','gps_trip_suppression_commands','gps_trip_legacy_fences'])assert.ok(locked.includes(table),table);
    assert.equal(await commands(),0);assert.equal(await gen(vehicle),null);
    // Ordinary unrelated row writes remain compatible with held locks.
    const writer=await otherDb.connect();
    try{
      await writer.query('BEGIN');await writer.query("SET LOCAL lock_timeout='500ms'");
      await writer.query('INSERT INTO gps_history(id,vehicle_id,latitude,longitude,observed_at) VALUES(1001,$1,51,17,NOW())',[otherVehicle]);
      await writer.query('COMMIT');
    }finally{writer.release();}
    assert.equal(await count(otherVehicle),1);
    // Concurrent DDL really waits and times out while the journal is held.
    ddlClient=await ddlDb.connect();await ddlClient.query('BEGIN');await ddlClient.query("SET LOCAL lock_timeout='1000ms'");
    const ddl=ddlClient.query('ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit').then(()=>null,e=>e.code);
    let waiting=false;
    for(let i=0;i<45;i++){
      const rows=(await pool.query("SELECT wait_event_type FROM pg_stat_activity WHERE application_name=$1 AND query LIKE 'ALTER TABLE gps_trip_suppression_commands%'",[ddlName])).rows;
      if(rows.some(r=>r.wait_event_type==='Lock')){waiting=true;break;}await delay(15);
    }
    assert.equal(waiting,true);assert.equal(await ddl,'55P03');await ddlClient.query('ROLLBACK');ddlClient.release();ddlClient=null;
  }finally{release();pause=null;if(ddlClient){try{await ddlClient.query('ROLLBACK');}finally{ddlClient.release();}}}
  const receipt=await pending;assert.equal(receipt.status,200,JSON.stringify(receipt));assert.equal(receipt.body.command.state,'pending');
  assert.equal(await commands(),1);assert.equal(await gen(vehicle),'1');assert.equal(await count(vehicle),rawBefore);
  // Two existing transactions (preflight + authoritative), no nested BEGIN
  // or separate readiness transaction, catalog lock before actor/source.
  assert.equal(trace.length,2);
  for(const calls of trace){
    assert.equal(calls.filter(s=>s.startsWith('BEGIN')).length,1);assert.equal(calls.filter(s=>s==='COMMIT').length,1);
    const u=calls.findIndex(s=>s==='LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');
    const tables=calls.findIndex(s=>s.startsWith('LOCK TABLE vehicles,phones,assignments'));
    const actor=calls.findIndex(s=>s.startsWith('SELECT u.id FROM users'));
    assert.ok(u>=0&&tables>u&&actor>tables,JSON.stringify(calls.slice(0,8)));
  }
  assert.equal((await cmd(vehicle,'/'+id+'/execute',adminToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).status,200);
  const m=await cmd(vehicle,'/management?range=recent',foreignToken);assert.equal(m.status,200,JSON.stringify(m));
  const item=m.body.items[0],rid=randomUUID(),restore={kind:'restore',range:'recent',tripId:item.tripId,handle:item.handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  const beforeCommands=await commands(),beforeGen=await gen(vehicle),beforeGate=await gate(vehicle);
  // Reverse DDL race: an unrelated transaction holds the catalog lock.
  const blocker=await ddlDb.connect();
  try{
    await blocker.query('BEGIN');await blocker.query('ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit');
    const blocked=await cmd(vehicle,'/'+rid+'/reserve',foreignToken,restore);
    assert.deepEqual(blocked.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});assert.equal(blocked.status,503);
  }finally{await blocker.query('ROLLBACK');blocker.release();}
  assert.equal(await commands(),beforeCommands);assert.equal(await gen(vehicle),beforeGen);assert.deepEqual(await gate(vehicle),beforeGate);
  assert.equal(await count(vehicle),rawBefore);
  // Committed altered catalog with process readiness still 'true' must
  // fail before journal, fence or raw clear mutations.
  await ddlDb.query('ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit');
  assert.deepEqual((await cmd(vehicle,'/'+rid+'/reserve',foreignToken,restore)).body,{error:'ROUTE_COMMAND_UNAVAILABLE'});
  assert.equal(await commands(),beforeCommands);assert.equal(await gen(vehicle),beforeGen);assert.deepEqual(await gate(vehicle),beforeGate);
  const clear=await request(otherVehicle,'/trips',adminToken,'DELETE');
  assert.equal(clear.status,503);assert.deepEqual(clear.body,{error:'ROUTE_COMMAND_UNAVAILABLE'});assert.equal(clear.clear,null);
  assert.equal(await gen(otherVehicle),null);assert.equal(await count(otherVehicle),1);
  assert.equal(await count(vehicle),rawBefore);assert.equal((await db.query('SELECT revision::text AS n FROM gps_trip_suppressions WHERE id=$1',[id])).rows[0].n,'1');
});
