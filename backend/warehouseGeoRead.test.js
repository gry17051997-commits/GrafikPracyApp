import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readWarehouseGeo} from './warehouseGeoRead.js';
test('history uses configured warehouse zones and defaults only if a successful read has no configuration',async()=>{
 const configured={'SP3':{latitude:10,longitude:10}};
 assert.deepEqual(await readWarehouseGeo(async()=>({rows:[{payload:{warehouseGeo:configured}}]}),{strict:true}),configured);
 assert.deepEqual(await readWarehouseGeo(async()=>({rows:[]}),{strict:true}),{});
});
test('history fails explicitly when the warehouse-zone query fails, ingestion keeps existing fallback',async()=>{
 const outage=async()=>{throw new Error('test DB outage');};
 await assert.rejects(readWarehouseGeo(outage,{strict:true}),/test DB outage/);
 assert.deepEqual(await readWarehouseGeo(outage),{});
});
test('list and detail handlers require successful warehouse configuration read',async()=>{
 const server=await readFile(new URL('./server.js',import.meta.url),'utf8');
 const list=server.slice(server.indexOf("app.get('/api/gps/:vehicleId/trips',"),server.indexOf('const clearGpsTripHistory='));
 const detail=server.slice(server.indexOf("app.get('/api/gps/:vehicleId/trips/:tripId',"),server.indexOf("app.get('/api/gps/:vehicleId/history',"));
 for(const source of [list,detail]){
  assert.match(source,/tripReadDb\.read\(async\(query\)=>/);
  assert.match(source,/getWarehouseGeo\(\{strict:true\},query\)/);
 }
 assert.match(server,/getWarehouseGeo\(options,query=q\)\{return readWarehouseGeo\(query,options\);\}/);
});
