import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {createTripReadDb} from './tripReadDb.js';
import {createProjectedTripReads} from './tripProjectedRead.js';
import {createRouteRuntime} from './routeRuntime.js';
import {applyRouteSchema,ROUTE_MIGRATION_CONFIRM} from './migrateRouteSchema.js';
import {readRouteSchemaPresence,tryRouteSchemaShared} from './routeSchemaLifecycle.js';

const safeDb=(()=>{try{const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;}catch{return null;}})();
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const unavailable={status:503,body:{error:'GPS_TRIP_READ_UNAVAILABLE'}};
const waitFor=async(fn,label)=>{const end=performance.now()+1200;do{if(await fn())return;await delay(10);}while(performance.now()<end);throw Error(label);};
const enteredOrEnded=(entered,work)=>Promise.race([entered.promise,work.then(()=>{throw Error('operation ended before expected barrier');})]);

test('route history RR admission: pre-snapshot users lock vs actual migration in both orders',{skip:!safeDb,timeout:60000},async t=>{
 const {default:pg}=await import('pg');
 const control=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
 const suffix=randomUUID().replaceAll('-',''),database='route_rr_'+suffix;
 let created=false;
 t.after(async()=>{try{if(created)await control.query('DROP DATABASE '+database);}finally{await control.end();}});
 await control.query('CREATE DATABASE '+database+' TEMPLATE template0');created=true;
 const isolated=new URL(safeDb);isolated.pathname='/'+database;
 const owner=new pg.Pool({connectionString:isolated.toString(),ssl:false});
 try{
 const fixture=async name=>{
  const schema='rr_'+name+'_'+suffix;
  await owner.query('CREATE SCHEMA '+schema);
  const local=new URL(isolated);local.searchParams.set('sslmode','disable');local.searchParams.set('options','-c search_path='+schema);
  const db=new pg.Pool({connectionString:local.toString(),ssl:false});
  const appName='route_rr_'+name+'_'+suffix;
  const tripDb=createTripReadDb(pg.Pool,{connectionString:local.toString(),ssl:false,application_name:appName});
  try{
   for(const p of ['./schema.sql','./migrations/181-employee-removal.sql'])await db.query(await readFile(new URL(p,import.meta.url),'utf8'));
   const operator=(await db.query('SELECT current_user::text AS name')).rows[0].name;
   const target={confirmation:ROUTE_MIGRATION_CONFIRM,database,schema,operator};
   const runtime=createRouteRuntime(db,{DATABASE_URL:local.toString(),ROUTE_DB_NAME:database,ROUTE_DB_SCHEMA:schema,ROUTE_COMMANDS_MODE:'off',APP_SCHEMA_BOOTSTRAP:'legacy'});
   assert.equal(await runtime.initialize(),'off');
   const vehicle=randomUUID();await db.query('INSERT INTO vehicles(id,registration,active) VALUES($1,$2,true)',[vehicle,'FIXTURE-ROUTE']);
   let authCalls=0;
   const reads=dbAdapter=>createProjectedTripReads({tripReadDb:dbAdapter,canReadGpsVehicle:async()=>{authCalls++;return true;},runtime});
   return {db,tripDb,target,vehicle,runtime,reads,appName,authCalls:()=>authCalls,close:async()=>{await tripDb.close();await db.end();}};
  }catch(e){await tripDb.close();await db.end();throw e;}
 };
 await t.test('old protocol characterizes stale pre-lease absence',async()=>{
  const f=await fixture('old');const old=await f.db.connect(),migrator=await f.db.connect();
  try{
   await old.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await old.query("SELECT set_config('statement_timeout','5000',true)");
   assert.equal(await readRouteSchemaPresence(old),'absent');
   assert.deepEqual(await applyRouteSchema(migrator,f.target),{ok:true,applied:true});
   assert.equal(await readRouteSchemaPresence(f.db),'complete');
   assert.equal(await tryRouteSchemaShared(old),true);
   const count=async c=>(await c.query("SELECT count(*)::int AS n FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname='gps_trip_suppressions'")).rows[0].n;
   assert.equal(await count(old),0);assert.equal(await count(f.db),1);
   assert.equal(await readRouteSchemaPresence(old),'absent');
  }finally{await old.query('ROLLBACK');old.release();migrator.release();await f.close();}
 });
 await t.test('reader first: shared table lock permits DML, exclusive advisory causes neutral fail-close',async()=>{
  const f=await fixture('reader');const migrator=await f.db.connect();
  const entered=deferred(),resume=deferred();let reading,migrating,shared;
  try{
   const pid=(await migrator.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
   const paused={read:(work,options)=>f.tripDb.read(async q=>{
    assert.equal(options.routeSchemaBeforeSnapshot,true);entered.resolve();await resume.promise;
    return work(async(sql,args)=>{const r=await q(sql,args);if(sql.includes('pg_try_advisory_xact_lock_shared'))shared=r.rows[0].locked;return r;});
   },options)};
   reading=f.reads(paused).list({},f.vehicle,'recent');await enteredOrEnded(entered,reading);
   // Ordinary users DML (zero rows) obtains ROW EXCLUSIVE while AS is held.
   await f.db.query('UPDATE users SET display_name=display_name WHERE false');
   migrating=applyRouteSchema(migrator,f.target);void migrating.catch(()=>{});
   await waitFor(async()=>(await owner.query('SELECT cardinality(pg_blocking_pids($1)) AS n',[pid])).rows[0].n>0,'migration did not queue behind reader');
   resume.resolve();assert.deepEqual(await reading,unavailable);assert.equal(shared,false);assert.equal(f.authCalls(),0);
   assert.deepEqual(await migrating,{ok:true,applied:true});assert.equal(await readRouteSchemaPresence(f.db),'complete');
   assert.deepEqual(await f.reads(f.tripDb).list({},f.vehicle,'recent'),unavailable);
  }finally{resume.resolve();await Promise.allSettled([reading,migrating].filter(Boolean));migrator.release();await f.close();}
 });
 await t.test('migration first: reader waits before snapshot, sees complete and cannot raw-fallback',async()=>{
  const f=await fixture('migration');const migrator=await f.db.connect();
  const entered=deferred(),resume=deferred();let reading,migrating,relations,shared;
  try{
   const pid=(await migrator.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
   const traced={query:async(sql,...args)=>{const r=await migrator.query(sql,...args);if(sql==='LOCK TABLE users IN ACCESS EXCLUSIVE MODE'){entered.resolve();await resume.promise;}return r;}};
   migrating=applyRouteSchema(traced,f.target);await enteredOrEnded(entered,migrating);
   const observed={read:(work,options)=>f.tripDb.read(q=>work(async(sql,args)=>{
    const r=await q(sql,args);
    if(sql.includes('pg_try_advisory_xact_lock_shared'))shared=r.rows[0].locked;
    if(sql.includes('ARRAY(SELECT c.relname'))relations=r.rows[0].relations;
    return r;
   }),options)};
   reading=f.reads(observed).list({},f.vehicle,'recent');
   await waitFor(async()=>(await owner.query('SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name=$1 AND $2=ANY(pg_blocking_pids(pid))',[f.appName,pid])).rows[0].n===1,'reader did not queue behind migration');
   resume.resolve();assert.deepEqual(await migrating,{ok:true,applied:true});
   assert.deepEqual(await reading,unavailable);assert.equal(f.authCalls(),0);assert.equal(shared,true);
   // Not merely a timeout/neutral error: the first RR catalog snapshot
   // positively observed all three installed route tables after the lock.
   assert.ok(Array.isArray(relations));
   for(const table of ['gps_trip_suppressions','gps_trip_suppression_commands','gps_trip_legacy_fences'])
    assert.ok(relations.includes(table+':r'),String(relations));
   assert.equal(await readRouteSchemaPresence(f.db),'complete');
  }finally{resume.resolve();await Promise.allSettled([reading,migrating].filter(Boolean));migrator.release();await f.close();}
 });
 }finally{await owner.end();}
});
