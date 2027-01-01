import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
import {localIso,warsawFields,plusDays,buildShiftPayload,draftShift,createId,parseMoney,periodBounds,summarizeKamag,validateKamag,kamagPlanKind,selectKamagPlan,moveKamagDraftDate} from '../kamagViewModel.mjs';
const shift={id:'12345678-1234-1234-1234-123456789abc',startsAt:'2026-12-27T21:00:00Z',endsAt:'2026-12-28T05:00:00Z',actualStartsAt:'2026-12-27T21:00:00Z',actualEndsAt:'2026-12-28T06:30:00Z',revision:2,shiftGrosz:38000,overtimeHourGrosz:3000,overtimeMinutes:90,cancelledAt:null,corrections:[{id:'abcdefab-1234-1234-1234-123456789abc',deltaGrosz:-1000,reason:'Korekta',createdAt:'2026-12-28T07:00:00Z'}]};
const data={personKey:'P',rates:{shiftGrosz:40000,overtimeHourGrosz:3300},shifts:[shift],mainShifts:[{startsAt:'2026-12-26T05:00:00Z',endsAt:'2026-12-26T15:00:00Z',hours:10,shiftGrosz:30000}]};
test('Warsaw independent from runtime TZ, cross midnight and both DST edges',()=>{
  assert.equal(localIso('2026-12-27','22:00'),'2026-12-27T21:00:00.000Z');assert.deepEqual(warsawFields('2026-06-01T04:30:00Z'),{date:'2026-06-01',time:'06:30'});
  assert.throws(()=>localIso('2026-03-29','02:30'),/NONEXISTENT/);assert.throws(()=>localIso('2026-10-25','02:30'),/AMBIGUOUS/);assert.throws(()=>localIso('2026-02-29','12:00'),/INVALID_DATE/);assert.throws(()=>localIso('2026-12-27','24:00'),/INVALID_TIME/);
});
test('copy resets settlement and revision; irregular source requires explicit D/N; standard night preserves its type',()=>{
  const copy=draftShift(shift,'2026-12-31',{copy:true});assert.notEqual(copy.id,shift.id);assert.equal(copy.planKind,null);
  assert.throws(()=>buildShiftPayload(copy),/INVALID_KAMAG_PLAN/);
  const d=selectKamagPlan(copy,'night');assert.equal(d.endDate,'2027-01-01');assert.equal(d.actualStartDate,'');assert.equal(d.overtimeMinutes,'0');assert.equal(buildShiftPayload(d).expectedRevision,0);assert.equal(buildShiftPayload(d).actualStartsAt,null);assert.notEqual(createId(),createId());
  const standard={...shift,startsAt:'2026-12-27T17:00:00Z',endsAt:'2026-12-28T05:00:00Z'};
  const copied=draftShift(standard,'2026-12-31',{copy:true});assert.equal(copied.planKind,'night');assert.equal(copied.endDate,'2027-01-01');assert.equal(copied.revision,0);assert.equal(copied.actualStartDate,'');
});
test('explicit overtime only, actual fields all or none and no inference >8h',()=>{
  const d=draftShift(shift);assert.equal(buildShiftPayload({...d,overtimeMinutes:'0'}).overtimeMinutes,0);assert.equal(buildShiftPayload(d).overtimeMinutes,90);
  assert.throws(()=>buildShiftPayload({...d,actualEndDate:''}),/INCOMPLETE_ACTUAL/);assert.throws(()=>buildShiftPayload({...d,overtimeMinutes:'700'}),/INVALID_OVERTIME/);assert.throws(()=>buildShiftPayload({...d,endDate:d.startDate,endTime:'01:00'}),/KAMAG_LEGACY_PLAN_LOCKED/);
});
test('grosz integer parsing rejects invalid, fractional precision and accidental negative rates',()=>{
  assert.equal(parseMoney('380,00'),38000);assert.equal(parseMoney('-10,01',{signed:true}),-1001);assert.throws(()=>parseMoney('-1'));assert.throws(()=>parseMoney('1.001'));assert.throws(()=>parseMoney('1e3'));
});
test('periods and shifts assigned by Warsaw local start including year and boundary',()=>{
  assert.deepEqual(periodBounds('2027-01-01','week'),{start:'2026-12-28',end:'2027-01-04',last:'2027-01-03'});assert.equal(plusDays('2026-12-31',1),'2027-01-01');
  const v=summarizeKamag(validateKamag(data),'2026-12-27','week');assert.deepEqual(v.main,{shifts:1,minutes:600,grosz:30000});assert.deepEqual(v.total,{shifts:2,minutes:1080,grosz:68000});assert.equal(v.kamag.actualMinutes,570);assert.equal(v.kamag.settledGrosz,41500);assert.equal(v.rows.length,2);
  const next=summarizeKamag(validateKamag(data),'2026-12-28','week');assert.equal(next.kamag.shifts,0);assert.equal(next.kamag.settledGrosz,0);
  assert.equal(summarizeKamag(validateKamag(data),'2026-01-01','year').kamag.shifts,1);
});
test('failed or unlinked main data not treated as zero, cancelled shifts not counted; missing KAMAG malformed fail closed',()=>{
  const v=summarizeKamag(validateKamag({...data,personKey:null,mainShifts:null}), '2026-12-01','month');assert.equal(v.main,null);assert.equal(v.total,null);assert.equal(v.kamag.settledGrosz,41500);
  const cancelled=summarizeKamag(validateKamag({...data,shifts:[{...shift,cancelledAt:'2026-12-29T00:00:00Z'}]}),'2026-12-01','month');assert.equal(cancelled.kamag.shifts,0);assert.equal(cancelled.rows.length,2);
  assert.throws(()=>validateKamag({...data,shifts:[{...shift,overtimeMinutes:9999}]}));assert.throws(()=>validateKamag({...data,shifts:[shift,shift]}));
});

// Execute the actual service function; replace only its external API import.
const adminService=(await fs.readFile(new URL('../AdminUserService.js',import.meta.url),'utf8')).replace(/^import .*?;\n/,'').replace(/export async function /g,'async function ');
function makeRecoveryService(snapshot,writer){
  const calls=[];
  const api=async(path,options)=>{calls.push({path,options});if(options?.method==='PUT')return writer(options.body);return snapshot;};
  const adjust=vm.runInNewContext(adminService+'\nadjustRecoveryBalanceAdmin;', {api,apiMe:async()=>({uid:'fixture-admin',role:'admin',disabled:false})});
  return {adjust,calls};
}
test('admin balance adjustment sends exact server CAS revision and preserves fresh map',async()=>{
  const snapshot={exists:true,revision:7,data:{recoveryBalances:{P:2,M:3,L:4},recoveryLedger:[{id:'atomic-fixture',atomicOff:true}]}};
  const {adjust,calls}=makeRecoveryService(snapshot,body=>{assert.equal(body.expectedRevision,7);assert.equal(JSON.stringify(body.payload),JSON.stringify({recoveryBalances:{P:3,M:3,L:4}}));return {ok:true,revision:8,data:{recoveryBalances:body.payload.recoveryBalances}};});
  const result=await adjust('P',1);assert.equal(result.next,3);assert.equal(result.ok,true);assert.equal(calls.length,2);
});
test('admin balance adjustment refuses stale or revisionless snapshot, no automatic stale replay',async()=>{
  for(const code of ['REVISION_CONFLICT','RECOVERY_STALE','RECOVERY_ATOMIC_REQUIRED']){const {adjust,calls}=makeRecoveryService({exists:true,revision:5,data:{recoveryBalances:{P:1}}},()=>{throw Object.assign(new Error(code),{code});});await assert.rejects(adjust('P',1),/Nie zapisano korekty/);assert.equal(calls.length,2);}
  const {adjust,calls}=makeRecoveryService({exists:true,data:{recoveryBalances:{P:1}}},()=>{throw new Error('must not write');});await assert.rejects(adjust('P',1),/rewizji salda/);assert.equal(calls.length,1);
});
test('admin balance absent-row CAS zero and false 200 success rejected',async()=>{
  const {adjust}=makeRecoveryService({exists:false},body=>{assert.equal(body.expectedRevision,0);return {ok:true,revision:1,data:{recoveryBalances:{P:0,M:0,L:0}}};});await assert.rejects(adjust('P',1),/Nie potwierdzono korekty/);
});


test('correction response rejects coerced, nonfinite and out-of-range amounts and invalid or repeated UUIDs',()=>{
  const correction=shift.corrections[0];
  const response=corrections=>({...data,shifts:[{...shift,corrections}]});
  for(const deltaGrosz of ['1000','-1000',NaN,Infinity,-Infinity,10000001,-10000001,0.5,null]){
    assert.throws(()=>validateKamag(response([{...correction,deltaGrosz}])),/KAMAG_INVALID_RESPONSE/);
  }
  for(const id of ['not-a-uuid',null,[correction.id]]){
    assert.throws(()=>validateKamag(response([{...correction,id}])),/KAMAG_INVALID_RESPONSE/);
  }
  assert.throws(()=>validateKamag(response([correction,{...correction,deltaGrosz:0}])),/KAMAG_INVALID_RESPONSE/);
  assert.throws(()=>validateKamag(response([correction,{...correction,id:correction.id.toUpperCase()}])),/KAMAG_INVALID_RESPONSE/);
  const accepted=validateKamag(response([correction,{...correction,id:'abcdefab-1234-1234-1234-123456789abd',deltaGrosz:0},{...correction,id:'abcdefab-1234-1234-1234-123456789abe',deltaGrosz:500}]));
  assert.equal(summarizeKamag(accepted,'2026-12-27','week').kamag.settledGrosz,42000);
});

test('explicit server-unavailable plan permits a server adjudication request, never estimates missing totals',()=>{
 const unavailable=validateKamag({...data,mainShifts:null,mainUnavailable:true});
 assert.equal(unavailable.planRequestAllowed,true);
 const v=summarizeKamag(unavailable,'2026-12-27','month');
 assert.equal(v.main,null);assert.equal(v.total,null);
 assert.equal(validateKamag(data).planRequestAllowed,true);
 for(const dto of [
   {...data,mainShifts:null,mainUnavailable:false},
   {...data,mainShifts:null},
   {...data,mainShifts:[{hours:12}],mainUnavailable:true},
   {...data,mainShifts:[{hours:12}],mainUnavailable:false},
   {...data,personKey:null,mainShifts:null,mainUnavailable:true},
   {...data,rates:null,mainShifts:null,mainUnavailable:true}
 ]) assert.equal(validateKamag(dto).planRequestAllowed,false);
});

test('fixed planner uses Warsaw D/N wall times, year/decade and DST night duration without inferred overtime',()=>{
  const base=draftShift(null,'2027-01-10');assert.equal(base.planKind,null);assert.throws(()=>buildShiftPayload(base),/INVALID_KAMAG_PLAN/);
  const day=selectKamagPlan(base,'day');assert.deepEqual(buildShiftPayload(day),{startsAt:'2027-01-10T05:00:00.000Z',endsAt:'2027-01-10T17:00:00.000Z',actualStartsAt:null,actualEndsAt:null,overtimeMinutes:0,expectedRevision:0});
  assert.throws(()=>buildShiftPayload({...day,endTime:'19:00'}),/INVALID_KAMAG_PLAN/);
  const night=selectKamagPlan(base,'night');
  for(const [date,hours,endDate] of [['2027-03-27',11,'2027-03-28'],['2027-10-30',13,'2027-10-31'],['2029-12-31',12,'2030-01-01']]){
    const moved=moveKamagDraftDate(night,date),payload=buildShiftPayload(moved);
    assert.equal(moved.endDate,endDate);assert.equal(kamagPlanKind(payload.startsAt,payload.endsAt),'night');
    assert.equal((Date.parse(payload.endsAt)-Date.parse(payload.startsAt))/3600000,hours);assert.equal(payload.overtimeMinutes,0);
  }
  const legacy=draftShift(shift);assert.equal(legacy.planKind,'legacy');
  assert.equal(moveKamagDraftDate(legacy,'2026-12-31'),legacy);assert.throws(()=>selectKamagPlan(legacy,'day'),/INVALID_KAMAG_PLAN/);
  const result=buildShiftPayload(legacy);assert.equal(result.startsAt,shift.startsAt);assert.equal(result.endsAt,shift.endsAt);
});
