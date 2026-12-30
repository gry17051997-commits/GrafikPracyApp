import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveGpsDriverAssignment} from './gpsDriverAssignment.js';
import {DEFAULT_WAREHOUSE_GEO} from '../GrafikPracy_Final/warehouseLocations.js';

const sp3=DEFAULT_WAREHOUSE_GEO.SP3;
const schedule={
  shifts:{
    'shift_2026-10-12_1':{person:'P',startTime:'06:00',endTime:'16:00'},
    'shift_2026-10-12_2':{person:'M',startTime:'16:00',endTime:'02:00'}
  },
  config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}}
};
const query=async sql=>{
  if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-10-12',payload:schedule}]};
  if(sql.includes("collection_name='settings'"))return {rows:[{payload:{personColors:{P:'#4f8cff',M:'#8f6cff'}}}]};
  return {rows:[]};
};
const previous=(overrides={})=>({
  driver_key:'P',
  driver_name:'Paweł Błoński',
  driver_color:'#4f8cff',
  shift_date:'2026-10-12',
  shift_number:1,
  shift_started_at:'2026-10-12T04:00:00.000Z',
  shift_ended_at:'2026-10-12T14:00:00.000Z',
  latitude:sp3.latitude,
  longitude:sp3.longitude,
  speed:null,
  observed_at:'2026-10-12T13:44:30.000Z',
  ...overrides
});
const current=(overrides={})=>({latitude:sp3.latitude,longitude:sp3.longitude,speed:null,...overrides});

test('driver stays with previous worker when the scheduled change occurs away from SP3',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:{latitude:51.01,longitude:16.80,speed:null},
    previousPoint:previous({latitude:51.01,longitude:16.80}),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'P');
  assert.equal(result.shiftDate,'2026-10-12');
  assert.equal(result.shiftNumber,1);
});

test('driver changes to the active scheduled worker after two consecutive stationary fixes at SP3',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:current({speed:12}),
    previousPoint:previous({speed:12,observed_at:'2026-10-12T14:29:30.000Z'}),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftNumber,2);
  assert.equal(result.driverColor,'#8f6cff');
});

test('the next worker is assigned at SP3 up to thirty minutes before shift start',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T13:45:00Z'),{
    point:current(),
    previousPoint:previous({observed_at:'2026-10-12T13:44:30.000Z'}),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftNumber,2);
  assert.equal(result.shiftStartedAt,'2026-10-12T14:00:00.000Z');
});

test('a single GPS fix entering SP3 is not enough to hand over the driver',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:current(),
    previousPoint:previous({latitude:51.01,longitude:16.80}),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'P');
});

test('two points inside SP3 do not hand over if the vehicle moved between them',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:current({latitude:sp3.latitude+0.0003}),
    previousPoint:previous(),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'P');
});

test('stale GPS points do not confirm a new SP3 stop',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:current(),
    previousPoint:previous({observed_at:'2026-10-12T13:50:00.000Z'}),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'P');
});

test('without a previous assignment the active scheduled worker can be attributed',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:{latitude:51.01,longitude:16.80},
    previousPoint:null,
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
});


test('central GPS ingestion supplies the preceding chronological fix and SP3 warehouse geometry',async()=>{
  const fs=await import('node:fs/promises');
  const server=await fs.readFile(new URL('./server.js',import.meta.url),'utf8');
  assert.match(server,/WHERE vehicle_id=\$1 AND observed_at < \$2 ORDER BY observed_at DESC,id DESC LIMIT 1/);
  assert.match(server,/driver_key IS NOT NULL ORDER BY observed_at DESC,id DESC LIMIT 1/);
  assert.match(server,/resolveGpsDriverAssignment\(q,observed,\{point:\{latitude:lat,longitude:lon,speed\},previousPoint,previousAssignedPoint,warehouseGeo\}\)/);
});


test('the previous driver remains assigned after midnight until the vehicle stops at SP3',async()=>{
  const overnightSchedule={
    shifts:{
      'shift_2026-10-12_1':{person:'P',startTime:'06:00',endTime:'16:00'},
      'shift_2026-10-12_2':{person:'M',startTime:'16:00',endTime:'02:00'},
      'shift_2026-10-13_1':{person:'L',startTime:'06:00',endTime:'16:00'}
    },
    config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}}
  };
  const overnightQuery=async sql=>{
    if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-10-12',payload:overnightSchedule}]};
    if(sql.includes("collection_name='settings'"))return {rows:[{payload:{}}]};
    return {rows:[]};
  };
  const previousM=previous({
    driver_key:'M',driver_name:'Mateusz Liber',shift_date:'2026-10-12',shift_number:2,
    observed_at:'2026-10-13T04:29:30.000Z',
    shift_started_at:'2026-10-12T14:00:00.000Z',
    shift_ended_at:'2026-10-13T00:00:00.000Z',
    latitude:51.01,longitude:16.80
  });
  const result=await resolveGpsDriverAssignment(overnightQuery,new Date('2026-10-13T04:30:00Z'),{
    point:{latitude:51.01,longitude:16.80},
    previousPoint:previousM,
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftDate,'2026-10-12');
  assert.equal(result.shiftNumber,2);
});

test('the next-day worker takes over after a confirmed SP3 stop',async()=>{
  const overnightSchedule={
    shifts:{
      'shift_2026-10-12_1':{person:'P',startTime:'06:00',endTime:'16:00'},
      'shift_2026-10-12_2':{person:'M',startTime:'16:00',endTime:'02:00'},
      'shift_2026-10-13_1':{person:'L',startTime:'06:00',endTime:'16:00'}
    },
    config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}}
  };
  const overnightQuery=async sql=>{
    if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-10-12',payload:overnightSchedule}]};
    if(sql.includes("collection_name='settings'"))return {rows:[{payload:{personColors:{L:'#35c98a'}}}]};
    return {rows:[]};
  };
  const previousM=previous({
    driver_key:'M',driver_name:'Mateusz Liber',shift_date:'2026-10-12',shift_number:2,
    observed_at:'2026-10-13T04:29:30.000Z',
    shift_started_at:'2026-10-12T14:00:00.000Z',
    shift_ended_at:'2026-10-13T00:00:00.000Z'
  });
  const result=await resolveGpsDriverAssignment(overnightQuery,new Date('2026-10-13T04:30:00Z'),{
    point:current(),previousPoint:previousM,warehouseGeo:{}
  });
  assert.equal(result.driverKey,'L');
  assert.equal(result.shiftDate,'2026-10-13');
  assert.equal(result.shiftNumber,1);
});

test('SP3 handover uses Europe/Warsaw local time correctly after the spring DST change',async()=>{
  const dstSchedule={
    shifts:{
      'shift_2026-03-29_1':{person:'P',startTime:'06:00',endTime:'16:00'},
      'shift_2026-03-29_2':{person:'M',startTime:'16:00',endTime:'02:00'}
    },
    config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}}
  };
  const dstQuery=async sql=>{
    if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-03-23',payload:dstSchedule}]};
    if(sql.includes("collection_name='settings'"))return {rows:[{payload:{}}]};
    return {rows:[]};
  };
  const previousP=previous({
    shift_date:'2026-03-29',
    observed_at:'2026-03-29T14:29:30.000Z',
    shift_started_at:'2026-03-29T04:00:00.000Z',
    shift_ended_at:'2026-03-29T14:00:00.000Z'
  });
  const result=await resolveGpsDriverAssignment(dstQuery,new Date('2026-03-29T14:30:00Z'),{
    point:current(),previousPoint:previousP,warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftStartedAt,'2026-03-29T14:00:00.000Z');
});


test('the last assigned driver is preserved when the immediate previous GPS sample is unassigned',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:{latitude:51.01,longitude:16.80},
    previousPoint:previous({driver_key:null,driver_name:null,driver_color:null,shift_date:null,shift_number:null,shift_started_at:null,shift_ended_at:null,latitude:51.01,longitude:16.80}),
    previousAssignedPoint:previous({latitude:51.01,longitude:16.80}),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'P');
  assert.equal(result.shiftNumber,1);
});

test('an unassigned immediate sample can still confirm SP3 handover using the last assigned driver',async()=>{
  const result=await resolveGpsDriverAssignment(query,new Date('2026-10-12T14:30:00Z'),{
    point:current(),
    previousPoint:previous({driver_key:null,driver_name:null,driver_color:null,shift_date:null,shift_number:null,shift_started_at:null,shift_ended_at:null,observed_at:'2026-10-12T14:29:30.000Z'}),
    previousAssignedPoint:previous({observed_at:'2026-10-12T14:29:30.000Z'}),
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftNumber,2);
});


test('unchanged previous assignment is returned without rebuilding schedule timestamps',async()=>{
  let settingsCalls=0;
  const trackedQuery=async sql=>{
    if(sql.includes("collection_name='settings'"))settingsCalls++;
    return query(sql);
  };
  const oldAssignment=previous({latitude:51.01,longitude:16.80});
  const result=await resolveGpsDriverAssignment(trackedQuery,new Date('2026-10-12T14:30:00Z'),{
    point:{latitude:51.01,longitude:16.80},
    previousPoint:oldAssignment,
    previousAssignedPoint:oldAssignment,
    warehouseGeo:{}
  });
  assert.equal(result.driverKey,'P');
  assert.equal(result.shiftStartedAt,oldAssignment.shift_started_at);
  assert.equal(settingsCalls,0);
});



test('overnight shift ending at the spring DST gap remains active until the first valid local instant',async()=>{
  const springSchedule={
    shifts:{'shift_2026-03-28_2':{person:'M',startTime:'16:00',endTime:'02:00'}},
    config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}}
  };
  const springQuery=async sql=>{
    if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-03-23',payload:springSchedule}]};
    if(sql.includes("collection_name='settings'"))return {rows:[{payload:{}}]};
    return {rows:[]};
  };
  const result=await resolveGpsDriverAssignment(springQuery,new Date('2026-03-29T00:30:00Z'),{
    point:{latitude:51.01,longitude:16.80},previousPoint:null,warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftEndedAt,'2026-03-29T01:00:00.000Z');
});

test('overnight shift ending at the autumn repeated hour uses the second 02:00 and remains active during the first 02:00',async()=>{
  const autumnSchedule={
    shifts:{'shift_2026-10-24_2':{person:'M',startTime:'16:00',endTime:'02:00'}},
    config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}}
  };
  const autumnQuery=async sql=>{
    if(sql.includes("collection_name='schedules'"))return {rows:[{doc_id:'2026-10-19',payload:autumnSchedule}]};
    if(sql.includes("collection_name='settings'"))return {rows:[{payload:{}}]};
    return {rows:[]};
  };
  const result=await resolveGpsDriverAssignment(autumnQuery,new Date('2026-10-25T00:30:00Z'),{
    point:{latitude:51.01,longitude:16.80},previousPoint:null,warehouseGeo:{}
  });
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftEndedAt,'2026-10-25T01:00:00.000Z');
  const afterEnd=await resolveGpsDriverAssignment(autumnQuery,new Date('2026-10-25T01:15:00Z'),{
    point:{latitude:51.01,longitude:16.80},previousPoint:null,warehouseGeo:{}
  });
  assert.equal(afterEnd.driverKey,null);
});


test('PostgreSQL DATE objects are normalized to ISO dates when preserving a previous GPS assignment',async()=>{
  const result=await resolveGpsDriverAssignment(query,'invalid-observed-time',{
    previousPoint:previous({shift_date:new Date('2026-12-15T00:00:00.000Z')})
  });
  assert.equal(result.shiftDate,'2026-12-15');
});

test('GP211: confirmed SP3 handover remains stable across repeated fixes and departure',async()=>{
  let prior=previous({observed_at:'2026-10-12T13:27:00Z'});
  const keys=[];
  for(const time of ['13:30','13:31','13:32','13:33','14:01']){
    const observedAt='2026-10-12T'+time+':00Z';
    const point=time<'13:33'?current():current({latitude:0,longitude:0});
    const result=await resolveGpsDriverAssignment(query,observedAt,{point,previousPoint:prior});
    keys.push(result.driverKey);
    prior={...point,...result,observedAt};
  }
  assert.deepEqual(keys,['M','M','M','M','M']);
});

test('GP211: upcoming shift wins at confirmed SP3 even without an assigned predecessor',async()=>{
  const prior=previous({driver_key:null,observed_at:'2026-10-12T13:29:00Z'});
  for(const [time,key] of [['13:29:59','P'],['13:30:00','M'],['13:32:01','P']]){
    const result=await resolveGpsDriverAssignment(query,'2026-10-12T'+time+'Z',{point:current(),previousPoint:prior});
    assert.equal(result.driverKey,key,time);
  }
});

test('GP211: late Sunday night sample uses previous week, no shift yields no inferred driver',async()=>{
  const db=async(sql,params)=> {
    if(!sql.includes("collection_name='schedules'"))return {rows:[]};
    assert.ok(params[0].includes('2026-10-05'));
    return {rows:[{doc_id:'2026-10-05',payload:{shifts:{
      'shift_2026-10-11_2':{person:'X',startTime:'22:00',endTime:'02:00'}
    }}}]};
  };
  for(const [at,key] of [['2026-10-12T00:00:00Z',null],['2026-10-11T23:59:59Z','X']]){
    assert.equal((await resolveGpsDriverAssignment(db,at)).driverKey,key);
  }
});

test('GP211: overlapping shifts require a confirmed stop, with inclusive time and drift limits',async()=>{
  const shifts={...schedule.shifts,'shift_2026-10-12_2':{person:'X',startTime:'15:45',endTime:'01:00'}};
  const db=async sql=>sql.includes("collection_name='schedules'")
    ? {rows:[{doc_id:'2026-10-12',payload:{shifts}}]}:query(sql);
  for(const [gap,meters,key] of [[180000,11.99,'X'],[180001,0,'P'],[1000,12.01,'P'],[0,0,'P']]){
    const at=Date.parse('2026-10-12T13:50:00Z');
    const result=await resolveGpsDriverAssignment(db,at,{
      previousPoint:previous({observed_at:new Date(at-gap)}),
      point:current({latitude:sp3.latitude+meters*180/(Math.PI*6371000)})
    });
    assert.equal(result.driverKey,key);
  }
});
