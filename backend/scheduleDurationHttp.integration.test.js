import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

// Never accept a generic DATABASE_URL or connection-string overrides; the
// fixture creates and removes only its own random schema on the local test DB.
const safeDb=(()=>{
 try{
  const raw=process.env.GPS_TEST_DATABASE_URL;if(!raw)return null;const u=new URL(raw);
  if(!['postgres:','postgresql:'].includes(u.protocol)||!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.pathname!=='/grafik_pracy_test'||u.search||u.hash)return null;
  if(u.hostname==='localhost')u.hostname='127.0.0.1';
  return u;
 }catch{return null;}
})();
const hash=x=>createHash('sha256').update(x).digest('hex');
const cfg8={hours:8,times:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'}};
const cfg10={hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}};
const slot=(person,startTime,endTime)=>({person,startTime,endTime,warehouse:'FIXTURE'});
const key=(date,n=1)=>'shift_'+date+'_'+n;
const schedule=(week,shifts,config=cfg8)=>({weekId:week,shifts,config});
const fixtures=week=>({a:key(week),b:key(week,2)});
test('B1 real HTTP on isolated PostgreSQL: primary PUT/PATCH complete candidate, history and concurrency', {skip:!safeDb,timeout:120000},async t=>{
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
 const schema='duration_test_'+randomUUID().replaceAll('-','');
 await pool.query('CREATE SCHEMA '+schema);
 const local=new URL(safeDb);local.searchParams.set('sslmode','disable');local.searchParams.set('options','-c search_path='+schema);local.searchParams.set('application_name',schema);
 const db=new pg.Pool({connectionString:local.toString(),ssl:false});
 let child;
 t.after(async()=>{
  if(child&&child.exitCode===null){child.kill();await Promise.race([new Promise(r=>child.once('exit',r)),delay(4000)]);}
  await db.end();await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();
 });
 const port=await new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
 let log='',started=false;
 child=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:local.toString(),PORT:String(port),TZ:'UTC'}});
 child.stdout.on('data',v=>log+=v);child.stderr.on('data',v=>log+=v);
 for(let i=0;i<150;i++){if(child.exitCode!==null)throw Error('local fixture server exited '+log);try{if((await fetch('http://127.0.0.1:'+port+'/api/health')).ok){started=true;break;}}catch{}await delay(60);}
 assert.ok(started,'local fixture did not start '+log);
 const admin=randomUUID(),emp=randomUUID(),adminToken=randomUUID(),empToken=randomUUID();
 for(const [id,role,person,token] of [[admin,'admin','',adminToken],[emp,'employee','M',empToken]]){
  await db.query('INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,$3,$4,$5,$6)',[id,id+'@fixture.invalid','fixture',role,role,person]);
  await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(token),id]);
 }
 async function api(path,method='GET',body,token=adminToken){
  const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
  const r=await fetch('http://127.0.0.1:'+port+'/api'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,json:await r.json()};
 }
 const check=(r,status,error)=>{assert.equal(r.status,status,JSON.stringify(r.json));if(error)assert.equal(r.json.error,error);return r.json;};
 const put=(week,payload,token=adminToken)=>api('/schedules/'+week,'PUT',{payload},token);
 const patch=(week,body,token=adminToken)=>api('/schedules/'+week+'/patch','PATCH',body,token);
 const row=async week=>(await db.query("SELECT payload,revision::int AS revision,updated_at,updated_by FROM documents WHERE collection_name='schedules' AND doc_id=$1",[week])).rows[0]??null;
 const seed=async(week,p)=>db.query("INSERT INTO documents(collection_name,doc_id,payload,revision,updated_by) VALUES('schedules',$1,$2,7,$3)",[week,p,admin]);
 const mixed=week=>{const {a,b}=fixtures(week);return schedule(week,{[a]:slot('P','06:00','16:00'),[b]:slot('M','18:00','06:00')});};
 const repaired=week=>{const {a,b}=fixtures(week);return schedule(week,{[a]:slot('P','06:00','14:00'),[b]:slot('M','22:00','06:00')});};
 await t.test('authorization, new documents, and invalid PUT rollback',async()=>{
  const week='2027-01-04',bad=mixed(week),valid=repaired(week);
  check(await put(week,bad,null),401,'AUTH_REQUIRED');check(await put(week,bad,empToken),403,'ADMIN_REQUIRED');
  check(await put(week,bad),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.equal(await row(week),null);
  const missing={weekId:week,shifts:valid.shifts};check(await put(week,missing),400,'SCHEDULE_SYSTEM_REQUIRED');assert.equal(await row(week),null);
  check(await put(week,valid),200);const before=await row(week);assert.equal(before.revision,1);
  check(await put(week,bad),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.deepEqual(await row(week),before);
 });
 await t.test('PATCH expected conflicts before validation, placeholder and complete rollback',async()=>{
  const week='2027-01-11',{a,b}=fixtures(week),valid=repaired(week),bad=mixed(week);
  check(await patch(week,{createIfMissing:true,slots:bad.shifts,expectedSlots:{},config:cfg8}),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.equal(await row(week),null);
  check(await patch(week,{createIfMissing:true,slots:valid.shifts,expectedSlots:{}}),400,'SCHEDULE_SYSTEM_REQUIRED');assert.equal(await row(week),null);
  check(await patch(week,{createIfMissing:true,slots:valid.shifts,expectedSlots:{},config:cfg8}),200);
  const before=await row(week);
  check(await patch(week,{slots:{[a]:bad.shifts[a]},expectedSlots:{[a]:{person:'STALE'}}}),409,'SCHEDULE_FIELD_CONFLICT');
  check(await patch(week,{slots:{[a]:bad.shifts[a]},expectedSlots:{[a]:valid.shifts[a]}}),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  assert.deepEqual(await row(week),before);
 });
 await t.test('historic read unchanged; unrelated PUT/PATCH allowed, partial repair rejected, complete atomic repair accepted',async()=>{
  const week='2027-01-18',{a,b}=fixtures(week),old=mixed(week);await seed(week,old);
  assert.deepEqual(check(await api('/schedules/'+week),200).schedule.payload,old);
  const unrelated={...old,shifts:{...old.shifts,[a]:{...old.shifts[a],warehouse:'DC2',actualMinutes:1000,locked:true}}};
  check(await put(week,unrelated),200);
  const changed={...unrelated.shifts[b],warehouse:'DC1',manual:true};
  check(await patch(week,{slots:{[b]:changed},expectedSlots:{[b]:unrelated.shifts[b]}}),200);
  const before=await row(week),fixedA={...unrelated.shifts[a],endTime:'14:00'},fixedB={...changed,startTime:'22:00',endTime:'06:00'};
  check(await patch(week,{slots:{[a]:fixedA},expectedSlots:{[a]:unrelated.shifts[a]}}),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  check(await put(week,{...unrelated,shifts:{[a]:fixedA,[b]:changed}}),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  assert.deepEqual(await row(week),before);
  check(await patch(week,{slots:{[a]:fixedA,[b]:fixedB},expectedSlots:{[a]:unrelated.shifts[a],[b]:changed}}),200);
  const after=await row(week);assert.equal(after.revision,before.revision+1);assert.deepEqual(after.payload.shifts,{[a]:fixedA,[b]:fixedB});
 });
 await t.test('existing availability collision still rolls back valid-duration PUT and PATCH',async()=>{
  const week='2027-01-25',a=key(week);await db.query('INSERT INTO employee_availability(owner_id,id,person_key,starts_at,ends_at) VALUES($1,$2,$3,$4,$5)',[emp,randomUUID(),'M',week+'T06:00:00Z',week+'T08:00:00Z']);
  const conflict=schedule(week,{[a]:slot('M','06:00','16:00')},cfg10);
  check(await put(week,conflict),409,'KAMAG_COLLISION');assert.equal(await row(week),null);
  const dual=schedule(week,{[a]:slot('M','06:00','14:00')},cfg10); // both collision and invalid duration
  check(await put(week,dual),409,'KAMAG_COLLISION');assert.equal(await row(week),null);
  check(await patch(week,{createIfMissing:true,slots:conflict.shifts,expectedSlots:{},config:cfg10}),409,'KAMAG_COLLISION');assert.equal(await row(week),null);
  // Explicit valid 8h main is now evaluated against the same protection.
  const conflict8=schedule(week,{[a]:slot('M','06:00','14:00')},cfg8);
  check(await put(week,conflict8),409,'KAMAG_COLLISION');assert.equal(await row(week),null);
  const adjacent8=schedule(week,{[a]:slot('M','09:00','17:00')},cfg8);
  check(await put(week,adjacent8),200);const before8=await row(week);
  check(await patch(week,{slots:conflict8.shifts,expectedSlots:adjacent8.shifts}),409,'KAMAG_COLLISION');
  assert.deepEqual(await row(week),before8);
  const goodAvailability=randomUUID(),badAvailability=randomUUID();
  check(await api('/availability/'+goodAvailability,'PUT',{startsAt:week+'T16:00:00Z',endsAt:week+'T17:00:00Z',expectedRevision:0},empToken),200);
  check(await api('/availability/'+badAvailability,'PUT',{startsAt:week+'T14:00:00Z',endsAt:week+'T15:00:00Z',expectedRevision:0},empToken),409,'KAMAG_COLLISION');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM employee_availability WHERE id=$1',[badAvailability])).rows[0].n,0);
  check(await api('/availability/'+goodAvailability,'DELETE',{expectedRevision:1},empToken),200);
 });
 // Queue actual HTTP calls behind the same transaction advisory lock, with
 // wait observation restricted to this random schema's application name.
 async function ordered(first,second){
  const hold=await db.connect();let p1,p2,committed=false;
  async function waitFor(n){for(let i=0;i<200;i++){
    const r=await db.query("SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND NOT l.granted AND l.objid=824756130 AND a.application_name=$1",[schema]);
    if(r.rows[0].n>=n)return;await delay(25);
   }throw Error('expected local HTTP advisory lock queue not observed');}
  try{
   await hold.query('BEGIN');await hold.query('SELECT pg_advisory_xact_lock($1)',[824756130]);
   p1=first();await waitFor(1);p2=second();await waitFor(2);
   await hold.query('COMMIT');committed=true;return await Promise.all([p1,p2]);
  }finally{if(!committed){try{await hold.query('ROLLBACK');}catch{}}hold.release();if(p1||p2)await Promise.allSettled([p1,p2].filter(Boolean));}
 }
 await t.test('queued PUT then historical-invalid PUT sees freshly repaired prior, rejects regression',async()=>{
  const week='2027-02-01',old=mixed(week),valid=repaired(week);await seed(week,old);
  const [first,second]=await ordered(()=>put(week,valid),()=>put(week,{...old,comment:'unrelated historic edit'}));
  check(first,200);check(second,400,'SCHEDULE_SHIFT_DURATION_MISMATCH');const after=await row(week);assert.equal(after.revision,8);assert.deepEqual(after.payload,valid);
 });
 await t.test('queued PUT then PATCH sees fresh revision/conflict rather than stale legacy allowance',async()=>{
  const week='2027-02-08',{a}=fixtures(week),old=mixed(week),valid=repaired(week);await seed(week,old);
  const [first,second]=await ordered(()=>put(week,valid),()=>patch(week,{slots:{[a]:{...old.shifts[a],warehouse:'DC1'}},expectedSlots:{[a]:old.shifts[a]}}));
  check(first,200);check(second,409,'SCHEDULE_FIELD_CONFLICT');const after=await row(week);assert.equal(after.revision,8);assert.deepEqual(after.payload,valid);
 });

 // B2a proposal approval exercises the same shared transaction boundary.
 const proposal=(week,from='P',to='M',extra={})=>({status:'pending',weekKey:week,fromDay:0,fromShift:1,toDay:0,toShift:2,fromExpectedPerson:from,toExpectedPerson:to,...extra});
 const seedProposal=async(week,p=proposal(week))=>{const id=randomUUID();await db.query("INSERT INTO documents(collection_name,doc_id,payload,revision,updated_by) VALUES('proposals',$1,$2,3,$3)",[id,p,admin]);return id;};
 const proposalRow=async id=>(await db.query("SELECT payload,revision::int AS revision,updated_at,updated_by FROM documents WHERE collection_name='proposals' AND doc_id=$1",[id])).rows[0]??null;
 const approve=(id,week,token=adminToken,extra={})=>api('/proposals/'+id+'/approve','POST',{weekId:week,fromKey:key(week),toKey:key(week,2),...extra},token);
 const vacant={person:null,warehouse:'FIXTURE'};
 await t.test('proposal authorization, stale and mismatch precedence; valid 8/10/12 swaps retain civil intervals and metadata',async()=>{
  for(const [week,config,ends] of [['2027-03-01',cfg8,['14:00','06:00']],['2027-03-08',cfg10,['16:00','06:00']],['2027-03-15',{hours:12},['18:00','06:00']]]){
   const {a,b}=fixtures(week),startB=({8:'22:00',10:'20:00',12:'18:00'})[config.hours],old=schedule(week,{[a]:{...slot('P','06:00',ends[0]),actualMinutes:30,locked:false},[b]:{...slot('M',startB,ends[1]),recovery:{fixture:true}}},config);await seed(week,old);
   const id=await seedProposal(week),before=await row(week),beforeP=await proposalRow(id);
   check(await approve(id,week,null),401,'AUTH_REQUIRED');check(await approve(id,week,empToken),403,'ADMIN_REQUIRED');
   check(await approve(id,week,adminToken,{toKey:key('2027-03-22')}),400,'PROPOSAL_SLOT_MISMATCH');
   assert.deepEqual(await row(week),before);assert.deepEqual(await proposalRow(id),beforeP);
   const result=check(await approve(id,week),200),after=await row(week),afterP=await proposalRow(id);
   assert.equal(after.revision,8);assert.equal(afterP.revision,4);assert.equal(afterP.payload.status,'approved');
   assert.deepEqual(after.payload.shifts,{[a]:{...old.shifts[a],person:'M',manual:true},[b]:{...old.shifts[b],person:'P',manual:true}});
   assert.deepEqual(result.schedule,after.payload);check(await approve(id,week),409,'PROPOSAL_NOT_PENDING');
   assert.deepEqual(await row(week),after);assert.deepEqual(await proposalRow(id),afterP);
  }
 });
 await t.test('proposal may preserve exact historical incompatible assignments, but cannot move a missing-system plan to a new slot',async()=>{
  const w='2027-03-22',{a,b}=fixtures(w),old=mixed(w);await seed(w,old);
  const approved=await seedProposal(w);check(await approve(approved,w),200);const after=await row(w);
  assert.equal(after.payload.shifts[a].person,'M');assert.equal(after.payload.shifts[b].person,'P');
  assert.equal(after.payload.shifts[a].endTime,'16:00');assert.equal(after.payload.shifts[b].endTime,'06:00');
  const week='2027-03-29',keys=fixtures(week),missing={weekId:week,shifts:{[keys.a]:{person:'P',warehouse:'FIXTURE'},[keys.b]:vacant}};await seed(week,missing);
  const id=await seedProposal(week,proposal(week,'P',null)),before=await row(week),beforeP=await proposalRow(id);
  check(await approve(id,week),400,'SCHEDULE_SYSTEM_REQUIRED');assert.deepEqual(await row(week),before);assert.deepEqual(await proposalRow(id),beforeP);
 });
 await t.test('approval collision takes precedence and transaction rolls back schedule and suggestion',async()=>{
  const week='2027-04-05',{a,b}=fixtures(week),old=schedule(week,{[a]:slot('P','06:00','14:00'),[b]:slot('M','18:00','04:00')},cfg10);
  await seed(week,old);await db.query('INSERT INTO employee_availability(owner_id,id,person_key,starts_at,ends_at) VALUES($1,$2,$3,$4,$5)',[emp,randomUUID(),'M',week+'T06:00:00Z',week+'T08:00:00Z']);
  const id=await seedProposal(week),before=await row(week),beforeP=await proposalRow(id);
  check(await approve(id,week),409,'KAMAG_COLLISION');assert.deepEqual(await row(week),before);assert.deepEqual(await proposalRow(id),beforeP);
 });
 await t.test('queued PUT/PATCH and two approvals cannot overwrite fresh state',async()=>{
  for(const [index,week] of ['2027-04-12','2027-04-19','2027-04-26'].entries()){
   const {a,b}=fixtures(week),old=repaired(week);await seed(week,old);
   const id=await seedProposal(week),same=await seedProposal(week),beforeP=await proposalRow(id);
   const changed={...old.shifts[a],person:'Q'},first=index===0?()=>put(week,{...old,shifts:{...old.shifts,[a]:changed}}):index===1?()=>patch(week,{slots:{[a]:changed},expectedSlots:{[a]:old.shifts[a]}}):()=>approve(same,week);
   const [one,two]=await ordered(first,()=>approve(id,week));check(one,200);check(two,409,'PROPOSAL_STALE');
   assert.deepEqual(await proposalRow(id),beforeP);const after=await row(week);assert.equal(after.revision,8);assert.equal(after.payload.shifts[a].person,index===2?'M':'Q');
  }
 });

 const storePut=(collection,id,payload,merge=false,expectedRevision,token=adminToken)=>api('/store/'+collection+'/'+id+'?merge='+String(merge),'PUT',{payload,...(expectedRevision===undefined?{}:{expectedRevision})},token);
 const storePost=(collection,payload,token=adminToken)=>api('/store/'+collection,'POST',{payload},token);
 const storeDelete=(collection,id,token=adminToken)=>api('/store/'+collection+'/'+id,'DELETE',undefined,token);
 const generic=async(collection,id)=>(await db.query("SELECT payload,revision::int AS revision,updated_at,updated_by FROM documents WHERE collection_name=$1 AND doc_id=$2",[collection,id])).rows[0]??null;
 await t.test('generic schedule PUT authorization, replacement, merge, explicit revision, creation and rollback',async()=>{
  const week='2027-05-03',old=repaired(week),bad=mixed(week),{a}=fixtures(week);
  check(await storePut('schedules',week,bad,false,undefined,null),401,'AUTH_REQUIRED');
  check(await storePut('schedules',week,bad,false,undefined,empToken),403,'STORE_WRITE_FORBIDDEN');
  check(await storePut('schedules',week,bad,false,0),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.equal(await row(week),null);
  check(await storePut('schedules',week,{weekId:week,shifts:old.shifts},false,0),400,'SCHEDULE_SYSTEM_REQUIRED');assert.equal(await row(week),null);
  check(await storePut('schedules',week,old,false,0),200);const before=await row(week);
  check(await storePut('schedules',week,bad,false,7),409,'REVISION_CONFLICT');
  check(await storePut('schedules',week,bad,false,-1),400,'INVALID_REVISION');
  check(await storePut('schedules',week,bad),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  check(await storePut('schedules',week,{shifts:{...old.shifts,[a]:bad.shifts[a]}},true,1),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  assert.deepEqual(await row(week),before);
  check(await storePut('schedules',week,{comment:'fixture'},true,1),200);assert.deepEqual((await row(week)).payload,{...old,comment:'fixture'});
 });
 await t.test('generic schedule historical unchanged and full repair; deletion/recreation never inherits waiver',async()=>{
  const week='2027-05-10',old=mixed(week),valid=repaired(week),{a,b}=fixtures(week);await seed(week,old);
  check(await storePut('schedules',week,{comment:'historic'},true,7),200);
  const after=await row(week);
  check(await storePut('schedules',week,{shifts:{[a]:valid.shifts[a],[b]:old.shifts[b]}},true,8),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  assert.deepEqual(await row(week),after);
  check(await storePut('schedules',week,valid,false,8),200);assert.deepEqual((await row(week)).payload,valid);
  check(await storeDelete('schedules',week),200);assert.equal(await row(week),null);
  check(await storePut('schedules',week,old,false,0),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.equal(await row(week),null);
  check(await storePut('schedules',week,valid,false,0),200);assert.deepEqual((await row(week)).payload,valid);
 });
 await t.test('generic POST valid plan and missing/invalid plan rollback; unrelated store unchanged',async()=>{
  const week='2027-05-17',a=key(week),valid=schedule(week,{[a]:slot('Q','06:00','14:00')});
  const bad={...valid,shifts:{[a]:slot('Q','06:00','16:00')}};
  const count=async()=>(await db.query("SELECT count(*)::int AS n FROM documents WHERE collection_name='schedules'")).rows[0].n;
  const before=await count();check(await storePost('schedules',bad,empToken),403,'STORE_WRITE_FORBIDDEN');
  check(await storePost('schedules',bad),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  check(await storePost('schedules',{weekId:week,shifts:valid.shifts}),400,'SCHEDULE_SYSTEM_REQUIRED');assert.equal(await count(),before);
  const created=check(await storePost('schedules',valid),201);assert.deepEqual((await row(created.id)).payload,valid);assert.equal(await count(),before+1);
  check(await storeDelete('schedules',created.id),200);
  const unrelated={...bad,uid:emp};const rec=check(await storePost('whatsappReports',unrelated,empToken),201);
  assert.deepEqual((await generic('whatsappReports',rec.id)).payload,unrelated);
  check(await storePut('whatsappReports',rec.id,{note:'fixture'},true,1,empToken),403,'STORE_WRITE_FORBIDDEN');
  check(await storePut('whatsappReports',rec.id,{note:'fixture'},true,1),200);
  assert.deepEqual((await generic('whatsappReports',rec.id)).payload,{...unrelated,note:'fixture'});
  check(await storeDelete('whatsappReports',rec.id,empToken),403,'STORE_WRITE_FORBIDDEN');
  check(await storeDelete('whatsappReports',rec.id),200);
 });
 await t.test('generic collision priority and concurrent primary PUT/PATCH/approval see latest committed week',async()=>{
  const w='2027-05-24',a=key(w);await db.query('INSERT INTO employee_availability(owner_id,id,person_key,starts_at,ends_at) VALUES($1,$2,$3,$4,$5)',[emp,randomUUID(),'M',w+'T06:00:00Z',w+'T08:00:00Z']);
  const conflict=schedule(w,{[a]:slot('M','06:00','14:00')},cfg10);
  check(await storePut('schedules',w,conflict),409,'KAMAG_COLLISION');assert.equal(await row(w),null);
  for(const [index,week] of ['2027-05-31','2027-06-07','2027-06-14'].entries()){
   const old=mixed(week),valid=repaired(week),{a,b}=fixtures(week);await seed(week,old);
   const id=await seedProposal(week),beforeP=await proposalRow(id);
   const first=index===0?()=>put(week,valid):index===1?()=>patch(week,{slots:valid.shifts,expectedSlots:old.shifts}):()=>approve(id,week);
   const second=()=>storePut('schedules',week,{...old,comment:'historic'},false,index===2?7:undefined);
   const [one,two]=await ordered(first,second);check(one,200);
   check(two,index===2?409:400,index===2?'REVISION_CONFLICT':'SCHEDULE_SHIFT_DURATION_MISMATCH');
   const after=await row(week);assert.equal(after.revision,8);
   if(index===2){assert.equal(after.payload.shifts[a].person,'M');assert.equal(after.payload.shifts[b].person,'P');assert.equal((await proposalRow(id)).payload.status,'approved');}
   else{assert.equal(after.payload.shifts[a].endTime,'14:00');assert.deepEqual(await proposalRow(id),beforeP);}
  }
 });

 await t.test('legacy multiweek generic main preserves only exact history and atomically rejects one invalid changed week',async()=>{
  const w1='2027-06-21',w2='2027-06-28',w3='2027-07-05',old={weeks:{[w1]:[{shifts:[slot('Q','06:00','16:00'),slot('R','18:00','06:00')]}],[w2]:[{shifts:[slot('Q','06:00','14:00')]}]},weekConfigs:{[w1]:cfg8,[w2]:cfg8},hours:10,comment:'history'};
  await seed('main',old);const first=await row('main');
  check(await storePut('schedules','main',{comment:'readable'},true,7),200);const before=await row('main');
  assert.deepEqual(before.payload,{...old,comment:'readable'});
  const repair={...before.payload.weeks,[w1]:[{shifts:[slot('Q','06:00','14:00'),slot('R','22:00','06:00')]}]};
  const bad={...repair,[w2]:[{shifts:[slot('Q','06:00','16:00')]}]};
  check(await storePut('schedules','main',{weeks:bad},true,8),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');
  assert.deepEqual(await row('main'),before);
  check(await storePut('schedules','main',{weeks:{...repair,[w3]:[{shifts:[{person:'Q'}]}]}},true,8),400,'SCHEDULE_SYSTEM_REQUIRED');assert.deepEqual(await row('main'),before);
  check(await storePut('schedules','main',{weeks:[]},true,8),400,'SCHEDULE_PAYLOAD_INVALID');assert.deepEqual(await row('main'),before);
  check(await storePut('schedules','main',{weeks:repair},true,8),200);
  const repairedMain=await row('main');assert.equal(repairedMain.revision,9);assert.deepEqual(repairedMain.payload.weeks,repair);assert.equal(repairedMain.payload.hours,10);
  check(await storePut('schedules','main',{weeks:{[w2]:repair[w2]},weekConfigs:{[w2]:cfg8}},true,9),200);
  assert.deepEqual((await row('main')).payload.weeks,{[w2]:repair[w2]});
  check(await storeDelete('schedules','main'),200);assert.equal(await row('main'),null);
  check(await storePut('schedules','main',old,false,0),400,'SCHEDULE_SHIFT_DURATION_MISMATCH');assert.equal(await row('main'),null);
  check(await storePost('schedules',old),400,'SCHEDULE_LEGACY_DOCUMENT_INVALID');
  check(await storePost('schedules',{config:cfg8,shifts:{[key(w1)]:slot('Q','06:00','14:00')}}),400,'SCHEDULE_WEEK_REQUIRED');
 });

 await t.test('generic schedule raw malformed or missing replacement payload cannot erase or create a plan',async()=>{
  const week='2027-07-12',valid=repaired(week);await seed(week,valid);const before=await row(week);
  const url='/store/schedules/'+week;
  check(await api(url+'?merge=false','PUT',{payload:null,expectedRevision:6}),409,'REVISION_CONFLICT');
  assert.deepEqual(await row(week),before);
  for(const payload of [null,false,0,'invalid',[],42]){
   for(const merge of [true,false]){
    check(await api(url+'?merge='+merge,'PUT',{payload,expectedRevision:7}),400,'SCHEDULE_PAYLOAD_INVALID');
    assert.deepEqual(await row(week),before);
   }
   check(await storePost('schedules',payload),400,'SCHEDULE_PAYLOAD_INVALID');
  }
  check(await api(url+'?merge=false','PUT',{expectedRevision:7}),400,'SCHEDULE_PAYLOAD_INVALID');
  assert.deepEqual(await row(week),before);
  const fresh='2027-07-19';check(await api('/store/schedules/'+fresh+'?merge=true','PUT',{expectedRevision:0}),400,'SCHEDULE_PAYLOAD_INVALID');assert.equal(await row(fresh),null);
  const beforeCount=(await db.query("SELECT count(*)::int AS n FROM documents WHERE collection_name='schedules'")).rows[0].n;
  check(await api('/store/schedules','POST',{}),400,'SCHEDULE_PAYLOAD_INVALID');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM documents WHERE collection_name='schedules'")).rows[0].n,beforeCount);
  // Missing merge payload on an existing valid plan retains prior meaning.
  check(await api(url+'?merge=true','PUT',{expectedRevision:7}),200);
  assert.deepEqual((await row(week)).payload,valid);
 });

 // C1 has its own synthetic state, after the previous isolated B1/B2a/B2b cases.
 const settingsRow=()=>generic('settings','main');
 const settingsPut=(payload,merge=true,expectedRevision)=>storePut('settings','main',payload,merge,expectedRevision);
 const baseSettings={hours:10,times:{8:cfg8.times,10:cfg10.times,12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}},note:'fixture'};
 const resetPlans=async()=>{
  await db.query("DELETE FROM documents WHERE collection_name IN ('schedules','settings')");
  await db.query('DELETE FROM schedules');await db.query('DELETE FROM kamag_schedule_tombstones');
  await db.query("INSERT INTO documents(collection_name,doc_id,payload,revision,updated_by) VALUES('settings','main',$1,7,$2)",[baseSettings,admin]);
 };
 const unresolved=week=>({weekId:week,shifts:{[key(week)]:{person:'Q',warehouse:'FIXTURE'}}});
 const customTimes={...baseSettings.times,10:{s1:'07:00',e1:'17:00',s2:'17:00',e2:'03:00'}};
 const assertSettingsSame=async before=>assert.deepEqual(await settingsRow(),before);
 await t.test('settings global hours/times cannot silently change an occupied unresolved plan; unchanged metadata and unused defaults allowed',async()=>{
  await resetPlans();const week='2027-08-02',old=unresolved(week);await seed(week,old);const planBefore=await row(week);
  const initial=await settingsRow();
  check(await settingsPut({hours:12},true,6),409,'REVISION_CONFLICT');
  check(await settingsPut({hours:12},true,7),409,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');await assertSettingsSame(initial);
  check(await settingsPut({times:customTimes},true,7),409,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');await assertSettingsSame(initial);
  check(await settingsPut({hours:12},false,7),409,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');await assertSettingsSame(initial);
  check(await settingsPut({note:'unrelated'},true,7),200);
  const nonactive={...baseSettings.times,12:{s1:'08:00',e1:'20:00',s2:'20:00',e2:'08:00'}};
  check(await settingsPut({times:nonactive},true,8),200);
  assert.deepEqual(await row(week),planBefore);
 });
 await t.test('fully explicit and empty weeks allow global change; missing config.times dashboard fallback remains protected',async()=>{
  await resetPlans();const week='2027-08-09',a=key(week);await seed(week,{weekId:week,config:{hours:10},shifts:{[a]:slot('Q','06:00','16:00')}});
  const before=await settingsRow();check(await settingsPut({times:customTimes},true,7),409,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');await assertSettingsSame(before);
  const explicit=schedule(week,{[a]:slot('Q','06:00','16:00')},cfg10);
  check(await put(week,explicit),200);const plan=await row(week);
  await seed('2027-08-16',{shifts:{'shift_2027-08-16_1':{person:null}}});
  check(await settingsPut({hours:12,times:customTimes},true,7),200);assert.deepEqual(await row(week),plan);
 });
 await t.test('settings delete and legacy SQL/main precedence/tombstones preserve historical effective signatures',async()=>{
  await resetPlans();const week='2027-08-23',old=unresolved(week);await db.query("UPDATE documents SET payload=$1 WHERE collection_name='settings' AND doc_id='main'",[{...baseSettings,hours:12}]);
  await db.query('INSERT INTO schedules(week_id,payload,revision,updated_by) VALUES($1,$2,7,$3)',[week,old,admin]);const before=await settingsRow();
  check(await storeDelete('settings','main'),409,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');await assertSettingsSame(before);
  await seed(week,schedule(week,{[key(week)]:slot('Q','06:00','18:00')},{hours:12,times:baseSettings.times[12]}));
  check(await storeDelete('settings','main'),200);assert.equal(await settingsRow(),null);
  await resetPlans();await db.query('INSERT INTO schedules(week_id,payload,revision,updated_by) VALUES($1,$2,7,$3)',[week,old,admin]);
  await db.query('INSERT INTO kamag_schedule_tombstones(week_id) VALUES($1)',[week]);
  check(await settingsPut({hours:12},true,7),200);
  await resetPlans();await seed('main',{hours:10,times:baseSettings.times,weeks:{[week]:[{shifts:[{person:'Q'}]}]},weekConfigs:{}});
  const mainBefore=await row('main'),before2=await settingsRow();
  check(await settingsPut({hours:12},true,7),409,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');await assertSettingsSame(before2);assert.deepEqual(await row('main'),mainBefore);
  await seed(week,schedule(week,{[key(week)]:slot('Q','06:00','16:00')},cfg10));
  check(await settingsPut({hours:12},true,7),200);
 });
 await t.test('settings and concurrent primary week repair see fresh serialized state, no history rewrite',async()=>{
  await resetPlans();const week='2027-09-06',old=unresolved(week);await seed(week,old);
  const verified=schedule(week,{[key(week)]:slot('Q','06:00','16:00')},cfg10);
  const [first,second]=await ordered(()=>put(week,verified),()=>settingsPut({hours:12},true,7));check(first,200);check(second,200);
  assert.equal((await settingsRow()).payload.hours,12);assert.deepEqual((await row(week)).payload,verified);
  await resetPlans();await seed(week,old);
  const [one,two]=await ordered(()=>settingsPut({hours:12},true,7),()=>put(week,verified));
  check(one,409,'SCHEDULE_SETTINGS_REPAIR_REQUIRED');check(two,200);assert.equal((await settingsRow()).payload.hours,10);assert.deepEqual((await row(week)).payload,verified);
 });

 await t.test('actual settings prior SQL uses one conditional read; unrelated and stale CAS never execute plan relation scans',async()=>{
  await resetPlans();const week='2027-09-13';await seed(week,unresolved(week));
  const source=await readFile(new URL('./server.js',import.meta.url),'utf8');
  const sql=/const SETTINGS_DURATION_SNAPSHOT_SQL=`([\s\S]*?)`;/.exec(source)?.[1];
  assert.ok(sql,'settings snapshot SQL missing');
  async function inspect(payload,revision){
   const params=['settings','main',false,true,JSON.stringify(payload),revision];
   const actual=await db.query(sql,params);
   const report=await db.query('EXPLAIN (ANALYZE,FORMAT JSON) '+sql,params);
   const aliases=new Map();
   const walk=node=>{if(node.Alias)aliases.set(node.Alias,Math.max(aliases.get(node.Alias)??0,node['Actual Loops']??0));for(const child of node.Plans??[])walk(child);};
   walk(report.rows[0]['QUERY PLAN'][0].Plan);
   for(const name of ['duration_docs','duration_legacy','duration_tombstones'])assert.ok(aliases.has(name),'missing conditional relation '+name);
   return {state:actual.rows[0].duration_state,loops:['duration_docs','duration_legacy','duration_tombstones'].map(name=>aliases.get(name))};
  }
  const irrelevant=await inspect({note:'metadata'},7);assert.equal(irrelevant.state,null);assert.deepEqual(irrelevant.loops,[0,0,0]);
  const stale=await inspect({hours:12},6);assert.equal(stale.state,null);assert.deepEqual(stale.loops,[0,0,0]);
  const changed=await inspect({hours:12},7);assert.ok(changed.state.documents.some(x=>x.doc_id===week));assert.ok(changed.loops.every(n=>n>0));
 });

 await t.test('existing KAMAG collision takes precedence over settings duration repair guard',async()=>{
  await resetPlans();const week='2027-09-20';await seed(week,{weekId:week,shifts:{[key(week,2)]:{person:'M'}}});
  await db.query('INSERT INTO employee_availability(owner_id,id,person_key,starts_at,ends_at) VALUES($1,$2,$3,$4,$5)',[emp,randomUUID(),'M','2027-09-21T02:00:00Z','2027-09-21T03:00:00Z']);
  const before=await settingsRow(),plan=await row(week);
  check(await settingsPut({hours:12},true,7),409,'KAMAG_COLLISION');await assertSettingsSame(before);assert.deepEqual(await row(week),plan);
 });
});
