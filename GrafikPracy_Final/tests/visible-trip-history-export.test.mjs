import test from 'node:test';
import assert from 'node:assert/strict';
import {formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile} from '../visibleTripHistoryExport.mjs';

const at=Date.parse('2030-01-02T00:00:00Z'),v='SYNTH-VEHICLE';
const timing={version:1,wallMs:1200000,recognizedDrivingMs:600000,recognizedDrivingDistanceMeters:2200,verifiedStationaryMs:600000,longSampleGapMs:0,unclassifiedMs:0};
const trip=(overrides={})=>({id:'trip-1',vehicleId:v,startedAt:'2030-01-01T10:00:00.000Z',endedAt:'2030-01-01T10:20:00.000Z',
  completed:true,activityStatus:'completed',startWarehouse:'A',endWarehouse:'B',timingEvidence:timing,driverName:'PRIVATE_DRIVER',
  deviceToken:'PRIVATE_TOKEN',points:[{id:'PRIVATE_POINT',latitude:51.123456,longitude:10.123456}],distanceKm:999,...overrides});
const filters={historyRange:'recent',periodFilter:'all',dateFilter:'',driverFiltered:false,shiftFilter:'all'};
const format=(rows=[trip()],overrides={})=>formatVisibleTripHistoryCsv({rows,vehicleId:v,filters,exportedAtMs:at,...overrides});
const valid=()=>{const f=format();assert.equal(f.ok,true);return f;};
const decode=csv=>{
  assert.equal(csv[0],'\uFEFF');
  const data=[];let row=[],field='',quoted=false;
  for(let i=1;i<csv.length;i++){const ch=csv[i];if(ch==='"'){if(quoted&&csv[i+1]==='"'){field+='"';i++;}else quoted=!quoted;continue;}
    if(!quoted&&ch===';'){row.push(field);field='';continue;}
    if(!quoted&&ch==='\r'&&csv[i+1]==='\n'){row.push(field);data.push(row);row=[];field='';i++;continue;}field+=ch;}
  assert.equal(quoted,false);assert.equal(row.length,0);assert.equal(field,'');return data;
};
test('exports only the visible order, explicit range/filter and recognized metrics; never private identity or raw data',()=>{
  const f=format([trip({id:'trip-2'}),trip({id:'trip-1'})],{filters:{...filters,historyRange:'older',periodFilter:'week',driverFiltered:true,shiftFilter:'second',dateFilter:'2030-01-01'}});
  assert.equal(f.ok,true);assert.equal(f.complete,false);assert.equal(f.scope,'visible_subset');assert.equal(f.rowCount,2);
  assert.match(f.fileName,/^historia-tras-widoczna-/);const rows=decode(f.csv);assert.equal(rows.length,3);
  assert.match(rows[1][0],/nie pełna historia ani kopia zapasowa/);
  assert.match(rows[1][1],/Powyżej 30 dni.*ostatnie 7 dni.*data UTC 2030-01-01.*wybrany kierowca.*II zmiana/);
  assert.deepEqual(rows[1].slice(-6),['1200','600','600','0','0','2,2']);
  assert.doesNotMatch(f.csv,/PRIVATE_|SYNTH-VEHICLE|trip-1|trip-2|51\.123456|10\.123456|999/);
});
test('rejects empty, mixed vehicle, duplicates, invalid filter and time without producing a file',()=>{
  for(const f of [format([]),format([trip({vehicleId:'OTHER'})]),format([trip(),trip()]),format([trip({endedAt:'bad'})]),
    format([trip({endedAt:'2030-01-03T00:00:00.000Z'})]),format([trip()],{filters:{...filters,historyRange:'all'}}),
    format([trip()],{filters:{...filters,dateFilter:'2030-02-31'}})]){assert.equal(f.ok,false);assert.equal('csv' in f,false);}
});
test('canonical timing rejects invented distance or short stops and preserves known zero without legacy fallback',()=>{
  for(const e of [null,{...timing,verifiedStationaryMs:1000,unclassifiedMs:599000},{...timing,recognizedDrivingDistanceMeters:1},
    {...timing,verifiedStationaryMs:0,longSampleGapMs:1000,unclassifiedMs:599000}])
    assert.deepEqual(decode(format([trip({timingEvidence:e})]).csv)[1].slice(-6),Array(6).fill(''));
  const zero={...timing,recognizedDrivingMs:0,recognizedDrivingDistanceMeters:0,verifiedStationaryMs:0,unclassifiedMs:1200000};
  assert.deepEqual(decode(format([trip({timingEvidence:zero})]).csv)[1].slice(-6),['1200','0','0','0','1200','0']);
});
test('quotes Unicode multiline cells and neutralizes formula-like warehouse text without a live label',()=>{
  const f=format([trip({startWarehouse:'\u00ad=1;"Łódź"\nA',endWarehouse:'\u2066@x',completed:false,activityStatus:'recent_open'})]);
  const r=decode(f.csv)[1];assert.equal(r[5],"'\u00ad=1;\"Łódź\"\nA");assert.equal(r[6],"'\u2066@x");
  assert.doesNotMatch(r[7],/Aktualne|Zakończona/);
});

function android({permission={granted:true,directoryUri:'fixture-dir'},onPicker=()=>{},onCreate=()=>{},onWrite=()=>{}}={}){
  const calls=[];
  const fileSystem={StorageAccessFramework:{
    requestDirectoryPermissionsAsync:async()=>{calls.push('picker');onPicker();return permission;},
    createFileAsync:async(...args)=>{calls.push(['create',...args]);onCreate();return 'fixture-file';},
    writeAsStringAsync:async(...args)=>{calls.push(['write',...args]);onWrite();}
  }};return {calls,fileSystem};
}
test('Android SAF direct save: asks folder, creates CSV stem and writes exact UTF-8 bytes only after guards',async()=>{
  const f=valid(),x=android();const r=await saveVisibleTripHistoryFile({file:f,platform:'android',authorize:()=>true,fileSystem:x.fileSystem});
  assert.equal(r.status,'saved');assert.deepEqual(x.calls,['picker',['create','fixture-dir',f.fileName.slice(0,-4),'text/csv'],
    ['write','fixture-file',f.csv,{encoding:'utf8'}]]);
});
test('Android cancellation and known revocation stop before create/write; incomplete empty artifact is not called saved',async()=>{
  let authorized=true;
  const cancel=android({permission:{granted:false}});
  assert.equal((await saveVisibleTripHistoryFile({file:valid(),platform:'android',authorize:()=>true,fileSystem:cancel.fileSystem})).status,'cancelled');
  assert.deepEqual(cancel.calls,['picker']);
  const picker=android({onPicker:()=>authorized=false});
  assert.equal((await saveVisibleTripHistoryFile({file:valid(),platform:'android',authorize:()=>authorized,fileSystem:picker.fileSystem})).status,'stale');
  assert.deepEqual(picker.calls,['picker']);
  authorized=true;const creation=android({onCreate:()=>authorized=false});
  assert.deepEqual(await saveVisibleTripHistoryFile({file:valid(),platform:'android',authorize:()=>authorized,fileSystem:creation.fileSystem}),{status:'stale',fileCreated:true});
  assert.equal(creation.calls.length,2);
});
test('write failure and non-cancelable write context change reported accurately; no fallback sharing',async()=>{
  let authorized=true;
  const fail=android({onWrite:()=>{throw Error('private');}});
  assert.deepEqual(await saveVisibleTripHistoryFile({file:valid(),platform:'android',authorize:()=>true,fileSystem:fail.fileSystem}),{status:'failed',fileCreated:true});
  const changed=android({onWrite:()=>authorized=false});
  assert.deepEqual(await saveVisibleTripHistoryFile({file:valid(),platform:'android',authorize:()=>authorized,fileSystem:changed.fileSystem}),{status:'saved-context-changed',fileCreated:true});
});
test('WWW local Blob download and URL cleanup; no click after authorization loss; unsupported never writes',async()=>{
  let clicks=0,revokes=0,removed=0,authorized=true;
  const anchor={click(){clicks++;},remove(){removed++;}};
  const web={Blob,URL:{createObjectURL:blob=>{assert.equal(blob.type,'text/csv;charset=utf-8');return 'blob:fixture';},revokeObjectURL:()=>revokes++},
    document:{body:{appendChild:()=>{}},createElement:()=>anchor},setTimeout:fn=>fn()};
  assert.equal((await saveVisibleTripHistoryFile({file:valid(),platform:'web',authorize:()=>authorized,web})).status,'download-requested');
  assert.equal(clicks,1);assert.equal(revokes,1);assert.equal(removed,1);assert.equal(anchor.download,valid().fileName);
  web.document.body.appendChild=()=>{authorized=false;};
  assert.equal((await saveVisibleTripHistoryFile({file:valid(),platform:'web',authorize:()=>authorized,web})).status,'stale');
  assert.equal(clicks,1);assert.equal(revokes,2);assert.equal(removed,2);
  assert.equal((await saveVisibleTripHistoryFile({file:valid(),platform:'ios',authorize:()=>true})).status,'unsupported');
});
