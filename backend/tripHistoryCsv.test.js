import test from 'node:test';
import assert from 'node:assert/strict';
import {buildTrips} from './tripHistory.js';
import {formatRouteHistoryCsv} from './tripHistoryCsv.js';
import {readTripTiming} from '../GrafikPracy_Final/tripTimingEvidence.mjs';

const vehicle='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const snapshotAt='2026-01-02T10:00:00.000Z';
const at=s=>new Date(Date.parse('2026-01-01T10:00:00Z')+s*1000).toISOString();
const timing={version:1,wallMs:120000,recognizedDrivingMs:60000,recognizedDrivingDistanceMeters:650,
  verifiedStationaryMs:0,longSampleGapMs:0,unclassifiedMs:60000};
const route=(id=1,overrides={})=>({id:'trip-'+id,vehicleId:vehicle,startedAt:at(id*200),endedAt:at(id*200+120),
  completed:true,activityStatus:'completed',driverName:'Paweł Błoński',startWarehouse:'DC1',endWarehouse:'PNT A',
  timingEvidence:timing, distanceKm:999,drivingSeconds:999,stopSeconds:999,deviceToken:'secret-token',
  deviceId:'secret-device',points:[{id:'raw-id',latitude:51.123456,longitude:17.123456}],...overrides});
const manifest=(overrides={})=>({scope:'whole_vehicle_history',coverage:'all_retained',serverAuthorized:true,
  complete:true,truncated:false,vehicleId:vehicle,vehicleRegistration:'FIXTURE-224',snapshotId:'fixture-snapshot',
  snapshotAt,expectedRows:2,expectedPages:2,...overrides});
const page=(sequence,rows,overrides={})=>({sequence,rows,confirmed:true,truncated:false,snapshotId:'fixture-snapshot',
  vehicleId:vehicle,cursor:sequence===1?null:'fixture-cursor',nextCursor:sequence===1?'fixture-cursor':null,
  hasMore:sequence===1,...overrides});
const full=()=>({manifest:manifest(),pages:[page(1,[route(1)]),page(2,[route(2)])]});
const visible=(rows,override={},pageOverride={})=>({manifest:manifest({scope:'visible_subset',coverage:'visible_selection',
  complete:false,expectedRows:rows.length,expectedPages:1,...override}),pages:[page(1,rows,{nextCursor:null,hasMore:false,...pageOverride})]});
const ok=input=>{const out=formatRouteHistoryCsv(input);assert.equal(out.ok,true,out.error);return out;};
const rejected=(input,error)=>{const out=formatRouteHistoryCsv(input);assert.equal(out.ok,false);if(error)assert.equal(out.error,error);assert.equal(Object.hasOwn(out,'csv'),false);};
// Parse quoted semicolon/CRLF CSV including escaped quotes and embedded newlines.
function decode(csv){
  assert.equal(csv[0],'\uFEFF');const rows=[];let fields=[],field='',quoted=false;
  for(let i=1;i<csv.length;i++){
    const c=csv[i];
    if(c==='"'){if(quoted&&csv[i+1]==='"'){field+='"';i++;}else quoted=!quoted;continue;}
    if(!quoted&&c===';'){fields.push(field);field='';continue;}
    if(!quoted&&c==='\r'&&csv[i+1]==='\n'){fields.push(field);rows.push(fields);fields=[];field='';i++;continue;}
    field+=c;
  }
  assert.equal(quoted,false);assert.equal(fields.length,0);assert.equal(field,'');return rows;
}
const columns=csv=>{const [header,...data]=decode(csv);return data.map(row=>Object.fromEntries(header.map((k,i)=>[k,row[i]])));};
const recognized=['Czas obserwacji [s]','Rozpoznana jazda [s]','Zweryfikowany postój [s]',
  'Długie przerwy próbkowania [s]','Czas niesklasyfikowany [s]','Rozpoznany dystans [km]'];

test('full selected vehicle confirmed pages: UTF-8 BOM, semicolon, deterministic newest-first and approved columns',()=>{
  const result=ok(full());assert.equal(result.scope,'whole_vehicle_history');assert.equal(result.complete,true);assert.equal(result.rowCount,2);
  assert.match(result.fileName,/^historia-tras-pelna-.*\.csv$/);assert.match(result.mimeType,/^text\/csv/);
  const rows=columns(result.csv);assert.equal(rows.length,2);
  assert.equal(rows[0]['Rozpoczęcie UTC'],route(2).startedAt);
  assert.equal(rows[1]['Rozpoczęcie UTC'],route(1).startedAt);
  assert.match(rows[0]['Zakres eksportu'],/pełna historia przechowywana/i);
  assert.deepEqual(recognized.map(k=>rows[0][k]),['120','60','0','0','60','0,65']);
  assert.ok(result.csv.includes('\r\n'));assert.ok(result.csv.includes('Paweł Błoński'));
  assert.doesNotMatch(result.csv,/51\.123456|17\.123456|raw-id|secret-device|secret-token|fixture-snapshot|fixture-cursor|trip-1|999/);
  assert.deepEqual(result,ok(full()));
});

test('visible subset never claims whole history, including truncated or terminal visible pages',()=>{
  const partial=ok(visible([route()],{truncated:true},{truncated:true,hasMore:true,nextCursor:'fixture-next'}));
  assert.equal(partial.complete,false);assert.equal(partial.scope,'visible_subset');
  assert.match(partial.fileName,/^historia-tras-widoczna-.*\.csv$/);
  assert.match(columns(partial.csv)[0]['Zakres eksportu'],/nie pełna historia/i);
  const terminal=ok(visible([route()]));
  assert.equal(terminal.complete,false);
});

test('whole export rejects unproved coverage, missing pages, duplicate rows, missing cursors, mismatched snapshots and truncation',()=>{
  const f=full();
  for(const m of [{serverAuthorized:false},{complete:false},{coverage:'400_days'},{truncated:true},{expectedRows:3},{expectedPages:3}])rejected({...f,manifest:{...f.manifest,...m}});
  rejected({...f,pages:[f.pages[0]]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],rows:[route(1)]}]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],sequence:1}]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],snapshotId:'other'}]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],confirmed:false}]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],truncated:true}]});
  rejected({...f,pages:[{...f.pages[0],nextCursor:null},f.pages[1]]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],cursor:'wrong'}]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],hasMore:true,nextCursor:'further'}]});
  rejected({...f,pages:[f.pages[0],{...f.pages[1],hasMore:false,nextCursor:'extra'}]});
});

test('wrong vehicle, invalid trip identity, impossible time or unconfirmed rows fail without file',()=>{
  for(const overrides of [{vehicleId:other},{id:'invalid'},{startedAt:'invalid'},{endedAt:'2026-01-03T00:00:00.000Z'},{endedAt:at(1)}])rejected(visible([route(1,overrides)]));
  rejected(visible([route(1)],{}, {vehicleId:other}));
  rejected(visible([route(1)],{}, {confirmed:false}));
});

test('text is quote-safe and formula-neutral even with leading whitespace, controls, semicolon, Unicode and multiline content',()=>{
  const result=ok(visible([route(1,{driverName:' \t=HYPERLINK("https://example.invalid";"Łódź")\nKowalski',
    startWarehouse:'+SUM(1;2)',endWarehouse:'@foo'})],{vehicleRegistration:'-abc; "Łódź"'}));
  const [row]=columns(result.csv);
  assert.equal(row['Pojazd'],"'-abc; \"Łódź\"");
  assert.equal(row['Kierowca'],"' \t=HYPERLINK(\"https://example.invalid\";\"Łódź\")\nKowalski");
  assert.equal(row['Magazyn początkowy'],"'+SUM(1;2)");
  assert.equal(row['Magazyn końcowy'],"'@foo");
  assert.match(result.csv,/\"\"Łódź\"\"/);
  const extra=columns(ok(visible([route(1,{driverName:'\uFEFF=1',startWarehouse:'\r\nfoo',endWarehouse:'normal;\ntext'})])).csv)[0];
  assert.equal(extra['Kierowca'],"'\uFEFF=1");assert.equal(extra['Magazyn początkowy'],"'\r\nfoo");assert.equal(extra['Magazyn końcowy'],'normal;\ntext');
});

test('invalid or unknown timing evidence produces blank metrics, never legacy fallback or fabricated zeros',()=>{
  for(const bad of [null,undefined,{...timing,version:2},{...timing,wallMs:120001},{...timing,unclassifiedMs:0},
    {...timing,recognizedDrivingMs:-1},{...timing,recognizedDrivingDistanceMeters:'650'},{...timing,recognizedDrivingDistanceMeters:100000}]){
    const row=columns(ok(visible([route(1,{timingEvidence:bad})])).csv)[0];
    assert.deepEqual(recognized.map(k=>row[k]),Array(6).fill(''));
  }
  const knownZero={version:1,wallMs:120000,recognizedDrivingMs:0,verifiedStationaryMs:0,longSampleGapMs:0,unclassifiedMs:120000,recognizedDrivingDistanceMeters:0};
  assert.deepEqual(recognized.map(k=>columns(ok(visible([route(1,{timingEvidence:knownZero})])).csv)[0][k]),['120','0','0','0','120','0']);
});

test('status labels respect authoritative snapshot freshness, historical uncertainty and unknown labels',()=>{
  const end=Date.parse(snapshotAt)-60000,begin=end-120000;
  const recent=route(1,{startedAt:new Date(begin).toISOString(),endedAt:new Date(end).toISOString(),completed:false,
    activityStatus:'recent_open',activityAsOf:end+10000,activityExpiresAt:end+180000});
  const label=r=>columns(ok(visible([r])).csv)[0]['Status'];
  assert.equal(label(recent),'Aktualne dane GPS · koniec niepotwierdzony');
  assert.equal(label({...recent,activityExpiresAt:end+100000}),'Koniec niepotwierdzony');
  assert.equal(label({...recent,activityAsOf:Date.parse(snapshotAt)+1000}),'Koniec niepotwierdzony');
  assert.equal(label(route(1,{completed:true,activityStatus:'historical_unconfirmed'})),'Koniec niepotwierdzony');
  assert.equal(label(route(1,{completed:false,activityStatus:'completed'})),'');
  assert.equal(label(route(1,{activityStatus:'unknown'})),'');
});

test('actual buildTrips summary evidence exports approved recognized fields without raw GPS payload',()=>{
  const rows=[{id:'1',observed_at:at(0),latitude:51.1,longitude:17.1,speed:10,accuracy:5},
    {id:'2',observed_at:at(60),latitude:51.106,longitude:17.1,speed:10,accuracy:5},
    ...[0,100,200,300,400,500,600].map((s,i)=>({id:String(i+3),observed_at:at(70+s),latitude:51.106,longitude:17.1,speed:0,accuracy:5}))
  ].map(p=>({...p,vehicle_id:vehicle,driver_key:'P',shift_date:'2026-01-01',shift_number:1}));
  const [trip]=buildTrips(rows,{vehicleId:vehicle,requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,includePoints:true,activityAsOf:Date.parse(snapshotAt)});
  assert.equal(trip.activityStatus,'completed');
  const result=ok(visible([trip])),row=columns(result.csv)[0];
  assert.equal(row['Status'],'Zakończona');
  assert.equal(row['Rozpoznana jazda [s]'],'60');
  assert.ok(row['Rozpoznany dystans [km]']);
  assert.doesNotMatch(result.csv,/51\.106|17\.1|trip-1/);
});

test('empty authorized retained snapshot emits only stable CSV header, scope is explicit in the file name',()=>{
  const result=ok({manifest:manifest({expectedRows:0,expectedPages:1}),pages:[page(1,[],{nextCursor:null,hasMore:false})]});
  assert.equal(result.rowCount,0);assert.equal(result.complete,true);assert.equal(decode(result.csv).length,1);assert.match(result.fileName,/pelna/);
});
test('bound overflow refuses output instead of creating deceptively partial full CSV',()=>{
  rejected({manifest:manifest({expectedRows:20001}),pages:full().pages},'EXPORT_LIMIT_EXCEEDED');
  rejected({manifest:manifest({expectedPages:201}),pages:full().pages},'EXPORT_LIMIT_EXCEEDED');
});

test('canonical v1 rejects short dwell/gap or implausible recognized motion; all six CSV metrics blank',()=>{
  const baseEvidence={version:1,wallMs:600000,recognizedDrivingMs:0,recognizedDrivingDistanceMeters:0,
    verifiedStationaryMs:0,longSampleGapMs:0,unclassifiedMs:600000};
  const nonblank=[];
  for(const patch of [
    {verifiedStationaryMs:1000,unclassifiedMs:599000},
    {longSampleGapMs:1000,unclassifiedMs:599000},
    {recognizedDrivingMs:600000,recognizedDrivingDistanceMeters:1,unclassifiedMs:0},
    {recognizedDrivingMs:600000,recognizedDrivingDistanceMeters:0,unclassifiedMs:0},
    {recognizedDrivingMs:600000,recognizedDrivingDistanceMeters:800,unclassifiedMs:0}
  ]){
    const value=route(1,{startedAt:at(0),endedAt:at(600),timingEvidence:{...baseEvidence,...patch}});
    assert.equal(readTripTiming(value).evidence,null);
    const row=columns(ok(visible([value])).csv)[0];
    if(recognized.some(k=>row[k]!==''))nonblank.push(patch);
  }
  assert.deepEqual(nonblank,[]);
});
test('canonical v1 bounds exactly match CSV evidence inclusion: stop 600s, gap >120s, distance >=12m, speed >5 and <=200.0000001',()=>{
  const baseEvidence={version:1,wallMs:600000,recognizedDrivingMs:0,recognizedDrivingDistanceMeters:0,
    verifiedStationaryMs:0,longSampleGapMs:0,unclassifiedMs:600000};
  for(const [patch,valid] of [
    [{},true],
    [{verifiedStationaryMs:599999,unclassifiedMs:1},false],
    [{verifiedStationaryMs:600000,unclassifiedMs:0},true],
    [{longSampleGapMs:120000,unclassifiedMs:480000},false],
    [{longSampleGapMs:120001,unclassifiedMs:479999},true],
    [{recognizedDrivingMs:1000,recognizedDrivingDistanceMeters:11.999,unclassifiedMs:599000},false],
    [{recognizedDrivingMs:1000,recognizedDrivingDistanceMeters:12,unclassifiedMs:599000},true],
    [{recognizedDrivingMs:36000,recognizedDrivingDistanceMeters:50,unclassifiedMs:564000},false],
    [{recognizedDrivingMs:36000,recognizedDrivingDistanceMeters:50.001,unclassifiedMs:564000},true],
    [{recognizedDrivingMs:3600,recognizedDrivingDistanceMeters:200,unclassifiedMs:596400},true],
    [{recognizedDrivingMs:3600,recognizedDrivingDistanceMeters:200.0000001,unclassifiedMs:596400},true],
    [{recognizedDrivingMs:3600,recognizedDrivingDistanceMeters:200.00000011,unclassifiedMs:596400},false]
  ]){
    const value=route(1,{startedAt:at(0),endedAt:at(600),timingEvidence:{...baseEvidence,...patch}});
    assert.equal(!!readTripTiming(value).evidence,valid,'canonical '+JSON.stringify(patch));
    const cells=recognized.map(k=>columns(ok(visible([value])).csv)[0][k]);
    assert.equal(cells.every(v=>v!==''),valid,JSON.stringify(patch));
    if(!valid)assert.deepEqual(cells,Array(6).fill(''));
  }
});
test('default-ignorable/format Unicode leading prefix cannot hide formula-like field text',()=>{
  const unneutralized=[];
  for(const prefix of ['\u00AD','\u061C','\u180E','\u034F','\u2066','\u200B','\uFEFF',' \u034F\u061C']){
    const value=prefix+'=1';
    const row=columns(ok(visible([route(1,{driverName:value})])).csv)[0];
    if(row['Kierowca']!=="'"+value)unneutralized.push(prefix.codePointAt(0).toString(16));
  }
  assert.deepEqual(unneutralized,[]);
  const ordinary='\u034FAnia Łódź';
  assert.equal(columns(ok(visible([route(1,{driverName:ordinary})])).csv)[0]['Kierowca'],ordinary);
});
