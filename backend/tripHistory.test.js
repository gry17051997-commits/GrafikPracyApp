import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrips, buildWarehouseStops, distanceMeters } from './tripHistory.js';

const point = (id, at, latitude, longitude, speed = 10) => ({
  id, observed_at: new Date(at).toISOString(), latitude, longitude,
  accuracy: 5, altitude: 100, speed, heading: 90, received_at: new Date(at).toISOString()
});

test('buildTrips separates independent trips after a long GPS gap', () => {
  const rows = [
    point(1, '2026-10-17T08:00:00Z', 51.0, 17.0),
    point(2, '2026-10-17T08:00:10Z', 51.0045, 17.0),
    point(3, '2026-10-17T09:00:00Z', 51.1, 17.1),
    point(4, '2026-10-17T09:00:10Z', 51.1045, 17.1)
  ];
  const trips = buildTrips(rows, { vehicleId: 'vehicle-1', includePoints: true });
  assert.equal(trips.length, 2);
  assert.equal(trips[0].id, 'trip-3');
  assert.equal(trips[1].id, 'trip-1');
  assert.equal(trips[0].pointCount, 2);
  assert.equal(trips[0].points[0].speedKmh, 36);
});

test('buildTrips calculates duration, distance and speed statistics', () => {
  const rows = [
    point(10, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(11, '2026-10-17T08:00:30Z', 51.0055, 17.0, 12)
  ];
  const [trip] = buildTrips(rows, { vehicleId: 'v' });
  assert.equal(trip.durationSeconds, 30);
  assert.ok(trip.distanceKm >= 0.5);
  assert.equal(trip.maxSpeedKmh, 43.2);
  assert.equal(trip.pointCount, 2);
});

test('invalid rows are ignored and duplicate ordering remains stable', () => {
  const rows = [
    point(2, '2026-10-17T08:00:10Z', 51.0045, 17.0),
    point(1, '2026-10-17T08:00:00Z', 51.0, 17.0),
    { id: 3, observed_at: 'invalid', latitude: 0, longitude: 0 }
  ];
  const trips = buildTrips(rows);
  assert.equal(trips.length, 1);
  assert.deepEqual(trips[0].points, undefined);
  assert.equal(trips[0].id, 'trip-1');
});

test('distance is zero for identical coordinates', () => {
  assert.equal(distanceMeters({ latitude: 51, longitude: 17 }, { latitude: 51, longitude: 17 }), 0);
});

test('buildTrips retains prolonged non-warehouse stops without splitting the trip', () => {
  const rows = [
    point(20, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(21, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10),
    point(22, '2026-10-17T08:00:10Z', 51.0045, 17.0, 0),
    point(23, '2026-10-17T08:00:30Z', 51.0045, 17.0, 0),
    point(24, '2026-10-17T08:35:00Z', 51.0045, 17.0, 0),
    point(25, '2026-10-17T08:36:00Z', 51.02, 17.0, 10),
    point(26, '2026-10-17T08:36:10Z', 51.0245, 17.0, 10)
  ];
  const trips = buildTrips(rows);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].id, 'trip-20');
  assert.equal(trips[0].stops.length, 0);
  assert.ok(trips[0].durationSeconds > 34 * 60);
  assert.ok(trips[0].drivingSeconds < 34 * 60);
  assert.ok(trips[0].stopSeconds > 34 * 60);
});

test('buildTrips handles newest-first database results without losing chronology', () => {
  const newestFirst = [
    point(4, '2026-10-17T09:00:10Z', 51.1045, 17.1),
    point(3, '2026-10-17T09:00:00Z', 51.1, 17.1),
    point(2, '2026-10-17T08:00:10Z', 51.0045, 17.0),
    point(1, '2026-10-17T08:00:00Z', 51.0, 17.0)
  ];
  const trips = buildTrips(newestFirst, { includePoints: true });
  assert.equal(trips.length, 2);
  assert.equal(trips[0].id, 'trip-3');
  assert.equal(trips[0].points[0].id, '3');
  assert.equal(trips[0].points[1].id, '4');
  assert.equal(trips[1].id, 'trip-1');
});

test('buildTrips includes a stop that continues through the last GPS sample', () => {
  const rows = [
    point(30, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(31, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10),
    point(32, '2026-10-17T08:01:00Z', 51.0045, 17.0, 0),
    point(33, '2026-10-17T08:02:00Z', 51.0045, 17.0, 0),
    point(34, '2026-10-17T08:03:00Z', 51.0045, 17.0, 0)
  ];
  const [trip] = buildTrips(rows);
  assert.equal(trip.stops.length, 0);
  assert.equal(trip.stopSeconds, 120);
});

test('buildTrips groups by scheduled driver and splits when the driver changes', () => {
  const rows = [
    {...point(40,'2026-10-17T08:00:00Z',51,17,10),driver_key:'P'},
    {...point(41,'2026-10-17T08:00:10Z',51.0045,17,10),driver_key:'P'},
    {...point(42,'2026-10-17T08:00:20Z',51.02,17,10),driver_key:'M'},
    {...point(43,'2026-10-17T08:00:30Z',51.0245,17,10),driver_key:'M'}
  ];
  const trips=buildTrips(rows);
  assert.equal(trips.length,2);
  assert.deepEqual(trips.map(t=>t.driverKey).sort(),['M','P']);
});

test('buildTrips keeps one assigned shift together across long GPS gaps and stops', () => {
  const shift = {driver_key:'P',shift_date:'2026-10-17',shift_number:2};
  const rows = [
    {...point(70,'2026-10-17T08:00:00Z',51.0,17.0,10),...shift},
    {...point(71,'2026-10-17T08:00:10Z',51.0045,17.0,10),...shift},
    {...point(72,'2026-10-17T08:40:00Z',51.0045,17.0,0),...shift},
    {...point(73,'2026-10-17T09:20:00Z',51.0045,17.0,0),...shift},
    {...point(74,'2026-10-17T09:21:00Z',51.009,17.0,10),...shift}
  ];
  const trips = buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].pointCount,5);
  assert.equal(trips[0].driverKey,'P');
});

test('buildTrips excludes routes shorter than 500 metres', () => {
  const rows=[
    point(50,'2026-10-17T08:00:00Z',51,17,10),
    point(51,'2026-10-17T08:00:30Z',51.003,17,10)
  ];
  assert.equal(buildTrips(rows).length,0);
});

test('buildTrips ignores GPS fixes with accuracy worse than 50 metres', () => {
  const rows=[
    point(60,'2026-10-17T08:00:00Z',51,17,10),
    {...point(61,'2026-10-17T08:00:10Z',51.001,17.001,10),accuracy:90},
    point(62,'2026-10-17T08:00:20Z',51.002,17.0,10)
  ];
  const trips=buildTrips(rows);
  assert.equal(trips.length,0);
});


test('buildTrips retains the first GPS fix as the actual trip start', () => {
  const rows = [
    point(80, '2026-10-17T08:00:00Z', 51.0, 17.0, 0),
    point(81, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10)
  ];
  const [trip] = buildTrips(rows, {includePoints:true});
  assert.equal(trip.startedAt, '2026-10-17T08:00:00.000Z');
  assert.equal(trip.points[0].id, '80');
});

test('buildTrips excludes a long non-warehouse stop when GPS speed is unavailable', () => {
  const rows = [
    point(90, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(91, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10),
    {...point(92, '2026-10-17T08:01:00Z', 51.0045, 17.0, 0), speed:null},
    {...point(93, '2026-10-17T08:20:00Z', 51.0045, 17.0, 0), speed:null},
    {...point(94, '2026-10-17T08:40:00Z', 51.0045, 17.0, 0), speed:null},
    point(95, '2026-10-17T08:41:00Z', 51.009, 17.0, 10)
  ];
  const [trip] = buildTrips(rows, {includePoints:true});
  assert.ok(trip);
  assert.equal(trip.stops.length, 0);
  assert.equal(trip.distanceKm, Number(((distanceMeters(rows[0], rows[1]) + distanceMeters(rows[4], rows[5])) / 1000).toFixed(2)));
});

test('buildTrips retains a long non-warehouse stop within the same assigned shift', () => {
  const shift = {driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows = [
    {...point(100,'2026-10-17T08:00:00Z',51,17,10),...shift},
    {...point(101,'2026-10-17T08:00:10Z',51.0045,17,10),...shift},
    {...point(102,'2026-10-17T08:01:00Z',51.0045,17,0),...shift},
    {...point(103,'2026-10-17T08:20:00Z',51.0045,17,0),...shift},
    {...point(104,'2026-10-17T08:40:00Z',51.0045,17,0),...shift},
    {...point(105,'2026-10-17T08:41:00Z',51.009,17,10),...shift}
  ];
  const [trip] = buildTrips(rows);
  assert.equal(trip.stops.length, 1);
  assert.equal(trip.stops[0].durationSeconds,39*60);
  assert.equal(trip.stops[0].estimated,true);
  assert.ok(trip.stopSeconds > 34 * 60);
});

test('warehouse stop of at least ten minutes splits two legs of the same shift', () => {
  const shift={driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows=[
    {...point(199,'2026-10-17T07:59:30Z',50.9935,16.9644,10),...shift},
    {...point(200,'2026-10-17T08:00:00Z',50.9961,16.9644,10),...shift},
    {...point(201,'2026-10-17T08:00:30Z',50.9990,16.9644,10),...shift},
    {...point(202,'2026-10-17T08:01:00Z',50.9990,16.9644,0),...shift},
    {...point(203,'2026-10-17T08:06:00Z',50.9992,16.9644,0),...shift},
    {...point(204,'2026-10-17T08:12:00Z',50.9989,16.9644,0),...shift},
    {...point(205,'2026-10-17T08:13:00Z',51.0020,16.9644,10),...shift},
    {...point(206,'2026-10-17T08:13:30Z',51.0050,16.9644,10),...shift},
    {...point(207,'2026-10-17T08:14:00Z',51.0080,16.9644,10),...shift}
  ];
  const trips=buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,2);
  assert.equal(trips[0].points[0].id,'204');
  assert.equal(trips[1].points.at(-1).id,'202');
});


test('warehouse dwell is a separate ten-minute history event, not trip duration', () => {
  const rows=[
    point(300,'2026-10-17T07:59:30Z',50.9961,16.9680,10),
    point(301,'2026-10-17T08:00:00Z',50.9990,16.9680,10),
    point(302,'2026-10-17T08:01:00Z',50.9990,16.9680,0),
    point(303,'2026-10-17T08:06:00Z',50.9991,16.9680,0),
    point(304,'2026-10-17T08:12:00Z',50.9990,16.9680,0),
    point(305,'2026-10-17T08:13:00Z',51.0020,16.9680,10)
  ];
  const stops=buildWarehouseStops(rows);
  assert.equal(stops.length,1);
  assert.equal(stops[0].warehouseName,'PNT B');
  assert.ok(stops[0].durationSeconds>=10*60);
});
test('a route outside a warehouse is not marked completed after a long GPS gap',()=>{
  const rows=[
    point(310,'2026-10-17T08:00:00Z',50.9961,16.9644,10),
    point(311,'2026-10-17T08:00:30Z',51.0040,16.9644,10),
    point(312,'2026-10-17T09:30:00Z',51.10,17.10,0),
    point(313,'2026-10-17T09:45:00Z',51.10,17.10,0)
  ];
  const trips=buildTrips(rows,{requireWarehouseEndpoints:true,includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].completed,false);
});

test('long stop away from warehouses does not split a trip', () => {
  const shift={driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows=[
    {...point(210,'2026-10-17T08:00:00Z',51.0,17.0,10),...shift},
    {...point(211,'2026-10-17T08:00:30Z',51.005,17.0,10),...shift},
    {...point(212,'2026-10-17T08:01:00Z',51.005,17.0,0),...shift},
    {...point(213,'2026-10-17T08:04:00Z',51.005,17.0,0),...shift},
    {...point(214,'2026-10-17T08:07:00Z',51.005,17.0,0),...shift},
    {...point(215,'2026-10-17T08:08:00Z',51.01,17.0,10),...shift},
    {...point(216,'2026-10-17T08:08:30Z',51.015,17.0,10),...shift}
  ];
  const trips=buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].pointCount,7);
});


test('exactly ten minutes at a warehouse completes the arriving trip',()=>{
  const shift={driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows=[
    {...point(400,'2026-10-17T07:59:30Z',50.9935,16.9644,10),...shift},
    {...point(401,'2026-10-17T08:00:00Z',50.9961,16.9644,10),...shift},
    {...point(402,'2026-10-17T08:01:00Z',50.9990,16.9644,0),...shift},
    {...point(403,'2026-10-17T08:11:00Z',50.9990,16.9644,0),...shift},
    {...point(404,'2026-10-17T08:12:00Z',51.0020,16.9644,10),...shift},
    {...point(405,'2026-10-17T08:12:30Z',51.0050,16.9644,10),...shift}
  ];
  const trips=buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,2);
  assert.equal(trips.find(t=>t.completed)?.endedAt,'2026-10-17T08:01:00.000Z');
  assert.equal(trips.find(t=>!t.completed)?.startedAt,'2026-10-17T08:11:00.000Z');
});

test('warehouse dwell of exactly ten minutes is included as a separate event',()=>{
  const rows=[
    point(410,'2026-10-17T08:00:00Z',50.9990,16.9680,0),
    point(411,'2026-10-17T08:10:00Z',50.9990,16.9680,0)
  ];
  const stops=buildWarehouseStops(rows);
  assert.equal(stops.length,1);
  assert.equal(stops[0].durationSeconds,600);
});


test('central API returns warehouse stop events and uses the same warehouse-aware trip rules for list and detail',async()=>{
  const fs=await import('node:fs/promises');
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/const \{buildTrips,buildWarehouseStops\}=await import\('\.\/tripHistory\.js'\)/);
  assert.match(server,/const warehouseGeo=await getWarehouseGeo\(\)/);
  assert.match(server,/warehouseStops=buildWarehouseStops\(r\.rows,\{warehouseGeo\}\)/);
  assert.match(server,/requireWarehouseEndpoints:true/);
  assert.match(server,/res\.json\(\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,trips:trips\.filter\(trip=>!projection\.hidden\.has\(trip\.id\)\),warehouseStops,suppressionReviewRequired:projection\.reviewRequired,suppressionRevision:projection\.revision,/);
});


test('speed of exactly five kmh is stationary for warehouse dwell detection',()=>{
  const rows=[
    point(420,'2026-10-17T08:00:00Z',50.9990,16.9680,5/3.6),
    point(421,'2026-10-17T08:10:00Z',50.9990,16.9680,5/3.6)
  ];
  const stops=buildWarehouseStops(rows);
  assert.equal(stops.length,1);
  assert.equal(stops[0].durationSeconds,600);
});


test('a same-origin warehouse dwell is excluded from route time but does not complete the route',()=>{
  const rows=[
    point(500,'2026-10-17T08:00:00Z',50.9989,16.9647,10),
    point(501,'2026-10-17T08:02:00Z',50.9947,16.9484,10),
    point(502,'2026-10-17T08:04:00Z',50.9989,16.9647,10),
    point(503,'2026-10-17T08:05:00Z',50.9989,16.9647,0),
    point(504,'2026-10-17T08:10:00Z',50.9989,16.9647,0),
    point(505,'2026-10-17T08:15:00Z',50.9989,16.9647,0)
  ];
  const trips=buildTrips(rows,{requireWarehouseEndpoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].startWarehouse,'PNT A');
  assert.equal(trips[0].endWarehouse,'PNT A');
  assert.equal(trips[0].completed,false);
  assert.equal(trips[0].durationSeconds,300);
  assert.equal(trips[0].drivingSeconds,300);
  assert.deepEqual(trips[0].stops,[]);
  const dwell=buildWarehouseStops(rows);
  assert.equal(dwell.length,1);
  assert.equal(dwell[0].durationSeconds,600);
  assert.equal(dwell[0].type,'warehouse_stop');
});

test('the initial origin warehouse dwell is excluded and the route completes at a different warehouse',()=>{
  const rows=[
    point(510,'2026-10-17T08:00:00Z',50.9989,16.9647,10),
    point(511,'2026-10-17T08:01:00Z',50.9989,16.9647,0),
    point(512,'2026-10-17T08:11:00Z',50.9989,16.9647,0),
    point(513,'2026-10-17T08:12:00Z',50.9989,16.9647,10),
    point(514,'2026-10-17T08:14:00Z',50.9947,16.9484,10),
    point(515,'2026-10-17T08:15:00Z',50.9947,16.9484,0),
    point(516,'2026-10-17T08:25:00Z',50.9947,16.9484,0)
  ];
  const trips=buildTrips(rows,{requireWarehouseEndpoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].startWarehouse,'PNT A');
  assert.equal(trips[0].endWarehouse,'GLP B');
  assert.equal(trips[0].completed,true);
  assert.equal(trips[0].startedAt,'2026-10-17T08:11:00.000Z');
  assert.equal(trips[0].endedAt,'2026-10-17T08:15:00.000Z');
  assert.equal(trips[0].durationSeconds,240);
});


test('a same-origin warehouse dwell does not complete the route, but the next different warehouse does',()=>{
  const rows=[
    point(520,'2026-10-17T08:00:00Z',50.9989,16.9647,10),
    point(521,'2026-10-17T08:02:00Z',50.9960,16.9630,10),
    point(522,'2026-10-17T08:04:00Z',50.9989,16.9647,10),
    point(523,'2026-10-17T08:05:00Z',50.9989,16.9647,0),
    point(524,'2026-10-17T08:15:00Z',50.9989,16.9647,0),
    point(525,'2026-10-17T08:16:00Z',50.9942,16.9478,10),
    point(526,'2026-10-17T08:18:00Z',50.9942,16.9478,10),
    point(527,'2026-10-17T08:19:00Z',50.9942,16.9478,0),
    point(528,'2026-10-17T08:29:00Z',50.9942,16.9478,0)
  ];
  const trips=buildTrips(rows,{requireWarehouseEndpoints:true,includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].startWarehouse,'PNT A');
  assert.equal(trips[0].endWarehouse,'GLP B');
  assert.equal(trips[0].completed,true);
  assert.equal(trips[0].startedAt,'2026-10-17T08:00:00.000Z');
  assert.equal(trips[0].endedAt,'2026-10-17T08:19:00.000Z');
  assert.equal(trips[0].durationSeconds,540);
});

function history(samples,includePoints=true){
  const at=s=>Date.UTC(2025,0,1)+s*1000;
  const rows=[point(1,at(0),51,17),point(2,at(60),51.006,17),
    ...samples.map(([s,props],i)=>({...point(i+3,at(70+s),51.006,17,0),...props})),
    point(999,at(130+samples.at(-1)[0]),51.012,17)];
  return buildTrips(rows.reverse(),{vehicleId:'A',includePoints})[0];
}

test('intermediate stops require at least ten minutes and recurring fixes',()=>{
  for(const s of [599,599.999,600,600.001,601]){
    const samples=[[0],[100],[200],[300],[400],[500],[s]];
    const trip=history(samples);
    assert.equal(trip.stops.length,s>=600?1:0);
    assert.deepEqual(trip.stops,history(samples,false).stops);
    if(s>=600)assert.equal(trip.stops[0].durationSeconds,Math.floor(s));
  }
  for(const samples of [[[0],[1200]],[[0],[60],[2100]],[[0],[360,{speed:5/3.6}],[720]],
    [[0],[350,{latitude:51.04}],[700]],[[0],[300,{speed:null}],[700]]]){
    assert.deepEqual(history(samples).stops,[]);
  }
});

test('sparse fixes support a stop without changing track or distance',()=>{
  const poor={accuracy:100,longitude:17.0003};
  const trip=history([[0,{accuracy:2}],[10],[720,poor],[1500,poor],[2040,poor]]);
  const [stop]=trip.stops;
  assert.equal(stop.estimated,true);
  assert.equal(stop.accuracy,2);
  assert.equal(stop.longitude,17);
  assert.ok(trip.points.every(p=>p.accuracy<=50));
  const rough=history(Array.from({length:9},(_,i)=>[i*255,poor]));
  assert.equal(rough.stops[0].accuracy,100);
  assert.equal(rough.stops[0].estimated,true);
  assert.equal(rough.distanceMetersExact,history([[2040,poor]]).distanceMetersExact);
});

test('raw fixes never mix vehicles, drivers or shifts',()=>{
  for(const props of [{vehicle_id:'B'},{driver_key:'Q'},{shift_number:2},{shift_date:'2025-01-02'}]){
    for(const duration of [600,720])assert.deepEqual(history([[0],[300],[duration,{accuracy:100,...props}]]).stops,[]);
  }
});

test('separate stops retain chronological order',()=>{
  const trip=history([[0],[320],[640],[700,{speed:6}],[780],[1100],[1420]]);
  assert.deepEqual(trip.stops.map(s=>s.durationSeconds),[640,640]);
  assert.notEqual(trip.stops[0].id,trip.stops[1].id);
});

test('entire foreign coarse clusters are excluded and break valid stops',()=>{
  const base={vehicle_id:'A',driver_key:'P',shift_date:'2025-01-01',shift_number:1};
  const row=(id,s,props)=>({...point(id,Date.UTC(2025,0,1)+s*1000,51.006,17,0),...base,accuracy:100,...props});
  const route=rows=>buildTrips([row(1,-60,{latitude:51,accuracy:5,speed:10}),
    row(0,5,{accuracy:5,speed:10}),...rows,row(99,900,{latitude:51.012,accuracy:5,speed:10})],{vehicleId:'A',includePoints:true})[0];
  const clean=route([]);
  assert.ok(clean);
  for(const foreign of [{driver_key:'Q'},{shift_date:'2025-01-02'},{shift_number:2},{vehicle_id:'B'}]){
    const trip=route([10,370,730].map((s,i)=>row(2+i,s,foreign)));
    const legacy=({timingEvidence,...fields})=>fields;
    // The original route/stops remain identical. Additional evidence must not
    // bridge discarded/foreign observations or treat their time as confirmed.
    assert.deepEqual(legacy(trip),legacy(clean));
    assert.equal(trip.timingEvidence.verifiedStationaryMs,0);
    assert.equal(trip.timingEvidence.longSampleGapMs,0);
    assert.equal(trip.timingEvidence.unclassifiedMs,895000);
    const mixed=route([row(2,10),row(3,110),row(4,370,foreign),row(5,650),row(6,730)]);
    assert.deepEqual(legacy(mixed),legacy(clean));
    assert.equal(mixed.timingEvidence.verifiedStationaryMs,0);
  }
  assert.equal(route([10,370,730].map((s,i)=>row(2+i,s,{driver_key:'p',shift_number:'1'}))).stops.length,1);
});

test('stationary speed noise below 5 km/h is tolerated but slow drift is excluded',()=>{
  const samples=(kmh,step=0)=>[0,360,720].map((s,i)=>[s,{speed:kmh/3.6,latitude:51.006+step*i}]);
  assert.equal(history(samples(2)).stops.length,1);
  assert.equal(history(samples(4.99)).stops.length,1);
  assert.equal(history(samples(5)).stops.length,0);
  assert.equal(history(samples(2,0.00015)).stops.length,0);
});


test('lack of measured stationary evidence at 600 seconds never fabricates a stop',()=>{
  for(const lost of [{speed:null},{accuracy:null},{accuracy:101}]){
    const trip=history([[0],[300,lost],[600]]);
    assert.ok(trip);
    assert.deepEqual(trip.stops,[]);
  }
});

test('same-shift telemetry gap counts as non-driving duration but not confirmed stationary stop',()=>{
  const at=s=>Date.UTC(2025,0,1)+s*1000;
  const identity={vehicle_id:'A',driver_key:'P',shift_date:'2025-01-01',shift_number:1};
  const rows=[
    point(901,at(0),51,17,10),
    point(902,at(60),51.006,17,10),
    point(903,at(70),51.006,17,0),
    point(904,at(6970),51.006,17,0),
    point(905,at(7030),51.012,17,10)
  ].map(row=>({...row,...identity}));
  const trips=buildTrips(rows,{vehicleId:'A',includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].stopSeconds,6900);
  assert.deepEqual(trips[0].stops,[]);
});


const outsideOptions={requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,includePoints:true,vehicleId:'A'};
function outsideRows(dwell=[],{driverKey='P',shiftNumber=1,withShift=true}={}){
  const at=s=>Date.UTC(2026,0,1)+s*1000;
  const identity=withShift?{vehicle_id:'A',driver_key:driverKey,shift_date:'2026-01-01',shift_number:shiftNumber}:{vehicle_id:'A'};
  return [{...point(1,at(0),51.1,17.1,10),...identity},
    {...point(2,at(60),51.106,17.1,10),...identity},
    ...dwell.map(([s,props],i)=>({...point(i+3,at(70+s),51.106,17.1,0),...identity,...props}))];
}
test('outside-warehouse policy exposes previously hidden movement without changing legacy opt-in',()=>{
  const rows=outsideRows();
  assert.equal(buildTrips(rows,{...outsideOptions,allowOutsideWarehouseTrips:false}).length,0);
  const [trip]=buildTrips(rows,outsideOptions);
  assert.equal(trip.id,'trip-1');
  assert.equal(trip.startWarehouse,null);
  assert.equal(trip.endWarehouse,null);
  assert.ok(trip.distanceMetersExact>=500);
  assert.equal(trip.completed,false);
});
test('outside route closes at first fix of at least 600 seconds of observed dwell; later motion starts a new route',()=>{
  for(const duration of [599,599.999,600,600.001,601]){
    const rows=outsideRows([0,100,200,300,400,500,duration].map(s=>[s]));
    const [trip]=buildTrips(rows,{...outsideOptions,activityAsOf:Date.parse(rows.at(-1).observed_at)});
    assert.equal(trip.completed,duration>=600);
    assert.equal(trip.activityStatus,duration>=600?'completed':'recent_open');
    assert.equal(trip.id,'trip-1');
    assert.equal(trip.endedAt,duration>=600?rows[2].observed_at:rows.at(-1).observed_at);
  }
  const rows=outsideRows([0,100,200,300,400,500,600].map(s=>[s]));
  const [closed]=buildTrips(rows,outsideOptions);
  const continued=[...rows,
    {...rows.at(-1),id:10,observed_at:new Date(Date.parse(rows.at(-1).observed_at)+60000).toISOString()},
    {...rows.at(-1),id:11,observed_at:new Date(Date.parse(rows.at(-1).observed_at)+120000).toISOString(),latitude:51.112,speed:10}];
  const trips=buildTrips(continued.reverse(),outsideOptions);
  assert.equal(trips.length,2);
  assert.deepEqual(trips[1],closed);
  assert.equal(trips[0].id,'trip-10');
  assert.equal(trips[0].completed,false);
});
test('outside completion rejects gaps, duplicate timestamps, unknown velocity, coarse or untrusted fixes, crawling drift',()=>{
  const full=[0,100,200,300,400,500,600].map(s=>[s]);
  const cases=[
    [[0],[600]],[[0],[100],[600]],[[0],[0],[600]],
    full.map(([s])=>[s,s===300?{speed:null}:{}]),
    full.map(([s])=>[s,s===300?{accuracy:100}:{}]),
    full.map(([s])=>[s,s===300?{accuracy:null}:{}]),
    full.map(([s])=>[s,s===300?{vehicle_id:'B'}:{}]),
    full.map(([s])=>[s,{speed:2/3.6,latitude:51.106+s/600*0.0003}]),
    full.map(([s])=>[s,s===300?{latitude:51.107}:{}])
  ];
  for(const dwell of cases){
    const trips=buildTrips(outsideRows(dwell),outsideOptions);
    assert.ok(trips.some(trip=>trip.distanceMetersExact>=500));
    assert.ok(trips.every(trip=>!trip.completed));
  }
});
test('outside route never joins a driver or shift after a partially observed stop',()=>{
  for(const identity of [{driver_key:'M'},{shift_number:2}]){
    const rows=outsideRows([0,100,200,300,400,500,600].map(s=>[s,s>=400?identity:{}]));
    const trips=buildTrips(rows,outsideOptions);
    assert.equal(trips.length,1);
    assert.equal(trips[0].completed,false);
    assert.equal(trips[0].driverKey,'P');
    assert.equal(trips[0].shiftNumber,1);
  }
});
test('outside policy leaves warehouse-origin, same-shift and unassigned-gap warehouse rules exactly unchanged',()=>{
  const rows=[
    point(100,'2026-01-01T08:00:00Z',50.9989,16.9647,10),
    point(101,'2026-01-01T08:01:00Z',51.0049,16.9647,10),
    point(102,'2026-01-01T09:00:00Z',51.0049,16.9647,10),
    point(103,'2026-01-01T09:01:00Z',51.0109,16.9647,10),
    ...[0,100,200,300,400,500,600].map((s,i)=>point(104+i,Date.UTC(2026,0,1,9,2)+1000*s,51.0109,16.9647,0))
  ];
  const legacy=buildTrips(rows,{...outsideOptions,allowOutsideWarehouseTrips:false});
  assert.equal(legacy.length,1);
  assert.ok(legacy[0].startWarehouse);
  assert.equal(legacy[0].completed,false);
  assert.deepEqual(buildTrips(rows,outsideOptions),legacy);
  const shifted=rows.map(row=>({...row,driver_key:'P',shift_date:'2026-01-01',shift_number:1}));
  assert.deepEqual(buildTrips(shifted,outsideOptions),buildTrips(shifted,{...outsideOptions,allowOutsideWarehouseTrips:false}));
});
test('outside policy retains 500m minimum and excludes disconnected unassigned gaps from completion',()=>{
  const tooShort=outsideRows([0,100,200,300,400,500,600].map(s=>[s])).map(row=>({...row,latitude:row.id===1?51.1:51.101}));
  assert.deepEqual(buildTrips(tooShort,outsideOptions),[]);
  const rows=outsideRows([], {withShift:false});
  rows.push(...outsideRows([0,100,200,300,400,500,600].map(s=>[s]),{withShift:false}).slice(2).map(row=>({...row,observed_at:new Date(Date.parse(row.observed_at)+3600000).toISOString()})));
  const [trip]=buildTrips(rows,outsideOptions);
  assert.equal(trip.id,'trip-1');
  assert.equal(trip.completed,false);
});
test('outside leg arriving at a warehouse is only completed after confirmed dwell',()=>{
  const rows=[point(1,'2026-01-01T08:00:00Z',50.993,16.9647,10),
    point(2,'2026-01-01T08:01:00Z',50.9989,16.9647,10),
    ...[0,100,200,300,400,500,600].map((s,i)=>point(3+i,Date.UTC(2026,0,1,8,2)+s*1000,50.9989,16.9647,0))];
  const [moving]=buildTrips(rows.slice(0,2),outsideOptions);
  assert.equal(moving.startWarehouse,null);
  assert.ok(moving.endWarehouse);
  assert.equal(moving.completed,false);
  const [completed]=buildTrips(rows,outsideOptions);
  assert.equal(completed.completed,true);
  assert.equal(completed.endedAt,rows[2].observed_at);
});

test('detail selects only the requested group after identical segmentation and preserves every list summary field',()=>{
  const rows=outsideRows();
  const another=outsideRows([], {driverKey:'M'}).map(row=>({...row,id:row.id+100,
    observed_at:new Date(Date.parse(row.observed_at)+120000).toISOString()}));
  const all=[...another,...rows];
  const listed=buildTrips(all,{...outsideOptions,includePoints:false});
  assert.equal(listed.length,2);
  for(const trip of listed){
    const detail=buildTrips(all,{...outsideOptions,detailTripId:trip.id});
    assert.equal(detail.length,1);
    const {points,...summary}=detail[0];
    assert.deepEqual(summary,trip);
    assert.equal(points.length,trip.pointCount);
  }
  assert.deepEqual(buildTrips(all,{...outsideOptions,detailTripId:'trip-99999'}),[]);
  let nonselectedPointReads=0;
  Object.defineProperty(another[0],'received_at',{get(){nonselectedPointReads++;return null;}});
  const only=buildTrips(all,{...outsideOptions,detailTripId:listed.find(t=>t.driverKey==='P').id});
  assert.equal(only.length,1);
  assert.equal(nonselectedPointReads,0);
});

function longTripRows(count){
  const at=s=>new Date(Date.UTC(2026,0,1)+s*1000).toISOString();
  // Synthetic stationary tail with unknown speed: no fabricated completion and
  // a worst-case large stationary group to exercise the append loop.
  return Array.from({length:count},(_,i)=>({
    id:i+1,observed_at:at(i===0?0:59+i),latitude:i===0?51.1:51.106,longitude:17.1,
    accuracy:5,speed:i<2?10:null,driver_key:'P',shift_date:'2026-01-01',shift_number:1
  }));
}
test('detail point limit preserves metadata and never truncates coordinates silently',()=>{
  const rows=outsideRows([0,100,200,300,400,500,600].map(s=>[s]));
  const [listed]=buildTrips(rows,{...outsideOptions,includePoints:false});
  const [small]=buildTrips(rows,{...outsideOptions,detailTripId:'trip-1',maxDetailPoints:listed.pointCount});
  const {points,...smallSummary}=small;
  assert.equal(points.length,listed.pointCount);
  assert.deepEqual(smallSummary,listed);
  const [limited]=buildTrips(rows,{...outsideOptions,detailTripId:'trip-1',maxDetailPoints:listed.pointCount-1});
  assert.equal(limited.points,undefined);
  const {pointsOmitted,...limitedSummary}=limited;
  assert.equal(pointsOmitted,true);
  assert.deepEqual(limitedSummary,listed);
});

test('detail default includes 40000 points exactly but explicitly omits 40001 without losing full metrics',()=>{
  const rows=longTripRows(40001);
  const [exact]=buildTrips(rows.slice(0,40000),{...outsideOptions,detailTripId:'trip-1'});
  assert.equal(exact.points.length,40000);
  assert.equal(exact.pointCount,40000);
  assert.equal(exact.pointsOmitted,undefined);
  const [listed]=buildTrips(rows,{...outsideOptions,includePoints:false});
  const [limited]=buildTrips(rows,{...outsideOptions,detailTripId:'trip-1',maxDetailPoints:120000});
  assert.equal(limited.pointCount,40001);
  assert.equal('points' in limited,false);
  const {pointsOmitted,...summary}=limited;
  assert.equal(pointsOmitted,true);
  assert.deepEqual(summary,listed);
});

test('120000-row window can summarize and select complete oversized detail without argument-spread or point-array overflow',()=>{
  const rows=longTripRows(120000);
  const [listed]=buildTrips(rows,{...outsideOptions,includePoints:false});
  assert.equal(listed.pointCount,120000);
  assert.ok(listed.distanceMetersExact>=500);
  assert.equal(listed.completed,false);
  assert.equal(listed.endedAt,rows.at(-1).observed_at);
  assert.equal(listed.points,undefined);
  const [limited]=buildTrips(rows,{...outsideOptions,detailTripId:'trip-1'});
  const {pointsOmitted,...summary}=limited;
  assert.equal('points' in limited,false);
  assert.equal(pointsOmitted,true);
  assert.deepEqual(summary,listed);
});

test('activity freshness is distinct from route completion and list/detail agree',()=>{
 const t=Date.parse('2030-01-01T10:00:00Z');
 const rows=[point(1,t,10,20),point(2,t+60000,10,20.006)];
 const options={vehicleId:'A',allowOutsideWarehouseTrips:true,requireWarehouseEndpoints:true};
 for(const [age,status] of [[-1,'historical_unconfirmed'],[179000,'recent_open'],[180000,'recent_open'],[180001,'historical_unconfirmed'],[181000,'historical_unconfirmed']]){
  const activityAsOf=t+60000+age;
  const [trip]=buildTrips(rows,{...options,activityAsOf});
  assert.equal(trip.completed,false);assert.equal(trip.activityStatus,status);
  const [detail]=buildTrips(rows,{...options,activityAsOf,detailTripId:trip.id,includePoints:true});
  assert.equal(detail.activityStatus,status);assert.equal(detail.id,trip.id);assert.equal(detail.distanceMetersExact,trip.distanceMetersExact);
  if(status==='recent_open'){assert.equal(trip.activityAsOf,activityAsOf);assert.equal(trip.activityExpiresAt,t+240000);}
 }
});

test('only actual final trustworthy open tail can be recent; hidden successor and old group never promote',()=>{
 const t=Date.parse('2030-01-01T10:00:00Z');
 const a=[point(1,t,10,20),point(2,t+60000,10,20.006)].map(row=>({...row,driver_key:'P',vehicle_id:'A',shift_date:'2030-01-01',shift_number:1}));
 const b=[point(3,t+120000,10,20.006),point(4,t+180000,10,20.012)].map(row=>({...row,driver_key:'M',vehicle_id:'A',shift_date:'2030-01-01',shift_number:2}));
 const opts={vehicleId:'A',allowOutsideWarehouseTrips:true,requireWarehouseEndpoints:true,activityAsOf:t+181000};
 assert.deepEqual(buildTrips([...a,...b],opts).map(x=>[x.id,x.activityStatus]),[['trip-3','recent_open'],['trip-1','historical_unconfirmed']]);
 assert.equal(buildTrips([...a,b[0]],opts)[0].activityStatus,'historical_unconfirmed');
 assert.equal(buildTrips(a,{...opts,recentWindow:false})[0].activityStatus,'historical_unconfirmed');
 assert.equal(buildTrips(a,{...opts,activityAsOf:NaN})[0].activityStatus,'historical_unconfirmed');
 for(const patch of [{accuracy:null},{accuracy:51},{accuracy:0},{vehicle_id:'B'}]){
  const later={...a[1],id:5,observed_at:new Date(t+120000).toISOString(),longitude:20.007,...patch};
  const [trip]=buildTrips([...a,later],opts);
  assert.ok(trip);assert.equal(trip.activityStatus,'historical_unconfirmed');
 }
});

test('activity completion requires independently verified destination dwell, preserving legacy completion',()=>{
 const t=Date.parse('2030-01-01T10:00:00Z');
 const identity={vehicle_id:'A',driver_key:'P',shift_date:'2030-01-01',shift_number:1};
 const geo={SP3:{latitude:10,longitude:20,radius:100},DC1:{latitude:10,longitude:20.01,radius:100}};
 const make=(samples,patches={})=>[
  {...point(1,t,10,20),...identity},
  {...point(2,t+60000,10,20.006),...identity},
  ...samples.map((s,i)=>({...point(i+3,t+120000+s*1000,10,20.01,0),...identity,...patches[i]}))
 ];
 const options={vehicleId:'A',warehouseGeo:geo,requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true,activityAsOf:t+100000000};
 for(const [samples,patches,status] of [
  [[0],{},'historical_unconfirmed'],[[0,26*3600],{},'historical_unconfirmed'],
  [[0,100,200,300,400,500,599],{},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{},'completed'],
  [[0,100,200,300,400,500,601],{},'completed'],
  [[0,100,200,300,400,500,600],{3:{accuracy:null}},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{3:{speed:null}},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{3:{latitude:NaN}},'historical_unconfirmed'],
  [[0,100,200,250,300,400,500,600],{3:{latitude:NaN}},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{3:{accuracy:true}},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{3:{id:3}},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{3:{vehicle_id:'B'}},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{3:{driver_key:'M'}},'historical_unconfirmed'],
  [[0,100,200,300,400,500,600],{3:{shift_number:2}},'historical_unconfirmed'],
  [[0,0,100,200,300,400,500,600],{},'historical_unconfirmed']
 ]){
  const rows=make(samples,patches);
  const trip=buildTrips(rows,options).find(x=>x.id==='trip-1');
  assert.ok(trip);assert.equal(trip.completed,true);assert.equal(trip.activityStatus,status,JSON.stringify({samples,patches}));
  const [detail]=buildTrips(rows,{...options,includePoints:true,detailTripId:trip.id});
  assert.equal(detail.activityStatus,status);assert.equal(detail.completed,true);
 }
 const rows=make([0,100,200,300,400,500,600]);
 const future=buildTrips(rows,{...options,activityAsOf:t+120000+599000})[0];
 assert.equal(future.completed,true);assert.equal(future.activityStatus,'historical_unconfirmed');
});

test('timing evidence partitions exact wall into strict measured movement, verified dwell, long intervals and uncertainty',()=>{
 const t=Date.parse('2030-01-01T10:00:00Z');
 const id={vehicle_id:'A',driver_key:'P',shift_date:'2030-01-01',shift_number:1};
 const row=(i,s,lon,speed,extra={})=>({...point(i,t+s*1000,10,lon,speed),...id,...extra});
 const rows=[row(1,0,20,10),row(2,60,20.006,10),row(3,120,20.012,10),
  ...[0,100,200,300,400,500,600].map((s,i)=>row(i+4,180+s,20.012,0)),
  row(11,900,20.012,0),row(12,906,20.013,null),row(13,1000,20.014,10)];
 // Legacy generic policy keeps the route in one group, including the final long gap.
 const options={vehicleId:'A',activityAsOf:t+10000000};
 const [trip]=buildTrips(rows,options),e=trip.timingEvidence;
 assert.equal(e.version,1);assert.equal(e.wallMs,1000000);
 assert.equal(e.recognizedDrivingMs,120000);assert.equal(e.verifiedStationaryMs,720000);
 assert.equal(e.longSampleGapMs,0);assert.equal(e.unclassifiedMs,160000);
 assert.ok(e.recognizedDrivingDistanceMeters>1000);
 assert.deepEqual(buildTrips(rows,{...options,includePoints:true,detailTripId:trip.id})[0].timingEvidence,e);
});

test('timing evidence never treats a long interval or malformed/uncertain adjacent sample as movement or stop',()=>{
 const t=Date.parse('2030-01-01T10:00:00Z'),identity={vehicle_id:'A',driver_key:'P',shift_date:'2030-01-01',shift_number:1};
 const row=(i,s,lon,speed,extra={})=>({...point(i,t+s*1000,10,lon,speed),...identity,...extra});
 const base=[row(1,0,20,10),row(2,60,20.006,10)];
 const rows=[...base,row(3,180,20.012,10),row(4,301,20.018,10),row(5,361,20.024,10,{accuracy:null}),row(6,421,20.03,10)];
 const [trip]=buildTrips(rows,{vehicleId:'A',activityAsOf:t+100000000});
 const e=trip.timingEvidence;
 assert.equal(e.wallMs,421000);assert.equal(e.recognizedDrivingMs,180000);
 assert.equal(e.longSampleGapMs,121000);assert.equal(e.verifiedStationaryMs,0);assert.equal(e.unclassifiedMs,120000);
 const huge=[...base,row(3,26*3600+60,20.006,0)];
 const [long]=buildTrips(huge,{vehicleId:'A',activityAsOf:t+100000000});
 assert.equal(long.timingEvidence.longSampleGapMs,26*3600000);
 assert.equal(long.timingEvidence.verifiedStationaryMs,0);
 assert.equal(buildTrips([...base,{...row(3,120,20.007,10),observed_at:'unknown'}],{vehicleId:'A',activityAsOf:t+100000000})[0].timingEvidence,null);
});

test('strict timing evidence has exact inclusive gap/dwell boundaries and rejects uncertain movement',async()=>{
 const {prepareTripTimingEvidence}=await import('./tripTimingEvidence.js');
 const t=Date.parse('2030-01-01T10:00:00Z'),identity={vehicle_id:'A',driver_key:'P',shift_date:'2030-01-01',shift_number:1};
 const row=(i,s,lon,speed,extra={})=>({...point(i,t+s*1000,10,lon,speed),...identity,...extra});
 const classify=rows=>prepareTripTimingEvidence(rows,new Map(rows.map((r,i)=>[r,i])),true,'A',t+100000000,distanceMeters)(rows[0],rows.at(-1));
 for(const seconds of [119,120,121]){
  const e=classify([row(1,0,20,10),row(2,seconds,20.006,10)]);
  assert.equal(e.recognizedDrivingMs,seconds<=120?seconds*1000:0);
  assert.equal(e.longSampleGapMs,seconds>120?seconds*1000:0);
 }
 for(const seconds of [599,600,601]){
  const e=classify([0,100,200,300,400,500,seconds].map((s,i)=>row(i+1,s,20,0)));
  assert.equal(e.verifiedStationaryMs,seconds>=600?seconds*1000:0);
 }
 for(const patch of [{accuracy:null},{accuracy:51},{speed:null},{speed:0},{speed:5/3.6},{vehicle_id:'B'},{driver_key:'M'},{shift_number:2},{longitude:20.000001},{longitude:20.04},{id:1},{accuracy:true}]){
  const e=classify([row(1,0,20,10),row(2,60,20.006,10,patch)]);
  assert.equal(e.recognizedDrivingMs,0,JSON.stringify(patch));assert.equal(e.unclassifiedMs,60000);
 }
 const drift=[0,100,200,300,400,500,600].map((s,i)=>row(i+1,s,20+i*.00005,2/3.6));
 assert.equal(classify(drift).verifiedStationaryMs,0);
 const long=classify([row(1,0,20,0),row(2,49*3600+39*60,20,0)]);
 // use a later asOf to allow the entire 49h39 interval.
 assert.equal(long,null);
 const farRows=[row(1,0,20,0),row(2,49*3600+39*60,20,0)];
 const far=prepareTripTimingEvidence(farRows,new Map(farRows.map((r,i)=>[r,i])),true,'A',t+200000000,distanceMeters)(farRows[0],farRows[1]);
 assert.equal(far.wallMs,178740000);assert.equal(far.longSampleGapMs,178740000);assert.equal(far.verifiedStationaryMs,0);
});
