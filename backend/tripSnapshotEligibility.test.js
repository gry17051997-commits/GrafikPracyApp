import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTrips} from './tripHistory.js';
import {evaluateTripSnapshot} from './tripSnapshotEligibility.js';

const v='00000000-0000-4000-8000-000000000001',v2='00000000-0000-4000-8000-000000000002';
const asOf='2026-01-02T10:00:00.000Z';
const at=s=>new Date(Date.parse('2026-01-01T10:00:00Z')+s*1000).toISOString();
const all=()=>({kind:'all_retained',fromInclusive:null,toExclusive:null,driverKey:null,shiftNumber:null});
const range=(patch={})=>({kind:'started_at_utc',fromInclusive:at(50),toExclusive:at(250),driverKey:'P',shiftNumber:1,...patch});
const expected=(patch={})=>({serverAuthorized:true,scope:'whole_vehicle_history',vehicleId:v,vehicleRegistration:'FIX224',filter:all(),
  asOf,sourceRevision:'source-r1',geofenceRevision:'geo-r1',highWaterPointId:'200',...patch});
const proof=(request=expected(),patch={})=>({...request,snapshotId:'server-snapshot-1',segmentationRunId:'run-1',
  ordering:'started_desc_ended_desc_anchor_desc',immutable:true,segmentedBeforePagination:true,rawCoverage:'all_retained',
  retentionKnown:true,rawWindowUnclipped:true,allGroupBoundariesVerified:true,sourceCapReached:false,truncated:false,
  completenessReason:'COMPLETE_RETAINED_SEQUENCE',rawSourceCount:200,retainedFrom:at(0),retainedThrough:at(1000),
  expectedRows:2,expectedPages:2,...patch});
const route=(id,second,patch={})=>({id:'trip-'+id,vehicleId:v,startedAt:at(second),endedAt:at(second+20),
  driverKey:'P',shiftNumber:1,sourceMaxPointId:'200',groupBoundaryVerified:true,...patch});
const page=(p,sequence,rows,patch={})=>({sequence,rows,confirmed:true,truncated:false,
  vehicleId:p.vehicleId,snapshotId:p.snapshotId,segmentationRunId:p.segmentationRunId,filter:p.filter,
  asOf:p.asOf,sourceRevision:p.sourceRevision,geofenceRevision:p.geofenceRevision,highWaterPointId:p.highWaterPointId,
  cursor:sequence===1?null:'cursor-1',nextCursor:sequence===1?'cursor-1':null,hasMore:sequence===1,...patch});
function input(request=expected(),p=proof(request),rows=[route(100,200),route(90,100)]){
  return {expected:request,proof:p,pages:[page(p,1,[rows[0]]),page(p,2,[rows[1]])]};
}
const good=x=>{const out=evaluateTripSnapshot(x);assert.equal(out.ok,true,out.reason);return out;};
const bad=(x,eligibility='UNCONFIRMED',reason)=>{const out=evaluateTripSnapshot(x);assert.equal(out.ok,false);assert.equal(out.eligibility,eligibility);assert.equal(out.manifest,null);if(reason)assert.equal(out.reason,reason);};

test('complete immutable retained sequence produces deterministic whole-vehicle manifest with bound provenance',()=>{
  const x=input(),out=good(x);assert.equal(out.eligibility,'CONFIRMED_WHOLE');
  assert.deepEqual(out.manifest,{serverAuthorized:true,scope:'whole_vehicle_history',coverage:'all_retained',
    complete:true,truncated:false,vehicleId:v,vehicleRegistration:'FIX224',snapshotId:'server-snapshot-1',snapshotAt:asOf,
    expectedRows:2,expectedPages:2,filter:all(),sourceRevision:'source-r1',geofenceRevision:'geo-r1',highWaterPointId:'200',
    segmentationRunId:'run-1'});
  assert.equal(out.clearEligible,false);assert.deepEqual(out,good(x));
  assert.equal(Object.hasOwn(out,'rows'),false);
});
test('retention/source window/group proof absent or unknown fails closed; cap/truncation is explicit',()=>{
  const x=input();
  for(const patch of [{retentionKnown:false},{rawWindowUnclipped:false},{allGroupBoundariesVerified:false},
    {rawCoverage:'400_days'},{immutable:false},{segmentedBeforePagination:false},{completenessReason:'UNKNOWN_RETENTION'},
    {completenessReason:'UNCONFIRMED_SNAPSHOT'},{retainedFrom:null}])bad({...x,proof:{...x.proof,...patch}});
  for(const patch of [{sourceCapReached:true},{truncated:true},{completenessReason:'SOURCE_CAP_TRUNCATED'}])
    bad({...x,proof:{...x.proof,...patch}},'TRUNCATED');
  bad({expected:x.expected,proof:{vehicleId:v},pages:x.pages});
});
test('new late source point or point correction/geofence revision cannot reuse stale snapshot',()=>{
  const x=input();
  for(const patch of [{sourceRevision:'source-r2'},{highWaterPointId:'201'},{geofenceRevision:'geo-r2'},{asOf:'2026-01-02T10:01:00.000Z'}])
    bad({...x,expected:{...x.expected,...patch}},'UNCONFIRMED','SNAPSHOT_CONTEXT_MISMATCH');
  const sameHighWaterCorrected={...x,expected:{...x.expected,sourceRevision:'edited-with-no-new-id'}};
  bad(sameHighWaterCorrected,'UNCONFIRMED','SNAPSHOT_CONTEXT_MISMATCH');
});
test('filtered snapshot uses half-open UTC start rule, never claims whole and never invents missing shift',()=>{
  const e=expected({scope:'visible_subset',filter:range()}),p=proof(e);
  const x=input(e,p),out=good(x);
  assert.equal(out.eligibility,'CONFIRMED_FILTERED');assert.equal(out.manifest.scope,'visible_subset');
  assert.equal(out.manifest.coverage,'visible_selection');assert.equal(out.manifest.complete,false);
  assert.deepEqual(out.manifest.filter,range());
  bad(input(expected({filter:range()}),proof(expected({filter:range()}))));
  for(const replacement of [route(100,250),route(100,40),route(100,200,{driverKey:'M'}),route(100,200,{shiftNumber:null}),route(100,200,{vehicleId:v2})]){
    bad(input(e,p,[replacement,route(90,100)]));
  }
  good(input(e,p,[route(100,249,{endedAt:at(269)}),route(90,100)])); // complete group, no clipping
  bad({...x,expected:{...e,filter:range({toExclusive:at(251)})}},'UNCONFIRMED','SNAPSHOT_CONTEXT_MISMATCH');
});
test('mixed snapshot, independently segmented page or changed filter boundary fails closed',()=>{
  const x=input();
  for(const patch of [{snapshotId:'other'},{segmentationRunId:'another-run'},{sourceRevision:'source-r2'},
    {geofenceRevision:'geo-r2'},{highWaterPointId:'201'},{asOf:at(300)},{filter:range()},{confirmed:false}]){
    bad({...x,pages:[x.pages[0],{...x.pages[1],...patch}]});
  }
  bad({...x,pages:[x.pages[0],{...x.pages[1],truncated:true}]},'TRUNCATED');
  bad(input(x.expected,x.proof,[route(100,200,{groupBoundaryVerified:false}),route(90,100)]));
});
test('cursor loop, duplicate/missing pages, duplicate route or wrong count cannot construct manifest',()=>{
  const x=input();
  bad({...x,pages:[x.pages[0]]});
  bad({...x,pages:[x.pages[0],{...x.pages[1],sequence:1}]});
  bad({...x,pages:[x.pages[0],{...x.pages[1],cursor:'wrong'}]});
  bad({...x,pages:[x.pages[0],{...x.pages[1],hasMore:true,nextCursor:'cursor-1'}]});
  bad({...x,pages:[x.pages[0],{...x.pages[1],rows:[route(100,200)]}]});
  const p={...x.proof,expectedRows:3,expectedPages:3};
  bad({expected:x.expected,proof:p,pages:[page(p,1,[route(100,200)]),page(p,2,[route(95,150)],{hasMore:true,nextCursor:'cursor-1'}),
    page(p,3,[route(90,100)],{cursor:'cursor-1'})]});
  bad({...x,proof:{...x.proof,expectedRows:3}});
});
test('newest-first sequence order holds across pages, same-time bigint ties are exact',()=>{
  const x=input();bad(input(x.expected,x.proof,[route(90,100),route(100,200)]));
  const e=expected({highWaterPointId:'9007199254740994'}),p=proof(e);
  const high=route('9007199254740993',200,{sourceMaxPointId:'9007199254740994'});
  const low=route('9007199254740992',200,{sourceMaxPointId:'9007199254740993'});
  good(input(e,p,[high,low]));
  bad(input(e,p,[low,high]));
});
test('authoritative group member high water and retained interval required; late member past high water impossible',()=>{
  const x=input();
  for(const patch of [{sourceMaxPointId:'201'},{sourceMaxPointId:'99'},{sourceMaxPointId:undefined},
    {startedAt:at(-1)},{endedAt:at(1001)},{id:'trip-201'}])
    bad(input(x.expected,x.proof,[route(100,200,patch),route(90,100)]));
});
test('empty complete retained source and nonempty source without derived trips are distinct from unavailable',()=>{
  const e=expected({highWaterPointId:'0'}),p=proof(e,{rawSourceCount:0,retainedFrom:null,retainedThrough:null,expectedRows:0,expectedPages:1});
  const x={expected:e,proof:p,pages:[page(p,1,[],{nextCursor:null,hasMore:false})]};
  const out=good(x);assert.equal(out.manifest.expectedRows,0);assert.equal(out.manifest.complete,true);
  bad({...x,proof:{...p,retentionKnown:false}});
  const e2=expected(),p2=proof(e2,{expectedRows:0,expectedPages:1});
  good({expected:e2,proof:p2,pages:[page(p2,1,[],{nextCursor:null,hasMore:false})]});
  bad({...x,proof:{...p,expectedRows:1},pages:[page(p,1,[route(1,100)],{nextCursor:null,hasMore:false})]});
});
test('actual buildTrips detail fixture: only trusted fixture membership/boundary metadata can qualify, raw public detail alone cannot',()=>{
  const raw=[{id:'1',observed_at:at(0),latitude:51.1,longitude:17.1,speed:10,accuracy:5},
    {id:'2',observed_at:at(60),latitude:51.106,longitude:17.1,speed:10,accuracy:5},
    ...[0,100,200,300,400,500,600].map((s,i)=>({id:String(i+3),observed_at:at(70+s),latitude:51.106,longitude:17.1,speed:0,accuracy:5}))
  ].map(p=>({...p,vehicle_id:v,driver_key:'P',shift_date:'2026-01-01',shift_number:1}));
  const [detail]=buildTrips(raw,{vehicleId:v,requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,includePoints:true,activityAsOf:Date.parse(asOf)});
  const e=expected({highWaterPointId:raw.at(-1).id}),p=proof(e,{rawSourceCount:raw.length,retainedFrom:raw[0].observed_at,
    retainedThrough:raw.at(-1).observed_at,expectedRows:1,expectedPages:1});
  bad({expected:e,proof:p,pages:[page(p,1,[detail],{hasMore:false,nextCursor:null})]});
  const max=detail.points.reduce((m,r)=>BigInt(r.id)>m?BigInt(r.id):m,0n).toString();
  const trusted={...detail,sourceMaxPointId:max,groupBoundaryVerified:true};
  const out=good({expected:e,proof:p,pages:[page(p,1,[trusted],{hasMore:false,nextCursor:null})]});
  assert.equal(out.manifest.expectedRows,1);assert.doesNotMatch(JSON.stringify(out),/51\.106|17\.1|latitude|longitude/);
});
