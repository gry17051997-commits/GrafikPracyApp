import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

const databaseUrl=process.env.KAMAG_TEST_DATABASE_URL||process.env.GPS_TEST_DATABASE_URL;
// Never run destructive fixture teardown against a supplied live DB. CI's
// PostgreSQL service and local isolated test cluster are the only allowed hosts.
const safeDb=(()=>{
  if(!databaseUrl)return null;
  const u=new URL(databaseUrl);
  return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&['/grafik_pracy_test','/kamag_test'].includes(u.pathname)?u:null;
})();
const hash=s=>createHash('sha256').update(s).digest('hex');
const planned=(startsAt,endsAt,expectedRevision=0)=>({startsAt,endsAt,expectedRevision,actualStartsAt:null,actualEndsAt:null,overtimeMinutes:0});
const slot=(person,startTime,endTime)=>({person,startTime,endTime,warehouse:'FIXTURE'});
const full10={hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}};
const full12={hours:12,times:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
const schedule=(week,shifts,config=full10)=>({weekId:week,shifts,config});
const slotKey=(day,n=1)=>'shift_'+day+'_'+n;
const iso=(day,time)=>day+'T'+time+':00Z';

test('EK-017 actual HTTP and isolated PostgreSQL: identity, private data, atomic writes, snapshots, retries', {skip:!safeDb,timeout:60000},async t=>{
  const {default:pg}=await import('pg');
  const pool=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
  const schema='kamag_test_'+randomUUID().replaceAll('-','');
  await pool.query('CREATE SCHEMA '+schema);
  const local=new URL(safeDb);
  local.searchParams.set('sslmode','disable');
  local.searchParams.set('options','-c search_path='+schema);
  const db=new pg.Pool({connectionString:local.toString(),ssl:false});
  // Rehearse additive migration over the old central schema and existing rows.
  const schemaSql=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
  const oldSchema=schemaSql.split('-- EK-017 private storage.')[0];
  for(const sql of oldSchema.split(';').map(x=>x.trim()).filter(Boolean))await db.query(sql);
  const oldUser=randomUUID(),oldDoc='2027-01-03';
  await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key,disabled) VALUES($1,'existing@fixture.invalid','fixture','Existing','employee','',true)",[oldUser]);
  await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('settings',$1,$2)",[oldDoc,{fixture:'keep'}]);
  let child;
  t.after(async()=>{
    if(child&&!child.killed){
      child.kill();
      await Promise.race([new Promise(r=>child.once('exit',r)),delay(4000)]);
    }
    await db.end();
    await pool.query('DROP SCHEMA '+schema+' CASCADE');
    await pool.end();
  });
  const port=await new Promise((resolve,reject)=>{
    const socket=createServer();
    socket.on('error',reject);socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>resolve(p));});
  });
  let serverLog='';
  async function start(){
    child=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:local.toString(),PORT:String(port),TZ:'UTC'}});
    child.stdout.on('data',v=>serverLog+=v);child.stderr.on('data',v=>serverLog+=v);
    for(let i=0;i<100;i++){
      if(child.exitCode!==null)throw new Error('test server exit '+serverLog);
      try{const r=await fetch('http://127.0.0.1:'+port+'/api/health');if(r.ok)return;}catch{}
      await delay(50);
    }
    throw new Error('test server did not start '+serverLog);
  }
  async function stop(){child.kill();await new Promise(r=>child.once('exit',r));}
  await start();
  assert.equal((await db.query('SELECT display_name FROM users WHERE id=$1',[oldUser])).rows[0].display_name,'Existing');
  assert.equal((await db.query("SELECT payload FROM documents WHERE collection_name='settings' AND doc_id=$1",[oldDoc])).rows[0].payload.fixture,'keep');
  const ids={},tokens={};
  for(const [name,role,key] of [['admin','admin',''],['emp','employee','M'],['other','employee','L'],['locator','locator','']]){
    ids[name]=randomUUID();tokens[name]=randomUUID();
    await db.query('INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,$3,$4,$5,$6)',[ids[name],name+'@fixture.invalid','fixture',name,role,key]);
    await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(tokens[name]),ids[name]]);
  }
  async function api(actor,path,method='GET',body){
    const headers={'Content-Type':'application/json'};
    if(actor)headers.Authorization='Bearer '+tokens[actor];
    const res=await fetch('http://127.0.0.1:'+port+'/api'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:res.status,json:await res.json(),cache:res.headers.get('cache-control')};
  }
  const check=(r,status,error)=>{assert.equal(r.status,status,JSON.stringify(r.json));if(error)assert.equal(r.json.error,error);return r.json;};
  const save=(actor,id,body)=>api(actor,'/kamag/shifts/'+id,'PUT',body);
  const winterDay=d=>planned(iso(d,'05:00'),iso(d,'17:00'));
  const winterNight=(d,next)=>planned(iso(d,'17:00'),iso(next,'05:00'));
  // Older releases permitted arbitrary shifts. Seed a legacy fixture directly
  // only where the test specifically needs that historical interval.
  const insertLegacyPlan=async(id,a,b)=>db.query('INSERT INTO kamag_shifts(owner_id,id,person_key,starts_at,ends_at,shift_grosz,overtime_hour_grosz) VALUES($1,$2,$3,$4,$5,45000,5000)',[ids.admin,id,'P',a,b]);
  const putMain=(week,body)=>api('admin','/schedules/'+week,'PUT',{payload:body});
  const putStore=(collection,id,payload)=>api('admin','/store/'+collection+'/'+id+'?merge=false','PUT',{payload});
  const deletePlan=(actor,id,expectedRevision)=>api(actor,'/kamag/shifts/'+id,'DELETE',{expectedRevision});
  const busy=(actor,id,p)=>api(actor,'/availability/'+id,'PUT',{startsAt:p.startsAt,endsAt:p.endsAt,expectedRevision:p.expectedRevision});
  const deleteBusy=(actor,id,expectedRevision)=>api(actor,'/availability/'+id,'DELETE',{expectedRevision});
  const week='2027-01-04', day='2027-01-04';

  await t.test('authentication and explicit DB-owned mapping; rates not global',async()=>{
    check(await api(null,'/kamag'),401);
    check(await api('locator','/kamag'),403,'KAMAG_FORBIDDEN');
    const before=check(await api('admin','/kamag'),200);
    assert.deepEqual(before,{rates:null,personKey:null,mainShifts:null,mainUnavailable:true,shifts:[]});
    check(await api('admin','/kamag/rates','PUT',{shiftGrosz:38000,overtimeHourGrosz:3000,ownerId:ids.emp}),200);
    check(await save('admin',randomUUID(),planned(iso(day,'08:00'),iso(day,'10:00'))),409,'KAMAG_BINDING_REQUIRED');
    check(await api('employee','/kamag/binding','PUT',{personKey:'P'}),401);
    check(await api('emp','/kamag/binding','PUT',{personKey:'P'}),403);
    check(await api('admin','/kamag/binding','PUT',{personKey:'M'}),409,'KAMAG_BINDING_CONFLICT');
    check(await api('admin','/kamag/binding','PUT',{personKey:'E_missing'}),400);
    // With no binding or active shift, the old recovery-only settings flow stays compatible.
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{L:2}}}),200);
    check(await api('admin','/store/settings/main?merge=false','PUT',{payload:{hours:10}}),200);
    // Employee-only KAMAG protects recovery even before an admin binding or atomic entry.
    const tempId=randomUUID();
    check(await api('other','/kamag/rates','PUT',{shiftGrosz:42000,overtimeHourGrosz:2500}),403,'KAMAG_FORBIDDEN');
    check(await busy('other',tempId,planned('2027-01-03T08:00:00Z','2027-01-03T10:00:00Z')),200);
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{L:1}}}),409,'RECOVERY_STALE');
    check(await deleteBusy('other',tempId,1),200);
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{L:2}}}),200);
    check(await api('admin','/store/settings/main?merge=false','PUT',{payload:{hours:10}}),200);
    check(await api('admin','/kamag/binding','PUT',{personKey:'P'}),200);
    const state=check(await api('admin','/store/settings/main'),200);
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{P:1}}}),409,'RECOVERY_STALE');
    assert.deepEqual(check(await api('admin','/store/settings/main'),200).data,state.data);
    check(await api('emp','/kamag'),403,'KAMAG_FORBIDDEN');
    const emp=check(await api('emp','/availability'),200);assert.equal(emp.personKey,'M');assert.deepEqual(emp.intervals,[]);
    check(await save('emp',randomUUID(),planned(iso(day,'08:00'),iso(day,'10:00'))),403,'KAMAG_FORBIDDEN');
    check(await api('emp','/kamag/rates','PUT',{shiftGrosz:41000,overtimeHourGrosz:2000}),403,'KAMAG_FORBIDDEN');
    assert.match((await api('admin','/kamag')).cache,/no-store/);
  });
  await t.test('main-first collision, exact adjacency, snapshot, idempotency, privacy',async()=>{
    check(await putMain(week,schedule(week,{[slotKey(day)]:slot('P','08:00','18:00')})),200);
    const r=check(await api('admin','/kamag'),200);assert.equal(r.mainShifts[0].startsAt,'2027-01-04T07:00:00.000Z');assert.equal(r.mainShifts[0].shiftGrosz,30000);
    check(await save('admin',randomUUID(),winterDay(day)),409,'KAMAG_COLLISION');
    const id=ids.plan=randomUUID(),body=winterNight(day,'2027-01-05');
    let shift=check(await save('admin',id,body),200).shift;
    assert.equal(shift.revision,1);assert.equal(shift.shiftGrosz,38000);
    assert.equal(check(await save('admin',id,body),200).shift.revision,1);
    check(await save('admin',id,{...body,endsAt:iso(day,'20:30')}),409,'REVISION_CONFLICT');
    check(await api('admin','/kamag/rates','PUT',{shiftGrosz:45000,overtimeHourGrosz:5000}),200);
    const confirmed={...body,expectedRevision:1,actualStartsAt:iso(day,'17:00'),actualEndsAt:iso(day,'21:00'),overtimeMinutes:90};
    shift=check(await save('admin',id,confirmed),200).shift;
    assert.equal(shift.shiftGrosz,38000);assert.equal(shift.overtimeHourGrosz,3000);assert.equal(shift.overtimeMinutes,90);
    assert.equal(check(await save('admin',id,confirmed),200).shift.revision,2);
    check(await save('admin',id,{...confirmed,expectedRevision:2,overtimeMinutes:60}),409,'KAMAG_SETTLED');
    check(await deletePlan('admin',id,2),409,'KAMAG_SETTLED');
    const correctionId=randomUUID(),path='/kamag/shifts/'+id+'/corrections/'+correctionId, corr={deltaGrosz:-1000,reason:'fixture correction'};
    check(await api('emp',path,'PUT',corr),403,'KAMAG_FORBIDDEN');
    const first=check(await api('admin',path,'PUT',corr),200);
    assert.deepEqual(check(await api('admin',path,'PUT',corr),200),first);
    check(await api('admin',path,'PUT',{...corr,deltaGrosz:-2000}),409,'REVISION_CONFLICT');
    const mine=check(await api('admin','/kamag'),200);assert.equal(mine.shifts[0].corrections.length,1);assert.equal(mine.shifts[0].corrections[0].deltaGrosz,-1000);
    check(await api('emp','/kamag'),403,'KAMAG_FORBIDDEN');
    check(await api('admin','/kamag/binding','PUT',{personKey:'L'}),409,'KAMAG_BINDING_CONFLICT');
    const neutral=check(await api('admin','/kamag/unavailability?weekId='+week),200);
    assert.deepEqual(neutral.unavailable,[{personKey:'P',startsAt:'2027-01-04T17:00:00.000Z',endsAt:'2027-01-05T05:00:00.000Z'}]);
    check(await api('emp','/kamag/unavailability?weekId='+week),403);
    check(await api('admin','/store/kamag_shifts'),400);
    const pub=check(await api(null,'/public/schedule?weekId='+week),200);
    assert.ok(!JSON.stringify(pub).includes('fixture correction'));assert.ok(!JSON.stringify(pub).includes(id));
  });
  await t.test('GP220 delegated times only, active UID, owner binding and revocation',async()=>{
    const grant='/owner-read/grants/'+ids.emp, read='/owner-read?week='+week;
    check(await api(null,read),401);
    check(await api('emp',read),403);
    check(await api('emp',grant,'PUT'),403);
    check(await api('admin','/owner-read/grants/'+ids.locator,'PUT'),403);
    check(await api('admin',grant,'PUT'),200);
    assert.deepEqual(check(await api('admin','/owner-read/grants'),200),{uids:[ids.emp]});
    for(const actor of ['other','locator','admin'])check(await api(actor,read),403);
    check(await api('emp',read+'&owner='+ids.other),400);
    check(await api('emp','/owner-read?week=2027-01-05'),400);
    const verify='/owner-read/check?week='+week;
    const revision=check(await api('emp',verify),200).revision;
    const result=await api('emp',read);
    assert.match(result.cache,/no-store/);
    assert.deepEqual(check(result,200),{
      main:[{date:day,warehouse:'FIXTURE',shift:1,startsAt:'2027-01-04T07:00:00.000Z',endsAt:'2027-01-04T17:00:00.000Z'}],
      kamag:[{startsAt:'2027-01-04T17:00:00.000Z',endsAt:'2027-01-05T05:00:00.000Z',
        actualStartsAt:'2027-01-04T17:00:00.000Z',actualEndsAt:'2027-01-04T21:00:00.000Z'}]
    });
    check(await api('emp','/kamag'),403);
    check(await api('emp',grant,'DELETE'),403);
    await db.query('UPDATE users SET disabled=true WHERE id=$1',[ids.emp]);
    check(await api('emp',read),401);
    check(await api('admin',grant,'PUT'),403);
    await db.query('UPDATE users SET disabled=false WHERE id=$1',[ids.emp]);
    check(await api('admin',grant,'DELETE'),200);
    check(await api('emp',verify),403);
    check(await api('admin',grant,'PUT'),200);
    assert.notEqual(check(await api('emp',verify),200).revision,revision);
    check(await api('admin','/users/'+ids.emp,'PATCH',{disabled:true}),200);
    check(await api('admin','/users/'+ids.emp,'PATCH',{disabled:false}),200);
    assert.deepEqual(check(await api('admin','/owner-read/grants'),200),{uids:[]});
    check(await api('emp',read),403);
  });
  await t.test('GP220 only overlapping owner slots from previous Sunday, excluding adjacent and other people',async()=>{
    const monday='2027-01-11',sunday='2027-01-10',grant='/owner-read/grants/'+ids.emp;
    const base=schedule(week,{[slotKey(day)]:slot('P','08:00','18:00')});
    check(await putMain(week,schedule(week,{...base.shifts,
      [slotKey(sunday)]:slot('M','21:00','07:00'),
      [slotKey(sunday,2)]:slot('P','20:00','06:00')})),200);
    check(await api('admin',grant,'PUT'),200);
    const read='/owner-read?week='+monday;
    assert.deepEqual(check(await api('emp',read),200),{
      main:[{date:sunday,warehouse:'FIXTURE',shift:2,startsAt:'2027-01-10T19:00:00.000Z',endsAt:'2027-01-11T05:00:00.000Z'}],kamag:[]});
    check(await putMain(week,base),200);
    const id=randomUUID();
    check(await save('admin',id,winterNight(sunday,monday)),200);
    const night=check(await api('emp',read),200);
    assert.equal(night.main.length,0);
    assert.equal(night.kamag.length,1);
    check(await deletePlan('admin',id,1),200);
    assert.deepEqual(check(await api('emp',read),200),{main:[],kamag:[]});
    check(await api('admin',grant,'DELETE'),200);
  });
  await t.test('GP220 fresh main and actual KAMAG under one uninterrupted grant',async()=>{
    const monday='2028-01-17',day2='2028-01-18',grant='/owner-read/grants/'+ids.emp;
    const read='/owner-read?week='+monday;
    const change=(from,to,warehouse)=>putMain(monday,schedule(monday,{
      [slotKey(monday)]:{...slot('P',from,to),warehouse,notes:'PRIVATE',shiftGrosz:88888},
      [slotKey(day2)]:slot('M','11:00','21:00')
    }));
    check(await api('admin',grant,'PUT'),200);
    check(await change('08:00','18:00','A'),200);
    const id=randomUUID(),plan=winterDay(day2);
    check(await save('admin',id,plan),200);
    const first=check(await api('emp',read),200);
    assert.equal(first.main[0].warehouse,'A');
    assert.equal(first.kamag[0].actualStartsAt,null);
    check(await change('10:00','20:00','B'),200);
    check(await save('admin',id,{...plan,expectedRevision:1,actualStartsAt:iso(day2,'06:15'),actualEndsAt:iso(day2,'09:15')}),200);
    assert.deepEqual(check(await api('emp',read),200),{
      main:[{date:monday,warehouse:'B',shift:1,startsAt:'2028-01-17T09:00:00.000Z',endsAt:'2028-01-17T19:00:00.000Z'}],
      kamag:[{startsAt:'2028-01-18T05:00:00.000Z',endsAt:'2028-01-18T17:00:00.000Z',
        actualStartsAt:'2028-01-18T06:15:00.000Z',actualEndsAt:'2028-01-18T09:15:00.000Z'}]
    });
    check(await api('admin',grant,'DELETE'),200);
  });
  await t.test('KAMAG-first: every effective main writer rejects collision; rollback intact',async()=>{
    const w='2027-01-11',d=w,id=randomUUID();
    check(await save('admin',id,winterDay(d)),200);
    const conflict=schedule(w,{[slotKey(d)]:slot('P','09:00','19:00')});
    check(await putMain(w,conflict),409,'KAMAG_COLLISION');
    assert.equal(check(await api('admin','/schedules/'+w),200).schedule,null);
    check(await api('admin','/schedules/'+w+'/patch','PATCH',{slots:conflict.shifts,expectedSlots:{},createIfMissing:true,config:conflict.config}),409,'KAMAG_COLLISION');
    assert.equal(check(await api('admin','/schedules/'+w),200).schedule,null);
    // Before the first atomic entry, a rejected legacy schedule PATCH must
    // not be followed by a phantom recovery balance write.
    const beforeDebt=check(await api('admin','/store/settings/main'),200);
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{P:1}}}),409,'RECOVERY_STALE');
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{P:1},recoveryLedger:[{id:'legacy-off',person:'P',delta:1,reason:'off-recover'}]},expectedRevision:Number(beforeDebt.revision)}),409,'RECOVERY_ATOMIC_REQUIRED');
    assert.deepEqual(check(await api('admin','/store/settings/main'),200).data,beforeDebt.data);
    check(await putStore('schedules',w,conflict),409,'KAMAG_COLLISION');
    check(await api('admin','/store/schedules','POST',{payload:conflict}),409,'KAMAG_MAIN_UNAVAILABLE');
    const non=schedule(w,{[slotKey(d,1)]:slot('M','09:00','19:00'),[slotKey(d,2)]:slot('P','18:00','04:00')});
    check(await putMain(w,non),200);
    check(await api('admin','/store/schedules/'+w,'PUT',{payload:{shifts:conflict.shifts}}),409,'KAMAG_COLLISION');
    const old=check(await api('admin','/schedules/'+w),200).schedule;
    assert.equal(old.payload.shifts[slotKey(d,1)].person,'M');
    const proposal=randomUUID();
    check(await putStore('proposals',proposal,{status:'pending',weekKey:w,fromDay:0,fromShift:1,toDay:0,toShift:2,fromExpectedPerson:'M',toExpectedPerson:'P'}),200);
    check(await api('admin','/proposals/'+proposal+'/approve','POST',{weekId:w,fromKey:slotKey(d,1),toKey:slotKey(d,2)}),409,'KAMAG_COLLISION');
    assert.equal(check(await api('admin','/store/proposals/'+proposal),200).data.status,'pending');
    assert.equal(check(await api('admin','/schedules/'+w),200).schedule.payload.shifts[slotKey(d,1)].person,'M');
  });
  await t.test('settings fallback is transactional including deletion; legacy precedence preserved',async()=>{
    const w='2027-01-18',d=w;
    check(await putStore('settings','main',{hours:10}),200);
    // Existing historical settings-fallback rows precede the duration admission gate.
    await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('schedules',$1,$2)",[w,schedule(w,{[slotKey(d)]:{person:'P',warehouse:'FIXTURE'}},{})]);
    await insertLegacyPlan(randomUUID(),iso(d,'15:00'),iso(d,'16:00'));
    check(await putStore('settings','main',{hours:12}),409,'KAMAG_COLLISION');
    assert.equal(check(await api('admin','/store/settings/main'),200).data.hours,10);
    // Remove explicit conflicting plan via an independent fixture date, switch hours then test delete fallback.
    const w2='2027-01-25',d2=w2;
    check(await putMain(w,schedule(w,{[slotKey(d)]:slot('P','06:00','16:00')},full10)),200);
    check(await putStore('settings','main',{hours:12}),200);
    await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('schedules',$1,$2)",[w2,schedule(w2,{[slotKey(d2,2)]:{person:'P',warehouse:'FIXTURE'}},{})]);
    await insertLegacyPlan(randomUUID(),iso(d2,'15:00'),iso(d2,'16:00'));
    check(await api('admin','/store/settings/main','DELETE'),409,'KAMAG_COLLISION');
    assert.equal(check(await api('admin','/store/settings/main'),200).data.hours,12);
    // stale legacy week ignored when a canonical shifts map exists
    const mixed={...schedule(w2,{[slotKey(d2,2)]:slot('P','18:00','06:00')},full12),week:[{shifts:[slot('P','16:00','18:00')]}]};
    check(await putMain(w2,mixed),200);
  });
  await t.test('concurrent opposite writes exactly one commits (absent row and different dates)',async()=>{
    for(const w of ['2027-02-01','2027-02-08','2027-02-15']){
      const id=randomUUID();
      const p=winterDay(w);
      const main=schedule(w,{[slotKey(w)]:slot('P','09:00','19:00')});
      const outcomes=await Promise.all([save('admin',id,p),putMain(w,main)]);
      assert.deepEqual(outcomes.map(x=>x.status).sort(),[200,409],JSON.stringify(outcomes));
      const loser=outcomes.find(x=>x.status===409);assert.equal(loser.json.error,'KAMAG_COLLISION');
      const stored=(await db.query('SELECT COUNT(*)::int AS n FROM kamag_shifts WHERE owner_id=$1 AND id=$2',[ids.admin,id])).rows[0].n;
      const canonical=!!check(await api('admin','/schedules/'+w),200).schedule;
      assert.equal(stored+Number(canonical),1);
    }
  });
  await t.test('cross-midnight and week boundary; explicit offsets and idempotent cancel',async()=>{
    const w='2027-03-01',previous='2027-02-22',sunday='2027-02-28';
    let id=randomUUID();
    check(await save('admin',id,winterNight(sunday,w)),200);
    check(await putMain(previous,schedule(previous,{[slotKey(sunday,2)]:slot('P','20:00','06:00')})),409,'KAMAG_COLLISION');
    check(await putMain(w,schedule(w,{[slotKey(w)]:slot('P','01:00','11:00')})),409,'KAMAG_COLLISION');
    check(await putMain(w,schedule(w,{[slotKey(w)]:slot('P','06:00','16:00')})),200);
    check(await save('admin',randomUUID(),planned('2027-03-02T03:00','2027-03-02T04:00')),400,'INVALID_KAMAG_INPUT');
    check(await deletePlan('admin',id,1),200);
    check(await deletePlan('admin',id,1),200);
    check(await save('admin',id,winterNight(sunday,w)),409,'REVISION_CONFLICT');
  });
  await t.test('atomic OFF recovery patch rolls back ledger and schedule together, retries once, protects stale settings',async()=>{
    const w='2027-04-12',d=w,replacementId=randomUUID();
    const previous={...slot('P','09:00','19:00'),manual:false};
    const next={...previous,person:'M',off:true,offMode:'recover',replacement:'M',offOriginalPerson:'P',recoverPerson:'P',manual:true};
    check(await putMain(w,schedule(w,{[slotKey(d)]:previous})),200);
    check(await busy('emp',replacementId,planned(iso(d,'08:00'),iso(d,'10:00'))),200);
    const patch={slots:{[slotKey(d)]:next},expectedSlots:{[slotKey(d)]:previous},recoveryChange:true};
    const settingsBefore=check(await api('admin','/store/settings/main'),200);
    check(await api('admin','/schedules/'+w+'/patch','PATCH',{...patch,recoveryChange:'yes'}),400,'INVALID_RECOVERY_PATCH');
    check(await api('admin','/schedules/'+w+'/patch','PATCH',{...patch,expectedSlots:{}}),409,'SCHEDULE_FIELD_CONFLICT');
    check(await api('admin','/schedules/'+w+'/patch','PATCH',patch),409,'KAMAG_COLLISION');
    assert.deepEqual(check(await api('admin','/store/settings/main'),200).data,settingsBefore.data);
    assert.deepEqual(check(await api('admin','/schedules/'+w),200).schedule.payload.shifts[slotKey(d)],previous);
    check(await deleteBusy('emp',replacementId,1),200);
    const [saved,changed]=await Promise.all([
      api('admin','/schedules/'+w+'/patch','PATCH',patch),
      api('admin','/store/settings/main','PUT',{payload:{warehouse:'FIXTURE NEW'}})
    ]);
    const result=check(saved,200);
    check(changed,200);assert.equal(result.recoveryBalances.P,1);assert.equal(result.recoveryLedger.length,1);assert.equal(result.recoveryLedger[0].atomicOff,true);
    const second=check(await api('admin','/schedules/'+w+'/patch','PATCH',patch),200);
    assert.equal(second.recoveryBalances.P,1);assert.equal(second.recoveryLedger.length,1);
    check(await api('admin','/store/settings/main?merge=false','PUT',{payload:settingsBefore.data}),409,'RECOVERY_STALE');
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{}},expectedRevision:Number(settingsBefore.revision)}),409,'REVISION_CONFLICT');
    check(await api('admin','/store/settings/main','PUT',{payload:{warehouse:'wrong'},expectedRevision:0}),409,'REVISION_CONFLICT');
    const absent='fixture-cas';check(await api('admin','/store/settings/'+absent,'PUT',{payload:{value:1},expectedRevision:0}),200);
    check(await api('admin','/store/settings/'+absent,'PUT',{payload:{value:2},expectedRevision:0}),409,'REVISION_CONFLICT');
    const final=check(await api('admin','/store/settings/main'),200).data;
    assert.equal(final.recoveryBalances.P,1);assert.equal(final.recoveryLedger.length,1);assert.equal(final.warehouse,'FIXTURE NEW');
    // Concrete old AdminUserService shape: a stale balance-only merge leaves
    // the atomic ledger untouched, so checking ledger entries alone is unsafe.
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{P:0}}}),409,'RECOVERY_STALE');
    const beforeNoop=check(await api('admin','/store/settings/main'),200);
    assert.deepEqual(beforeNoop.data,final);
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{...final.recoveryBalances},recoveryLedger:[...final.recoveryLedger]}}),200);
    const fresh=check(await api('admin','/store/settings/main'),200);
    assert.deepEqual(fresh.data,final);
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{P:2}},expectedRevision:Number(beforeNoop.revision)}),409,'REVISION_CONFLICT');
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryBalances:{P:2}},expectedRevision:Number(fresh.revision)}),200);
    const newState=check(await api('admin','/store/settings/main'),200).data;
    assert.equal(newState.recoveryBalances.P,2);
    assert.deepEqual(newState.recoveryLedger,final.recoveryLedger);
    const cas=check(await api('admin','/store/settings/main'),200);
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryLedger:[{id:'forged-off',person:'P',delta:1,reason:'off-recover',atomicOff:true},...newState.recoveryLedger]},expectedRevision:Number(cas.revision)}),409,'RECOVERY_ATOMIC_REQUIRED');
    check(await api('admin','/store/settings/main','PUT',{payload:{recoveryLedger:[]},expectedRevision:Number(cas.revision)}),409,'RECOVERY_ATOMIC_REQUIRED');
    for(const changed of [{weekId:'2027-01-01'},{dayIndex:3},{shiftIndex:1},{createdAt:'2026-01-01T00:00:00.000Z'},{atomicOff:false,reason:'manual-correction'}]){
      const forged={...newState.recoveryLedger[0],...changed};
      check(await api('admin','/store/settings/main','PUT',{payload:{recoveryLedger:[forged]},expectedRevision:Number(cas.revision)}),409,'RECOVERY_ATOMIC_REQUIRED');
    }
    check(await api('admin','/store/settings/main','DELETE'),409,'RECOVERY_STALE');
    check(await api('admin','/store/settings/main','PUT',{payload:{warehouse:'FIXTURE NEWER'}}),200);
    const afterUnrelated=check(await api('admin','/store/settings/main'),200).data;
    assert.deepEqual(afterUnrelated.recoveryBalances,newState.recoveryBalances);
    assert.deepEqual(afterUnrelated.recoveryLedger,newState.recoveryLedger);
  });
  await t.test('#210 role privacy, own availability, legacy rows stay neutral, adjacency/overnight and race',async()=>{
    check(await api('admin','/availability'),403,'AVAILABILITY_FORBIDDEN');
    check(await api('locator','/availability'),403,'AVAILABILITY_FORBIDDEN');
    check(await api(null,'/availability'),401);
    const w='2027-05-03',legacyId=randomUUID(),id=randomUUID(),legacyStart='2027-05-03T08:00:00Z',legacyEnd='2027-05-03T10:00:00Z';
    // Simulate records created by the previously released employee KAMAG API.
    await db.query('INSERT INTO kamag_rates(owner_id,shift_grosz,overtime_hour_grosz) VALUES($1,41000,2000)',[ids.emp]);
    await db.query('INSERT INTO kamag_shifts(owner_id,id,person_key,starts_at,ends_at,shift_grosz,overtime_hour_grosz) VALUES($1,$2,$3,$4,$5,41000,2000)',[ids.emp,legacyId,'M',legacyStart,legacyEnd]);
    const old=(await db.query('SELECT * FROM kamag_shifts WHERE owner_id=$1 AND id=$2',[ids.emp,legacyId])).rows[0];
    check(await api('emp','/kamag'),403,'KAMAG_FORBIDDEN');
    check(await api('emp','/kamag/rates','PUT',{shiftGrosz:0,overtimeHourGrosz:0}),403,'KAMAG_FORBIDDEN');
    check(await save('emp',legacyId,planned(legacyStart,legacyEnd,1)),403,'KAMAG_FORBIDDEN');
    check(await deletePlan('emp',legacyId,1),403,'KAMAG_FORBIDDEN');
    check(await api('emp','/kamag/shifts/'+legacyId+'/corrections/'+randomUUID(),'PUT',{deltaGrosz:1,reason:'fixture'}),403,'KAMAG_FORBIDDEN');
    const mine=check(await api('emp','/availability?from='+w+'&to='+w),200);assert.deepEqual(mine,{personKey:'M',intervals:[]});
    const neutral=check(await api('admin','/kamag/unavailability?weekId='+w),200);
    assert.deepEqual(neutral.unavailable,[{personKey:'M',startsAt:'2027-05-03T08:00:00.000Z',endsAt:'2027-05-03T10:00:00.000Z'}]);
    assert.deepEqual((await db.query('SELECT * FROM kamag_shifts WHERE owner_id=$1 AND id=$2',[ids.emp,legacyId])).rows[0],old);
    check(await api('emp','/availability/'+id,'PUT',{startsAt:legacyEnd,endsAt:'2027-05-03T11:00:00Z',expectedRevision:0,personKey:'P'}),400,'INVALID_AVAILABILITY_INPUT');
    const p=planned(legacyEnd,'2027-05-03T11:00:00Z');
    const saved=check(await busy('emp',id,p),200).interval;
    assert.deepEqual(saved,{id,startsAt:'2027-05-03T10:00:00.000Z',endsAt:'2027-05-03T11:00:00.000Z',revision:1,cancelledAt:null});
    assert.deepEqual(check(await busy('emp',id,p),200).interval,saved);
    check(await busy('emp',id,planned(legacyEnd,'2027-05-03T12:00:00Z')),409,'REVISION_CONFLICT');
    check(await deleteBusy('other',id,1),404,'AVAILABILITY_NOT_FOUND');
    assert.deepEqual(check(await api('other','/availability?from='+w+'&to='+w),200).intervals,[]);
    check(await putMain(w,schedule(w,{[slotKey(w)]:slot('M','12:00','22:00')})),409,'KAMAG_COLLISION');
    check(await busy('emp',id,planned('2027-05-03T10:00:00Z','2027-05-03T12:00:00Z',1)),200);
    check(await deleteBusy('emp',id,2),200);
    assert.deepEqual(check(await api('admin','/kamag/unavailability?weekId='+w),200).unavailable,neutral.unavailable);
    const raceDay='2027-05-10',rId=randomUUID();
    const results=await Promise.all([busy('emp',rId,planned(iso(raceDay,'08:00'),iso(raceDay,'10:00'))),putMain(raceDay,schedule(raceDay,{[slotKey(raceDay)]:slot('M','10:00','20:00')}))]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409],JSON.stringify(results));
    const sunday='2027-05-16',mon='2027-05-17',overnightId=randomUUID();
    check(await busy('emp',overnightId,planned(iso(sunday,'23:00'),iso(mon,'03:00'))),200);
    check(await putMain(mon,schedule(mon,{[slotKey(mon)]:slot('M','04:00','14:00')})),409,'KAMAG_COLLISION');
    check(await putMain(mon,schedule(mon,{[slotKey(mon)]:slot('M','05:00','15:00')})),200);
    const own=check(await api('emp','/availability?from='+mon+'&to='+mon),200);
    assert.ok(own.intervals.some(x=>x.id===overnightId));
    check(await api('emp','/availability?from='+mon),400,'INVALID_AVAILABILITY_INPUT');
    check(await api('admin','/store/employee_availability'),400);
    // Session was authenticated before waiting for the common lock. Revoke
    // the employee while locked and require the queued request to re-read DB role.
    const holding=await db.connect(),queuedId=randomUUID();
    let queued;
    try{
      await holding.query('BEGIN');
      await holding.query('SELECT pg_advisory_xact_lock($1)',[824756130]);
      queued=busy('other',queuedId,planned('2027-06-01T08:00:00Z','2027-06-01T10:00:00Z'));
      let waiting=false;
      for(let i=0;i<60&&!waiting;i++){
        waiting=(await holding.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=824756130 AND NOT granted) AS waiting")).rows[0].waiting;
        if(!waiting)await delay(20);
      }
      assert.equal(waiting,true);
      await holding.query('UPDATE users SET disabled=true WHERE id=$1',[ids.other]);
      await holding.query('COMMIT');
      check(await queued,403,'AVAILABILITY_FORBIDDEN');
      assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM employee_availability WHERE owner_id=$1 AND id=$2',[ids.other,queuedId])).rows[0].n,0);
    }finally{
      try{await holding.query('ROLLBACK');}catch{}
      holding.release();
      if(queued)await queued.catch(()=>{});
    }
  });
  await t.test('canonical delete permanently suppresses legacy reimport; user mapping protected',async()=>{
    const w='2027-03-08',body=schedule(w,{[slotKey(w)]:slot('P','08:00','18:00')});
    await db.query('INSERT INTO schedules(week_id,payload) VALUES($1,$2)',[w,body]);
    check(await putMain(w,body),200);
    check(await api('admin','/store/schedules/'+w,'DELETE'),200);
    check(await save('admin',randomUUID(),winterDay(w)),200);
    await stop();await start();
    assert.equal(check(await api('admin','/schedules/'+w),200).schedule,null);
    check(await api('admin','/users/'+ids.emp,'PATCH',{personKey:'P'}),409,'KAMAG_BINDING_CONFLICT');
    const empPlan=randomUUID();check(await busy('emp',empPlan,planned('2027-04-05T08:00:00Z','2027-04-05T10:00:00Z')),200);
    check(await api('admin','/users/'+ids.emp,'PATCH',{personKey:'L'}),409,'KAMAG_BINDING_CONFLICT');
    check(await api('admin','/users/'+ids.emp,'DELETE'),200);
    check(await api('emp','/kamag'),401);
  });

  await t.test('explicit 8h main projection protects KAMAG day/night, overnight, DST adjacency and concurrent writers',async()=>{
    const full8={hours:8,times:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'}};
    const w='2031-01-06',a=slotKey(w),main=schedule(w,{[a]:{person:'P',warehouse:'FIXTURE'}},{hours:8});
    check(await putMain(w,main),200);
    const overlapId=randomUUID();check(await save('admin',overlapId,winterDay(w)),409,'KAMAG_COLLISION');
    const goodId=randomUUID(),night=winterNight(w,'2031-01-07');
    const saved=check(await save('admin',goodId,night),200).shift;
    assert.equal(saved.startsAt,night.startsAt.replace('Z','.000Z'));assert.equal(saved.shiftGrosz,45000);
    const before=check(await api('admin','/schedules/'+w),200).schedule;
    const colliding=slot('P','18:00','02:00');
    check(await api('admin','/schedules/'+w+'/patch','PATCH',{slots:{[a]:colliding},expectedSlots:main.shifts}),409,'KAMAG_COLLISION');
    assert.deepEqual(check(await api('admin','/schedules/'+w),200).schedule,before);
    const w2='2031-01-13',a2=slotKey(w2),overnight=schedule(w2,{[a2]:slot('P','22:00','06:00')},full8);
    check(await putMain(w2,overnight),200);
    check(await save('admin',randomUUID(),winterNight(w2,'2031-01-14')),409,'KAMAG_COLLISION');
    check(await save('admin',randomUUID(),winterDay('2031-01-14')),200);
    for(const [week,day,next,start,end] of [
      ['2028-03-20','2028-03-25','2028-03-26','2028-03-26T06:00+02:00','2028-03-26T18:00+02:00'],
      ['2028-10-23','2028-10-28','2028-10-29','2028-10-29T06:00+01:00','2028-10-29T18:00+01:00']
    ]){
      const custom={hours:8,times:{s1:'22:00',e1:'06:00',s2:'06:00',e2:'14:00'}};
      check(await putMain(week,schedule(week,{[slotKey(day)]:{person:'P'}},custom)),200);
      check(await save('admin',randomUUID(),planned(start,end)),200);
    }
    const race='2031-01-27',raceMain=schedule(race,{[slotKey(race)]:{person:'P'}},full8);
    const raceId=randomUUID(),results=await Promise.all([putMain(race,raceMain),save('admin',raceId,winterDay(race))]);
    assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);assert.equal(results.find(x=>x.status===409).json.error,'KAMAG_COLLISION');
    const stored=!!check(await api('admin','/schedules/'+race),200).schedule;
    const storedK=(await db.query('SELECT count(*)::int AS n FROM kamag_shifts WHERE id=$1',[raceId])).rows[0].n;
    assert.equal(Number(stored)+storedK,1);
    check(await save('admin',randomUUID(),planned('2031-02-03T06:00+01:00','2031-02-03T14:00+01:00')),400,'INVALID_KAMAG_PLAN');
  });
  await t.test('8h malformed or missing explicit week system remains unavailable on relevant dates',async()=>{
    const w='2031-02-10',bad='2031-02-17',doc={weekId:w,shifts:{[slotKey(w)]:{person:'P'}}};
    const prior=(await db.query("SELECT payload FROM documents WHERE collection_name='settings' AND doc_id='main'")).rows[0].payload;
    try{
      await db.query("UPDATE documents SET payload=payload || $1::jsonb WHERE collection_name='settings' AND doc_id='main'",[{hours:8}]);
      await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('schedules',$1,$2)",[w,doc]);
      check(await save('admin',randomUUID(),winterDay(w)),409,'KAMAG_MAIN_UNAVAILABLE');
      await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('schedules',$1,$2)",[bad,schedule(bad,{[slotKey(bad)]:slot('P','06:00','16:00')},{hours:8})]);
      check(await save('admin',randomUUID(),winterDay(bad)),409,'KAMAG_MAIN_UNAVAILABLE');
    }finally{
      await db.query("DELETE FROM documents WHERE collection_name='schedules' AND doc_id IN ($1,$2)",[w,bad]);
      await db.query("UPDATE documents SET payload=$1 WHERE collection_name='settings' AND doc_id='main'",[prior]);
    }
  });

  await t.test('globally ambiguous main snapshot still adjudicates concrete safe dates, rejects uncertain and occupied dates',async()=>{
    // Legacy persisted settings differ from the default, with a configless
    // canonical assignment. Fixtures are isolated in this test schema only.
    const ambiguous='2029-01-01',known='2029-01-15',free='2029-01-22';
    await db.query("UPDATE documents SET payload=payload || $1::jsonb WHERE collection_name='settings' AND doc_id='main'",[{hours:12,times:{12:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}}}]);
    for(const [w,payload] of [[ambiguous,{config:null,shifts:{[slotKey(ambiguous)]:{person:'P',warehouse:'FIXTURE'}}}],[known,{config:{hours:12},shifts:{[slotKey(known)]:slot('P','08:00','20:00')}}]]){
      await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('schedules',$1,$2)",[w,payload]);
    }
    const before=check(await api('admin','/kamag'),200);
    assert.equal(before.personKey,'P');assert.ok(before.rates);
    assert.equal(before.mainUnavailable,true);assert.equal(before.mainShifts,null);
    const uncertainId=randomUUID(),collisionId=randomUUID(),okId=randomUUID();
    check(await save('admin',uncertainId,winterDay(ambiguous)),409,'KAMAG_MAIN_UNAVAILABLE');
    check(await save('admin',collisionId,winterDay(known)),409,'KAMAG_COLLISION');
    check(await save('admin',okId,winterDay(free)),200);
    check(await save('admin',randomUUID(),winterDay(free)),409,'KAMAG_COLLISION');
    const after=check(await api('admin','/kamag'),200);
    assert.equal(after.mainUnavailable,true);assert.equal(after.mainShifts,null);
    assert.equal(after.shifts.length,before.shifts.length+1);
    assert.equal(after.shifts.find(s=>s.id===okId).startsAt,'2029-01-22T05:00:00.000Z');
    assert.ok(!after.shifts.some(s=>[uncertainId,collisionId].includes(s.id)));
  });

  await t.test('KAMAG planned D/N only; DST and legacy actual-only remain compatible',async()=>{
    const arbitrary=randomUUID();
    check(await save('admin',arbitrary,planned('2030-01-07T08:00:00+01:00','2030-01-07T20:00:00+01:00')),400,'INVALID_KAMAG_PLAN');
    assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM kamag_shifts WHERE id=$1',[arbitrary])).rows[0].n,0);
    for(const [a,b,hours] of [
      ['2027-03-27T18:00+01:00','2027-03-28T06:00+02:00',11],
      ['2027-10-30T18:00+02:00','2027-10-31T06:00+01:00',13],
      ['2029-12-31T18:00+01:00','2030-01-01T06:00+01:00',12]
    ]){
      const id=randomUUID(),body=planned(a,b);
      const shift=check(await save('admin',id,body),200).shift;
      assert.equal((Date.parse(shift.endsAt)-Date.parse(shift.startsAt))/3600000,hours);
      assert.equal(shift.overtimeMinutes,0);assert.equal(shift.shiftGrosz,45000);
      assert.deepEqual(check(await save('admin',id,body),200).shift,shift);
      check(await save('admin',randomUUID(),body),409,'KAMAG_COLLISION');
    }
    const currentId=randomUUID(),current=planned('2030-01-07T06:00+01:00','2030-01-07T18:00+01:00');
    check(await save('admin',currentId,current),200);
    check(await save('admin',currentId,planned('2030-01-07T07:00+01:00','2030-01-07T19:00+01:00',1)),400,'INVALID_KAMAG_PLAN');
    const changed=check(await save('admin',currentId,planned('2030-01-07T18:00+01:00','2030-01-08T06:00+01:00',1)),200).shift;
    assert.equal(changed.revision,2);
    const legacyId=randomUUID(),legacy=planned('2030-01-14T08:00+01:00','2030-01-14T10:00+01:00');
    await insertLegacyPlan(legacyId,legacy.startsAt,legacy.endsAt);
    check(await save('admin',legacyId,planned('2030-01-14T06:00+01:00','2030-01-14T18:00+01:00',1)),409,'KAMAG_LEGACY_PLAN_LOCKED');
    const settled=check(await save('admin',legacyId,{...legacy,expectedRevision:1,actualStartsAt:'2030-01-14T08:15+01:00',actualEndsAt:'2030-01-14T10:15+01:00',overtimeMinutes:15}),200).shift;
    assert.equal(settled.startsAt,'2030-01-14T07:00:00.000Z');assert.equal(settled.endsAt,'2030-01-14T09:00:00.000Z');
    assert.equal(settled.actualStartsAt,'2030-01-14T07:15:00.000Z');assert.equal(settled.overtimeMinutes,15);
    check(await api('admin','/kamag/shifts/'+legacyId+'/corrections/'+randomUUID(),'PUT',{deltaGrosz:100,reason:'fixture'}),200);
    check(await deletePlan('admin',legacyId,2),409,'KAMAG_SETTLED');
    const cancelId=randomUUID();await insertLegacyPlan(cancelId,'2030-01-21T08:00+01:00','2030-01-21T10:00+01:00');
    check(await deletePlan('admin',cancelId,1),200);
    const all=check(await api('admin','/kamag'),200).shifts;
    assert.ok(all.find(s=>s.id===cancelId).cancelledAt);
    assert.equal(all.find(s=>s.id===legacyId).startsAt,'2030-01-14T07:00:00.000Z');
  });

});
