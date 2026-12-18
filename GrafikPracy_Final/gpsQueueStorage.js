// Crash-safe AsyncStorage protocol for the legacy Grafik Pracy GPS sender.
// The committed index is the sole authority for active segments. Orphan keys are
// diagnostic evidence only and are never activated by scanning storage.
const keyFor=(prefix,id)=>prefix+id;
const parseIndex=raw=>{
  if(raw===null)return {exists:false,version:3,generation:0,segmentIds:[]};
  let value;try{value=JSON.parse(raw);}catch{throw new Error('GPS_QUEUE_INDEX_INVALID_JSON');}
  if(!value||![2,3].includes(value.version)||!Array.isArray(value.segmentIds)||
    value.segmentIds.some(id=>typeof id!=='string'||!id)||new Set(value.segmentIds).size!==value.segmentIds.length)
    throw new Error('GPS_QUEUE_INDEX_INVALID');
  const generation=value.version===3?Number(value.generation):0;
  if(!Number.isSafeInteger(generation)||generation<0)throw new Error('GPS_QUEUE_INDEX_GENERATION_INVALID');
  return {exists:true,version:value.version,generation,segmentIds:value.segmentIds};
};
const same=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
const unique=ids=>Array.isArray(ids)&&ids.every(id=>typeof id==='string'&&id.length>0)&&new Set(ids).size===ids.length;
const validateTx=(tx,index)=>{
  const {baseGeneration,targetGeneration,previousIds,nextIds,stagedIds,retiredIds}=tx;
  if(!Number.isSafeInteger(baseGeneration)||baseGeneration<0||targetGeneration!==baseGeneration+1||
    !Number.isSafeInteger(targetGeneration)||![previousIds,nextIds,stagedIds,retiredIds].every(unique))
    throw new Error('GPS_QUEUE_TRANSACTION_INVALID');
  const committed=index.exists&&index.generation===targetGeneration&&same(index.segmentIds,nextIds);
  const base=index.generation===baseGeneration&&same(index.segmentIds,previousIds);
  if(!committed&&!base)throw new Error('GPS_QUEUE_TRANSACTION_INDEX_MISMATCH');
  const previous=new Set(previousIds),next=new Set(nextIds),staged=new Set(stagedIds),retired=new Set(retiredIds);
  if(stagedIds.some(id=>previous.has(id)||!next.has(id))||retiredIds.some(id=>!previous.has(id)||next.has(id)))
    throw new Error('GPS_QUEUE_TRANSACTION_SET_MISMATCH');
  const expected=previousIds.filter(id=>!retired.has(id)).concat(stagedIds);
  if(!same(expected,nextIds))throw new Error('GPS_QUEUE_TRANSACTION_ORDER_MISMATCH');
  return committed;
};
async function cleanup(storage,prefix,retired,next){
  const active=new Set(next);
  for(const id of retired)if(!active.has(id))await storage.removeItem(keyFor(prefix,id));
}
async function recover({storage,indexKey,prefix,txKey,normalize}){
  const raw=await storage.getItem(txKey);if(raw===null)return {recovered:false};
  let tx;try{tx=JSON.parse(raw);}catch{throw new Error('GPS_QUEUE_TRANSACTION_INVALID_JSON');}
  if(!tx||tx.version!==1)throw new Error('GPS_QUEUE_TRANSACTION_INVALID');
  const index=parseIndex(await storage.getItem(indexKey));
  const committed=validateTx(tx,index);
  if(committed){
    await cleanup(storage,prefix,tx.retiredIds,tx.nextIds);
    await storage.removeItem(txKey);
    return {recovered:true,committed:true};
  }
  let complete=true;
  for(const id of tx.stagedIds){
    const value=await storage.getItem(keyFor(prefix,id));
    if(value===null){complete=false;break;}
    try{normalize(JSON.parse(value));}catch{complete=false;break;}
  }
  if(complete){
    await storage.setItem(indexKey,JSON.stringify({version:3,generation:tx.targetGeneration,segmentIds:tx.nextIds}));
    await cleanup(storage,prefix,tx.retiredIds,tx.nextIds);
    await storage.removeItem(txKey);
    return {recovered:true,committed:true};
  }
  // Old index remains authoritative. Keep incomplete staging bytes as orphans.
  await storage.removeItem(txKey);
  return {recovered:true,rolledBack:true};
}
export async function readGpsQueueStorage({storage,indexKey,legacyKey,prefix,txKey,normalize}){
  const recovery=await recover({storage,indexKey,prefix,txKey,normalize});
  let index=parseIndex(await storage.getItem(indexKey));
  const legacyRaw=await storage.getItem(legacyKey);
  if(!index.exists&&legacyRaw!==null){
    let legacy;try{legacy=normalize(JSON.parse(legacyRaw));}catch{throw new Error('GPS_QUEUE_LEGACY_RECOVERY_REQUIRED');}
    if(legacy.length){
      const id='00000000';
      const next=[{id,items:legacy}];
      await writeGpsQueueStorage({storage,indexKey,legacyKey,prefix,txKey,normalize,segments:next,previous:[]});
      await storage.removeItem(legacyKey);
      index=parseIndex(await storage.getItem(indexKey));
    }else{
      await storage.setItem(indexKey,JSON.stringify({version:3,generation:0,segmentIds:[]}));
      await storage.removeItem(legacyKey);
      index=parseIndex(await storage.getItem(indexKey));
    }
  }
  if(index.exists&&index.version===2){
    await storage.setItem(indexKey,JSON.stringify({version:3,generation:0,segmentIds:index.segmentIds}));
    index=parseIndex(await storage.getItem(indexKey));
  }
  const keys=await storage.getAllKeys();
  const indexed=new Set(index.segmentIds);
  const orphanIds=keys.filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length)).filter(id=>!indexed.has(id)).sort();
  if(!index.exists&&orphanIds.length)throw new Error('GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS');
  const segments=[];
  for(const id of index.segmentIds){
    const value=await storage.getItem(keyFor(prefix,id));
    if(value===null)throw new Error('GPS_QUEUE_INDEX_REFERENCES_MISSING_SEGMENT_'+id);
    let items;try{items=normalize(JSON.parse(value));}catch{throw new Error('GPS_QUEUE_SEGMENT_INVALID_'+id);}
    if(items.length)segments.push({id,items});
  }
  if(index.exists&&legacyRaw!==null)await storage.removeItem(legacyKey);
  return {segments,total:segments.reduce((n,s)=>n+s.items.length,0),orphanIds,recovery,generation:index.generation};
}
export async function writeGpsQueueStorage({storage,indexKey,legacyKey,prefix,txKey,normalize,segments,previous=[]}){
  const next=segments.map(s=>({id:s.id,items:normalize(s.items)})).filter(s=>s.items.length);
  const old=previous.map(s=>({id:s.id,items:normalize(s.items)})).filter(s=>s.items.length);
  const index=parseIndex(await storage.getItem(indexKey));
  const oldIds=old.map(s=>s.id);
  if(index.exists&&!same(index.segmentIds,oldIds))throw new Error('GPS_QUEUE_INDEX_CHANGED_DURING_WRITE');
  if(!index.exists&&oldIds.length)throw new Error('GPS_QUEUE_INDEX_MISSING_DURING_WRITE');
  const oldMap=new Map(old.map(s=>[s.id,s]));
  const keys=await storage.getAllKeys();
  const used=new Set(keys.filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length)));
  let counter=[...used].reduce((m,id)=>Math.max(m,/^\\d+$/.test(id)?Number(id):0),0);
  const staged=[],committed=[];
  for(const segment of next){
    const prior=oldMap.get(segment.id);
    if(prior&&JSON.stringify(prior.items)===JSON.stringify(segment.items)){committed.push(prior);continue;}
    let id=segment.id;
    if(used.has(id)){do{id=String(++counter).padStart(8,'0');}while(used.has(id));}
    used.add(id);const replacement={id,items:segment.items};staged.push(replacement);committed.push(replacement);
  }
  const nextIds=committed.map(s=>s.id),stagedIds=staged.map(s=>s.id);
  const retiredIds=oldIds.filter(id=>!nextIds.includes(id));
  if(!stagedIds.length&&same(oldIds,nextIds)&&index.version===3)return committed;
  const tx={version:1,baseGeneration:index.generation,targetGeneration:index.generation+1,previousIds:index.segmentIds,nextIds,stagedIds,retiredIds};
  await storage.setItem(txKey,JSON.stringify(tx));
  for(const segment of staged)await storage.setItem(keyFor(prefix,segment.id),JSON.stringify(segment.items));
  await storage.setItem(indexKey,JSON.stringify({version:3,generation:tx.targetGeneration,segmentIds:nextIds}));
  await cleanup(storage,prefix,retiredIds,nextIds);
  await storage.removeItem(txKey);
  if(await storage.getItem(legacyKey)!==null)await storage.removeItem(legacyKey);
  return committed;
}
