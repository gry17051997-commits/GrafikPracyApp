import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {findOwnPendingRouteCommand,getOwnRouteCommand,cancelRouteCommand,cancelOrphanRouteCommand,readCommandGate} from './tripSuppressionCommand.js';
import {mountRouteCommandHttp} from './tripSuppressionCommandHttp.js';
import {createOpaqueRouteOps} from './tripOpaqueCommandOps.js';
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
import {once} from 'node:events';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('real localhost Express + isolated PG HTTP reservation/recovery and neutral foreign fence', {skip:!safeDb,timeout:60000},async t=>{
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

  const secondToken=randomUUID(),token2=hash(secondToken);await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[token2,admin]);
  const scope=(id,tokenHash=hash(adminToken))=>({commandId:id,actorId:admin,vehicleId:vehicle,tokenHash});
  const count=async(table)=>(await db.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  const before=await count('gps_history'),id=randomUUID(),s1=scope(id),s2=scope(id,token2);
  const {default:express}=await import('express');
  const foreign=randomUUID(),foreignToken=randomUUID();
  await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,'fixture','fixture','admin','')",[foreign,foreign+'@fixture.invalid']);
  await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(foreignToken),foreign]);
  const ready=async()=>{
    const c=await db.connect();try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='1500ms'");await c.query('LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');return await verifiedRemovalSchema(c,'command-v1');}
    finally{await c.query('ROLLBACK');c.release();}
  };
  const key=randomBytes(32);let holdGate=null;
  const makeServer=async(pool,secret=key,vid=vehicle)=>{
    const app=express();app.use(express.json({limit:'16kb'}));
    const auth=async(req,res,next)=>{
      const raw=req.headers.authorization;
      if(!raw?.startsWith('Bearer '))return res.status(401).json({error:'AUTH_REQUIRED'});
      const r=await pool.query("SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp() AND NOT u.disabled",[hash(raw.slice(7).trim())]);
      if(!r.rows[0])return res.status(401).json({error:'AUTH_INVALID'});req.user=r.rows[0];next();
    };
    const adminOnly=(req,res,next)=>req.user.role==='admin'?next():res.status(403).json({error:'ADMIN_REQUIRED'});
    const rate=(req,res,next)=>req.headers['x-fixture-rate']==='deny'?res.status(429).json({error:'RATE_LIMITED'}):next();
    let active=0;
    const slot=handler=>async(req,res)=>{if(active>=2)return res.status(429).json({error:'RATE_LIMITED'});active++;try{if(req.headers['x-fixture-hold']==='yes'&&holdGate){holdGate.enter();await holdGate.wait;}await handler(req,res);}finally{active--;}};
    mountRouteCommandHttp(app,{auth,admin:adminOnly,rate,slot,...createOpaqueRouteOps({pool,key:secret,ready})});
    const server=app.listen(0,'127.0.0.1');await once(server,'listening');
    t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
    const base='http://127.0.0.1:'+server.address().port+'/api/gps/'+vid+'/route-commands';
    return async(path,token,body,extra={})=>{
      const response=await fetch(base+path,{method:body===undefined?'GET':'POST',headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
      assert.match(response.headers.get('cache-control')??'',/no-store/);
      return {status:response.status,body:await response.json()};
    };
  };
  assert.equal(await ready(),true);
  const a=await makeServer(db),b=await makeServer(otherDb);
  assert.equal((await a('/pending',null)).status,401);
  assert.equal((await a('/pending',employeeToken)).status,403);
  assert.equal((await a('/pending',adminToken,undefined,{'x-fixture-rate':'deny'})).status,429);
  assert.equal((await a('/pending?actorId='+foreign,adminToken)).status,400);
  assert.equal((await a('/management?range=recent',null)).status,401);
  assert.equal((await a('/management?range=recent',employeeToken)).status,403);
  assert.equal((await a('/management?range=recent',adminToken,undefined,{'x-fixture-rate':'deny'})).status,429);
  let holdEntered=0,allEntered,releaseHold;
  const entered=new Promise(r=>allEntered=r),wait=new Promise(r=>releaseHold=r);
  holdGate={wait,enter:()=>{if(++holdEntered===2)allEntered();}};
  const h1=a('/management?range=recent',adminToken,undefined,{'x-fixture-hold':'yes'}),h2=a('/management?range=recent',adminToken,undefined,{'x-fixture-hold':'yes'});
  await entered;
  try{assert.deepEqual(await a('/management?range=recent',adminToken),{status:429,body:{error:'RATE_LIMITED'}});}
  finally{releaseHold();}
  assert.deepEqual(await h1,{status:200,body:{vehicleId:vehicle,range:'recent',items:[],reviewRequired:false,unselectableCount:0}});assert.deepEqual(await h2,{status:200,body:{vehicleId:vehicle,range:'recent',items:[],reviewRequired:false,unselectableCount:0}});holdGate=null;
  const missing=await makeServer(db,null);
  assert.deepEqual(await missing('/management?range=recent',adminToken),{status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}});
  const p=await a('/'+id+'/preview?tripId=trip-20&range=recent',adminToken);
  assert.equal(p.status,200,JSON.stringify(p));assert.equal(p.body.tripId,'trip-20');
  assert.doesNotMatch(JSON.stringify(p.body),/tokenHash|selectionRevision|membershipFingerprint|latitude/);
  const reserve={kind:'hide',tripId:'trip-20',range:'recent',proofRevision:p.body.proofRevision,confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  assert.equal((await a('/'+id+'/reserve',adminToken,{...reserve,actorId:foreign})).status,400);
  assert.equal((await b('/'+id+'/reserve',secondToken,reserve)).status,409);
  assert.equal(await count('gps_trip_suppression_commands'),0);
  // ACK deliberately ignored: a second HTTP app/pool and same actor session
  // recover the durable exact command without the original proof/token.
  assert.equal((await a('/'+id+'/reserve',adminToken,reserve)).status,200);
  assert.equal((await b('/pending',secondToken)).body.command.id,id);
  assert.deepEqual((await b('/pending',foreignToken)).body,{pending:true,command:null});
  assert.equal((await b('/'+id,foreignToken)).status,404);
  assert.equal((await b('/'+id+'/execute',foreignToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).status,404);
  assert.equal((await b('/orphan/cancel',foreignToken,{confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:'1'})).status,409);
  await db.query('DELETE FROM sessions WHERE token_hash=$1',[hash(adminToken)]);
  assert.equal((await a('/pending',adminToken)).status,401);
  const executed=await b('/'+id+'/execute',secondToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'});
  assert.equal(executed.status,200,JSON.stringify(executed));assert.equal(executed.body.command.state,'committed');
  assert.deepEqual((await b('/'+id+'/execute',secondToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).body,executed.body);
  const rid=randomUUID(),rawRestore={kind:'restore',suppressionId:id,expectedRevision:'1',confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  assert.equal((await b('/'+rid+'/reserve',secondToken,rawRestore)).status,400);
  // Raw historical compatibility is direct internal only. Strict mounted
  // operations must refuse before any effect, not merely redact afterwards.
  const legacy=randomUUID(),legacyScope={...scope(legacy,token2),confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  assert.equal((await reserveVerifiedRoute(db,legacyScope,{kind:'restore',suppressionId:id,expectedRevision:'1'})).status,200);
  const oldGen=(await db.query('SELECT generation::text AS n FROM gps_trip_legacy_fences WHERE vehicle_id=$1',[vehicle])).rows[0].n;
  const oldGate=await readCommandGate((sql,args)=>db.query(sql,args),vehicle);
  const unavailable={status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}};
  assert.deepEqual(await b('/'+legacy,secondToken),unavailable);
  assert.deepEqual(await b('/pending',secondToken),unavailable);
  assert.deepEqual(await b('/pending',foreignToken),{status:200,body:{pending:true,command:null}});
  assert.deepEqual(await b('/'+legacy+'/execute',secondToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),unavailable);
  assert.deepEqual(await b('/'+legacy+'/cancel',secondToken,{confirmation:'CANCEL_ONE_ROUTE_COMMAND'}),unavailable);
  await db.query("UPDATE users SET role='employee',person_key='P' WHERE id=$1",[admin]);
  assert.deepEqual(await a('/orphan/cancel',foreignToken,{confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:oldGate.revision}),unavailable);
  await db.query("UPDATE users SET role='admin',person_key='' WHERE id=$1",[admin]);
  assert.deepEqual(await readCommandGate((sql,args)=>db.query(sql,args),vehicle),oldGate);
  assert.equal((await db.query('SELECT generation::text AS n FROM gps_trip_legacy_fences WHERE vehicle_id=$1',[vehicle])).rows[0].n,oldGen);
  assert.deepEqual((await db.query('SELECT state,outcome FROM gps_trip_suppression_commands WHERE id=$1',[legacy])).rows[0],{state:'pending',outcome:null});
  assert.equal((await db.query('SELECT revision::text AS n FROM gps_trip_suppressions WHERE id=$1',[id])).rows[0].n,'1');
  assert.equal((await cancelRouteCommand(db,{...legacyScope,confirmation:'CANCEL_ONE_ROUTE_COMMAND'})).status,200);
  const rotated=await makeServer(db,randomBytes(32));
  const otherVehicle=randomUUID();await db.query('INSERT INTO vehicles(id,registration) VALUES($1,$2)',[otherVehicle,'FIXTURE-OPAQUE-OTHER']);
  const other=await makeServer(db,key,otherVehicle);
  const foreignSecond=randomUUID();await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(foreignSecond),foreign]);
  const management=async()=>{
    const result=await b('/management?range=recent',foreignToken);
    assert.equal(result.status,200,JSON.stringify(result));assert.equal(result.body.items.length,1);
    const item=result.body.items[0];assert.deepEqual(Object.keys(item).sort(),['tripId','handle','expiresAt','summary'].sort());
    assert.equal(result.body.vehicleId,vehicle);assert.equal(result.body.range,'recent');assert.equal(result.body.reviewRequired,false);assert.equal(result.body.unselectableCount,0);
    assert.equal(item.tripId,'trip-20');assert.ok(!JSON.stringify(result).includes(id));
    return {kind:'restore',range:'recent',tripId:item.tripId,handle:item.handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  };
  const restore=await management(),bad=randomUUID(),stale={status:409,body:{error:'ROUTE_RESTORE_HANDLE_STALE'}};
  assert.deepEqual(await b('/'+bad+'/reserve',secondToken,restore),stale);
  assert.deepEqual(await b('/'+bad+'/reserve',foreignSecond,restore),stale);
  assert.deepEqual(await other('/'+bad+'/reserve',foreignToken,restore),stale);
  assert.deepEqual(await rotated('/'+bad+'/reserve',foreignToken,restore),stale);
  const first=await b('/'+rid+'/reserve',foreignToken,restore);assert.equal(first.status,200,JSON.stringify(first));
  assert.deepEqual(first.body.command,{id:rid,state:'pending',kind:'restore',vehicleId:vehicle,tripId:'trip-20',range:'recent',expectedRevision:'1'});
  const redacted=result=>{assert.ok(!JSON.stringify(result).includes(id));assert.doesNotMatch(JSON.stringify(result),/suppressionId|requestDigest|tokenHash/);};
  redacted(first);
  assert.deepEqual(await b('/'+rid+'/reserve',foreignToken,restore),first);
  assert.deepEqual(await rotated('/'+rid+'/reserve',foreignToken,restore),{status:409,body:{error:'ROUTE_COMMAND_CONFLICT'}});
  assert.deepEqual(await b('/'+rid+'/reserve',foreignSecond,restore),{status:409,body:{error:'ROUTE_COMMAND_CONFLICT'}});
  assert.deepEqual(await rotated('/'+rid,foreignSecond),first);redacted(await rotated('/pending',foreignSecond));
  assert.deepEqual(await a('/pending',secondToken),{status:200,body:{pending:true,command:null}});
  assert.equal((await a('/'+rid,secondToken)).status,404);
  const cancelled=await rotated('/'+rid+'/cancel',foreignSecond,{confirmation:'CANCEL_ONE_ROUTE_COMMAND'});
  assert.equal(cancelled.body.command.state,'cancelled');redacted(cancelled);
  const restore2=await management(),rid2=randomUUID(),r2=await b('/'+rid2+'/reserve',foreignToken,restore2);
  assert.equal(r2.status,200,JSON.stringify(r2));redacted(r2);
  const done=await rotated('/'+rid2+'/execute',foreignSecond,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'});
  assert.equal(done.status,200,JSON.stringify(done));assert.deepEqual(done.body.command.outcome,{ok:true,vehicleId:vehicle,tripId:'trip-20',revision:'2',restored:true});redacted(done);
  assert.deepEqual(await rotated('/'+rid2,foreignSecond),done);
  assert.deepEqual(await b('/management?range=recent',foreignToken),{status:200,body:{vehicleId:vehicle,range:'recent',items:[],reviewRequired:false,unselectableCount:0}});
  const oid=randomUUID(),op=await b('/'+oid+'/preview?tripId=trip-20&range=recent',secondToken);
  assert.equal(op.status,200);assert.equal((await b('/'+oid+'/reserve',secondToken,{...reserve,proofRevision:op.body.proofRevision})).status,200);
  const gate=await readCommandGate((sql,args)=>db.query(sql,args),vehicle);
  await db.query("UPDATE users SET role='employee',person_key='P' WHERE id=$1",[admin]);
  assert.equal((await b('/pending',secondToken)).status,403);
  assert.deepEqual((await a('/orphan/cancel',foreignToken,{confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:gate.revision})).body,{pending:false,revision:String(BigInt(gate.revision)+1n),cancelled:true});
  await db.query("UPDATE users SET role='admin',person_key='' WHERE id=$1",[admin]);
  assert.equal((await b('/'+oid+'/execute',secondToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).body.command.state,'cancelled');
  assert.equal(await count('gps_history'),before);assert.equal(await count('gps_current'),1);assert.equal(await count('gps_trip_suppressions'),1);
  // Altered reviewed catalog disables HTTP before any command operation.
  await db.query('ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit');
  assert.deepEqual(await a('/pending',foreignToken),{status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}});
});