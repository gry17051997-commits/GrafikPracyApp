import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {KamagError,UUID,kamagOwner,validRate,kamagPay,parseShift,rowIntervals,
  overlaps,isRosterPerson,mainPlan,publicMainPlan,validWeek,localWeekBounds,availabilityBounds,parseInstant,validateKamagPlan} from './kamagPolicy.js';

// All writers that can alter effective GP or KAMAG planning use this same
// transaction lock before their first read. Serializes cross-owner swaps,
// settings fallback and absent rows, which cannot all be locked row-by-row.
const LOCK_KEY=824756130;
export async function lockKamagSchedule(client){await client.query('SELECT pg_advisory_xact_lock($1)',[LOCK_KEY]);}
export async function scheduleTransaction(pool,operation){
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    await lockKamagSchedule(c);
    const value=await operation(c);
    await c.query('COMMIT');
    return value;
  }catch(e){try{await c.query('ROLLBACK');}catch{}throw e;}finally{c.release();}
}
const fail=(code,status=409)=>{throw new KamagError(code,status);};
const idValue=id=>{if(typeof id!=='string'||!UUID.test(id))fail('INVALID_KAMAG_INPUT',400);return id.toLowerCase();};
const iso=v=>v==null?null:new Date(v).toISOString();
const ms=v=>v==null?null:new Date(v).getTime();
const revision=row=>Number(row.revision);
const noStore=res=>res.set('Cache-Control','private, no-store');
const toRates=row=>row?{shiftGrosz:row.shift_grosz,overtimeHourGrosz:row.overtime_hour_grosz}:null;
const correctionDto=r=>({id:r.id,deltaGrosz:r.delta_grosz,reason:r.reason,createdAt:iso(r.created_at)});
function shiftDto(r,corrections=[]){
  return {id:r.id,startsAt:iso(r.starts_at),endsAt:iso(r.ends_at),
    actualStartsAt:iso(r.actual_starts_at),actualEndsAt:iso(r.actual_ends_at),
    shiftGrosz:r.shift_grosz,overtimeHourGrosz:r.overtime_hour_grosz,overtimeMinutes:r.overtime_minutes,
    revision:revision(r),cancelledAt:iso(r.cancelled_at),corrections};
}
async function settingsOf(c){return (await c.query("SELECT payload FROM documents WHERE collection_name='settings' AND doc_id='main'")).rows[0]?.payload??{};}
export async function mainState(c){
  const documents=(await c.query("SELECT doc_id,payload FROM documents WHERE collection_name='schedules'")).rows;
  const legacySchedules=(await c.query('SELECT week_id,payload FROM schedules')).rows;
  const tombstones=(await c.query('SELECT week_id FROM kamag_schedule_tombstones')).rows;
  return {documents,legacySchedules,tombstones,settings:await settingsOf(c)};
}
async function owner(c,user,employee=false){
  const r=(await c.query('SELECT id,role,person_key,disabled FROM users WHERE id=$1',[user.id])).rows[0];
  if(employee){if(!r||r.role!=='employee'||r.disabled!==false||!UUID.test(r.id))fail('AVAILABILITY_FORBIDDEN',403);}
  else if(!kamagOwner(r))fail('KAMAG_FORBIDDEN',403);
  // Serialize retries/rates and edits per authenticated owner, after the common lock.
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,824756130))',[r.id]);
  return r;
}
export async function personOf(c,user,settings){
  let key=user.person_key;
  if(user.role==='admin')key=(await c.query('SELECT person_key FROM kamag_bindings WHERE owner_id=$1',[user.id])).rows[0]?.person_key;
  if(!isRosterPerson(key,settings))return null;
  const conflicts=(await c.query("SELECT id FROM users WHERE disabled=false AND role='employee' AND person_key=$1 AND id<>$2 LIMIT 1",[key,user.id])).rows;
  if(conflicts.length)return null;
  const otherBinding=(await c.query('SELECT 1 FROM kamag_bindings WHERE person_key=$1 AND owner_id<>$2 LIMIT 1',[key,user.id])).rows;
  if(otherBinding.length)return null;
  return key;
}
async function correctionsOf(c,user,id=null){
  const rows=(await c.query('SELECT id,shift_id,delta_grosz,reason,created_at FROM kamag_corrections WHERE owner_id=$1'+(id?' AND shift_id=$2':'')+' ORDER BY created_at,id',id?[user,id]:[user])).rows;
  return rows;
}
async function withCorrections(c,r){
  const corrections=(await correctionsOf(c,r.owner_id,r.id)).map(correctionDto);
  return shiftDto(r,corrections);
}
// Do not return private rate or correction columns from the planning source.
const activeRows=async c=>(await c.query(`SELECT owner_id,id,person_key,starts_at,ends_at,actual_starts_at,actual_ends_at,'kamag' AS source FROM kamag_shifts WHERE cancelled_at IS NULL
 UNION ALL SELECT owner_id,id,person_key,starts_at,ends_at,NULL,NULL,'availability' FROM employee_availability WHERE cancelled_at IS NULL`)).rows;
const collision=(protection,intervals)=>protection.some(a=>intervals.some(b=>overlaps(a,b)));
function ensureNoMain(plan,intervals){
  if(plan.some(shift=>collision(shift.protection,intervals)))fail('KAMAG_COLLISION');
}
async function checkShiftCollision(c,row){
  const intervals=rowIntervals(row);
  const existing=await activeRows(c);
  const source=row.source||'kamag';
  for(const other of existing)if((other.owner_id===row.owner_id||other.person_key===row.person_key)&&!(other.source===source&&other.owner_id===row.owner_id&&other.id===row.id)&&collision(rowIntervals(other),intervals))fail('KAMAG_COLLISION');
  ensureNoMain(mainPlan(await mainState(c),row.person_key,intervals),intervals);
}
// Invoke after each main-affecting mutation, but before COMMIT. Reads see
// the prospective final state including partial update or settings fallback.
export async function validateKamagAgainstMain(c){
  const items=await activeRows(c);
  if(!items.length)return;
  const state=await mainState(c),byPerson=new Map();
  for(const row of items){
    if(!byPerson.has(row.person_key))byPerson.set(row.person_key,[]);
    byPerson.get(row.person_key).push(...rowIntervals(row));
  }
  for(const [person,intervals] of byPerson)ensureNoMain(mainPlan(state,person,intervals),intervals);
}
// User profile updates are serialized on the common schedule lock.
// Existing private shifts retain their person_key; do not silently rebind them.
export async function validateKamagProfileTransition(c,{uid,oldPerson='',oldRole='',nextPerson='',nextRole='',disabled=false}){
  if(nextRole==='employee'&&nextPerson&&!disabled){
    const conflict=(await c.query('SELECT 1 FROM kamag_bindings WHERE person_key=$1 AND owner_id<>$2',[nextPerson,uid])).rows[0];
    const privateOther=(await c.query('SELECT 1 FROM kamag_shifts WHERE person_key=$1 AND owner_id<>$2 AND cancelled_at IS NULL UNION ALL SELECT 1 FROM employee_availability WHERE person_key=$1 AND owner_id<>$2 AND cancelled_at IS NULL LIMIT 1',[nextPerson,uid])).rows[0];
    if(conflict||privateOther)fail('KAMAG_BINDING_CONFLICT');
    // Keep old user paths unchanged when there is no KAMAG data.
    const ownsPrivate=(await c.query('SELECT 1 FROM kamag_shifts WHERE owner_id=$1 AND cancelled_at IS NULL UNION ALL SELECT 1 FROM employee_availability WHERE owner_id=$1 AND cancelled_at IS NULL LIMIT 1',[uid])).rows[0];
    if(ownsPrivate&&(await c.query("SELECT 1 FROM users WHERE id<>$1 AND role='employee' AND disabled=false AND person_key=$2 LIMIT 1",[uid,nextPerson])).rows[0])fail('KAMAG_BINDING_CONFLICT');
  }
  if((oldPerson!==nextPerson||oldRole!==nextRole)&&
     (await c.query('SELECT 1 FROM kamag_shifts WHERE owner_id=$1 AND cancelled_at IS NULL UNION ALL SELECT 1 FROM employee_availability WHERE owner_id=$1 AND cancelled_at IS NULL LIMIT 1',[uid])).rows[0])fail('KAMAG_BINDING_CONFLICT');
}
export async function recordScheduleDeletion(c,collection,docId){
  if(collection==='schedules'&&docId!=='main')await c.query('INSERT INTO kamag_schedule_tombstones(week_id) VALUES($1) ON CONFLICT DO NOTHING',[docId]);
}
export function mainAffecting(collection,docId){return collection==='schedules'||(collection==='settings'&&docId==='main');}
// Atomic OFF patch for the new client. Recovery debt is derived only from
// committed before/after slots, not from caller-provided balances or deltas.
export function validRecoverySlot(next){
  return !!next&&typeof next==='object'&&!Array.isArray(next)&&next.off===true&&
    ['plain','recover'].includes(next.offMode)&&next.manual===true&&
    (next.person??null)===(next.replacement??null);
}
async function recoveryDocument(c){
  const row=(await c.query("SELECT payload,revision FROM documents WHERE collection_name='settings' AND doc_id='main' FOR UPDATE")).rows[0];
  const payload=row?.payload??{};
  const balances=payload.recoveryBalances??{},ledger=payload.recoveryLedger??[];
  if(!balances||typeof balances!=='object'||Array.isArray(balances)||!Array.isArray(ledger))fail('RECOVERY_UNAVAILABLE');
  return {payload,recoveryBalances:balances,recoveryLedger:ledger,settingsRevision:Number(row?.revision??0)};
}
export async function readRecoveryState(c){
  const {payload,...state}=await recoveryDocument(c);return state;
}
export async function applyAtomicRecovery(c,{previous,next,weekId,slotKey,actorId}){
  if(!validRecoverySlot(next))fail('INVALID_RECOVERY_PATCH',400);
  const old=previous?.off===true&&previous.offMode==='recover'?(previous.offOriginalPerson||previous.recoverPerson||null):null;
  const person=next.offMode==='recover'?(old||previous?.person||null):null;
  if((next.offOriginalPerson??null)!==person||(next.recoverPerson??null)!==person)fail('INVALID_RECOVERY_PATCH',400);
  const current=await recoveryDocument(c);
  const {payload,recoveryBalances,recoveryLedger,settingsRevision}=current;
  if(next.person!=null&&!isRosterPerson(next.person,payload))fail('INVALID_RECOVERY_PATCH',400);
  if(old===person)return {recoveryBalances,recoveryLedger,settingsRevision};
  const balances={...recoveryBalances};
  const ledger=[...recoveryLedger];
  const date=slotKey.slice(6,16),dayIndex=(Date.parse(date+'T00:00:00Z')-Date.parse(weekId+'T00:00:00Z'))/86400000;
  const shiftIndex=Number(slotKey.at(-1))-1;
  if(!validWeek(weekId)||!Number.isInteger(dayIndex)||dayIndex<0||dayIndex>6)fail('INVALID_RECOVERY_PATCH',400);
  const adjust=(key,delta,reason)=>{
    if(!key)return;
    if(typeof key!=='string'||(!['P','M','L'].includes(key)&&!/^E_[a-z0-9]+$/.test(key)))fail('INVALID_RECOVERY_PATCH',400);
    const n=Number(balances[key]??0);
    if(!Number.isFinite(n)||n<0)fail('RECOVERY_UNAVAILABLE');
    const changed=Math.max(0,n+delta),applied=changed-n;
    if(!applied)return;
    balances[key]=changed;
    ledger.unshift({id:randomUUID(),person:key,delta:applied,reason,dayIndex,shiftIndex,weekId,atomicOff:true,createdAt:new Date().toISOString()});
  };
  adjust(old,-1,'off-recover-reverted');
  adjust(person,1,'off-recover');
  const bounded=ledger.slice(0,500);
  const patch={recoveryBalances:balances,recoveryLedger:bounded};
  const row=(await c.query("INSERT INTO documents(collection_name,doc_id,payload,updated_by) VALUES('settings','main',$1,$2) ON CONFLICT(collection_name,doc_id) DO UPDATE SET payload=documents.payload || EXCLUDED.payload,revision=documents.revision+1,updated_at=NOW(),updated_by=EXCLUDED.updated_by RETURNING revision",[patch,actorId])).rows[0];
  return {recoveryBalances:balances,recoveryLedger:bounded,settingsRevision:Number(row.revision)};
}
// A legacy settings save can race OFF or even publish debt after a rejected
// ordinary schedule PATCH. Lock is already held: protect recovery mutations as
// soon as KAMAG is active, or while any server-generated atomic entry remains.
// Unchanged recovery fields and unrelated settings remain compatible.
export async function protectAtomicRecovery(query,existing,effective,hasExpectedRevision){
  const balanceChanged=!isDeepStrictEqual(existing?.recoveryBalances,effective?.recoveryBalances);
  const ledgerChanged=!isDeepStrictEqual(existing?.recoveryLedger,effective?.recoveryLedger);
  if(!balanceChanged&&!ledgerChanged)return;
  const oldLedger=Array.isArray(existing?.recoveryLedger)?existing.recoveryLedger:[];
  let active=oldLedger.some(x=>x?.atomicOff===true);
  if(!active){
    const r=await query(`SELECT EXISTS(SELECT 1 FROM kamag_bindings b JOIN users u ON u.id=b.owner_id WHERE u.disabled=false)
      OR EXISTS(SELECT 1 FROM kamag_shifts WHERE cancelled_at IS NULL) OR EXISTS(SELECT 1 FROM employee_availability WHERE cancelled_at IS NULL) AS active`);
    active=r.rows[0]?.active===true;
  }
  if(!active)return;
  if(!hasExpectedRevision)fail('RECOVERY_STALE');
  if(!ledgerChanged)return; // legitimate explicit balance-only manual correction with current CAS
  const next=effective?.recoveryLedger;
  if(!Array.isArray(next)||next.length>500)fail('RECOVERY_ATOMIC_REQUIRED');
  const previousById=new Map(oldLedger.filter(x=>x&&x.id).map(x=>[x.id,x]));
  const seen=new Set();
  for(const entry of next){
    if(!entry?.id||seen.has(entry.id))fail('RECOVERY_ATOMIC_REQUIRED');
    seen.add(entry.id);
    const previous=previousById.get(entry.id);
    if((previous?.atomicOff===true||entry.atomicOff===true||['off-recover','off-recover-reverted'].includes(entry.reason))&&
      !isDeepStrictEqual(previous,entry))fail('RECOVERY_ATOMIC_REQUIRED');
  }
  // Existing atomic entries cannot be edited or silently removed, except
  // ordinary ledger aging when newly appended items push them beyond 500.
  const appended=next.filter(x=>x?.id&&!previousById.has(x.id)).length;
  for(let i=0;i<oldLedger.length;i++){
    const entry=oldLedger[i];
    if(entry?.atomicOff===true&&i+appended<500&&!next.some(x=>isDeepStrictEqual(x,entry)))fail('RECOVERY_ATOMIC_REQUIRED');
  }
}
function saneBody(body,fields){
  if(!body||typeof body!=='object'||Array.isArray(body)||fields.some(k=>!Object.prototype.hasOwnProperty.call(body,k)))fail('INVALID_KAMAG_INPUT',400);
}
function samePayload(row,parsed){
  return ms(row.starts_at)===parsed.start&&ms(row.ends_at)===parsed.end&&
    ms(row.actual_starts_at)===parsed.actualStart&&ms(row.actual_ends_at)===parsed.actualEnd&&row.overtime_minutes===parsed.overtimeMinutes;
}
function payValid({shiftGrosz,overtimeHourGrosz}){if(!validRate(shiftGrosz)||!validRate(overtimeHourGrosz))fail('INVALID_KAMAG_INPUT',400);}
export function mountKamagRoutes(app,{pool,auth,admin,writeLimit}){
  const route=(operation,employee=false)=>async(req,res)=>{
    noStore(res);
    try{
      const data=await scheduleTransaction(pool,async c=>operation(c,await owner(c,req.user,employee),req));
      res.json(data);
    }catch(error){
      if(error instanceof KamagError)return res.status(error.status).json({error:error.code});
      console.error('KAMAG operation failed',error.code||'unexpected');
      res.status(503).json({error:employee?'AVAILABILITY_UNAVAILABLE':'KAMAG_UNAVAILABLE'});
    }
  };
  app.get('/api/kamag',auth,route(async(c,u)=>{
    const state=await mainState(c),personKey=await personOf(c,u,state.settings);
    let mainShifts=null;
    if(personKey){try{mainShifts=publicMainPlan(mainPlan(state,personKey));}catch(e){if(!(e instanceof KamagError))throw e;}}
    const rates=toRates((await c.query('SELECT shift_grosz,overtime_hour_grosz FROM kamag_rates WHERE owner_id=$1',[u.id])).rows[0]);
    const rows=(await c.query('SELECT * FROM kamag_shifts WHERE owner_id=$1 ORDER BY starts_at,id',[u.id])).rows;
    const corrections=await correctionsOf(c,u.id);
    const groups=new Map();
    for(const r of corrections){if(!groups.has(r.shift_id))groups.set(r.shift_id,[]);groups.get(r.shift_id).push(correctionDto(r));}
    return {rates,personKey,mainShifts,mainUnavailable:mainShifts===null,shifts:rows.map(r=>shiftDto(r,groups.get(r.id)??[]))};
  }));
  app.put('/api/kamag/rates',auth,writeLimit,route(async(c,u,req)=>{
    const b=req.body;saneBody(b,['shiftGrosz','overtimeHourGrosz']);payValid(b);
    const r=(await c.query('INSERT INTO kamag_rates(owner_id,shift_grosz,overtime_hour_grosz) VALUES($1,$2,$3) ON CONFLICT(owner_id) DO UPDATE SET shift_grosz=EXCLUDED.shift_grosz,overtime_hour_grosz=EXCLUDED.overtime_hour_grosz,updated_at=NOW() RETURNING shift_grosz,overtime_hour_grosz',[u.id,b.shiftGrosz,b.overtimeHourGrosz])).rows[0];
    return {rates:toRates(r)};
  }));
  app.put('/api/kamag/binding',auth,admin,writeLimit,route(async(c,u,req)=>{
    if(u.role!=='admin')fail('KAMAG_FORBIDDEN',403);
    const personKey=req.body?.personKey;
    if(!isRosterPerson(personKey,await settingsOf(c)))fail('INVALID_KAMAG_INPUT',400);
    const current=(await c.query('SELECT person_key FROM kamag_bindings WHERE owner_id=$1',[u.id])).rows[0]?.person_key;
    if(current===personKey)return {personKey};
    if((await c.query('SELECT 1 FROM kamag_shifts WHERE owner_id=$1 AND cancelled_at IS NULL UNION ALL SELECT 1 FROM employee_availability WHERE owner_id=$1 AND cancelled_at IS NULL LIMIT 1',[u.id])).rows[0])fail('KAMAG_BINDING_CONFLICT');
    if((await c.query("SELECT 1 FROM users WHERE person_key=$1 AND disabled=false AND role='employee' LIMIT 1",[personKey])).rows[0]||
       (await c.query('SELECT 1 FROM kamag_bindings WHERE person_key=$1 AND owner_id<>$2 LIMIT 1',[personKey,u.id])).rows[0]||
       (await c.query('SELECT 1 FROM kamag_shifts WHERE person_key=$1 AND owner_id<>$2 AND cancelled_at IS NULL UNION ALL SELECT 1 FROM employee_availability WHERE person_key=$1 AND owner_id<>$2 AND cancelled_at IS NULL LIMIT 1',[personKey,u.id])).rows[0])fail('KAMAG_BINDING_CONFLICT');
    await c.query('INSERT INTO kamag_bindings(owner_id,person_key) VALUES($1,$2) ON CONFLICT(owner_id) DO UPDATE SET person_key=EXCLUDED.person_key',[u.id,personKey]);
    return {personKey};
  }));
  app.put('/api/kamag/shifts/:id',auth,writeLimit,route(async(c,u,req)=>{
    const id=idValue(req.params.id),p=parseShift(req.body);
    const current=(await c.query('SELECT * FROM kamag_shifts WHERE owner_id=$1 AND id=$2',[u.id,id])).rows[0];
    if(current?.cancelled_at)fail('REVISION_CONFLICT');
    // Retry by id + exact representation; a stale retry never overwrites newer data.
    if(current&&samePayload(current,p))return {shift:await withCorrections(c,current)};
    if(current?.actual_starts_at)fail('KAMAG_SETTLED');
    if((current?revision(current):0)!==p.expectedRevision)fail('REVISION_CONFLICT');
    const personKey=await personOf(c,u,await settingsOf(c));
    if(!personKey||(current&&current.person_key!==personKey))fail('KAMAG_BINDING_REQUIRED');
    const rate=current??(await c.query('SELECT shift_grosz,overtime_hour_grosz FROM kamag_rates WHERE owner_id=$1',[u.id])).rows[0];
    if(!rate)fail('KAMAG_RATES_REQUIRED');
    validateKamagPlan(p,current);
    kamagPay({...toRates(rate),overtimeMinutes:p.overtimeMinutes});
    const row={owner_id:u.id,id,person_key:personKey,starts_at:new Date(p.start),ends_at:new Date(p.end),
      actual_starts_at:p.actualStart===null?null:new Date(p.actualStart),actual_ends_at:p.actualEnd===null?null:new Date(p.actualEnd)};
    await checkShiftCollision(c,row);
    const values=[u.id,id,row.starts_at,row.ends_at,row.actual_starts_at,row.actual_ends_at,p.overtimeMinutes];
    let updated;
    if(current)updated=(await c.query('UPDATE kamag_shifts SET starts_at=$3,ends_at=$4,actual_starts_at=$5,actual_ends_at=$6,overtime_minutes=$7,revision=revision+1 WHERE owner_id=$1 AND id=$2 RETURNING *',values)).rows[0];
    else updated=(await c.query('INSERT INTO kamag_shifts(owner_id,id,starts_at,ends_at,actual_starts_at,actual_ends_at,overtime_minutes,person_key,shift_grosz,overtime_hour_grosz) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *',[...values,personKey,rate.shift_grosz,rate.overtime_hour_grosz])).rows[0];
    return {shift:await withCorrections(c,updated)};
  }));
  app.delete('/api/kamag/shifts/:id',auth,writeLimit,route(async(c,u,req)=>{
    const id=idValue(req.params.id),expected=req.body?.expectedRevision;
    if(!Number.isSafeInteger(expected)||expected<1)fail('INVALID_KAMAG_INPUT',400);
    const row=(await c.query('SELECT * FROM kamag_shifts WHERE owner_id=$1 AND id=$2',[u.id,id])).rows[0];
    if(!row)fail('KAMAG_NOT_FOUND',404);
    if(row.cancelled_at){if(expected===revision(row)||expected===revision(row)-1)return {shift:await withCorrections(c,row)};fail('REVISION_CONFLICT');}
    if(row.actual_starts_at)fail('KAMAG_SETTLED');
    if(expected!==revision(row))fail('REVISION_CONFLICT');
    const updated=(await c.query('UPDATE kamag_shifts SET cancelled_at=NOW(),revision=revision+1 WHERE owner_id=$1 AND id=$2 RETURNING *',[u.id,id])).rows[0];
    return {shift:await withCorrections(c,updated)};
  }));
  app.put('/api/kamag/shifts/:shiftId/corrections/:id',auth,writeLimit,route(async(c,u,req)=>{
    const shiftId=idValue(req.params.shiftId),id=idValue(req.params.id);
    const delta=req.body?.deltaGrosz,reason=req.body?.reason;
    if(!Number.isSafeInteger(delta)||Math.abs(delta)>10000000||typeof reason!=='string'||reason.trim().length<1||reason.trim().length>500)fail('INVALID_KAMAG_INPUT',400);
    const shift=(await c.query('SELECT * FROM kamag_shifts WHERE owner_id=$1 AND id=$2',[u.id,shiftId])).rows[0];
    if(!shift)fail('KAMAG_NOT_FOUND',404);
    const existing=(await c.query('SELECT * FROM kamag_corrections WHERE owner_id=$1 AND id=$2',[u.id,id])).rows[0];
    if(existing){
      if(existing.shift_id!==shiftId||existing.delta_grosz!==delta||existing.reason!==reason.trim())fail('REVISION_CONFLICT');
      return {correction:correctionDto(existing)};
    }
    if(shift.cancelled_at||!shift.actual_starts_at||!shift.actual_ends_at)fail('KAMAG_ACTUAL_REQUIRED');
    const r=(await c.query('INSERT INTO kamag_corrections(owner_id,shift_id,id,delta_grosz,reason) VALUES($1,$2,$3,$4,$5) RETURNING *',[u.id,shiftId,id,delta,reason.trim()])).rows[0];
    return {correction:correctionDto(r)};
  }));
  // Linked employee neutral availability: separate storage and DTO. Old
  // employee KAMAG records remain untouched and only affect busy windows.
  const employeePerson=async(c,u)=>{
    const key=await personOf(c,u,await settingsOf(c));
    if(!key)fail('AVAILABILITY_FORBIDDEN',403);
    return key;
  };
  const availabilityDto=r=>({id:r.id,startsAt:iso(r.starts_at),endsAt:iso(r.ends_at),revision:revision(r),cancelledAt:iso(r.cancelled_at)});
  const availabilityId=value=>{if(typeof value!=='string'||!UUID.test(value))fail('INVALID_AVAILABILITY_INPUT',400);return value.toLowerCase();};
  app.get('/api/availability',auth,route(async(c,u,req)=>{
    const personKey=await employeePerson(c,u);
    const from=req.query.from,to=req.query.to;
    let bounds=null;
    if(from!==undefined||to!==undefined)bounds=availabilityBounds(from,to);
    const rows=(await c.query('SELECT id,starts_at,ends_at,revision,cancelled_at FROM employee_availability WHERE owner_id=$1'+
      (bounds?' AND starts_at<$2 AND ends_at>$3':'')+' ORDER BY starts_at,id',bounds?[u.id,new Date(bounds.end),new Date(bounds.start)]:[u.id])).rows;
    return {personKey,intervals:rows.map(availabilityDto)};
  },true));
  app.put('/api/availability/:id',auth,writeLimit,route(async(c,u,req)=>{
    const personKey=await employeePerson(c,u),id=availabilityId(req.params.id),b=req.body;
    if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(key=>!['startsAt','endsAt','expectedRevision'].includes(key))||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)fail('INVALID_AVAILABILITY_INPUT',400);
    let start,end;
    try{start=parseInstant(b.startsAt);end=parseInstant(b.endsAt);}catch{fail('INVALID_AVAILABILITY_INPUT',400);}
    if(end<=start||end-start>86400000)fail('INVALID_AVAILABILITY_INPUT',400);
    const current=(await c.query('SELECT * FROM employee_availability WHERE owner_id=$1 AND id=$2',[u.id,id])).rows[0];
    if(current?.cancelled_at)fail('REVISION_CONFLICT');
    if(current&&current.person_key!==personKey)fail('AVAILABILITY_FORBIDDEN',403);
    if(current&&ms(current.starts_at)===start&&ms(current.ends_at)===end)return {interval:availabilityDto(current)};
    if((current?revision(current):0)!==b.expectedRevision)fail('REVISION_CONFLICT');
    const row={source:'availability',owner_id:u.id,id,person_key:personKey,starts_at:new Date(start),ends_at:new Date(end)};
    await checkShiftCollision(c,row);
    const params=[u.id,id,row.starts_at,row.ends_at];
    const updated=current?(await c.query('UPDATE employee_availability SET starts_at=$3,ends_at=$4,revision=revision+1 WHERE owner_id=$1 AND id=$2 RETURNING *',params)).rows[0]:
      (await c.query('INSERT INTO employee_availability(owner_id,id,starts_at,ends_at,person_key) VALUES($1,$2,$3,$4,$5) RETURNING *',[...params,personKey])).rows[0];
    return {interval:availabilityDto(updated)};
  },true));
  app.delete('/api/availability/:id',auth,writeLimit,route(async(c,u,req)=>{
    const personKey=await employeePerson(c,u),id=availabilityId(req.params.id),expected=req.body?.expectedRevision;
    if(!Number.isSafeInteger(expected)||expected<1||Object.keys(req.body||{}).some(key=>key!=='expectedRevision'))fail('INVALID_AVAILABILITY_INPUT',400);
    const row=(await c.query('SELECT * FROM employee_availability WHERE owner_id=$1 AND id=$2',[u.id,id])).rows[0];
    if(!row)fail('AVAILABILITY_NOT_FOUND',404);
    if(row.person_key!==personKey)fail('AVAILABILITY_FORBIDDEN',403);
    if(row.cancelled_at){if(expected===revision(row)||expected===revision(row)-1)return {interval:availabilityDto(row)};fail('REVISION_CONFLICT');}
    if(expected!==revision(row))fail('REVISION_CONFLICT');
    const updated=(await c.query('UPDATE employee_availability SET cancelled_at=NOW(),revision=revision+1 WHERE owner_id=$1 AND id=$2 RETURNING *',[u.id,id])).rows[0];
    return {interval:availabilityDto(updated)};
  },true));
  // The coordinator receives only neutral windows for the selected week, no
  // shift/correction id, private rates, totals, reason or actual/plan label.
  app.get('/api/kamag/unavailability',auth,admin,route(async(c,u,req)=>{
    if(u.role!=='admin')fail('KAMAG_FORBIDDEN',403);
    const week=req.query.weekId;if(!validWeek(week))fail('INVALID_KAMAG_INPUT',400);
    const bounds=localWeekBounds(week),windows=[];
    for(const row of await activeRows(c)){
      for(const x of rowIntervals(row))if(overlaps(x,bounds))
        windows.push({personKey:row.person_key,start:Math.max(x.start,bounds.start),end:Math.min(x.end,bounds.end)});
    }
    windows.sort((a,b)=>a.personKey.localeCompare(b.personKey)||a.start-b.start);
    const merged=[];
    for(const w of windows){
      const last=merged.at(-1);
      if(last&&last.personKey===w.personKey&&w.start<=last.end)last.end=Math.max(last.end,w.end);
      else merged.push({...w});
    }
    return {unavailable:merged.map(w=>({personKey:w.personKey,startsAt:iso(w.start),endsAt:iso(w.end)}))};
  }));
}
