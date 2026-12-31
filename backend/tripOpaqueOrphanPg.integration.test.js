import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {previewVerifiedRoute,reserveVerifiedRoute,executeVerifiedRoute} from './tripSuppressionCommandAdapter.js';
import {mountRouteCommandHttp} from './tripSuppressionCommandHttp.js';
import {createOpaqueRouteOps} from './tripOpaqueCommandOps.js';
import {canonicalCommand,readCommandGate} from './tripSuppressionCommand.js';
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
import {once} from 'node:events';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('opaque-only orphan canonical cancellation and malformed persisted shapes on actual PostgreSQL HTTP', {skip:!safeDb,timeout:60000},async t=>{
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



  const key=randomBytes(32),foreign=randomUUID(),foreignToken=randomUUID();
  await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,'fixture','fixture','admin','')",[foreign,foreign+'@fixture.invalid']);
  await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(foreignToken),foreign]);
  const ready=async()=>{
    const c=await db.connect();try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='1500ms'");await c.query('LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');return await verifiedRemovalSchema(c,'command-v1');}
    finally{await c.query('ROLLBACK');c.release();}
  };
  const {default:express}=await import('express'),app=express();app.use(express.json({limit:'16kb'}));
  const auth=async(req,res,next)=>{
    const raw=req.headers.authorization;
    if(!raw?.startsWith('Bearer '))return res.status(401).json({error:'AUTH_REQUIRED'});
    const r=await db.query("SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp() AND NOT u.disabled",[hash(raw.slice(7).trim())]);
    if(!r.rows[0])return res.status(401).json({error:'AUTH_INVALID'});req.user=r.rows[0];next();
  };
  const adminOnly=(req,res,next)=>req.user.role==='admin'?next():res.status(403).json({error:'ADMIN_REQUIRED'});
  const rate=(req,res,next)=>next(),slot=handler=>handler;
  mountRouteCommandHttp(app,{auth,admin:adminOnly,rate,slot,...createOpaqueRouteOps({pool:otherDb,key,ready})});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const request=async(v,path,token,body)=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/gps/'+v+'/route-commands'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
    assert.match(response.headers.get('cache-control')??'',/no-store/);
    return {status:response.status,body:await response.json()};
  };
  const gate=v=>readCommandGate((sql,args)=>db.query(sql,args),v);
  const count=async(v)=>(await db.query('SELECT COUNT(*)::int AS n FROM gps_history WHERE vehicle_id=$1',[v])).rows[0].n;
  const generation=async(v)=>(await db.query('SELECT generation::text AS n FROM gps_trip_legacy_fences WHERE vehicle_id=$1',[v])).rows[0]?.n??null;
  const state=async id=>(await db.query('SELECT state,outcome,terminal_reason,terminal_actor_id FROM gps_trip_suppression_commands WHERE id=$1',[id])).rows[0];
  const orphan=(v,revision)=>request(v,'/orphan/cancel',adminToken,{confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:revision});
  const hiddenId=randomUUID(),s={actorId:admin,vehicleId:vehicle,tokenHash:hash(adminToken),commandId:hiddenId,confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  const rawBefore=await count(vehicle);
  const p=await previewVerifiedRoute(db,s,{tripId:'trip-20',range:'recent'});
  assert.equal(p.status,200,JSON.stringify(p));
  assert.equal((await reserveVerifiedRoute(db,s,{kind:'hide',tripId:'trip-20',range:'recent',proofRevision:p.body.proofRevision})).status,200);
  assert.equal((await executeVerifiedRoute(db,{...s,confirmation:'EXECUTE_ONE_ROUTE_COMMAND'})).status,200);
  const m=await request(vehicle,'/management?range=recent',foreignToken);
  assert.equal(m.status,200,JSON.stringify(m));assert.equal(m.body.items.length,1);
  const item=m.body.items[0],rid=randomUUID();
  const reserve={kind:'restore',range:'recent',tripId:item.tripId,handle:item.handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'};
  assert.equal((await request(vehicle,'/'+rid+'/reserve',foreignToken,reserve)).status,200);
  const persisted=(await db.query('SELECT intent,command_digest FROM gps_trip_suppression_commands WHERE id=$1',[rid])).rows[0];
  assert.equal(canonicalCommand({commandId:rid,actorId:foreign,vehicleId:vehicle},persisted.intent).digest,persisted.command_digest);
  const priorGate=await gate(vehicle),gen=await generation(vehicle);
  assert.deepEqual(await request(vehicle,'/pending',adminToken),{status:200,body:{pending:true,command:null}});
  assert.deepEqual(await orphan(vehicle,priorGate.revision),{status:409,body:{error:'ROUTE_ORPHAN_NOT_CONFIRMED'}});
  await db.query("UPDATE users SET role='employee',person_key='P' WHERE id=$1",[foreign]);
  const cancelled=await orphan(vehicle,priorGate.revision);
  assert.deepEqual(cancelled,{status:200,body:{pending:false,revision:String(BigInt(priorGate.revision)+1n),cancelled:true}});
  for(const secret of [rid,hiddenId,foreign,persisted.intent.requestDigest,item.handle])assert.ok(!JSON.stringify(cancelled).includes(secret));
  assert.deepEqual(await state(rid),{state:'cancelled',outcome:{error:'ROUTE_COMMAND_CANCELLED'},terminal_reason:'orphan-inactive',terminal_actor_id:admin});
  assert.equal(await generation(vehicle),gen);assert.equal(await count(vehicle),rawBefore);
  assert.equal((await db.query('SELECT revision::text AS n FROM gps_trip_suppressions WHERE id=$1',[hiddenId])).rows[0].n,'1');
  assert.equal((await request(vehicle,'/'+rid,foreignToken)).status,403);
  await db.query("UPDATE users SET role='admin',person_key='' WHERE id=$1",[foreign]);
  const own=await request(vehicle,'/'+rid,foreignToken);
  assert.equal(own.status,200);assert.equal(own.body.command.state,'cancelled');
  assert.ok(!JSON.stringify(own).includes(hiddenId));assert.ok(!JSON.stringify(own).includes(persisted.intent.requestDigest));
  assert.deepEqual(await request(vehicle,'/'+rid+'/execute',foreignToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),own);
  assert.deepEqual(await request(vehicle,'/'+rid+'/reserve',foreignToken,reserve),own);
  assert.equal(await generation(vehicle),gen);assert.equal(await count(vehicle),rawBefore);
  // Persisted malformed records are deliberately seeded in separate fixture
  // vehicles; never read raw private intent through the mounted boundary.
  await db.query("UPDATE users SET role='employee',person_key='P' WHERE id=$1",[foreign]);
  const baseIntent={kind:'restore',suppressionId:hiddenId,expectedRevision:'1',tripId:'trip-20',range:'recent',requestDigest:'a'.repeat(64)};
  const cases=[
    ['raw historical restore',{kind:'restore',suppressionId:hiddenId,expectedRevision:'1',tripId:'trip-20'}],
    ['wrong key at exact count',{kind:'restore',suppressionId:hiddenId,expectedRevision:'1',tripId:'trip-20',range:'recent',unexpected:'a'.repeat(64)}],
    ['extra field',{...baseIntent,unexpected:'x'}],
    ['numeric revision',{...baseIntent,expectedRevision:1}],
    ['wrong revision',{...baseIntent,expectedRevision:'2'}],
    ['numeric digest',{...baseIntent,requestDigest:1234}],
    ['malformed digest',{...baseIntent,requestDigest:'bad'}],
    ['wrong range',{...baseIntent,range:'all'}],
    ['invalid ledger uuid',{...baseIntent,suppressionId:'not-a-uuid'}],
    ['oversized trip id',{...baseIntent,tripId:'trip-9223372036854775808'}],
    ['unknown kind',{...baseIntent,kind:'other'}],
    ['escaped trip',{...baseIntent,tripId:'trip-20"\\\\x'}],
    ['escaped range',{...baseIntent,range:'recent"\\\\x'}],
    ['escaped receipt digest',{...baseIntent,requestDigest:'a'.repeat(63)+'"'}]
  ];
  let syntheticPoint=1000;
  const seed=async(label,intent,digest)=>{
    const v=randomUUID(),id=randomUUID();
    await db.query('INSERT INTO vehicles(id,registration) VALUES($1,$2)',[v,'FIXTURE-ORPHAN-'+v]);
    const d=typeof digest==='function'?digest({commandId:id,actorId:foreign,vehicleId:v},intent):digest??hash('fixture malformed '+label);
    await db.query('INSERT INTO gps_trip_suppression_commands(id,actor_id,vehicle_id,intent,command_digest) VALUES($1,$2,$3,$4::jsonb,$5)',[id,foreign,v,JSON.stringify(intent),d]);
    await db.query('INSERT INTO gps_history(id,vehicle_id,latitude,longitude,observed_at) VALUES($1,$2,51,17,NOW())',[++syntheticPoint,v]);
    return {v,id};
  };
  for(const [label,intent] of cases){
    const {v,id}=await seed(label,intent),g=await gate(v);
    assert.deepEqual(await request(v,'/pending',adminToken),{status:200,body:{pending:true,command:null}},label);
    assert.deepEqual(await orphan(v,g.revision),{status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}},label);
    assert.deepEqual(await gate(v),g,label);assert.equal(await generation(v),null,label);assert.equal(await count(v),1,label);
    assert.deepEqual(await state(id),{state:'pending',outcome:null,terminal_reason:null,terminal_actor_id:null},label);
  }
  // Actual SQL SHA256 equality must match JS canonicalCommand for both
  // variants, JSONB key reordering, minimum/maximum BIGINT trip IDs and
  // both ranges. Each correct digest cancels only the neutral inactive
  // orphan state, without private fields, raw GPS or a generation fence.
  await t.test('canonical JavaScript and PostgreSQL orphan digest agree across field order and bounds',async()=>{
    const cases=[
      {selectionRevision:'b'.repeat(64),range:'older',tripId:'trip-1',kind:'hide'},
      {kind:'hide',tripId:'trip-9223372036854775807',range:'recent',selectionRevision:'0'.repeat(64)},
      {requestDigest:'c'.repeat(64),range:'older',tripId:'trip-9223372036854775807',expectedRevision:'1',suppressionId:randomUUID(),kind:'restore'},
      {kind:'restore',suppressionId:randomUUID(),expectedRevision:'1',tripId:'trip-1',range:'recent',requestDigest:'f'.repeat(64)}
    ];
    for(const [i,intent] of cases.entries()){
      const {v,id}=await seed('valid canonical '+i,intent,(scope,value)=>canonicalCommand(scope,value).digest);
      const g=await gate(v),r=await orphan(v,g.revision);
      assert.deepEqual(r,{status:200,body:{pending:false,revision:String(BigInt(g.revision)+1n),cancelled:true}});
      assert.ok(!JSON.stringify(r).includes(id));if(intent.suppressionId)assert.ok(!JSON.stringify(r).includes(intent.suppressionId));
      assert.equal((await state(id)).state,'cancelled');assert.equal(await generation(v),null);assert.equal(await count(v),1);
    }
  });
  await t.test('valid-shape wrong journal digest fails closed before any orphan terminal mutation',async()=>{
    // Reuse the exact real opaque intent and same vehicle/active ledger.
    // Only the journal digest is deliberately wrong for this new fixture ID.
    const id=randomUUID(),badDigest='0'.repeat(64);
    const canonical=canonicalCommand({commandId:id,actorId:foreign,vehicleId:vehicle},persisted.intent);
    assert.ok(canonical);assert.notEqual(canonical.digest,badDigest);
    await db.query('INSERT INTO gps_trip_suppression_commands(id,actor_id,vehicle_id,intent,command_digest) VALUES($1,$2,$3,$4::jsonb,$5)',[id,foreign,vehicle,JSON.stringify(persisted.intent),badDigest]);
    const g=await gate(vehicle),r=await orphan(vehicle,g.revision);
    assert.deepEqual(r,{status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}});
    assert.deepEqual(await gate(vehicle),g);
    assert.deepEqual(await state(id),{state:'pending',outcome:null,terminal_reason:null,terminal_actor_id:null});
    assert.equal(await generation(vehicle),gen);assert.equal(await count(vehicle),rawBefore);
    assert.equal((await db.query('SELECT revision::text AS n FROM gps_trip_suppressions WHERE id=$1',[hiddenId])).rows[0].n,'1');
    const invalidHide={kind:'hide',tripId:'trip-1',range:'recent',selectionRevision:'a'.repeat(64)};
    const h=await seed('wrong hide journal digest',invalidHide,(scope,value)=>{
      const good=canonicalCommand(scope,value).digest;
      return good.slice(0,-1)+(good.endsWith('0')?'1':'0');
    });
    const hg=await gate(h.v);
    assert.deepEqual(await orphan(h.v,hg.revision),{status:503,body:{error:'ROUTE_COMMAND_UNAVAILABLE'}});
    assert.deepEqual(await gate(h.v),hg);
    assert.deepEqual(await state(h.id),{state:'pending',outcome:null,terminal_reason:null,terminal_actor_id:null});
    assert.equal(await generation(h.v),null);assert.equal(await count(h.v),1);
  });
  assert.equal(await count(vehicle),rawBefore);assert.equal((await db.query('SELECT count(*)::int AS n FROM gps_current WHERE vehicle_id=$1',[vehicle])).rows[0].n,1);
});
