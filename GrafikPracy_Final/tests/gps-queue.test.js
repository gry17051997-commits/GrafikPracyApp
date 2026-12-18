import test from 'node:test';
import assert from 'node:assert/strict';
import {appendGpsQueue,appendGpsQueueSegment,createGpsQueuePayload,nextGpsQueueSegmentId,normalizeGpsQueue,normalizeGpsQueueSegments,removeGpsQueueItem,removeGpsQueueSegmentItem,shouldUpdateCurrentGps,GPS_QUEUE_MAX_ITEMS,GPS_QUEUE_MAX_SEGMENTS} from '../gpsQueue.js';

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

test('GPS recovery allocates a unique numeric segment ID after sparse existing IDs',()=>{
  assert.equal(nextGpsQueueSegmentId([
    {id:'00000002',items:[{pointId:'a',observedAt:1,latitude:51,longitude:17}]},
    {id:'00000009',items:[{pointId:'b',observedAt:2,latitude:51,longitude:17}]}
  ]),'00000010');
  assert.equal(nextGpsQueueSegmentId([
    {id:'legacy-segment',items:[{pointId:'c',observedAt:3,latitude:51,longitude:17}]}
  ]),'00000001');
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

test('GPS queue automatically creates a new segment when the active segment reaches its limit',()=>{
  const first=Array.from({length:3},(_,i)=>({
    pointId:'p'+i,observedAt:i+1,latitude:51,longitude:17
  }));
  const payload={pointId:'p3',observedAt:4,latitude:51,longitude:17};
  const result=appendGpsQueueSegment([{id:'00000001',items:first}],payload,3);
  assert.equal(result.accepted,true);
  assert.equal(result.createdSegment,true);
  assert.deepEqual(result.segments.map(segment=>segment.id),['00000001','00000002']);
  assert.equal(result.segments[0].items.length,3);
  assert.deepEqual(result.segments[1].items,[payload]);
});

test('GPS segmented queue appends to the active segment until its limit',()=>{
  const first={id:'00000001',items:[{pointId:'p1',observedAt:1,latitude:51,longitude:17}]};
  const payload={pointId:'p2',observedAt:2,latitude:51,longitude:17};
  const result=appendGpsQueueSegment([first],payload,3);
  assert.equal(result.createdSegment,false);
  assert.deepEqual(result.segments,[{id:'00000001',items:[...first.items,payload]}]);
});

test('GPS segmented queue removes acknowledged samples and retires only empty segments',()=>{
  const a={pointId:'a',observedAt:1,latitude:51,longitude:17};
  const b={pointId:'b',observedAt:2,latitude:51,longitude:17};
  const c={pointId:'c',observedAt:3,latitude:51,longitude:17};
  const result=removeGpsQueueSegmentItem([{id:'00000001',items:[a]},{id:'00000002',items:[b,c]}],'a');
  assert.equal(result.removed,true);
  assert.deepEqual(result.segments,[{id:'00000002',items:[b,c]}]);
});

test('GPS segmented queue stops at its explicit segment safety ceiling without evicting data',()=>{
  const segments=Array.from({length:GPS_QUEUE_MAX_SEGMENTS},(_,i)=>({
    id:String(i+1).padStart(8,'0'),
    items:[{pointId:'p'+i,observedAt:i+1,latitude:51,longitude:17}]
  }));
  const snapshot=JSON.parse(JSON.stringify(segments));
  const result=appendGpsQueueSegment(segments,{pointId:'overflow',observedAt:999999,latitude:51,longitude:17},1);
  assert.equal(result.segmentLimitReached,true);
  assert.deepEqual(result.segments,snapshot);
  assert.deepEqual(segments,snapshot);
});

test('GPS segmented queue rejects malformed segments instead of filtering records',()=>{
  assert.throws(()=>normalizeGpsQueueSegments([{id:'00000001',items:[null]}]),/GPS_QUEUE_INVALID_ENTRY_0/);
  assert.throws(()=>normalizeGpsQueueSegments([{id:'00000001',items:Array.from({length:GPS_QUEUE_MAX_ITEMS+1},(_,i)=>({pointId:String(i),observedAt:i,latitude:51,longitude:17}))}]),/GPS_QUEUE_SEGMENT_OVER_LIMIT_0/);
});

test('late queued GPS samples cannot roll the current location backwards',()=>{
  assert.equal(shouldUpdateCurrentGps({observedAt:200},{observedAt:199}),false);
  assert.equal(shouldUpdateCurrentGps({observedAt:200},{observedAt:200}),true);
  assert.equal(shouldUpdateCurrentGps({observedAt:200},{observedAt:201}),true);
  assert.equal(shouldUpdateCurrentGps(null,{observedAt:1}),true);
});

test('LocationService persists segmented GPS samples before sending and removes them only after acknowledgement',async()=>{
  const fs=await import('node:fs/promises');
  const service=await fs.readFile(new URL('../LocationService.js',import.meta.url),'utf8');
  const enqueue=service.indexOf('await persistLocationQueueSegments(appended.segments,state.segments)');
  const flush=service.indexOf('await flushLocationQueueInternal(cfg,deviceToken)');
  const send=service.indexOf('result=await apiPostGps(item,deviceToken)');
  const acknowledge=service.indexOf('removeGpsQueueSegmentItem(state.segments,item.pointId)');
  const removePersist=service.indexOf('await persistLocationQueueSegments(removed.segments,state.segments)');
  assert.ok(enqueue>=0&&flush>enqueue);
  assert.ok(send>=0&&acknowledge>send&&removePersist>acknowledge);
  assert.match(service,/LOCATION_QUEUE_INDEX_KEY='grafik-pracy-location-queue-index-v2'/);
  assert.match(service,/LOCATION_QUEUE_SEGMENT_PREFIX='grafik-pracy-location-queue-segment-v2-'/);
  assert.match(service,/getLocationQueueSegments/);
  assert.match(service,/GPS_QUEUE_LEGACY_INVALID/);
  assert.match(service,/preserveQueueRaw/);
  assert.match(service,/gpsQueueSegmentCount/);
  assert.match(service,/gpsQueueMissingSegments/);
  assert.match(service,/nextGpsQueueSegmentId\(next\)/);
  assert.doesNotMatch(service,/gpsQueueDroppedCount/);
  const migrationWrite=service.indexOf('await AsyncStorage.setItem(segmentStorageKey(segment.id),JSON.stringify(segment.items))');
  const migrationIndex=service.indexOf('await AsyncStorage.setItem(LOCATION_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:next.map(segment=>segment.id)}))');
  const legacyDelete=service.indexOf('await AsyncStorage.removeItem(LOCATION_QUEUE_KEY)');
  assert.ok(migrationWrite>=0&&migrationIndex>migrationWrite&&legacyDelete>migrationIndex);
  const segmentWrite=service.indexOf('await AsyncStorage.setItem(segmentStorageKey(segment.id),JSON.stringify(segment.items))',service.indexOf('async function persistLocationQueueSegments'));
  const indexWrite=service.indexOf('await AsyncStorage.setItem(LOCATION_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:nextIds}))');
  const segmentDelete=service.indexOf('await AsyncStorage.removeItem(segmentStorageKey(segment.id))');
  assert.ok(segmentWrite>=0&&indexWrite>segmentWrite&&segmentDelete>indexWrite);
});
