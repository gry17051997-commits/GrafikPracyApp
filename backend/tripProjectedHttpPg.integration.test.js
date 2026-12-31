import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createTripReadDb} from './tripReadDb.js';
import {createProjectedTripReads} from './tripProjectedRead.js';
import {createReviewedLegacyClear} from './tripLegacyClear.js';
import {mountProjectedTripReadHttp,mountLegacyTripClearHttp} from './tripProjectedHttp.js';
import {mountRouteCommandHttp} from './tripSuppressionCommandHttp.js';
import {createOpaqueRouteOps} from './tripOpaqueCommandOps.js';
import {canReadVehicleTelemetry} from './gpsAccess.js';
import {isApprovedAccount} from './accountAccess.js';
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
import {once} from 'node:events';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('combined test-only projected reads, opaque commands and fenced legacy clear on actual HTTP/PostgreSQL', {skip:!safeDb,timeout:60000},async t=>{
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



  const foreign=randomUUID(),foreignToken=randomUUID(),locator=randomUUID(),locatorToken=randomUUID(),unlinked=randomUUID(),unlinkedToken=randomUUID();
  for(const [id,role,key,token] of [[foreign,'admin','',foreignToken],[locator,'locator','',locatorToken],[unlinked,'employee','',unlinkedToken]]){
   await db.query('INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,$3,$4,$5,$6)',[id,id+'@fixture.invalid','fixture',role,role,key]);
   await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(token),id]);
  }
  const otherVehicle=randomUUID(),inactive=randomUUID(),phone=randomUUID();
  await db.query('INSERT INTO vehicles(id,registration) VALUES($1,$2)',[otherVehicle,'FIXTURE-OTHER']);
  await db.query('INSERT INTO vehicles(id,registration,active) VALUES($1,$2,false)',[inactive,'FIXTURE-INACTIVE']);
  await db.query('INSERT INTO phones(id,name,device_token_hash) VALUES($1,$2,$3)',[phone,'fixture',hash(randomUUID())]);
  await db.query('INSERT INTO assignments(id,vehicle_id,phone_id,user_id) VALUES($1,$2,$3,$4)',[randomUUID(),vehicle,phone,locator]);
  const geo={warehouseGeo:{'PNT A':{latitude:51.2,longitude:17.2,radius:100},'PNT B':{latitude:51.21,longitude:17.2,radius:100}}};
  await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('warehouseZones','main',$1::jsonb)",[JSON.stringify(geo)]);
  const sample=async(id,v,seconds,lat,lon,speed,driver,shift=1,epoch=start)=>{
    const stamp=new Date(epoch+seconds*1000).toISOString();
    await db.query('INSERT INTO gps_history(id,vehicle_id,latitude,longitude,accuracy,speed,observed_at,received_at,driver_key,driver_name,shift_date,shift_number,point_id) VALUES($1,$2,$3,$4,5,$5,$6,$6,$7,$7,$8,$9,$10)',[id,v,lat,lon,speed,stamp,driver,stamp.slice(0,10),shift,'fixture-'+id]);
  };
  // A sibling driver and custom warehouse dwell; independent warehouse stop
  // must remain visible after hiding the outside-origin P route.
  await sample(40,vehicle,3600,51.2,17.2,10,'M',2);
  await sample(41,vehicle,3660,51.21,17.2,10,'M',2);
  for(const [i,s] of [0,100,200,300,400,500,600].entries())await sample(42+i,vehicle,3670+s,51.21,17.2,0,'M',2);
  // Older range and separate vehicle with its own complete route/fence.
  const older=start-45*86400000;
  for(const [v,offset,epoch] of [[vehicle,100,older],[otherVehicle,200,start]]){
    await sample(offset,v,-60,51.09,17.1,0,'M',1,epoch);
    await sample(offset+10,v,0,51.1,17.1,10,'P',1,epoch);
    await sample(offset+11,v,60,51.106,17.1,10,'P',1,epoch);
    for(const [i,s] of [0,100,200,300,400,500,600].entries())await sample(offset+12+i,v,70+s,51.106,17.1,0,'P',1,epoch);
  }
  await db.query('INSERT INTO gps_current(vehicle_id,latitude,longitude,observed_at) VALUES($1,51.106,17.1,$2)',[otherVehicle,at(670)]);
  await sample(300,inactive,0,51.3,17.3,0,'P');
  const readDb=createTripReadDb(pg.Pool,{connectionString:local.toString(),ssl:false},{budgetMs:25000});
  t.after(()=>readDb.close());
  const canReadGpsVehicle=async(user,v,q)=>{
    if(user.role!=='locator')return canReadVehicleTelemetry({role:user.role,userId:user.id,personKey:user.person_key,unlinkedApproved:user.unlinked_access_approved});
    const result=await q('SELECT 1 FROM assignments WHERE vehicle_id=$1 AND user_id=$2 AND active=true LIMIT 1',[v,user.id]);
    return canReadVehicleTelemetry({role:user.role,userId:user.id,assignedUserId:result.rows[0]?user.id:null});
  };
  const reads=createProjectedTripReads({tripReadDb:readDb,canReadGpsVehicle});
  const ready=async()=>{
    const c=await db.connect();try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout='1500ms'");await c.query('LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');return await verifiedRemovalSchema(c,'command-v1');}
    finally{await c.query('ROLLBACK');c.release();}
  };
  const {default:express}=await import('express'),app=express();app.use(express.json({limit:'16kb'}));
  const auth=async(req,res,next)=>{
    const raw=req.headers.authorization;
    if(!raw?.startsWith('Bearer '))return res.status(401).json({error:'AUTH_REQUIRED'});
    const r=await db.query("SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=$1 AND s.expires_at>clock_timestamp() AND NOT u.disabled",[hash(raw.slice(7).trim())]);
    if(!r.rows[0])return res.status(401).json({error:'AUTH_INVALID'});
    if(!isApprovedAccount(r.rows[0]))return res.status(403).json({error:'ACCOUNT_APPROVAL_REQUIRED'});
    req.user=r.rows[0];next();
  };
  const adminOnly=(req,res,next)=>req.user.role==='admin'?next():res.status(403).json({error:'ADMIN_REQUIRED'});
  const limited=res=>{res.set('Retry-After','2');return res.status(429).json({error:'RATE_LIMITED',retryAfter:2});};
  const rate=(req,res,next)=>req.headers['x-fixture-rate']==='deny'?limited(res):next();
  let active=0,holdGate=null;
  const slot=handler=>async(req,res)=>{
    if(active>=2)return limited(res);
    active++;try{if(req.headers['x-fixture-hold']==='yes'&&holdGate){holdGate.enter();await holdGate.wait;}await handler(req,res);}finally{active--;}
  };
  const matches=[];
  const matcher=async(points,context)=>{matches.push({points,context});return {matched:true,matchedSegments:[points.map(p=>[p.latitude,p.longitude])]};};
  mountProjectedTripReadHttp(app,{auth,rate,slot,ready,reads,matcher});
  mountLegacyTripClearHttp(app,{auth,admin:adminOnly,rate,slot,ready,clear:createReviewedLegacyClear(db)});
  mountRouteCommandHttp(app,{auth,admin:adminOnly,rate,slot,...createOpaqueRouteOps({pool:otherDb,key:randomBytes(32),ready})});
  const server=app.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const request=async(v,path,token,method='GET',body,extra={})=>{
    const response=await fetch('http://127.0.0.1:'+server.address().port+'/api/gps/'+v+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...extra},...(body===undefined?{}:{body:JSON.stringify(body)})});
    assert.match(response.headers.get('cache-control')??'',/no-store/);
    return {status:response.status,body:await response.json(),clear:response.headers.get('x-gps-history-clear'),retry:response.headers.get('retry-after')};
  };
  const cmd=(v,path,token,body)=>request(v,'/route-commands'+path,token,body===undefined?'GET':'POST',body);
  const list=(v=vehicle,token=adminToken,range='recent')=>request(v,'/trips?range='+range,token);
  const detail=(v,id,token=adminToken,matched=true)=>request(v,'/trips/'+id+(matched?'?matched=1':''),token);
  const count=async(v)=>(await db.query('SELECT COUNT(*)::int AS n FROM gps_history WHERE vehicle_id=$1',[v])).rows[0].n;
  const check=(r,status,error)=>{assert.equal(r.status,status,JSON.stringify(r));if(error)assert.equal(r.body.error,error);return r.body;};
  const before=await count(vehicle),otherBefore=await count(otherVehicle);
  check(await list(vehicle,null),401,'AUTH_REQUIRED');
  check(await list(vehicle,unlinkedToken),403,'ACCOUNT_APPROVAL_REQUIRED');
  const initial=check(await list(),200);
  assert.deepEqual(initial.trips.map(x=>[x.id,x.driverKey]).sort(),[['trip-20','P'],['trip-40','M']]);
  assert.ok(initial.warehouseStops.some(s=>s.warehouseName==='PNT B'&&s.driverKey==='M'&&s.durationSeconds>=600));
  assert.equal(initial.routeCommandPending,false);
  assert.deepEqual(check(await list(vehicle,employeeToken),200).trips,initial.trips);
  assert.deepEqual(check(await list(vehicle,locatorToken),200).trips,initial.trips);
  check(await list(otherVehicle,locatorToken),403,'GPS_VEHICLE_FORBIDDEN');
  check(await list(randomUUID()),404,'VEHICLE_NOT_FOUND');
  assert.deepEqual(check(await list(vehicle,adminToken,'older'),200).trips.map(x=>x.id),['trip-110']);
  assert.deepEqual(check(await list(vehicle,adminToken,'invalid'),200).trips,initial.trips);
  check(await detail(vehicle,'invalid'),400,'INVALID_TRIP_ID');
  check(await detail(vehicle,'trip-99999'),404,'TRIP_NOT_FOUND');
  const shown=check(await detail(vehicle,'trip-20'),200);
  assert.equal(matches.length,1);assert.deepEqual(matches[0].context,{vehicleId:vehicle,tripId:'trip-20'});
  assert.deepEqual(shown.matchedSegments,[shown.trip.points.map(p=>[p.latitude,p.longitude])]);
  assert.ok(matches[0].points.every(p=>p.observed_at===p.observedAt));
  assert.equal(check(await detail(vehicle,'trip-110',locatorToken,false),200).trip.id,'trip-110');
  const limitedRead=await request(vehicle,'/trips',adminToken,'GET',undefined,{'x-fixture-rate':'deny'});
  check(limitedRead,429,'RATE_LIMITED');assert.equal(limitedRead.retry,'2');
  let held=0,enterAll,releaseAll;const entered=new Promise(r=>enterAll=r),wait=new Promise(r=>releaseAll=r);
  holdGate={wait,enter:()=>{if(++held===2)enterAll();}};
  const h1=request(vehicle,'/trips',adminToken,'GET',undefined,{'x-fixture-hold':'yes'}),h2=request(vehicle,'/trips',employeeToken,'GET',undefined,{'x-fixture-hold':'yes'});
  await entered;
  try{const r=await list();check(r,429,'RATE_LIMITED');assert.equal(r.retry,'2');}finally{releaseAll();}
  check(await h1,200);check(await h2,200);holdGate=null;
  const hide=async(v,id,token=adminToken)=>{
    const c=randomUUID(),p=check(await cmd(v,'/'+c+'/preview?tripId='+id+'&range=recent',token),200);
    check(await cmd(v,'/'+c+'/reserve',token,{kind:'hide',tripId:id,range:'recent',proofRevision:p.proofRevision,confirmation:'RESERVE_ONE_ROUTE_COMMAND'}),200);
    return c;
  };
  const commandId=await hide(vehicle,'trip-20');
  const pending=check(await list(vehicle,locatorToken),200);
  assert.equal(pending.routeCommandPending,true);assert.deepEqual(pending.trips,initial.trips);
  const blocked=await request(vehicle,'/trips',adminToken,'DELETE');
  check(blocked,409,'ROUTE_COMMAND_PENDING');assert.equal(blocked.clear,null);assert.equal(await count(vehicle),before);
  check(await request(vehicle,'/trips/clear',employeeToken,'POST'),403,'ADMIN_REQUIRED');
  check(await cmd(vehicle,'/'+commandId+'/execute',adminToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),200);
  const hidden=check(await list(vehicle,employeeToken),200);
  assert.equal(hidden.routeCommandPending,false);assert.equal(hidden.routeReviewRequired,false);
  assert.deepEqual(hidden.trips.map(x=>[x.id,x.driverKey]),[['trip-40','M']]);
  assert.deepEqual(hidden.warehouseStops,initial.warehouseStops);
  assert.ok(hidden.trips.reduce((n,x)=>n+x.distanceKm,0)<initial.trips.reduce((n,x)=>n+x.distanceKm,0));
  const matchedBefore=matches.length;
  check(await detail(vehicle,'trip-20',locatorToken),410,'TRIP_HIDDEN');assert.equal(matches.length,matchedBefore);
  const sibling=check(await detail(vehicle,'trip-40',locatorToken),200);
  assert.equal(sibling.trip.driverKey,'M');assert.deepEqual(sibling.matchedSegments,[sibling.trip.points.map(p=>[p.latitude,p.longitude])]);
  assert.deepEqual(check(await list(otherVehicle,employeeToken),200).trips.map(x=>x.id),['trip-210']);
  assert.ok(!JSON.stringify(hidden).includes(commandId));assert.ok(!JSON.stringify(sibling).includes(commandId));
  assert.equal(await count(vehicle),before);
  const management=check(await cmd(vehicle,'/management?range=recent',foreignToken),200);
  assert.equal(management.items.length,1);assert.ok(!JSON.stringify(management).includes(commandId));
  const rid=randomUUID(),item=management.items[0];
  const receipt=check(await cmd(vehicle,'/'+rid+'/reserve',foreignToken,{kind:'restore',range:'recent',tripId:item.tripId,handle:item.handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'}),200);
  assert.ok(!JSON.stringify(receipt).includes(commandId));assert.equal(check(await list(vehicle,employeeToken),200).routeCommandPending,true);
  check(await request(vehicle,'/trips/clear',adminToken,'POST'),409,'ROUTE_COMMAND_PENDING');
  const restored=check(await cmd(vehicle,'/'+rid+'/execute',foreignToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),200);
  assert.ok(!JSON.stringify(restored).includes(commandId));
  assert.deepEqual(check(await list(),200).trips,initial.trips);assert.deepEqual(check(await detail(vehicle,'trip-20'),200).trip,shown.trip);
  assert.equal(await count(vehicle),before);
  // Two exact hidden routes in one current vehicle/range: human summaries
  // correspond to the same previously verified ordinary route groups, with
  // warehouse labels/distance but no private source/actor/command identifiers.
  const firstHidden=await hide(vehicle,'trip-20');
  check(await cmd(vehicle,'/'+firstHidden+'/execute',adminToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),200);
  const secondHidden=await hide(vehicle,'trip-40');
  check(await cmd(vehicle,'/'+secondHidden+'/execute',adminToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),200);
  check(await cmd(vehicle,'/management?range=recent',employeeToken),403,'ADMIN_REQUIRED');
  check(await cmd(vehicle,'/management?range=recent',locatorToken),403,'ADMIN_REQUIRED');
  const multi=check(await cmd(vehicle,'/management?range=recent',foreignToken),200);
  assert.deepEqual(Object.keys(multi).sort(),['vehicleId','range','items','reviewRequired','unselectableCount'].sort());
  assert.equal(multi.vehicleId,vehicle);assert.equal(multi.range,'recent');assert.equal(multi.reviewRequired,false);assert.equal(multi.unselectableCount,0);
  assert.deepEqual(multi.items.map(i=>i.tripId),['trip-20','trip-40']);
  for(const entry of multi.items){
    const original=initial.trips.find(t=>t.id===entry.tripId);
    assert.deepEqual(Object.keys(entry).sort(),['tripId','handle','expiresAt','summary'].sort());
    assert.deepEqual(entry.summary,{startedAt:original.startedAt,endedAt:original.endedAt,startWarehouse:original.startWarehouse,endWarehouse:original.endWarehouse,distanceMeters:Math.round(original.distanceMetersExact)});
  }
  assert.equal(multi.items[1].summary.startWarehouse,'PNT A');assert.equal(multi.items[1].summary.endWarehouse,'PNT B');
  const wire=JSON.stringify(multi);
  for(const privateValue of [firstHidden,secondHidden,admin,foreign,adminToken,foreignToken])assert.ok(!wire.includes(privateValue));
  for(const privateKey of ['latitude','longitude','points','driverKey','driverName','evidence','membershipFingerprint','suppressionId','createdBy'])assert.ok(!wire.includes(privateKey));
  assert.deepEqual(check(await cmd(otherVehicle,'/management?range=recent',foreignToken),200),{vehicleId:otherVehicle,range:'recent',items:[],reviewRequired:false,unselectableCount:0});
  assert.deepEqual(check(await cmd(vehicle,'/management?range=older',foreignToken),200),{vehicleId:vehicle,range:'older',items:[],reviewRequired:false,unselectableCount:0});
  assert.deepEqual(check(await list(vehicle,employeeToken),200).trips,[]);
  const selected=multi.items[1],restoreSelected=randomUUID();
  check(await cmd(vehicle,'/'+restoreSelected+'/reserve',foreignToken,{kind:'restore',range:'recent',tripId:selected.tripId,handle:selected.handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'}),200);
  check(await cmd(vehicle,'/'+restoreSelected+'/execute',foreignToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),200);
  assert.deepEqual(check(await list(vehicle,employeeToken),200).trips.map(x=>x.id),['trip-40']);
  const oldFirst=multi.items[0];
  check(await cmd(vehicle,'/'+randomUUID()+'/reserve',foreignToken,{kind:'restore',range:'recent',tripId:oldFirst.tripId,handle:oldFirst.handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'}),409,'ROUTE_RESTORE_HANDLE_STALE');
  const currentFirst=check(await cmd(vehicle,'/management?range=recent',foreignToken),200).items[0],restoreFirst=randomUUID();
  assert.equal(currentFirst.tripId,'trip-20');
  check(await cmd(vehicle,'/'+restoreFirst+'/reserve',foreignToken,{kind:'restore',range:'recent',tripId:currentFirst.tripId,handle:currentFirst.handle,confirmation:'RESERVE_ONE_ROUTE_COMMAND'}),200);
  check(await cmd(vehicle,'/'+restoreFirst+'/execute',foreignToken,{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'}),200);
  assert.deepEqual(check(await list(),200).trips,initial.trips);assert.equal(await count(vehicle),before);
  // Full-history clear only on separate synthetic vehicle, after terminal.
  const second=await hide(otherVehicle,'trip-210');
  check(await request(otherVehicle,'/trips/clear',adminToken,'POST'),409,'ROUTE_COMMAND_PENDING');
  assert.equal(await count(otherVehicle),otherBefore);
  check(await cmd(otherVehicle,'/'+second+'/cancel',adminToken,{confirmation:'CANCEL_ONE_ROUTE_COMMAND'}),200);
  const cleared=await request(otherVehicle,'/trips/clear',adminToken,'POST');
  assert.deepEqual(check(cleared,200),{ok:true,deletedCount:otherBefore,vehicleId:otherVehicle,method:'POST'});assert.equal(cleared.clear,'v1');
  assert.deepEqual(check(await list(otherVehicle),200).trips,[]);
  const clearedInactive=await request(inactive,'/trips',adminToken,'DELETE');
  assert.deepEqual(check(clearedInactive,200),{ok:true,deletedCount:1,vehicleId:inactive,method:'DELETE'});assert.equal(clearedInactive.clear,'v1');
  check(await request(randomUUID(),'/trips',adminToken,'DELETE'),404,'VEHICLE_NOT_FOUND');
  assert.equal(await count(vehicle),before);assert.equal((await db.query('SELECT count(*)::int AS n FROM gps_current')).rows[0].n,2);
  // Schema readiness fail closed on every boundary, no delete/matching.
  await db.query('ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit');
  const unavailable=await list();check(unavailable,503,'GPS_TRIP_READ_UNAVAILABLE');assert.equal(unavailable.retry,'2');
  check(await request(vehicle,'/trips',adminToken,'DELETE'),503,'ROUTE_COMMAND_UNAVAILABLE');assert.equal(await count(vehicle),before);
  check(await cmd(vehicle,'/management?range=recent',adminToken),503,'ROUTE_COMMAND_UNAVAILABLE');
});
