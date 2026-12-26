import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('list and detail use the same scoped history window and expose a non-warehouse trip', async()=>{
  const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
  // Execute the actual two route registrations and shared query with a fake DB.
  const listStart=server.indexOf('const readTripHistoryRows=');
  const listEnd=server.indexOf('const clearGpsTripHistory=',listStart);
  const detailStart=server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId'");
  const detailEnd=server.indexOf("app.get('/api/gps/:vehicleId/history'",detailStart);
  assert.ok(listStart>=0&&listEnd>listStart&&detailStart>listEnd&&detailEnd>detailStart);
  const routes=new Map(),historyQueries=[];
  let permitted=true, older=false;
  const rows=[1,2,3].map((id,i)=>({
    id,observed_at:new Date(Date.UTC(2026,0,1,8,0,i*30)).toISOString(),
    latitude:52+i*0.003,longitude:15,accuracy:5,speed:10,driver_key:'P'
  }));
  const q=async(sql,params)=>{
    if(sql.includes('FROM vehicles'))return {rows:[{id:'v',name:'test',registration:'test'}]};
    if(sql.includes('AS older')){
      assert.deepEqual(params,['1','v']);
      return {rows:[{observed_at:rows[0].observed_at,older}]};
    }
    assert.match(sql,/FROM gps_history WHERE vehicle_id=\$1/);
    assert.deepEqual(params,['v']);
    historyQueries.push(sql);
    return {rows:[...rows].reverse()};
  };
  const app={get:(path,_auth,handler)=>routes.set(path,handler)};
  const auth=()=>{};
  const canReadGpsVehicle=async()=>permitted;
  const getWarehouseGeo=async()=>({});
  // Indirect imports resolve from this module's directory.
  eval(server.slice(listStart,listEnd)+server.slice(detailStart,detailEnd));
  const result=async(path,params,query={})=>{
    const out={statusCode:200};
    const res={set(){},status(code){out.statusCode=code;return this;},json(body){out.body=body;return this;}};
    await routes.get(path)({params,query,user:{role:'employee'}},res);
    return out;
  };
  const listPath='/api/gps/:vehicleId/trips', detailPath=listPath+'/:tripId';
  for(const archive of [false,true]){
    older=archive;
    const listed=await result(listPath,{vehicleId:'v'},archive?{range:'older'}:{});
    assert.equal(listed.statusCode,200);
    assert.equal(listed.body.trips.length,1);
    const trip=listed.body.trips[0];
    assert.equal(trip.id,'trip-1');
    assert.equal(trip.startWarehouse,null);
    const detailed=await result(detailPath,{vehicleId:'v',tripId:trip.id});
    assert.equal(detailed.statusCode,200);
    assert.equal(detailed.body.trip.id,trip.id);
    assert.equal(detailed.body.trip.pointCount,trip.pointCount);
    assert.equal(historyQueries.at(-1),historyQueries.at(-2));
  }
  permitted=false;
  const count=historyQueries.length;
  assert.equal((await result(listPath,{vehicleId:'v'})).statusCode,403);
  assert.equal((await result(detailPath,{vehicleId:'v',tripId:'trip-1'})).statusCode,403);
  assert.equal(historyQueries.length,count);
});
