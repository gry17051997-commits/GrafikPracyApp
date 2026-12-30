// Pure gate for a future server-owned, immutable snapshot. The current bounded
// trip reads cannot produce this proof. Never construct expected/proof/pages
// from client assertions, independent segmentation runs or public list DTOs.
const MAX_ROWS=20000,MAX_PAGES=200,MAX_BIGINT=9223372036854775807n;
const FULL='whole_vehicle_history',VISIBLE='visible_subset';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const trip=/^trip-[1-9][0-9]{0,18}$/;
const safeInt=value=>Number.isSafeInteger(value)&&value>=0;
const bounded=(value,max=256)=>typeof value==='string'&&value.length>0&&value.length<=max&&!/[\u0000-\u001f\u007f]/u.test(value);
const pointId=value=>typeof value==='string'&&/^[1-9][0-9]{0,18}$/.test(value)&&BigInt(value)<=MAX_BIGINT;
const highWater=value=>value==='0'||pointId(value);
const iso=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))return false;
  const time=Date.parse(value);return Number.isFinite(time)&&new Date(time).toISOString()===value;
};
const exactKeys=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const shift=value=>Number.isSafeInteger(value)&&value>0&&value<=32767;
function filterOf(value){
  if(!exactKeys(value,['kind','fromInclusive','toExclusive','driverKey','shiftNumber']))return null;
  const {kind,fromInclusive,toExclusive,driverKey,shiftNumber}=value;
  if(kind==='all_retained'){
    if(fromInclusive!==null||toExclusive!==null||driverKey!==null||shiftNumber!==null)return null;
  }else if(kind==='started_at_utc'){
    if(!iso(fromInclusive)||!iso(toExclusive)||fromInclusive>=toExclusive||
      !(driverKey===null||bounded(driverKey,80))||!(shiftNumber===null||shift(shiftNumber)))return null;
  }else return null;
  return {kind,fromInclusive,toExclusive,driverKey,shiftNumber};
}
const sameFilter=(a,b)=>{const x=filterOf(a),y=filterOf(b);return !!x&&!!y&&JSON.stringify(x)===JSON.stringify(y);};
const no=(reason,eligibility='UNCONFIRMED')=>({ok:false,eligibility,reason,manifest:null,clearEligible:false});
function validContext(value){
  const filter=filterOf(value?.filter);
  return !!filter&&value.serverAuthorized===true&&[FULL,VISIBLE].includes(value.scope)&&
    (value.scope!==FULL||filter.kind==='all_retained')&&typeof value.vehicleId==='string'&&uuid.test(value.vehicleId)&&
    bounded(value.vehicleRegistration,80)&&iso(value.asOf)&&bounded(value.sourceRevision)&&bounded(value.geofenceRevision)&&
    highWater(value.highWaterPointId);
}
function sameContext(a,b){
  return a.scope===b.scope&&a.vehicleId===b.vehicleId&&a.vehicleRegistration===b.vehicleRegistration&&
    sameFilter(a.filter,b.filter)&&a.asOf===b.asOf&&a.sourceRevision===b.sourceRevision&&
    a.geofenceRevision===b.geofenceRevision&&a.highWaterPointId===b.highWaterPointId;
}
function compareRoute(a,b){
  const time=Date.parse(b.startedAt)-Date.parse(a.startedAt)||Date.parse(b.endedAt)-Date.parse(a.endedAt);
  if(time)return Math.sign(time);
  const x=BigInt(a.id.slice(5)),y=BigInt(b.id.slice(5));return x<y?1:x>y?-1:0;
}
function validRoute(row,p,filter){
  if(!row||row.vehicleId!==p.vehicleId||typeof row.id!=='string'||!trip.test(row.id)||!pointId(row.id.slice(5))||
    !iso(row.startedAt)||!iso(row.endedAt)||row.startedAt>row.endedAt||row.endedAt>p.asOf||
    p.rawSourceCount===0||row.startedAt<p.retainedFrom||row.endedAt>p.retainedThrough||
    !pointId(row.sourceMaxPointId)||BigInt(row.id.slice(5))>BigInt(row.sourceMaxPointId)||
    BigInt(row.sourceMaxPointId)>BigInt(p.highWaterPointId)||row.groupBoundaryVerified!==true||
    !(row.driverKey==null||row.driverKey===''||bounded(row.driverKey,80))||
    !(row.shiftNumber==null||shift(row.shiftNumber)))return false;
  if(filter.kind==='all_retained')return true;
  if(row.startedAt<filter.fromInclusive||row.startedAt>=filter.toExclusive)return false;
  if(filter.driverKey!==null&&(row.driverKey||'UNASSIGNED')!==filter.driverKey)return false;
  if(filter.shiftNumber!==null&&row.shiftNumber!==filter.shiftNumber)return false;
  return true;
}
export function evaluateTripSnapshot(input){
  const e=input?.expected,p=input?.proof,pages=input?.pages;
  if(!validContext(e)||!validContext(p)||!sameContext(e,p))return no('SNAPSHOT_CONTEXT_MISMATCH');
  if(p.truncated===true||p.sourceCapReached===true||p.completenessReason==='SOURCE_CAP_TRUNCATED')
    return no('SOURCE_CAP_TRUNCATED','TRUNCATED');
  // Positive proof is narrow: all retained raw rows, segmented once, before
  // any derived-page boundary, then explicitly filtered on whole route groups.
  // Existing 120k/40k/30–400d bounds cannot be treated as this coverage.
  if(p.completenessReason!=='COMPLETE_RETAINED_SEQUENCE'||p.rawCoverage!=='all_retained'||
    p.sourceCapReached!==false||p.truncated!==false||p.immutable!==true||p.segmentedBeforePagination!==true||
    p.retentionKnown!==true||p.rawWindowUnclipped!==true||p.allGroupBoundariesVerified!==true||
    p.ordering!=='started_desc_ended_desc_anchor_desc'||!bounded(p.snapshotId)||!bounded(p.segmentationRunId)||
    !safeInt(p.rawSourceCount)||!safeInt(p.expectedRows)||!safeInt(p.expectedPages)||p.expectedPages<1||
    p.expectedRows>p.rawSourceCount)return no('SNAPSHOT_PROOF_UNVERIFIED');
  if(p.rawSourceCount===0){
    if(p.highWaterPointId!=='0'||p.retainedFrom!==null||p.retainedThrough!==null||p.expectedRows!==0)
      return no('SNAPSHOT_RETAINED_BOUNDS_INVALID');
  }else if(p.highWaterPointId==='0'||!iso(p.retainedFrom)||!iso(p.retainedThrough)||
    p.retainedFrom>p.retainedThrough||p.retainedThrough>p.asOf)return no('SNAPSHOT_RETAINED_BOUNDS_INVALID');
  if(p.expectedRows>MAX_ROWS||p.expectedPages>MAX_PAGES)return no('SNAPSHOT_LIMIT_EXCEEDED','TRUNCATED');
  if(!Array.isArray(pages)||pages.length!==p.expectedPages)return no('SNAPSHOT_PAGE_MISMATCH');
  if(p.expectedRows===0&&p.expectedPages!==1)return no('SNAPSHOT_PAGE_MISMATCH');
  const filter=filterOf(e.filter),ids=new Set(),cursors=new Set();let next=null,previous=null,count=0;
  for(let i=0;i<pages.length;i++){
    const current=pages[i],last=i===pages.length-1;
    if(current?.truncated===true)return no('SNAPSHOT_PAGE_TRUNCATED','TRUNCATED');
    if(!current||current.sequence!==i+1||current.confirmed!==true||current.truncated!==false||
      current.vehicleId!==p.vehicleId||current.snapshotId!==p.snapshotId||current.segmentationRunId!==p.segmentationRunId||
      !sameFilter(current.filter,p.filter)||current.sourceRevision!==p.sourceRevision||current.geofenceRevision!==p.geofenceRevision||
      current.highWaterPointId!==p.highWaterPointId||current.asOf!==p.asOf||current.cursor!==next||
      current.hasMore===last||typeof current.hasMore!=='boolean'||!Array.isArray(current.rows)||
      (p.expectedRows>0&&current.rows.length===0)||(p.expectedRows===0&&current.rows.length!==0))
      return no('SNAPSHOT_PAGE_MISMATCH');
    if((current.hasMore&&!bounded(current.nextCursor,2048))||(!current.hasMore&&current.nextCursor!==null)||
      (current.hasMore&&cursors.has(current.nextCursor)))return no('SNAPSHOT_CURSOR_MISMATCH');
    if(current.hasMore)cursors.add(current.nextCursor);
    next=current.nextCursor;
    if(count+current.rows.length>p.expectedRows)return no('SNAPSHOT_ROW_COUNT_MISMATCH');
    for(const row of current.rows){
      if(!validRoute(row,p,filter))return no('SNAPSHOT_ROUTE_INVALID');
      if(ids.has(row.id))return no('SNAPSHOT_DUPLICATE_ROUTE');
      if(previous&&compareRoute(previous,row)>=0)return no('SNAPSHOT_ORDER_INVALID');
      ids.add(row.id);previous=row;count++;
    }
  }
  if(count!==p.expectedRows)return no('SNAPSHOT_ROW_COUNT_MISMATCH');
  const whole=e.scope===FULL;
  return {ok:true,eligibility:whole?'CONFIRMED_WHOLE':'CONFIRMED_FILTERED',clearEligible:false,manifest:{
    serverAuthorized:true,scope:e.scope,coverage:whole?'all_retained':'visible_selection',complete:whole,truncated:false,
    vehicleId:e.vehicleId,vehicleRegistration:e.vehicleRegistration,snapshotId:p.snapshotId,snapshotAt:p.asOf,
    expectedRows:p.expectedRows,expectedPages:p.expectedPages,filter,
    sourceRevision:p.sourceRevision,geofenceRevision:p.geofenceRevision,highWaterPointId:p.highWaterPointId,
    segmentationRunId:p.segmentationRunId
  }};
}
