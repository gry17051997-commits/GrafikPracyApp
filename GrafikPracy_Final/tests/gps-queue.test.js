import test from 'node:test';
import assert from 'node:assert/strict';
import {appendGpsQueue,createGpsQueuePayload,normalizeGpsQueue,removeGpsQueueItem,shouldUpdateCurrentGps,GPS_QUEUE_MAX_ITEMS} from '../gpsQueue.js';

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

test('GPS queue rejects overflow without dropping any persisted sample',()=>{
  const queue=Array.from({length:GPS_QUEUE_MAX_ITEMS},(_,i)=>({
    pointId:String(i),observedAt:i,latitude:51,longitude:17
  }));
  const snapshot=JSON.parse(JSON.stringify(queue));
  const result=appendGpsQueue(queue,{pointId:'new',observedAt:GPS_QUEUE_MAX_ITEMS,latitude:51,longitude:17});
  assert.equal(result.capacityReached,true);
  assert.equal(result.accepted,false);
  assert.equal(result.dropped,0);
  assert.deepEqual(result.items,snapshot);
  assert.deepEqual(queue,snapshot);
});

test('GPS queue normalization fails closed and never filters malformed records',()=>{
  const valid={pointId:'a',observedAt:100,latitude:51,longitude:17};
  assert.deepEqual(normalizeGpsQueue([valid]),[valid]);
  assert.throws(()=>normalizeGpsQueue([valid,null]),/GPS_QUEUE_INVALID_ENTRY_1/);
  assert.throws(()=>normalizeGpsQueue({not:'an array'}),/GPS_QUEUE_INVALID_STORAGE/);
});

test('GPS queue append is idempotent for an already queued pointId',()=>{
  const existing={pointId:'same',observedAt:100,latitude:51,longitude:17};
  const result=appendGpsQueue([existing],existing);
  assert.equal(result.duplicate,true);
  assert.equal(result.accepted,false);
  assert.deepEqual(result.items,[existing]);
});

test('GPS queue removes only acknowledged point identifiers',()=>{
  const queue=['a','b','c'].map((pointId,index)=>({
    pointId,observedAt:index+1,latitude:51,longitude:17
  }));
  assert.deepEqual(removeGpsQueueItem(queue,'b'),[queue[0],queue[2]]);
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
  assert.match(service,/normalizeGpsQueue\(parsed\)/);
  assert.match(service,/if\(appended\.capacityReached\)/);
  assert.doesNotMatch(service,/gpsQueueDroppedCount/);
});
