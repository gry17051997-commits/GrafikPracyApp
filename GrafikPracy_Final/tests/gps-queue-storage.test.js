import test from 'node:test';
import assert from 'node:assert/strict';
import {readGpsQueueStorage,writeGpsQueueStorage} from '../gpsQueueStorage.js';

const INDEX='index',LEGACY='legacy',PREFIX='segment-',TX='transaction';
class MemoryStorage{
  constructor(entries={}){this.values=new Map(Object.entries(entries));this.failSet=null;this.failRemove=null;}
  async getItem(k){return this.values.has(k)?this.values.get(k):null;}
  async setItem(k,v){if(this.failSet===k){this.failSet=null;throw new Error('injected set failure');}this.values.set(k,String(v));}
  async removeItem(k){if(this.failRemove===k){this.failRemove=null;throw new Error('injected remove failure');}this.values.delete(k);}
  async getAllKeys(){return [...this.values.keys()];}
}
const normalize=value=>{
  if(!Array.isArray(value))throw new Error('invalid queue');
  return value.map((x,i)=>{
    if(!x||typeof x.pointId!=='string'||!Number.isFinite(Number(x.observedAt))||
      !Number.isFinite(Number(x.latitude))||!Number.isFinite(Number(x.longitude)))throw new Error('invalid item '+i);
    return x;
  });
};
const read=storage=>readGpsQueueStorage({storage,indexKey:INDEX,legacyKey:LEGACY,prefix:PREFIX,txKey:TX,normalize});
const write=(storage,segments,previous=[])=>writeGpsQueueStorage({storage,indexKey:INDEX,legacyKey:LEGACY,prefix:PREFIX,txKey:TX,normalize,segments,previous});
const point=id=>({pointId:id,observedAt:100,latitude:51,longitude:17});
const seed=async(items)=>{
  const storage=new MemoryStorage();
  await storage.setItem(INDEX,JSON.stringify({version:3,generation:1,segmentIds:['00000001']}));
  await storage.setItem(PREFIX+'00000001',JSON.stringify(items));
  return storage;
};

test('committed index is authoritative and stale orphan segments never resurrect ACKed points',async()=>{
  const storage=await seed([point('pending')]);
  await storage.setItem(PREFIX+'00000002',JSON.stringify([point('acked')]));
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items.map(x=>x.pointId)),['pending']);
  assert.deepEqual(state.orphanIds,['00000002']);
  assert.equal(state.segments.some(segment=>segment.id==='00000002'),false);
});

test('restart after index commit but before cleanup keeps ACKed point inactive',async()=>{
  const old=[point('acked'),point('pending')],storage=await seed(old);
  storage.failRemove=PREFIX+'00000001';
  await assert.rejects(()=>write(storage,[{id:'00000001',items:[point('pending')]}],[{id:'00000001',items:old}]),/injected remove failure/);
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items.map(x=>x.pointId)),['pending']);
  assert.equal(await storage.getItem(TX),null);
  assert.equal(await storage.getItem(PREFIX+'00000001'),null);
});

test('restart after staging but before index commit recovers the fully staged generation',async()=>{
  const old=[point('old')],storage=await seed(old);
  storage.failSet=INDEX;
  await assert.rejects(()=>write(storage,[{id:'00000001',items:[...old,point('new')]}],[{id:'00000001',items:old}]),/injected set failure/);
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items.map(x=>x.pointId)),['old','new']);
  assert.equal(state.recovery.committed,true);
});

test('incomplete staging rolls back without activating orphan bytes',async()=>{
  const old=[point('old')],storage=await seed(old);
  storage.failSet=PREFIX+'00000002';
  await assert.rejects(()=>write(storage,[{id:'00000001',items:[...old,point('new')]}],[{id:'00000001',items:old}]),/injected set failure/);
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items.map(x=>x.pointId)),['old']);
  assert.equal(state.recovery.rolledBack,true);
  assert.deepEqual(state.orphanIds,[]);
  assert.equal(await storage.getItem(PREFIX+'00000002'),null);
});

test('semantically invalid journal cannot activate unrelated orphan segment',async()=>{
  const storage=await seed([point('committed')]);
  await storage.setItem(PREFIX+'00000002',JSON.stringify([point('acked-orphan')]));
  await storage.setItem(TX,JSON.stringify({version:1,baseGeneration:1,targetGeneration:2,
    previousIds:['00000001'],nextIds:['00000002'],stagedIds:[],retiredIds:['00000001']}));
  await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_ORDER_MISMATCH/);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)),{version:3,generation:1,segmentIds:['00000001']});
  assert.ok(await storage.getItem(TX));
  assert.deepEqual(JSON.parse(await storage.getItem(PREFIX+'00000002')).map(x=>x.pointId),['acked-orphan']);
});

test('legacy v2 index migrates without changing its active segment set',async()=>{
  const storage=new MemoryStorage({
    [INDEX]:JSON.stringify({version:2,segmentIds:['00000001']}),
    [PREFIX+'00000001']:JSON.stringify([point('legacy-pending')]),
    [PREFIX+'00000002']:JSON.stringify([point('legacy-orphan')])
  });
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items.map(x=>x.pointId)),['legacy-pending']);
  assert.deepEqual(state.orphanIds,['00000002']);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)),{version:3,generation:0,segmentIds:['00000001']});
});

test('legacy single-array queue migrates through the transaction protocol',async()=>{
  const storage=new MemoryStorage({[LEGACY]:JSON.stringify([point('legacy')])});
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items.map(x=>x.pointId)),['legacy']);
  assert.equal(await storage.getItem(LEGACY),null);
  assert.equal(JSON.parse(await storage.getItem(INDEX)).version,3);
});

test('missing index with orphan segment keys fails closed',async()=>{
  const storage=new MemoryStorage({[PREFIX+'00000001']:JSON.stringify([point('unknown')])});
  await assert.rejects(()=>read(storage),/GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS/);
});
