import test from 'node:test';
import assert from 'node:assert/strict';
import {validRestoreSummary,restoreSummaryFromExact,selectableRestoreRows} from './tripRestoreSummary.js';
const startedAt='2026-01-01T10:00:00.000Z',endedAt='2026-01-01T10:30:00.000Z';
const row={started_at:new Date(startedAt),ended_at:new Date(endedAt),restore_start_ms_exact:true,restore_end_ms_exact:true};
const snapshot={first:{id:'private-first',observedAt:startedAt},last:{id:'private-last',observedAt:endedAt},summary:{activityStatus:'completed',completed:true,
 distanceMetersExact:1200.4,startWarehouse:'PNT A',endWarehouse:'PNT B',driverKey:'PRIVATE'}};
const good={startedAt,endedAt,startWarehouse:'PNT A',endWarehouse:'PNT B',distanceMeters:1200};
test('exact restore summary uses only ledger-equal times and verified coordinate-free values',()=>{
 assert.deepEqual(restoreSummaryFromExact(row,snapshot),good);
 for(const malformed of [{...row,restore_start_ms_exact:false},{...row,started_at:new Date(Date.parse(startedAt)+1)},{...row,restore_end_ms_exact:undefined}])
  assert.equal(restoreSummaryFromExact(malformed,snapshot),null);
 assert.equal(restoreSummaryFromExact(row,{...snapshot,last:{observedAt:'invalid'}}),null);
 assert.deepEqual(restoreSummaryFromExact(row,{...snapshot,summary:{...snapshot.summary,distanceMetersExact:Infinity,startWarehouse:' invalid ',endWarehouse:'bad\u0000label'}}),{...good,startWarehouse:null,endWarehouse:null,distanceMeters:null});
 for(const bad of [{...good,driverKey:'private'},{...good,startWarehouse:'a'.repeat(81)},{...good,distanceMeters:1_000_000_001},{...good,distanceMeters:12.3},{...good,endedAt:'2020-01-01T00:00:00.000Z'}])
  assert.equal(validRestoreSummary(bad),false);
});
test('identical human summaries and missing proof are nonselectable, remaining ordered',()=>{
 const rows=['trip-1','trip-2','trip-3','trip-4','trip-5'].map((tripId,i)=>({tripId,id:'private-'+i}));
 const later={...good,startedAt:'2026-01-02T10:00:00.000Z',endedAt:'2026-01-02T10:30:00.000Z'};
 const earlier={...good,startedAt:'2025-12-31T10:00:00.000Z',endedAt:'2025-12-31T10:30:00.000Z'};
 const map=new Map([['trip-1',good],['trip-2',{...good}],['trip-3',null],['trip-4',later],['trip-5',earlier]]);
 const selection=selectableRestoreRows(rows,map);
 assert.equal(selection.unselectableCount,3);
 assert.deepEqual(selection.rows.map(row=>row.tripId),['trip-5','trip-4']);
 assert.deepEqual(selection.rows.map(row=>row.summary),[earlier,later]);
});
