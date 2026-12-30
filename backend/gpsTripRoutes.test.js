import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { TripReadUnavailable } from './tripReadDb.js';

const listPath='/api/gps/:vehicleId/trips',detailPath=listPath+'/:tripId';
const day=86400000,now=Date.UTC(2026,11,26,20);
function movingRows(firstId,length,time,vehicle='v',driver='P'){
  return Array.from({length},(_,i)=>({
    id:firstId+i,vehicle_id:vehicle,observed_at:new Date(time+i*30000).toISOString(),
    latitude:52+(i%2)*0.006,longitude:15,accuracy:5,speed:20,driver_key:driver
  }));
}
async function harness(){
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  // Execute the actual route registrations, shared query and admission wrapper.
  const listStart=server.indexOf('const MAX_TRIP_DETAIL_POINTS=');
  const listEnd=server.indexOf('const clearGpsTripHistory=',listStart);
  const detailStart=server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId'");
  const detailEnd=server.indexOf("app.get('/api/gps/:vehicleId/history'",detailStart);
  assert.ok(listStart>=0&&listEnd>listStart&&detailStart>listEnd&&detailEnd>detailStart);
  const routes=new Map(),historyQueries=[];
  const state={permitted:true,rows:[],beforeHistory:async()=>{},matchingCalls:0,projection:{hidden:new Set(),reviewRequired:false,management:[]}};
  const q=async(sql,params)=>{
    if(sql.includes('FROM vehicles'))return {rows:[{id:'v',name:'test',registration:'test'}]};
    assert.match(sql,/WITH history_window AS/);
    assert.match(sql,/CROSS JOIN LATERAL/);
    assert.match(sql,/FROM gps_history WHERE vehicle_id=\$1/);
    assert.match(sql,/ORDER BY observed_at DESC,id DESC LIMIT 120000/);
    assert.match(sql,/observed_at >= CASE WHEN w\.older THEN NOW\(\)-INTERVAL '400 days' ELSE NOW\(\)-INTERVAL '30 days' END/);
    assert.match(sql,/observed_at < CASE WHEN w\.older THEN NOW\(\)-INTERVAL '30 days'/);
    assert.equal(params[0],'v');
    historyQueries.push({sql,params});
    await state.beforeHistory();
    // Model PostgreSQL's one-statement window and same-vehicle anchor with a fixed clock.
    let older=params[1];
    if(typeof older!=='boolean'){
      assert.match(sql,/SELECT observed_at < NOW\(\)-INTERVAL '30 days' AS older FROM gps_history WHERE vehicle_id=\$1 AND id=\$2 AND observed_at>=NOW\(\)-INTERVAL '400 days'/);
      const anchor=state.rows.find(row=>String(row.id)===older&&row.vehicle_id==='v'&&Date.parse(row.observed_at)>=now-400*day);
      if(!anchor)return {rows:[]};
      older=Date.parse(anchor.observed_at)<now-30*day;
    }else assert.match(sql,/SELECT \$2::boolean AS older/);
    return {rows:state.rows.filter(row=>row.vehicle_id==='v'&&Date.parse(row.observed_at)>=now-(older?400:30)*day&&
      (!older||Date.parse(row.observed_at)<now-30*day)).sort((a,b)=>Date.parse(b.observed_at)-Date.parse(a.observed_at)||b.id-a.id).slice(0,120000).map(row=>({...row,windowOlder:older}))};
  };
  const auth=()=>{},gpsReadLimit=()=>{};
  const app={get:(path,authMiddleware,rateMiddleware,handler)=>{
    assert.equal(authMiddleware,auth);
    assert.equal(rateMiddleware,gpsReadLimit);
    routes.set(path,handler);
  }};
  const tripReadDb={read:async(work,options)=>{assert.deepEqual(options,{repeatable:true});return work(q);}};
  const getSuppressionGeneratorRevision=async()=> 'fixture-generator';
  const fetchProjection=async(query,vehicleId,range,generatorRevision,visibleRows)=>{assert.equal(query,q);assert.equal(vehicleId,'v');assert.ok(['recent','older'].includes(range));assert.equal(generatorRevision,'fixture-generator');assert.ok(Array.isArray(visibleRows)&&visibleRows.every(row=>row.windowOlder===(range==='older')));return state.projection;};
  const canReadGpsVehicle=async(_user,_vehicle,query)=>{assert.equal(query,q);return state.permitted;};
  const getWarehouseGeo=async(options,query)=>{assert.equal(options.strict,true);assert.equal(query,q);return {};};
  const matchGpsPoints=async()=>{state.matchingCalls++;return {matchedSegments:[],matched:false};};
  eval(server.slice(listStart,listEnd)+server.slice(detailStart,detailEnd));
  const result=async(path,params,query={})=>{
    const out={statusCode:200,headers:{}};
    const res={set(k,v){out.headers[k]=v;},status(code){out.statusCode=code;return this;},json(body){out.body=body;return this;}};
    await routes.get(path)({params,query,user:{role:'employee'}},res);
    return out;
  };
  return {state,historyQueries,result};
}

test('list and detail use the same scoped snapshot window and stable IDs, including the 30 day boundary', async()=>{
  const {state,historyQueries,result}=await harness();
  state.rows=[
    ...movingRows(1,3,now-30*day),
    ...movingRows(10,3,now-31*day),
    ...movingRows(20,3,now-2*day,'v','M'),
    ...movingRows(30,3,now-401*day),
    ...movingRows(40,3,now-2*day,'foreign')
  ];
  for(const archive of [false,true]){
    const listed=await result(listPath,{vehicleId:'v'},archive?{range:'older'}:{});
    assert.equal(listed.statusCode,200);
    assert.deepEqual(listed.body.trips.map(x=>x.id),archive?['trip-10']:['trip-20','trip-1']);
    for(const trip of listed.body.trips){
      assert.equal(trip.startWarehouse,null);
      assert.equal(trip.points,undefined);
      const count=historyQueries.length;
      const detailed=await result(detailPath,{vehicleId:'v',tripId:trip.id});
      assert.equal(detailed.statusCode,200);
      const {points,...metadata}=detailed.body.trip;
      assert.deepEqual(metadata,trip);
      assert.equal(points.length,trip.pointCount);
      assert.equal(historyQueries.length,count+1,'anchor and rows must use one query');
      assert.equal(historyQueries.at(-1).sql.split('SELECT h.*')[1],historyQueries.find(x=>x.params[1]===archive).sql.split('SELECT h.*')[1]);
    }
  }
  for(const tripId of ['trip-30','trip-40','trip-999','trip-2'])assert.equal((await result(detailPath,{vehicleId:'v',tripId})).statusCode,404);
  assert.equal((await result(detailPath,{vehicleId:'v',tripId:'invalid'})).statusCode,400);
  state.permitted=false;
  const count=historyQueries.length;
  assert.equal((await result(listPath,{vehicleId:'v'})).statusCode,403);
  assert.equal((await result(detailPath,{vehicleId:'v',tripId:'trip-1'})).statusCode,403);
  assert.equal(historyQueries.length,count);
});

test('oversized selected detail fails explicitly before map matching, normal detail still works',async()=>{
  const {state,result}=await harness();
  state.rows=[...movingRows(1,40001,now-20*day),...movingRows(50000,3,now-day,'v','M')];
  const resultLarge=await result(detailPath,{vehicleId:'v',tripId:'trip-1'},{matched:'1'});
  assert.equal(resultLarge.statusCode,413);
  assert.deepEqual(resultLarge.body,{error:'GPS_TRIP_DETAIL_TOO_LARGE',pointCount:40001,maxPoints:40000});
  assert.equal(state.matchingCalls,0);
  const normal=await result(detailPath,{vehicleId:'v',tripId:'trip-50000'},{matched:'1'});
  assert.equal(normal.statusCode,200);
  assert.equal(normal.body.trip.points.length,3);
  assert.equal(state.matchingCalls,1);
});

test('shared trip admission rejects a third in-flight read and releases slots on success or error',async()=>{
  const {state,result,historyQueries}=await harness();
  state.rows=movingRows(1,3,now-day);
  let unblock,entered;
  const gate=new Promise(resolve=>{unblock=resolve;});
  const ready=new Promise(resolve=>{entered=resolve;});
  let waiting=0;
  state.beforeHistory=async()=>{if(++waiting===2)entered();await gate;};
  const first=result(listPath,{vehicleId:'v'});
  const second=result(detailPath,{vehicleId:'v',tripId:'trip-1'});
  await ready;
  const third=await result(listPath,{vehicleId:'v'});
  assert.equal(third.statusCode,429);
  assert.equal(third.headers['Retry-After'],'2');
  assert.equal(historyQueries.length,2);
  unblock();
  assert.equal((await first).statusCode,200);
  assert.equal((await second).statusCode,200);
  state.beforeHistory=async()=>{throw new Error('test DB failure');};
  await assert.rejects(result(listPath,{vehicleId:'v'}),/test DB failure/);
  await assert.rejects(result(detailPath,{vehicleId:'v',tripId:'trip-1'}),/test DB failure/);
  state.beforeHistory=async()=>{throw new TripReadUnavailable();};
  for(const [path,params] of [[listPath,{vehicleId:'v'}],[detailPath,{vehicleId:'v',tripId:'trip-1'}]]){
    const timedOut=await result(path,params);
    assert.equal(timedOut.statusCode,503);
    assert.equal(timedOut.body.error,'GPS_TRIP_READ_UNAVAILABLE');
    assert.equal(timedOut.headers['Retry-After'],'2');
  }
  state.beforeHistory=async()=>{};
  assert.equal((await result(listPath,{vehicleId:'v'})).statusCode,200);
});

test('list and detail apply the same suppression projection before matching; unrelated and review state remain visible',async()=>{
  const {state,result}=await harness();
  state.rows=[...movingRows(1,3,now-day,'v','P'),...movingRows(10,3,now-2*day,'v','M')];
  let original=await result(listPath,{vehicleId:'v'});
  assert.equal(original.body.trips.length,2);
  state.projection={hidden:new Set(['trip-1']),reviewRequired:false,management:[],revision:'new-revision'};
  const visible=await result(listPath,{vehicleId:'v'});
  assert.deepEqual(visible.body.trips.map(x=>x.id),['trip-10']);
  assert.deepEqual(visible.body.warehouseStops,original.body.warehouseStops);
  assert.equal((await result(detailPath,{vehicleId:'v',tripId:'trip-1'},{matched:'1'})).statusCode,410);
  assert.equal(state.matchingCalls,0);
  assert.equal((await result(detailPath,{vehicleId:'v',tripId:'trip-10'},{suppressionRevision:'stale-revision'})).statusCode,409);
  assert.equal((await result(detailPath,{vehicleId:'v',tripId:'trip-10'},{suppressionRevision:'new-revision'})).statusCode,200);
  state.projection={hidden:new Set(),reviewRequired:true,management:[]};
  const review=await result(listPath,{vehicleId:'v'});assert.equal(review.body.suppressionReviewRequired,true);
  assert.equal(review.body.trips.length,2);
});

// CI provisions an isolated PostgreSQL instance; skip only when no test DB is
// configured. The temporary relation shadows gps_history for this connection;
// no application table or existing GPS data is read or changed.
test('PostgreSQL executes the shared bounded anchored history query at exact cutoffs',{skip:!process.env.GPS_TEST_DATABASE_URL},async()=>{
  const {state,historyQueries,result}=await harness();
  state.rows=movingRows(1,3,now-day);
  await result(listPath,{vehicleId:'v'});
  await result(detailPath,{vehicleId:'v',tripId:'trip-1'});
  const [list,detail]=historyQueries;
  const {Client}=await import('pg');
  const db=new Client({connectionString:process.env.GPS_TEST_DATABASE_URL});
  await db.connect();
  try{
    await db.query('BEGIN');
    await db.query(`CREATE TEMP TABLE gps_history (
      id bigint PRIMARY KEY, vehicle_id text NOT NULL, observed_at timestamptz NOT NULL,
      latitude double precision, longitude double precision, accuracy double precision,
      altitude double precision, speed double precision, heading double precision, received_at timestamptz,
      driver_key text, driver_name text, driver_color text, shift_date date, shift_number integer,
      shift_started_at timestamptz, shift_ended_at timestamptz
    ) ON COMMIT DROP`);
    await db.query(`INSERT INTO gps_history(id,vehicle_id,observed_at) VALUES
      (1,'v',NOW()-INTERVAL '30 days'),
      (2,'v',NOW()-INTERVAL '30 days'),
      (3,'v',NOW()-INTERVAL '30 days'-INTERVAL '1 microsecond'),
      (4,'v',NOW()-INTERVAL '400 days'),
      (5,'v',NOW()-INTERVAL '400 days'-INTERVAL '1 microsecond'),
      (6,'foreign',NOW()-INTERVAL '1 day'),
      (7,'v',NOW()-INTERVAL '1 day')`);
    const ids=async(sql,params)=>(await db.query(sql,params)).rows.map(x=>Number(x.id));
    assert.deepEqual(await ids(list.sql,['v',false]),[7,2,1]);
    assert.deepEqual(await ids(detail.sql,['v','1']),[7,2,1]);
    assert.deepEqual(await ids(list.sql,['v',true]),[3,4]);
    assert.deepEqual(await ids(detail.sql,['v','3']),[3,4]);
    assert.deepEqual(await ids(detail.sql,['v','4']),[3,4]);
    for(const id of ['5','6','999'])assert.deepEqual(await ids(detail.sql,['v',id]),[]);
  }finally{
    try{await db.query('ROLLBACK');}finally{await db.end();}
  }
});
