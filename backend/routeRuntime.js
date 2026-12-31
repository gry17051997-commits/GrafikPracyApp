// Runtime rollout state. No migration or production write is performed here.
// A failed/partial catalog never selects the legacy read bridge.
import {tryRouteSchemaShared,readRouteSchemaPresence,verifyRouteDbTarget} from './routeSchemaLifecycle.js';
import {requireReviewedRouteSchema} from './tripSchemaAdmission.js';
const parseKey=value=>{
 if(typeof value!=='string'||! /^[A-Za-z0-9+/]{43}=$/.test(value))return null;
 const k=Buffer.from(value,'base64');
 return k.length===32&&k.toString('base64')===value?k:null;
};
const parseTarget=env=>{
 try{
  const url=new URL(env.DATABASE_URL);
  const database=env.ROUTE_DB_NAME??decodeURIComponent(url.pathname.slice(1));
  const optionSchema=url.searchParams.get('options')?.match(/^-c search_path=([A-Za-z_][A-Za-z0-9_]{0,62})$/)?.[1];
  const schema=env.ROUTE_DB_SCHEMA??optionSchema??'public';
  if(!['postgres:','postgresql:'].includes(url.protocol)||!database||! /^[A-Za-z0-9_-]+$/.test(database)||! /^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)||
    decodeURIComponent(url.pathname.slice(1))!==database)return null;
  return {database,schema};
 }catch{return null;}
};
export function createRouteRuntime(pool,env=process.env){
 const requested=env.ROUTE_COMMANDS_MODE??'off',bootstrapMode=env.APP_SCHEMA_BOOTSTRAP??'legacy';
 const target=parseTarget(env),secret=parseKey(env.ROUTE_HANDLE_HMAC_KEY_B64);
 const valid=!!target&&['off','drain','active'].includes(requested)&&['legacy','verify'].includes(bootstrapMode)&&
   (requested==='off'||!!env.ROUTE_DB_SCHEMA&&!!env.ROUTE_DB_NAME);
 let mode='unavailable';
 const inspect=async()=>{
  if(!valid)return 'unknown';
  let c;
  try{
   c=await pool.connect();await c.query('BEGIN READ ONLY');
   await c.query("SET LOCAL lock_timeout='1500ms'");await c.query("SET LOCAL statement_timeout='5000ms'");
   const q=(sql,args)=>c.query(sql,args);
   if(!await tryRouteSchemaShared(q)||!await verifyRouteDbTarget(q,target))return 'unknown';
   return await readRouteSchemaPresence(q);
  }catch{return 'unknown';}
  finally{if(c){let destroy=false;try{await c.query('ROLLBACK');}catch{destroy=true;}c.release(destroy);}}
 };
 // Legacy compatibility bootstrap and the explicit operator migration must
 // never overlap. The shared xact lease covers absence recheck and all DDL/import.
 const bootstrapLegacy=async work=>{
  if(!valid||requested!=='off'||bootstrapMode!=='legacy')return false;
  let c,admitted=false,destroy=false;
  try{
   c=await pool.connect();await c.query('BEGIN');
   await c.query("SET LOCAL lock_timeout='1500ms'");await c.query("SET LOCAL statement_timeout='5000ms'");
   const q=(sql,args)=>c.query(sql,args);
   if(!await tryRouteSchemaShared(q)||!await verifyRouteDbTarget(q,target)||await readRouteSchemaPresence(q)!=='absent'){
    await c.query('ROLLBACK');return false;
   }
   admitted=true;
   await work(c);
   await c.query('COMMIT');return true;
  }catch(error){
   if(c)try{await c.query('ROLLBACK');}catch{destroy=true;}
   if(admitted)throw new Error('LEGACY_SCHEMA_BOOTSTRAP_FAILED');
   return false;
  }finally{if(c)c.release(destroy);}
 };
 const initialize=async()=>{
  mode='unavailable';
  const presence=await inspect();
  if(presence==='absent'&&requested==='off'){mode='off';return mode;}
  if(presence!=='complete'||bootstrapMode!=='verify')return mode;
  let c;
  try{
   c=await pool.connect();await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
   await c.query("SET LOCAL lock_timeout='1500ms'");await c.query("SET LOCAL statement_timeout='5000ms'");
   await requireReviewedRouteSchema(c,{target});
   await c.query('COMMIT');
   mode=requested==='active'&&secret?'active':'drain';
  }catch{
   if(c)try{await c.query('ROLLBACK');}catch{}
  }finally{if(c)c.release();}
  return mode;
 };
 return {
  target,bootstrapMode,requested,inspect,initialize,bootstrapLegacy,
  legacyBootstrapAllowed:presence=>valid&&requested==='off'&&bootstrapMode==='legacy'&&presence==='absent',
  readMode:()=>mode==='off'?'legacy':['active','drain'].includes(mode)?'projected':null,
  commandMode:()=>mode,canClear:()=>mode==='active',
  key:()=>secret?Buffer.from(secret):null,
  accountAdmission:()=>mode==='unavailable'?null:{target,allowLegacyAbsent:mode==='off'},
  capability:()=>({
    routeCommandsMode:mode,
    routeCommandsRevision:['active','drain'].includes(mode)?'opaque-v1':null,
    gpsHistoryClear:mode==='active'?['POST /api/gps/:vehicleId/trips/clear','DELETE /api/gps/:vehicleId/trips']:[],
    gpsHistoryClearRevision:mode==='active'?'v1':null
  })
 };
}
