// Finite, coordinate-free restore-selection DTO derived only from an already
// exact verified snapshot. Stored IDs, membership, driver and proof stay private.
const keys=['startedAt','endedAt','startWarehouse','endWarehouse','distanceMeters'];
const maxDistance=1_000_000_000;
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const iso=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const label=v=>typeof v==='string'&&v.length>=1&&v.length<=80&&v===v.trim()&&!/[\u0000-\u001f\u007f-\u009f]/.test(v);
const canonicalLedgerTime=v=>{
 if(iso(v))return v;
 const ms=v instanceof Date?v.getTime():NaN;
 return Number.isFinite(ms)?new Date(ms).toISOString():null;
};
const distance=v=>Number.isSafeInteger(v)&&v>=0&&v<=maxDistance;
export function validRestoreSummary(value){
 return exact(value,keys)&&iso(value.startedAt)&&iso(value.endedAt)&&Date.parse(value.endedAt)>=Date.parse(value.startedAt)&&
  (value.startWarehouse===null||label(value.startWarehouse))&&(value.endWarehouse===null||label(value.endWarehouse))&&
  (value.distanceMeters===null||distance(value.distanceMeters));
}
export function restoreSummaryFromExact(row,snapshot){
 const startedAt=snapshot?.first?.observedAt,endedAt=snapshot?.last?.observedAt,s=snapshot?.summary;
 // The PostgreSQL boolean aliases also prove no hidden sub-ms precision
 // was lost when the driver converted the stored ledger timestamp to Date.
 if(!s||row?.restore_start_ms_exact!==true||row?.restore_end_ms_exact!==true||
    !iso(startedAt)||!iso(endedAt)||canonicalLedgerTime(row.started_at)!==startedAt||canonicalLedgerTime(row.ended_at)!==endedAt||
    s.activityStatus!=='completed'||s.completed!==true)return null;
 const rounded=Number.isFinite(s.distanceMetersExact)&&s.distanceMetersExact>=0?Math.round(s.distanceMetersExact):null;
 const value={startedAt,endedAt,startWarehouse:label(s.startWarehouse)?s.startWarehouse:null,
  endWarehouse:label(s.endWarehouse)?s.endWarehouse:null,distanceMeters:distance(rounded)?rounded:null};
 return validRestoreSummary(value)?value:null;
}
export function restoreSummaryIdentity(value){
 return JSON.stringify(keys.map(k=>value[k]));
}
const compareText=(a,b)=>a<b?-1:a>b?1:0;
export function compareRestoreItems(a,b){
 return compareText(a.summary.startedAt,b.summary.startedAt)||compareText(a.summary.endedAt,b.summary.endedAt)||compareText(a.tripId,b.tripId);
}
// Do not expose a handle/ID for any candidate without a valid distinguishable
// human summary, including every member of an identical-summary group.
export function selectableRestoreRows(rows,summaryByTripId){
 const counts=new Map(),valid=[];
 for(const row of rows){
  const summary=summaryByTripId instanceof Map?summaryByTripId.get(row.tripId):null;
  if(!validRestoreSummary(summary))continue;
  const key=restoreSummaryIdentity(summary);
  counts.set(key,(counts.get(key)??0)+1);valid.push({...row,summary});
 }
 const selectable=valid.filter(row=>counts.get(restoreSummaryIdentity(row.summary))===1).sort(compareRestoreItems);
 return {rows:selectable,unselectableCount:rows.length-selectable.length};
}
