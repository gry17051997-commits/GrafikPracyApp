import express from 'express';
import rateLimit from 'express-rate-limit';
import {createAdmissionLimits} from './apiAdmission.js';
import {matchGpsPoints} from './mapMatching.js';
import {isApprovedAccount,isStaffProfile,requireApprovedAccount} from './accountAccess.js';
import {canReadVehicleTelemetry} from './gpsAccess.js';
import {resolveGpsDriverAssignment} from './gpsDriverAssignment.js';
import {registerUserTransaction} from './authRegistration.js';
import {normalizeGpsPayload} from './gpsPayload.js';
import {insertGpsHistoryPoint} from './gpsHistoryInsert.js';
import {validateWarehouseGeoPayload} from './warehouseZoneValidation.js';
import {validateScheduleDuration,validateScheduleStorePayload} from './scheduleDurationValidation.js';
import {canCreateUserWithRole,canChangeUserRole,wouldRemoveLastActiveAdmin,wouldCreateSecondActiveAdmin} from './adminPolicy.js';
import cors from 'cors';
import crypto from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';

const {Pool}=pg;
const app=express();
app.use(cors());
const admission=createAdmissionLimits(rateLimit);
// Independent fixed budgets, before parsing or any database authentication.
app.post('/api/gps',admission.gps);
app.use('/api',admission.general);
app.use(express.json({limit:'2mb'}));

const pool=new Pool({
  connectionString:process.env.DATABASE_URL,
  ssl:process.env.DATABASE_URL?{rejectUnauthorized:false}:false
});
const PORT=Number(process.env.PORT||8787);
const SESSION_DAYS=30;
const STORE_COLLECTIONS=new Set(['chatMessages','proposals','schedules','settings','warehouseZones','whatsappReports','audit']);

const hashToken=v=>crypto.createHash('sha256').update(String(v)).digest('hex');
const hashPassword=password=>{
  const salt=crypto.randomBytes(16).toString('hex');
  const derived=crypto.scryptSync(String(password),salt,64,{N:16384,r:8,p:1,maxmem:128*1024*1024}).toString('hex');
  return 'scrypt$'+salt+'$'+derived;
};
const verifyPassword=(password,stored)=>{
  const parts=String(stored||'').split('$');
  if(parts.length!==3||parts[0]!=='scrypt')return false;
  const derived=crypto.scryptSync(String(password),parts[1],64,{N:16384,r:8,p:1,maxmem:128*1024*1024}).toString('hex');
  const a=Buffer.from(derived,'hex'),b=Buffer.from(parts[2],'hex');
  return a.length===b.length&&crypto.timingSafeEqual(a,b);
};
const randomToken=()=>crypto.randomBytes(32).toString('hex');
const id=()=>crypto.randomUUID();
const validEmail=v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v||''));
const validRole=v=>['employee','locator','admin'].includes(v);
const validPerson=v=>v===''||isStaffProfile(v);
const publicUser=r=>({uid:r.id,email:r.email,displayName:r.display_name,personKey:r.person_key||'',role:r.role,disabled:!!r.disabled});

async function q(text,params=[]){return pool.query(text,params);}
async function getWarehouseGeo(){
  const result=await q("SELECT payload FROM documents WHERE collection_name='warehouseZones' AND doc_id='main' LIMIT 1").catch(()=>({rows:[]}));
  const value=result.rows[0]?.payload?.warehouseGeo;
  return value&&typeof value==='object'&&!Array.isArray(value)?value:{};
}
async function authenticateSession(req,res,next){
  try{
    const raw=String(req.headers.authorization||'');
    const token=raw.startsWith('Bearer ')?raw.slice(7).trim():'';
    if(!token)return res.status(401).json({error:'AUTH_REQUIRED'});
    const r=await q('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>NOW() AND u.disabled=false',[hashToken(token)]);
    if(!r.rows[0])return res.status(401).json({error:'AUTH_INVALID'});
    req.user=r.rows[0];
    next();
  }catch(e){next(e);}
}
// Recheck the database profile on every protected request, including old sessions.
function auth(req,res,next){
  return authenticateSession(req,res,error=>error?next(error):requireApprovedAccount(req,res,next));
}
function admin(req,res,next){if(req.user.role!=='admin')return res.status(403).json({error:'ADMIN_REQUIRED'});next();}

async function canReadGpsVehicle(user,vehicleId){
  if(user.role!=='locator')return canReadVehicleTelemetry({role:user.role,userId:user.id,personKey:user.person_key,unlinkedApproved:user.unlinked_access_approved});
  const assignment=await q('SELECT 1 FROM assignments WHERE vehicle_id=$1 AND user_id=$2 AND active=true LIMIT 1',[vehicleId,user.id]);
  return canReadVehicleTelemetry({role:user.role,userId:user.id,assignedUserId:assignment.rows[0]?user.id:null});
}
function createUserRateLimiter({windowMs,max}) {
  const buckets = new Map();
  return (req,res,next) => {
    const now = Date.now();
    const key = String(req.user?.id || req.ip || 'anonymous');
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.startedAt >= windowMs) {
      bucket = {startedAt:now,count:0};
      buckets.set(key,bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      const retryAfter = Math.max(1,Math.ceil((windowMs - (now - bucket.startedAt))/1000));
      res.set('Retry-After',String(retryAfter));
      return res.status(429).json({error:'RATE_LIMITED',retryAfter});
    }
    if (buckets.size > 5000) {
      for (const [id,value] of buckets) if (now - value.startedAt >= windowMs) buckets.delete(id);
    }
    next();
  };
}
const gpsReadLimit = createUserRateLimiter({windowMs:60_000,max:120});
const scheduleWriteLimit = createUserRateLimiter({windowMs:60_000,max:90});
const proposalWriteLimit = createUserRateLimiter({windowMs:60_000,max:30});
const publicScheduleReadLimit = createUserRateLimiter({windowMs:60_000,max:120});

function canStoreRead(name,user,payload={}){
  if(name==='audit')return user.role==='admin';
  if(name==='proposals')return user.role==='admin'||payload.fromUid===user.id;
  if(name==='whatsappReports')return user.role==='admin'||payload.uid===user.id;
  return true;
}
function canStoreWrite(name,user,payload={},existing=null){
  if(name==='audit')return false;
  if(name==='warehouseZones')return user.role==='admin'||user.role==='locator';
  if(name==='settings'||name==='schedules')return user.role==='admin';
  if(name==='proposals')return user.role==='admin'||(!existing&&payload.fromUid===user.id);
  if(name==='chatMessages')return user.role==='admin'||(!existing&&payload.uid===user.id);
  if(name==='whatsappReports')return user.role==='admin'||(!existing&&payload.uid===user.id);
  if(name==='users')return user.role==='admin';
  return true;
}

function assertCollectionName(v){
  const name=String(v||'');
  if(!/^[A-Za-z0-9_-]{1,64}$/.test(name)||!STORE_COLLECTIONS.has(name))throw new Error('INVALID_COLLECTION');
}

app.get('/api/health',async(_req,res)=>{
  try{await q('SELECT 1');res.json({ok:true,backend:'central-api',firestore:false,gpsHistoryClear:['POST /api/gps/:vehicleId/trips/clear','DELETE /api/gps/:vehicleId/trips'],gpsHistoryClearRevision:'v1'});}
  catch(e){res.status(503).json({ok:false,error:e.message});}
});

app.post('/api/auth/register',async(req,res)=>{
  const email=String(req.body?.email||'').trim().toLowerCase();
  const password=String(req.body?.password||'');
  const displayName=String(req.body?.displayName||email.split('@')[0]||'').trim();
  if(!validEmail(email)||password.length<6||password.length>128||displayName.length<2||displayName.length>100)return res.status(400).json({error:'INVALID_REGISTRATION'});
  try{
    const token=randomToken();
    const user=await registerUserTransaction({
      pool,
      userId:id(),
      email,
      passwordHash:hashPassword(password),
      displayName,
      tokenHash:hashToken(token),
      sessionDays:SESSION_DAYS
    });
    res.status(201).json({token,user:publicUser(user)});
  }catch(e){
    if(e?.code==='REGISTRATION_CLOSED')return res.status(403).json({error:'REGISTRATION_CLOSED'});
    if(e?.code==='23505')return res.status(409).json({error:'USER_ALREADY_EXISTS'});
    console.error('Registration failed',e);
    res.status(500).json({error:'REGISTRATION_FAILED'});
  }
});

app.post('/api/auth/login',async(req,res)=>{
  const email=String(req.body?.email||'').trim().toLowerCase();
  const password=String(req.body?.password||'');
  const r=await q('SELECT * FROM users WHERE lower(email)=lower($1) LIMIT 1',[email]);
  const u=r.rows[0];
  if(!isApprovedAccount(u)||!verifyPassword(password,u.password_hash))return res.status(401).json({error:'INVALID_CREDENTIALS'});
  const token=randomToken();
  await q("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+($3 || ' days')::interval)",[hashToken(token),u.id,SESSION_DAYS]);
  res.json({token,user:publicUser(u)});
});

app.post('/api/auth/logout',authenticateSession,async(req,res)=>{
  const raw=String(req.headers.authorization||'').replace(/^Bearer\s+/,'');
  await q('DELETE FROM sessions WHERE token_hash=$1',[hashToken(raw)]);
  res.json({ok:true});
});
app.get('/api/me',auth,(req,res)=>res.json({user:publicUser(req.user)}));
 
// 3gf-only administrator PIN. Kept in the shared API database, but isolated
// from Grafik Pracy settings and authentication.
app.get('/api/security/pin',auth,async(_req,res)=>{
  try{
    const r=await q('SELECT pin_hash IS NOT NULL AS configured FROM threegf_admin_pin_security WHERE singleton=TRUE');
    res.json({configured:!!r.rows[0]?.configured});
  }catch(error){
    console.error('3gf PIN status failed',error);
    res.status(500).json({error:'PIN_STATUS_FAILED'});
  }
});
app.post('/api/security/pin/setup',auth,admin,async(req,res)=>{
  const pin=String(req.body?.pin||'');
  if(!/^\d{4}$/.test(pin))return res.status(400).json({error:'PIN_MUST_BE_4_DIGITS'});
  try{
    await q(
      'INSERT INTO threegf_admin_pin_security(singleton,pin_hash,failed_attempts,locked_until,updated_by,updated_at) VALUES(TRUE,$1,0,NULL,$2,NOW()) ON CONFLICT(singleton) DO UPDATE SET pin_hash=EXCLUDED.pin_hash,failed_attempts=0,locked_until=NULL,updated_by=EXCLUDED.updated_by,updated_at=NOW()',
      [hashPassword(pin),req.user.id]
    );
    res.json({ok:true,configured:true});
  }catch(error){
    console.error('3gf PIN setup failed',error);
    res.status(500).json({error:'PIN_SETUP_FAILED'});
  }
});
app.post('/api/security/pin/verify',auth,async(req,res)=>{
  const pin=String(req.body?.pin||'');
  if(!/^\d{4}$/.test(pin))return res.status(400).json({error:'PIN_MUST_BE_4_DIGITS'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const selected=await client.query('SELECT pin_hash,failed_attempts,locked_until FROM threegf_admin_pin_security WHERE singleton=TRUE FOR UPDATE');
    const row=selected.rows[0];
    if(!row){
      await client.query('ROLLBACK');
      return res.status(409).json({error:'PIN_NOT_CONFIGURED'});
    }
    if(row.locked_until&&new Date(row.locked_until).getTime()>Date.now()){
      const retryAfter=Math.max(1,Math.ceil((new Date(row.locked_until).getTime()-Date.now())/1000));
      await client.query('COMMIT');
      return res.status(429).json({error:'PIN_TEMPORARILY_LOCKED',retryAfter});
    }
    if(!verifyPassword(pin,row.pin_hash)){
      const attempts=Number(row.failed_attempts||0)+1;
      const locked=attempts>=5;
      await client.query(
        "UPDATE threegf_admin_pin_security SET failed_attempts=$1,locked_until=CASE WHEN $2 THEN NOW()+INTERVAL '5 minutes' ELSE NULL END,updated_at=NOW() WHERE singleton=TRUE",
        [locked?0:attempts,locked]
      );
      await client.query('COMMIT');
      return res.status(locked?429:401).json({error:locked?'PIN_TEMPORARILY_LOCKED':'PIN_INVALID',retryAfter:locked?300:undefined});
    }
    await client.query('UPDATE threegf_admin_pin_security SET failed_attempts=0,locked_until=NULL,updated_at=NOW() WHERE singleton=TRUE');
    await client.query('COMMIT');
    res.json({ok:true});
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    console.error('3gf PIN verification failed',error);
    res.status(500).json({error:'PIN_VERIFY_FAILED'});
  }finally{client.release();}
});


app.get('/api/users',auth,admin,async(_req,res)=>{
  const r=await q('SELECT * FROM users ORDER BY lower(display_name),lower(email)');
  res.json({users:r.rows.map(publicUser)});
});
async function createManagedUser({body,adminId}){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)',[824756129]);
    const b=body||{};
    const email=String(b.email||'').trim().toLowerCase();
    const password=String(b.password||'');
    const displayName=String(b.displayName||'').trim();
    const personKey=String(b.personKey||'');
    const role=String(b.role||'employee');
    if(!canCreateUserWithRole(role)){await client.query('ROLLBACK');return {status:400,error:'ADMIN_ROLE_RESERVED'};}
    if(!validEmail(email)||password.length<6||password.length>128||displayName.length<2||displayName.length>100||!validRole(role)||!validPerson(personKey)||(role==='employee'&&!isStaffProfile(personKey))||(role!=='employee'&&personKey)){await client.query('ROLLBACK');return {status:400,error:'INVALID_USER'};}
    const exists=await client.query('SELECT 1 FROM users WHERE lower(email)=lower($1) OR ($2<>$3 AND person_key=$2) LIMIT 1',[email,personKey,'']);
    if(exists.rows[0]){await client.query('ROLLBACK');return {status:409,error:'USER_ALREADY_EXISTS'};}
    const user=await client.query('INSERT INTO users(id,email,password_hash,display_name,person_key,role) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[id(),email,hashPassword(password),displayName,personKey,role]);
    await client.query('COMMIT');
    return {user:publicUser(user.rows[0])};
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    if(error?.code==='23505')return {status:409,error:'USER_ALREADY_EXISTS'};
    throw error;
  }finally{client.release();}
}
app.post('/api/users',auth,admin,async(req,res)=>{
  try{
    const result=await createManagedUser({body:req.body,adminId:req.user.id});
    if(result.error)return res.status(result.status).json({error:result.error});
    res.status(201).json({user:result.user});
  }catch(error){console.error('User creation failed',error);res.status(500).json({error:'USER_CREATION_FAILED'});}
});
async function updateUserWithAdminGuard({uid,body,actorId}){
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)',[824756129]);
    const current=await client.query('SELECT * FROM users WHERE id=$1 FOR UPDATE',[uid]);
    if(!current.rows[0]){await client.query('ROLLBACK');return {status:404,error:'USER_NOT_FOUND'};}
    const u=current.rows[0],b=body||{};
    const nextRole=b.role!==undefined?String(b.role):u.role;
    const nextPerson=b.personKey!==undefined?String(b.personKey):String(u.person_key||'');
    const nextEmail=b.email!==undefined?String(b.email).trim().toLowerCase():u.email;
    const nextName=b.displayName!==undefined?String(b.displayName).trim():u.display_name;
    if(uid===actorId&&nextRole!=='admin'){await client.query('ROLLBACK');return {status:400,error:'CANNOT_DEMOTE_SELF'};}
    if(!validRole(nextRole)||!validPerson(nextPerson)||!validEmail(nextEmail)||nextName.length<2||nextName.length>100){await client.query('ROLLBACK');return {status:400,error:'INVALID_USER'};}
    if(nextRole==='employee'&&!isStaffProfile(nextPerson)){await client.query('ROLLBACK');return {status:400,error:'EMPLOYEE_PERSON_REQUIRED'};}
    if(nextRole!=='employee'&&nextPerson!==''){await client.query('ROLLBACK');return {status:400,error:'PERSON_NOT_ALLOWED'};}
    if(!canChangeUserRole(u.role,nextRole)){await client.query('ROLLBACK');return {status:400,error:'ADMIN_ROLE_RESERVED'};}
    const nextDisabled=b.disabled!==undefined?Boolean(b.disabled):Boolean(u.disabled);
    if(u.role==='admin'&&!u.disabled&&(nextRole!=='admin'||nextDisabled)){
      const count=await client.query("SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND disabled=false");
      if(wouldRemoveLastActiveAdmin({currentRole:u.role,currentDisabled:u.disabled,nextRole,nextDisabled,activeAdminCount:count.rows[0]?.n})){await client.query('ROLLBACK');return {status:409,error:'LAST_ADMIN_REQUIRED'};}
    }
    if(u.role==='admin'&&u.disabled&&nextRole==='admin'&&!nextDisabled){
      const count=await client.query("SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND disabled=false");
      if(wouldCreateSecondActiveAdmin({currentRole:u.role,currentDisabled:u.disabled,nextRole,nextDisabled,activeAdminCount:count.rows[0]?.n})){await client.query('ROLLBACK');return {status:409,error:'ADMIN_ALREADY_EXISTS'};}
    }
    const updated=await client.query('UPDATE users SET display_name=$2,email=$3,person_key=$4,role=$5,disabled=COALESCE($6,disabled),updated_at=NOW() WHERE id=$1 RETURNING *',[uid,nextName,nextEmail,nextPerson,nextRole,b.disabled]);
    await client.query('COMMIT');
    return {user:publicUser(updated.rows[0])};
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    if(error?.code==='23505')return {status:409,error:'USER_ALREADY_EXISTS'};
    throw error;
  }finally{client.release();}
}
async function disableUserWithAdminGuard({uid,actorId}){
  if(uid===actorId)return {status:400,error:'CANNOT_DELETE_SELF'};
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)',[824756129]);
    const current=await client.query('SELECT role,disabled FROM users WHERE id=$1 FOR UPDATE',[uid]);
    if(!current.rows[0]){await client.query('ROLLBACK');return {status:404,error:'USER_NOT_FOUND'};}
    const target=current.rows[0];
    if(target.role==='admin'&&!target.disabled){
      const count=await client.query("SELECT COUNT(*)::int AS n FROM users WHERE role='admin' AND disabled=false");
      if(wouldRemoveLastActiveAdmin({currentRole:target.role,currentDisabled:target.disabled,nextRole:target.role,nextDisabled:true,activeAdminCount:count.rows[0]?.n})){await client.query('ROLLBACK');return {status:409,error:'LAST_ADMIN_REQUIRED'};}
    }
    await client.query('UPDATE users SET disabled=true,updated_at=NOW() WHERE id=$1',[uid]);
    await client.query('COMMIT');
    return {ok:true};
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    throw error;
  }finally{client.release();}
}
app.patch('/api/users/:uid',auth,admin,async(req,res)=>{
  try{
    const result=await updateUserWithAdminGuard({uid:req.params.uid,body:req.body,actorId:req.user.id});
    if(result.error)return res.status(result.status).json({error:result.error});
    res.json({user:result.user});
  }catch(error){console.error('User update failed',error);res.status(500).json({error:'USER_UPDATE_FAILED'});}
});
app.delete('/api/users/:uid',auth,admin,async(req,res)=>{
  try{
    const result=await disableUserWithAdminGuard({uid:req.params.uid,actorId:req.user.id});
    if(result.error)return res.status(result.status).json({error:result.error});
    res.json({ok:true});
  }catch(error){console.error('User disable failed',error);res.status(500).json({error:'USER_DISABLE_FAILED'});}
});

app.get('/api/vehicles',auth,async(_req,res)=>{
  const r=await q('SELECT * FROM vehicles ORDER BY registration');
  res.json({vehicles:r.rows});
});
app.post('/api/vehicles',auth,admin,async(req,res)=>{
  const registration=String(req.body?.registration||'').trim().toUpperCase();
  const name=String(req.body?.name||'').trim();
  if(!registration)return res.status(400).json({error:'REGISTRATION_REQUIRED'});
  try{
    const r=await q('INSERT INTO vehicles(id,registration,name) VALUES($1,$2,$3) RETURNING *',[id(),registration,name]);
    res.status(201).json({vehicle:r.rows[0]});
  }catch(e){
    if(e?.code==='23505')return res.status(409).json({error:'VEHICLE_ALREADY_EXISTS'});
    console.error('Vehicle creation failed',e);
    res.status(500).json({error:'VEHICLE_CREATION_FAILED'});
  }
});
app.patch('/api/vehicles/:id',auth,admin,async(req,res)=>{
  const r=await q('UPDATE vehicles SET registration=COALESCE($2,registration),name=COALESCE($3,name),active=COALESCE($4,active),updated_at=NOW() WHERE id=$1 RETURNING *',[req.params.id,req.body?.registration?String(req.body.registration).trim().toUpperCase():null,req.body?.name,req.body?.active]);
  if(!r.rows[0])return res.status(404).json({error:'VEHICLE_NOT_FOUND'});
  res.json({vehicle:r.rows[0]});
});
app.delete('/api/vehicles/:id',auth,admin,async(req,res)=>{
  try{
    const r=await q('DELETE FROM vehicles WHERE id=$1 RETURNING id',[req.params.id]);
    if(!r.rows[0])return res.status(404).json({error:'VEHICLE_NOT_FOUND'});
    res.json({ok:true});
  }catch(error){
    if(error?.code==='23503')return res.status(409).json({error:'VEHICLE_IN_USE'});
    console.error('Vehicle deletion failed',error);
    res.status(500).json({error:'VEHICLE_DELETE_FAILED'});
  }
});

app.get('/api/phones',auth,admin,async(_req,res)=>{
  const r=await q('SELECT id,name,active,last_seen_at,created_at,updated_at FROM phones ORDER BY name');
  res.json({phones:r.rows});
});
app.post('/api/phones',auth,admin,async(req,res)=>{
  const name=String(req.body?.name||'').trim();
  if(!name)return res.status(400).json({error:'PHONE_NAME_REQUIRED'});
  const token=randomToken();
  const r=await q('INSERT INTO phones(id,name,device_token_hash) VALUES($1,$2,$3) RETURNING id,name,active,created_at',[id(),name,hashToken(token)]);
  res.status(201).json({phone:r.rows[0],deviceToken:token});
});
app.patch('/api/phones/:id',auth,admin,async(req,res)=>{
  const r=await q('UPDATE phones SET name=COALESCE($2,name),active=COALESCE($3,active),updated_at=NOW() WHERE id=$1 RETURNING id,name,active,last_seen_at,created_at,updated_at',[req.params.id,req.body?.name,req.body?.active]);
  if(!r.rows[0])return res.status(404).json({error:'PHONE_NOT_FOUND'});
  res.json({phone:r.rows[0]});
});
app.delete('/api/phones/:id',auth,admin,async(req,res)=>{
  const r=await q('DELETE FROM phones WHERE id=$1 RETURNING id',[req.params.id]);
  if(!r.rows[0])return res.status(404).json({error:'PHONE_NOT_FOUND'});
  res.json({ok:true});
});

app.get('/api/assignments',auth,admin,async(_req,res)=>{
  const r=await q('SELECT a.*,v.registration,v.name AS vehicle_name,p.name AS phone_name,u.display_name AS user_name FROM assignments a JOIN vehicles v ON v.id=a.vehicle_id JOIN phones p ON p.id=a.phone_id LEFT JOIN users u ON u.id=a.user_id WHERE a.active=true ORDER BY v.registration');
  res.json({assignments:r.rows});
});
app.post('/api/assignments',auth,admin,async(req,res)=>{
  const {vehicleId,phoneId,userId}=req.body||{};
  if(!vehicleId||!phoneId||!userId)return res.status(400).json({error:'ASSIGNMENT_REQUIRED'});
  const client=await pool.connect();
  try{
    await client.query('BEGIN');
    const vehicle=await client.query('SELECT id,active FROM vehicles WHERE id=$1 FOR UPDATE',[vehicleId]);
    if(!vehicle.rows[0]){await client.query('ROLLBACK');return res.status(404).json({error:'VEHICLE_NOT_FOUND'});}
    if(!vehicle.rows[0].active){await client.query('ROLLBACK');return res.status(409).json({error:'VEHICLE_INACTIVE'});}
    const phone=await client.query('SELECT id,active FROM phones WHERE id=$1 FOR UPDATE',[phoneId]);
    if(!phone.rows[0]){await client.query('ROLLBACK');return res.status(404).json({error:'PHONE_NOT_FOUND'});}
    if(!phone.rows[0].active){await client.query('ROLLBACK');return res.status(409).json({error:'PHONE_INACTIVE'});}
    const user=await client.query('SELECT id,role,disabled FROM users WHERE id=$1 FOR UPDATE',[userId]);
    if(!user.rows[0]){await client.query('ROLLBACK');return res.status(404).json({error:'USER_NOT_FOUND'});}
    if(user.rows[0].disabled||user.rows[0].role!=='locator'){await client.query('ROLLBACK');return res.status(409).json({error:'INVALID_LOCATOR'});}
    await client.query('UPDATE assignments SET active=false,updated_at=NOW() WHERE vehicle_id=$1 OR phone_id=$2',[vehicleId,phoneId]);
    const inserted=await client.query('INSERT INTO assignments(id,vehicle_id,phone_id,user_id) VALUES($1,$2,$3,$4) RETURNING *',[id(),vehicleId,phoneId,userId]);
    await client.query('COMMIT');
    res.status(201).json({assignment:inserted.rows[0]});
  }catch(e){
    try{await client.query('ROLLBACK');}catch{}
    if(e?.code==='23505')return res.status(409).json({error:'ASSIGNMENT_CONFLICT'});
    console.error('Assignment error',e);
    res.status(400).json({error:'ASSIGNMENT_FAILED'});
  }finally{client.release();}
});

async function deviceVehicle(token){
  const r=await q('SELECT v.* FROM phones p JOIN assignments a ON a.phone_id=p.id AND a.active=true JOIN vehicles v ON v.id=a.vehicle_id WHERE p.device_token_hash=$1 AND p.active=true AND v.active=true',[hashToken(token)]);
  return r.rows[0];
}
app.get('/api/gps/device',async(req,res)=>{
  const token=String(req.headers['x-device-token']||'').trim();
  const v=await deviceVehicle(token);
  if(!v)return res.status(401).json({error:'DEVICE_NOT_ASSIGNED'});
  res.json({vehicleId:v.id,registration:v.registration,name:v.name});
});
app.post('/api/gps',async(req,res)=>{
  const token=String(req.headers['x-device-token']||'').trim();
  const v=await deviceVehicle(token);
  if(!v)return res.status(401).json({error:'DEVICE_NOT_ASSIGNED'});
  const normalized=normalizeGpsPayload(req.body||{});
  if(!normalized.ok)return res.status(400).json({error:normalized.error});
  const {latitude:lat,longitude:lon,accuracy,altitude,speed,heading,observed,pointId}=normalized;
  const previousResult=await q('SELECT driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at,latitude,longitude,speed,observed_at FROM gps_history WHERE vehicle_id=$1 AND observed_at < $2 ORDER BY observed_at DESC,id DESC LIMIT 1',[v.id,observed]);
  const previousPoint=previousResult.rows[0]||null;
  let previousAssignedPoint=previousPoint;
  if(!previousPoint?.driver_key){
    const assignedResult=await q('SELECT driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at FROM gps_history WHERE vehicle_id=$1 AND observed_at < $2 AND driver_key IS NOT NULL ORDER BY observed_at DESC,id DESC LIMIT 1',[v.id,observed]);
    previousAssignedPoint=assignedResult.rows[0]||null;
  }
  const warehouseGeo=await getWarehouseGeo();
  let driverAssignment;
  try{driverAssignment=await resolveGpsDriverAssignment(q,observed,{point:{latitude:lat,longitude:lon,speed},previousPoint,previousAssignedPoint,warehouseGeo});}
  catch(error){
    console.error('GPS driver attribution failed; preserving previous driver assignment when available',error);
    const fallback=previousPoint?.driver_key?previousPoint:previousAssignedPoint;
    driverAssignment={
      driverKey:fallback?.driver_key||null,
      driverName:fallback?.driver_name||null,
      driverColor:fallback?.driver_color||null,
      shiftDate:fallback?.shift_date?String(fallback.shift_date).slice(0,10):null,
      shiftNumber:fallback?.shift_number==null?null:Number(fallback.shift_number),
      shiftStartedAt:fallback?.shift_started_at?new Date(fallback.shift_started_at).toISOString():null,
      shiftEndedAt:fallback?.shift_ended_at?new Date(fallback.shift_ended_at).toISOString():null
    };
  }
  // Nie pozwól, aby opóźniony punkt z kolejki offline cofnął bieżącą pozycję pojazdu.
  const currentResult=await q('INSERT INTO gps_current(vehicle_id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,NOW()) ON CONFLICT(vehicle_id) DO UPDATE SET latitude=EXCLUDED.latitude,longitude=EXCLUDED.longitude,accuracy=EXCLUDED.accuracy,altitude=EXCLUDED.altitude,speed=EXCLUDED.speed,heading=EXCLUDED.heading,observed_at=EXCLUDED.observed_at,received_at=NOW() WHERE gps_current.observed_at < EXCLUDED.observed_at',[v.id,lat,lon,accuracy,altitude,speed,heading,observed]);
  const historyInsert=await insertGpsHistoryPoint(q,{vehicleId:v.id,latitude:lat,longitude:lon,accuracy,altitude,speed,heading,observedAt:observed,driverAssignment,pointId});
  await q('UPDATE phones p SET last_seen_at=NOW(),updated_at=NOW() FROM assignments a WHERE a.phone_id=p.id AND a.vehicle_id=$1 AND a.active=true',[v.id]);
  res.json({ok:true,vehicleId:v.id,registration:v.registration,observedAt:observed.toISOString(),pointId,inserted:historyInsert.inserted,duplicate:historyInsert.duplicate,currentUpdated:Number(currentResult.rowCount)>0});
});
function gpsReader(req,res,next){
  const {role,id,person_key}=req.user;
  if(role==='locator'||canReadVehicleTelemetry({role,userId:id,personKey:person_key,unlinkedApproved:req.user.unlinked_access_approved}))return next();
  return res.status(403).json({error:'GPS_ACCESS_FORBIDDEN'});
}
app.get('/api/gps/mine',auth,gpsReadLimit,gpsReader,async(req,res)=>{
  const r=await q('SELECT v.id,v.registration,v.name,g.latitude,g.longitude,g.accuracy,g.altitude,g.speed,g.heading,g.observed_at,g.received_at FROM assignments a JOIN vehicles v ON v.id=a.vehicle_id AND v.active=true LEFT JOIN gps_current g ON g.vehicle_id=v.id WHERE a.user_id=$1 AND a.active=true ORDER BY a.updated_at DESC LIMIT 1',[req.user.id]);
  res.json({vehicle:r.rows[0]||null});
});
app.get('/api/gps/vehicles',auth,gpsReadLimit,gpsReader,async(req,res)=>{
  res.set('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma','no-cache');
  res.set('Expires','0');
  const sql=req.user.role==='locator'
    ? 'SELECT v.id,v.registration,v.name,g.latitude,g.longitude,g.accuracy,g.altitude,g.speed,g.heading,g.observed_at,g.received_at FROM vehicles v LEFT JOIN gps_current g ON g.vehicle_id=v.id WHERE v.active=true AND EXISTS (SELECT 1 FROM assignments a WHERE a.vehicle_id=v.id AND a.user_id=$1 AND a.active=true) ORDER BY v.registration'
    : 'SELECT v.id,v.registration,v.name,g.latitude,g.longitude,g.accuracy,g.altitude,g.speed,g.heading,g.observed_at,g.received_at FROM vehicles v LEFT JOIN gps_current g ON g.vehicle_id=v.id WHERE v.active=true ORDER BY v.registration';
  const r=await q(sql,req.user.role==='locator'?[req.user.id]:[]);
  res.json({vehicles:r.rows});
});
app.patch('/api/gps/:vehicleId/points/:pointId',auth,admin,async(req,res)=>{
  const vehicleId=String(req.params.vehicleId||'');
  const pointId=String(req.params.pointId||'');
  const latitude=Number(req.body?.latitude),longitude=Number(req.body?.longitude);
  if(!/^\d+$/.test(pointId)||!Number.isFinite(latitude)||!Number.isFinite(longitude)||latitude<-90||latitude>90||longitude<-180||longitude>180)return res.status(400).json({error:'INVALID_GPS_POINT'});
  const accuracy=req.body?.accuracy==null||req.body.accuracy===''?null:Number(req.body.accuracy);
  const speedKmh=req.body?.speedKmh==null||req.body.speedKmh===''?null:Number(req.body.speedKmh);
  if((accuracy!=null&&(!Number.isFinite(accuracy)||accuracy<0||accuracy>10000))||(speedKmh!=null&&(!Number.isFinite(speedKmh)||speedKmh<0||speedKmh>300)))return res.status(400).json({error:'INVALID_GPS_POINT'});
  const result=await q('UPDATE gps_history SET latitude=$3,longitude=$4,accuracy=$5,speed=$6 WHERE vehicle_id=$1 AND id=$2 RETURNING id,latitude,longitude,accuracy,speed,observed_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at',[vehicleId,pointId,latitude,longitude,accuracy,speedKmh==null?null:speedKmh/3.6]);
  if(!result.rows[0])return res.status(404).json({error:'GPS_POINT_NOT_FOUND'});
  res.json({ok:true,point:result.rows[0]});
});

app.get('/api/gps/:vehicleId/trips',auth,async(req,res)=>{
  res.set('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma','no-cache');
  res.set('Expires','0');
  const vehicleResult=await q('SELECT id,registration,name FROM vehicles WHERE id=$1 AND active=true',[req.params.vehicleId]);
  const vehicle=vehicleResult.rows[0];
  if(!vehicle)return res.status(404).json({error:'VEHICLE_NOT_FOUND'});
  if(!await canReadGpsVehicle(req.user,vehicle.id))return res.status(403).json({error:'GPS_VEHICLE_FORBIDDEN'});
  const older=req.query.range==='older';
  const timeClause=older?"observed_at < NOW()-INTERVAL '30 days' AND observed_at >= NOW()-INTERVAL '400 days'":"observed_at >= NOW()-INTERVAL '30 days'";
  const r=await q(`SELECT id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at FROM gps_history WHERE vehicle_id=$1 AND ${timeClause} ORDER BY observed_at DESC LIMIT 120000`,[vehicle.id]);
  const {buildTrips,buildWarehouseStops}=await import('./tripHistory.js');
  const warehouseGeo=await getWarehouseGeo();
  const trips=buildTrips(r.rows,{vehicleId:vehicle.id,includePoints:false,warehouseGeo,requireWarehouseEndpoints:true});
  const warehouseStops=buildWarehouseStops(r.rows,{warehouseGeo}).map(stop=>({...stop,vehicleId:vehicle.id}));
  res.json({vehicleId:vehicle.id,registration:vehicle.registration,name:vehicle.name,trips,warehouseStops});
});
const clearGpsTripHistory=async(req,res)=>{
  const vehicleId=String(req.params.vehicleId||'');
  const vehicle=await q('SELECT id FROM vehicles WHERE id=$1',[vehicleId]);
  if(!vehicle.rows[0])return res.status(404).json({error:'VEHICLE_NOT_FOUND'});
  const result=await q('DELETE FROM gps_history WHERE vehicle_id=$1',[vehicleId]);
  console.info('GPS trip history cleared',{vehicleId,deletedCount:result.rowCount||0,method:req.method});
  res.set('X-GPS-History-Clear','v1');
  res.json({ok:true,deletedCount:result.rowCount||0,vehicleId,method:req.method});
};
app.post('/api/gps/:vehicleId/trips/clear',auth,admin,clearGpsTripHistory);
app.delete('/api/gps/:vehicleId/trips',auth,admin,clearGpsTripHistory);

app.get('/api/gps/:vehicleId/trips/:tripId',auth,async(req,res)=>{
  res.set('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');
  res.set('Pragma','no-cache');
  res.set('Expires','0');
  const vehicleResult=await q('SELECT id,registration,name FROM vehicles WHERE id=$1 AND active=true',[req.params.vehicleId]);
  const vehicle=vehicleResult.rows[0];
  if(!vehicle)return res.status(404).json({error:'VEHICLE_NOT_FOUND'});
  if(!await canReadGpsVehicle(req.user,vehicle.id))return res.status(403).json({error:'GPS_VEHICLE_FORBIDDEN'});
  const tripId=String(req.params.tripId||'');
  const match=tripId.match(/^trip-(\d+)$/);
  if(!match)return res.status(400).json({error:'INVALID_TRIP_ID'});
  const anchorResult=await q('SELECT observed_at FROM gps_history WHERE id=$1 AND vehicle_id=$2 AND observed_at>=NOW()-INTERVAL \'400 days\'',[match[1],vehicle.id]);
  if(!anchorResult.rows[0])return res.status(404).json({error:'TRIP_NOT_FOUND'});
  const r=await q("SELECT id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at FROM gps_history WHERE vehicle_id=$1 AND observed_at BETWEEN $2::timestamptz-INTERVAL '18 hours' AND $2::timestamptz+INTERVAL '18 hours' AND observed_at>=NOW()-INTERVAL '400 days' ORDER BY observed_at DESC LIMIT 40000",[vehicle.id,anchorResult.rows[0].observed_at]);
  const {buildTrips}=await import('./tripHistory.js');
  const warehouseGeo=await getWarehouseGeo();
  const trip=buildTrips(r.rows,{vehicleId:vehicle.id,includePoints:true,warehouseGeo,requireWarehouseEndpoints:true}).find(x=>x.id===tripId);
  if(!trip)return res.status(404).json({error:'TRIP_NOT_FOUND'});
  if(req.query.matched==='1'){
    const matching=await matchGpsPoints(trip.points.map(point=>({...point,observed_at:point.observedAt})),{vehicleId:vehicle.id,tripId});
    return res.json({vehicleId:vehicle.id,registration:vehicle.registration,name:vehicle.name,trip,matchedSegments:matching.matchedSegments,matched:matching.matched});
  }
  res.json({vehicleId:vehicle.id,registration:vehicle.registration,name:vehicle.name,trip});
});
app.get('/api/gps/:vehicleId/history',auth,async(req,res)=>{
  if(!await canReadGpsVehicle(req.user,req.params.vehicleId))return res.status(403).json({error:'GPS_VEHICLE_FORBIDDEN'});
  const r=await q("SELECT id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at FROM gps_history WHERE vehicle_id=$1 AND observed_at>=NOW()-INTERVAL '7 days' ORDER BY observed_at DESC LIMIT 5000",[req.params.vehicleId]);
  if(req.query.matched==='1'){
    const matching=await matchGpsPoints(r.rows,{vehicleId:req.params.vehicleId,tripId:'history'});
    return res.json({history:r.rows,matchedSegments:matching.matchedSegments,matched:matching.matched});
  }
  res.json({history:r.rows});
});

// Compatibility routes use the same documents.schedules records as the app store and atomic patch API.
app.get('/api/schedules/:weekId',auth,async(req,res)=>{
  const r=await q('SELECT doc_id,payload,revision,updated_at,updated_by FROM documents WHERE collection_name=$1 AND doc_id=$2',['schedules',req.params.weekId]);
  if(!r.rows[0])return res.json({schedule:null});
  const row=r.rows[0];
  res.json({schedule:{week_id:row.doc_id,payload:row.payload,revision:row.revision,updated_at:row.updated_at,updated_by:row.updated_by}});
});
app.put('/api/schedules/:weekId',auth,admin,scheduleWriteLimit,async(req,res)=>{
  const payload=req.body?.payload;
  const validation=validateScheduleDuration(payload);
  if(!validation.ok)return res.status(400).json({error:validation.reason,...validation});
  const r=await q('INSERT INTO documents(collection_name,doc_id,payload,revision,updated_by) VALUES($1,$2,$3::jsonb,1,$4) ON CONFLICT(collection_name,doc_id) DO UPDATE SET payload=EXCLUDED.payload,revision=documents.revision+1,updated_at=NOW(),updated_by=EXCLUDED.updated_by RETURNING doc_id,payload,revision,updated_at,updated_by',['schedules',req.params.weekId,JSON.stringify(payload),req.user.id]);
  const row=r.rows[0];
  res.json({schedule:{week_id:row.doc_id,payload:row.payload,revision:row.revision,updated_at:row.updated_at,updated_by:row.updated_by}});
});


function jsonEqual(a,b){
 if(a===b)return true;
 if(a===null||b===null||typeof a!=='object'||typeof b!=='object')return a===b;
 if(Array.isArray(a)||Array.isArray(b)){
  if(!Array.isArray(a)||!Array.isArray(b)||a.length!==b.length)return false;
  return a.every((value,index)=>jsonEqual(value,b[index]));
 }
 const ak=Object.keys(a).sort(),bk=Object.keys(b).sort();
 if(ak.length!==bk.length)return false;
 return ak.every((key,index)=>key===bk[index]&&jsonEqual(a[key],b[key]));
}
function scheduleSlotKey(weekId,dayOffset,shiftNumber){
 const m=String(weekId).match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m)throw new Error('INVALID_WEEK_ID');
 const d=new Date(Date.UTC(Number(m[1]),Number(m[2])-1,Number(m[3])+Number(dayOffset)));
 const date=d.getUTCFullYear()+'-'+String(d.getUTCMonth()+1).padStart(2,'0')+'-'+String(d.getUTCDate()).padStart(2,'0');
 return 'shift_'+date+'_'+shiftNumber;
}
function normalizeScheduleShifts(payload,weekId){
 if(payload.shifts&&typeof payload.shifts==='object')return {...payload.shifts};
 const map={};
 if(Array.isArray(payload.week))payload.week.forEach((day,di)=>(day.shifts||[]).forEach((shift,si)=>{
  const date=scheduleSlotKey(weekId,di,si+1).slice(6,-2);
  map['shift_'+date+'_'+(si+1)]={...shift,id:shift.id||di+'-'+(si+1),shift:si+1,person:shift.person||null,warehouse:shift.warehouse||day.warehouse||''};
 }));
 return map;
}
// Public read-only weekly schedule. No account, password or access token is required.
app.get('/api/public/schedule',publicScheduleReadLimit,async(req,res)=>{
 const weekId=String(req.query.weekId||'');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(weekId))return res.status(400).json({error:'INVALID_WEEK_ID'});
 const date=new Date(weekId+'T00:00:00');
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==weekId||date.getUTCDay()!==1)return res.status(400).json({error:'WEEK_ID_MUST_BE_MONDAY'});
 try{
  const scheduleResult=await q('SELECT payload FROM documents WHERE collection_name=$1 AND doc_id=$2 LIMIT 1',['schedules',weekId]);
  const settingsResult=await q('SELECT payload FROM documents WHERE collection_name=$1 AND doc_id=$2 LIMIT 1',['settings','main']);
  const payload=scheduleResult.rows[0]?.payload||{};
  const rawShifts=normalizeScheduleShifts(payload,weekId);
  const shifts={};
  for(const [key,value] of Object.entries(rawShifts)){
   if(!/^shift_\d{4}-\d{2}-\d{2}_[12]$/.test(key)||!value||typeof value!=='object')continue;
   shifts[key]={
    id:String(value.id||key),
    shift:Number(value.shift)||Number(key.slice(-1)),
    person:typeof value.person==='string'?value.person:null,
    warehouse:typeof value.warehouse==='string'?value.warehouse:'',
    startTime:typeof value.startTime==='string'?value.startTime:'',
    endTime:typeof value.endTime==='string'?value.endTime:''
   };
  }
  const settings=settingsResult.rows[0]?.payload||{};
  const customPeople=settings.customPeople&&typeof settings.customPeople==='object'?settings.customPeople:{};
  const people={};
  for(const [key,value] of Object.entries(customPeople)){
   if(!/^E_[a-z0-9]+$/.test(key)&&!['P','M','L'].includes(key))continue;
   if(!value||typeof value!=='object')continue;
   people[key]={name:String(value.name||key).slice(0,80),archived:!!value.archived};
  }
  const personColors={};
  const rawColors=settings.personColors&&typeof settings.personColors==='object'?settings.personColors:{};
  for(const [key,value] of Object.entries(rawColors)){
   if((['P','M','L'].includes(key)||/^E_[a-z0-9]+$/.test(key))&&/^#[0-9a-fA-F]{6}$/.test(String(value||'')))personColors[key]=String(value);
  }
  res.set('Cache-Control','no-store');
  res.json({weekId,schedule:{weekId,config:payload.config&&typeof payload.config==='object'?payload.config:{},shifts},people,personColors});
 }catch(error){
  console.error('Public schedule read failed',error);
  res.status(500).json({error:'PUBLIC_SCHEDULE_UNAVAILABLE'});
 }
});

async function lockDocument(client,collectionName,docId){
 const r=await client.query('SELECT payload,revision,updated_at,updated_by FROM documents WHERE collection_name=$1 AND doc_id=$2 FOR UPDATE',[collectionName,docId]);
 return r.rows[0]||null;
}
app.patch('/api/schedules/:weekId/patch',auth,admin,scheduleWriteLimit,async(req,res)=>{
 const weekId=String(req.params.weekId||''),b=req.body||{},slots=b.slots&&typeof b.slots==='object'?b.slots:{},expected=b.expectedSlots&&typeof b.expectedSlots==='object'?b.expectedSlots:{},hasConfig=Object.prototype.hasOwnProperty.call(b,'config'),client=await pool.connect();
 try{
 await client.query('BEGIN');
 let row=await lockDocument(client,'schedules',weekId);
 if(!row&&b.createIfMissing===true){
  const initial={weekId,shifts:{},config:b.expectedConfig??null};
  await client.query('INSERT INTO documents(collection_name,doc_id,payload,revision,updated_by) VALUES($1,$2,$3::jsonb,1,$4) ON CONFLICT(collection_name,doc_id) DO NOTHING',['schedules',weekId,JSON.stringify(initial),req.user.id]);
  row=await lockDocument(client,'schedules',weekId);
 }
 if(!row){await client.query('ROLLBACK');return res.status(404).json({error:'SCHEDULE_NOT_FOUND'});}
 const payload=row.payload&&typeof row.payload==='object'?row.payload:{},shifts=normalizeScheduleShifts(payload,weekId),conflicts=[];
 for(const key of Object.keys(slots)){if(!/^shift_[0-9]{4}-[0-9]{2}-[0-9]{2}_[12]$/.test(key)){await client.query('ROLLBACK');return res.status(400).json({error:'INVALID_SHIFT_KEY'});}const he=Object.prototype.hasOwnProperty.call(expected,key),hc=Object.prototype.hasOwnProperty.call(shifts,key);if(he!==hc||(he&&!jsonEqual(expected[key],shifts[key])))conflicts.push(key);}
 if(hasConfig&&Object.prototype.hasOwnProperty.call(b,'expectedConfig')&&!jsonEqual(payload.config??null,b.expectedConfig??null))conflicts.push('config');
 if(conflicts.length){await client.query('ROLLBACK');return res.status(409).json({error:'SCHEDULE_FIELD_CONFLICT',conflicts});}
 for(const [k,v] of Object.entries(slots)){if(v===null)delete shifts[k];else shifts[k]=v;}
 const next={...payload,weekId,shifts,updatedAt:new Date().toISOString(),updatedBy:req.user.id};if(hasConfig)next.config=b.config;
 const validation=validateScheduleDuration(next);
 if(!validation.ok){await client.query('ROLLBACK');return res.status(400).json({error:validation.reason,...validation});}
 const u=await client.query('UPDATE documents SET payload=$3::jsonb,revision=revision+1,updated_at=NOW(),updated_by=$4 WHERE collection_name=$1 AND doc_id=$2 RETURNING revision,payload,updated_at',['schedules',weekId,JSON.stringify(next),req.user.id]);
 await client.query('COMMIT');res.json({ok:true,revision:u.rows[0].revision,data:u.rows[0].payload,updatedAt:u.rows[0].updated_at});
 }catch(e){try{await client.query('ROLLBACK');}catch{}console.error('Schedule patch failed',e);res.status(500).json({error:'SCHEDULE_PATCH_FAILED'});}finally{client.release();}
});
app.post('/api/proposals/:proposalId/approve',auth,admin,proposalWriteLimit,async(req,res)=>{
 const pid=String(req.params.proposalId||''),weekId=String(req.body?.weekId||''),aKey=String(req.body?.fromKey||''),bKey=String(req.body?.toKey||'');
 if(!weekId||!/^shift_[0-9]{4}-[0-9]{2}-[0-9]{2}_[12]$/.test(aKey)||!/^shift_[0-9]{4}-[0-9]{2}-[0-9]{2}_[12]$/.test(bKey)||aKey===bKey)return res.status(400).json({error:'INVALID_PROPOSAL_APPROVAL'});
 const client=await pool.connect();try{await client.query('BEGIN');
 const pr=await client.query('SELECT payload FROM documents WHERE collection_name=$1 AND doc_id=$2 FOR UPDATE',['proposals',pid]);if(!pr.rows[0]){await client.query('ROLLBACK');return res.status(404).json({error:'PROPOSAL_NOT_FOUND'});}
 const p=pr.rows[0].payload||{};if(p.status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'PROPOSAL_NOT_PENDING'});}if(String(p.weekKey||weekId)!==weekId){await client.query('ROLLBACK');return res.status(409).json({error:'PROPOSAL_WEEK_MISMATCH'});}
 const expectedFrom=scheduleSlotKey(weekId,Number(p.fromDay),Number(p.fromShift)),expectedTo=scheduleSlotKey(weekId,Number(p.toDay),Number(p.toShift));
 if(aKey!==expectedFrom||bKey!==expectedTo){await client.query('ROLLBACK');return res.status(400).json({error:'PROPOSAL_SLOT_MISMATCH'});}
 const scheduleRow=await lockDocument(client,'schedules',weekId);if(!scheduleRow){await client.query('ROLLBACK');return res.status(404).json({error:'SCHEDULE_NOT_FOUND'});}const sr={rows:[scheduleRow]};
 const data=sr.rows[0].payload||{},shifts=normalizeScheduleShifts(data,weekId),x=shifts[aKey],y=shifts[bKey],ea=p.fromExpectedPerson??p.fromPerson??null,eb=p.toExpectedPerson??p.toPerson??null;
 if(!x||!y||x.person!==ea||y.person!==eb||x.locked||y.locked){await client.query('ROLLBACK');return res.status(409).json({error:'PROPOSAL_STALE'});}
 shifts[aKey]={...x,person:y.person,manual:true};shifts[bKey]={...y,person:x.person,manual:true};const next={...data,shifts,updatedAt:new Date().toISOString(),updatedBy:req.user.id};
 const validation=validateScheduleDuration(next);
 if(!validation.ok){await client.query('ROLLBACK');return res.status(400).json({error:validation.reason,...validation});}
 await client.query('UPDATE documents SET payload=$3::jsonb,revision=revision+1,updated_at=NOW(),updated_by=$4 WHERE collection_name=$1 AND doc_id=$2',['schedules',weekId,JSON.stringify(next),req.user.id]);
 const np={...p,status:'approved',approvedAt:new Date().toISOString(),approvedBy:req.user.id};await client.query('UPDATE documents SET payload=$3::jsonb,revision=revision+1,updated_at=NOW(),updated_by=$4 WHERE collection_name=$1 AND doc_id=$2',['proposals',pid,JSON.stringify(np),req.user.id]);
 await client.query('COMMIT');res.json({ok:true,schedule:next,proposal:np});
 }catch(e){try{await client.query('ROLLBACK');}catch{}console.error('Proposal approval failed',e);res.status(500).json({error:'PROPOSAL_APPROVAL_FAILED'});}finally{client.release();}
});
app.post('/api/proposals/:proposalId/reject',auth,admin,proposalWriteLimit,async(req,res)=>{
 const client=await pool.connect();try{await client.query('BEGIN');const r=await client.query('SELECT payload FROM documents WHERE collection_name=$1 AND doc_id=$2 FOR UPDATE',['proposals',String(req.params.proposalId)]);if(!r.rows[0]){await client.query('ROLLBACK');return res.status(404).json({error:'PROPOSAL_NOT_FOUND'});}const p=r.rows[0].payload||{};if(p.status!=='pending'){await client.query('ROLLBACK');return res.status(409).json({error:'PROPOSAL_NOT_PENDING'});}const next={...p,status:'rejected',rejectedAt:new Date().toISOString(),rejectedBy:req.user.id};await client.query('UPDATE documents SET payload=$3::jsonb,revision=revision+1,updated_at=NOW(),updated_by=$4 WHERE collection_name=$1 AND doc_id=$2',['proposals',String(req.params.proposalId),JSON.stringify(next),req.user.id]);await client.query('COMMIT');res.json({ok:true,proposal:next});}catch(e){try{await client.query('ROLLBACK');}catch{}res.status(500).json({error:'PROPOSAL_REJECTION_FAILED'});}finally{client.release();}
});

app.get('/api/store/:collection',auth,async(req,res)=>{
  try{
    assertCollectionName(req.params.collection);
    let sql='SELECT doc_id,payload,revision,updated_at,updated_by FROM documents WHERE collection_name=$1';
    const params=[req.params.collection];
    let i=2;
    if(req.query.whereField){
      sql+=' AND payload->>$'+i+'=$'+(i+1);
      params.push(String(req.query.whereField),String(req.query.whereValue??''));
      i+=2;
    }
    if(req.query.orderField){
      sql+=' ORDER BY payload->>$'+i+' '+(String(req.query.orderDirection||'desc').toLowerCase()==='asc'?'ASC':'DESC');
      params.push(String(req.query.orderField));
      i++;
    }else{
      sql+=' ORDER BY updated_at DESC';
    }
    const lim=Math.min(500,Math.max(1,Number(req.query.limit)||100));
    sql+=' LIMIT '+lim;
    const r=await q(sql,params);
    const docs=r.rows.filter(x=>canStoreRead(req.params.collection,req.user,x.payload||{})).map(x=>({id:x.doc_id,...x.payload,_revision:x.revision,_updatedAt:x.updated_at,_updatedBy:x.updated_by}));
    res.json({docs});
  }catch(e){res.status(400).json({error:e.message});}
});
app.get('/api/store/:collection/:id',auth,async(req,res)=>{
  try{
    assertCollectionName(req.params.collection);
    const r=await q('SELECT doc_id,payload,revision,updated_at,updated_by FROM documents WHERE collection_name=$1 AND doc_id=$2',[req.params.collection,req.params.id]);
    if(!r.rows[0])return res.json({exists:false});
    if(!canStoreRead(req.params.collection,req.user,r.rows[0].payload||{}))return res.status(403).json({error:'STORE_READ_FORBIDDEN'});
    res.json({exists:true,id:r.rows[0].doc_id,data:r.rows[0].payload,revision:r.rows[0].revision,updatedAt:r.rows[0].updated_at,updatedBy:r.rows[0].updated_by});
  }catch(e){res.status(400).json({error:e.message});}
});
// Keep the generic schedule writer compatible with its shallow merge contract,
// but validate the actual locked record, not a stale pre-read or partial payload.
async function putValidatedScheduleStore(req,res,merge,payload,expectedRevision,hasExpectedRevision){
  if(!canStoreWrite('schedules',req.user,payload,null))return res.status(403).json({error:'STORE_WRITE_FORBIDDEN'});
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return res.status(400).json({error:'SCHEDULE_PAYLOAD_INVALID'});
  const docId=req.params.id,client=await pool.connect();
  const reject=async(status,body)=>{await client.query('ROLLBACK');return res.status(status).json(body);};
  const accept=async(row)=>{await client.query('COMMIT');return res.json({ok:true,id:row.doc_id||docId,data:row.payload,revision:row.revision,updatedAt:row.updated_at});};
  try{
    await client.query('BEGIN');
    let row=await lockDocument(client,'schedules',docId);
    if(hasExpectedRevision&&(row?.revision??null)!==expectedRevision)return await reject(409,{error:'REVISION_CONFLICT',revision:row?.revision??null});
    if(!row){
      const validation=validateScheduleStorePayload(docId,payload);
      if(!validation.ok)return await reject(400,{error:validation.reason,...validation});
      const inserted=await client.query('INSERT INTO documents(collection_name,doc_id,payload,revision,updated_by) VALUES($1,$2,$3::jsonb,1,$4) ON CONFLICT(collection_name,doc_id) DO NOTHING RETURNING *',['schedules',docId,JSON.stringify(payload),req.user.id]);
      if(inserted.rows[0])return await accept(inserted.rows[0]);
      // A concurrent first insert became visible. Lock that row and validate
      // its actual effective merge rather than applying a stale write.
      row=await lockDocument(client,'schedules',docId);
      if(!row)return await reject(409,{error:'REVISION_CONFLICT'});
    }
    const effective=merge?{...row.payload,...payload}:payload;
    const validation=validateScheduleStorePayload(docId,effective);
    if(!validation.ok)return await reject(400,{error:validation.reason,...validation});
    const updated=await client.query('UPDATE documents SET payload=$3::jsonb,revision=revision+1,updated_at=NOW(),updated_by=$4 WHERE collection_name=$1 AND doc_id=$2 RETURNING *',['schedules',docId,JSON.stringify(effective),req.user.id]);
    if(!updated.rows[0])return await reject(409,{error:'REVISION_CONFLICT'});
    return await accept(updated.rows[0]);
  }catch(error){try{await client.query('ROLLBACK');}catch{}console.error('Schedule store write failed',error);return res.status(500).json({error:'SCHEDULE_STORE_WRITE_FAILED'});}finally{client.release();}
}
app.put('/api/store/:collection/:id',auth,async(req,res)=>{
  try{
    assertCollectionName(req.params.collection);
    const merge=req.query.merge!=='false';
    const payload=req.body?.payload||{};
    const expectedRevision=Number(req.body?.expectedRevision);
    const hasExpectedRevision=Number.isInteger(expectedRevision)&&expectedRevision>0;
    if(req.params.collection==='schedules')return await putValidatedScheduleStore(req,res,merge,req.body?.payload,expectedRevision,hasExpectedRevision);
    const existingResult=await q('SELECT payload,revision FROM documents WHERE collection_name=$1 AND doc_id=$2',[req.params.collection,req.params.id]);
    const existing=existingResult.rows[0]?.payload||null;
    const currentRevision=existingResult.rows[0]?.revision||null;
    const effective=merge&&existing?{...existing,...payload}:payload;
    if(!canStoreWrite(req.params.collection,req.user,effective,existing))return res.status(403).json({error:'STORE_WRITE_FORBIDDEN'});
    if(req.params.collection==='warehouseZones'&&req.params.id==='main'){
      const validation=validateWarehouseGeoPayload(effective);
      if(!validation.valid)return res.status(400).json({error:validation.reason,warehouse:validation.warehouse,warehouses:validation.warehouses});
    }
    if(hasExpectedRevision && currentRevision!==expectedRevision)return res.status(409).json({error:'REVISION_CONFLICT',revision:currentRevision});
    let r;
    if(hasExpectedRevision && existing){
      const sql=merge
        ? 'UPDATE documents SET payload=documents.payload || $3::jsonb,revision=revision+1,updated_at=NOW(),updated_by=$4 WHERE collection_name=$1 AND doc_id=$2 AND revision=$5 RETURNING *'
        : 'UPDATE documents SET payload=$3::jsonb,revision=revision+1,updated_at=NOW(),updated_by=$4 WHERE collection_name=$1 AND doc_id=$2 AND revision=$5 RETURNING *';
      const updated=await q(sql,[req.params.collection,req.params.id,JSON.stringify(payload),req.user.id,expectedRevision]);
      if(!updated.rows[0])return res.status(409).json({error:'REVISION_CONFLICT'});
      r=updated;
    }else{
      const sql=merge
        ? 'INSERT INTO documents(collection_name,doc_id,payload,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(collection_name,doc_id) DO UPDATE SET payload=documents.payload || EXCLUDED.payload,revision=documents.revision+1,updated_at=NOW(),updated_by=EXCLUDED.updated_by RETURNING *'
        : 'INSERT INTO documents(collection_name,doc_id,payload,updated_by) VALUES($1,$2,$3,$4) ON CONFLICT(collection_name,doc_id) DO UPDATE SET payload=EXCLUDED.payload,revision=documents.revision+1,updated_at=NOW(),updated_by=EXCLUDED.updated_by RETURNING *';
      r=await q(sql,[req.params.collection,req.params.id,payload,req.user.id]);
    }
    res.json({ok:true,id:r.rows[0].doc_id,data:r.rows[0].payload,revision:r.rows[0].revision,updatedAt:r.rows[0].updated_at});
  }catch(e){res.status(400).json({error:e.message});}
});
app.post('/api/store/:collection',auth,async(req,res)=>{
  try{
    assertCollectionName(req.params.collection);
    const docId=crypto.randomUUID();
    const payload=req.body?.payload||{};
    if(!canStoreWrite(req.params.collection,req.user,payload,null))return res.status(403).json({error:'STORE_WRITE_FORBIDDEN'});
    if(req.params.collection==='schedules'){
      const validation=validateScheduleStorePayload(docId,req.body?.payload);
      if(!validation.ok)return res.status(400).json({error:validation.reason,...validation});
    }
    const r=await q('INSERT INTO documents(collection_name,doc_id,payload,updated_by) VALUES($1,$2,$3,$4) RETURNING *',[req.params.collection,docId,payload,req.user.id]);
    res.status(201).json({ok:true,id:docId,data:r.rows[0].payload,revision:1,updatedAt:r.rows[0].updated_at});
  }catch(e){res.status(400).json({error:e.message});}
});
app.delete('/api/store/:collection/:id',auth,async(req,res)=>{
  try{
    assertCollectionName(req.params.collection);
    const existing=await q('SELECT payload FROM documents WHERE collection_name=$1 AND doc_id=$2',[req.params.collection,req.params.id]);
    if(existing.rows[0]&&!canStoreWrite(req.params.collection,req.user,existing.rows[0].payload||{},existing.rows[0].payload||{}))return res.status(403).json({error:'STORE_WRITE_FORBIDDEN'});
    await q('DELETE FROM documents WHERE collection_name=$1 AND doc_id=$2',[req.params.collection,req.params.id]);
    res.json({ok:true});
  }catch(e){res.status(400).json({error:e.message});}
});

app.use((err,_req,res,_next)=>{
  console.error('API error',err);
  if(res.headersSent)return;
  res.status(500).json({error:'INTERNAL_SERVER_ERROR'});
});

// Historia GPS jest archiwizowana. Nie usuwamy automatycznie tras starszych niż 30 dni.
// Starsze przejazdy są dostępne w zakładce archiwum historii tras.

async function bootstrap(){
  if(!process.env.DATABASE_URL)console.warn('DATABASE_URL is not set.');
  if(process.env.DATABASE_URL){
    const schema=await readFile(new URL('./schema.sql',import.meta.url),'utf8');
    for(const statement of schema.split(';').map(x=>x.trim()).filter(Boolean))await q(statement);
    // One-way compatibility migration: import legacy schedule rows only when
    // the canonical documents.schedules record does not already exist.
    await q(`INSERT INTO documents(collection_name,doc_id,payload,revision,updated_at,updated_by)
      SELECT 'schedules',week_id,payload,revision,updated_at,updated_by
      FROM schedules
      ON CONFLICT(collection_name,doc_id) DO NOTHING`);
    // Nie czyścimy historii GPS: starsze trasy pozostają dostępne w archiwum.
  }
  app.listen(PORT,()=>console.log('Grafik Pracy central API listening on '+PORT));
}
bootstrap().catch(error=>{console.error('API bootstrap failed',error);process.exit(1);});
