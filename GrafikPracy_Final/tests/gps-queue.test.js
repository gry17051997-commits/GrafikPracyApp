import test from 'node:test';
import assert from 'node:assert/strict';
import {appendGpsQueue,createGpsQueuePayload,removeGpsQueueItem,shouldUpdateCurrentGps,GPS_QUEUE_MAX_ITEMS} from '../gpsQueue.js';

test('GPS queue payload has a stable retry identifier and normalized coordinates',()=>{
  const payload=createGpsQueuePayload({timestamp:1765880000000,coords:{latitude:51.1,longitude:17.2,accuracy:4,speed:2.5,heading:90}},1765880001000,()=>0.5);
  assert.equal(payload.latitude,51.1);
  assert.equal(payload.longitude,17.2);
  assert.equal(payload.observedAt,1765880000000);
  assert.match(payload.pointId,/^[A-Za-z0-9._:-]+$/);
  assert.ok(payload.pointId.length<=128);
  const persisted=JSON.parse(JSON.stringify(payload));
  assert.equal(persisted.pointId,payload.pointId);
});

test('GPS queue rejects missing or invalid coordinates',()=>{
  assert.equal(createGpsQueuePayload(null),null);
  assert.equal(createGpsQueuePayload({coords:{latitude:91,longitude:17}}),null);
  assert.equal(createGpsQueuePayload({coords:{latitude:51,longitude:Infinity}}),null);
});

test('GPS queue keeps the newest bounded set and reports dropped entries',()=>{
  const queue=Array.from({length:GPS_QUEUE_MAX_ITEMS},(_,i)=>({pointId:String(i)}));
  const result=appendGpsQueue(queue,{pointId:'new'});
  assert.equal(result.items.length,GPS_QUEUE_MAX_ITEMS);
  assert.equal(result.items[0].pointId,'1');
  assert.equal(result.items.at(-1).pointId,'new');
  assert.equal(result.dropped,1);
});

test('GPS queue removes only acknowledged point identifiers',()=>{
  const queue=[{pointId:'a'},{pointId:'b'},{pointId:'c'}];
  assert.deepEqual(removeGpsQueueItem(queue,'b'),[{pointId:'a'},{pointId:'c'}]);
});

test('late queued GPS samples cannot roll the current location backwards',()=>{
  assert.equal(shouldUpdateCurrentGps({observedAt:200},{observedAt:199}),false);
  assert.equal(shouldUpdateCurrentGps({observedAt:200},{observedAt:200}),true);
  assert.equal(shouldUpdateCurrentGps({observedAt:200},{observedAt:201}),true);
  assert.equal(shouldUpdateCurrentGps(null,{observedAt:1}),true);
});

test('LocationService persists queued GPS samples before sending and removes them only after acknowledgement',async()=>{
  const fs=await import('node:fs/promises');
  const service=await fs.readFile(new URL('../LocationService.js',import.meta.url),'utf8');
  const enqueue=service.indexOf('await setLocationQueue(queue);');
  const flush=service.indexOf('await flushLocationQueueInternal(cfg,deviceToken);');
  const send=service.indexOf('result=await apiPostGps(item,deviceToken)');
  const acknowledge=service.indexOf('queue=removeGpsQueueItem(queue,item.pointId)');
  const removePersist=service.indexOf('await setLocationQueue(queue);',acknowledge);
  assert.ok(enqueue>=0&&flush>enqueue);
  assert.ok(send>=0&&acknowledge>send&&removePersist>acknowledge);
  assert.match(service,/LOCATION_QUEUE_KEY='grafik-pracy-location-queue-v1'/);
  assert.match(service,/gpsQueueLength:queue\.length/);
});
