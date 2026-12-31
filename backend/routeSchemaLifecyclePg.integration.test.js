import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {applyRouteSchema,ROUTE_MIGRATION_CONFIRM} from './migrateRouteSchema.js';
import {createRouteRuntime} from './routeRuntime.js';
import {readRouteSchemaPresence,verifyRouteDbTarget,verifyRestrictedRouteRuntimeRole,tryRouteSchemaShared,ROUTE_SCHEMA_LOCK_NAMESPACE,ROUTE_SCHEMA_LOCK_KEY} from './routeSchemaLifecycle.js';

const safeDb=(()=>{
 if(!process.env.GPS_TEST_DATABASE_URL)return null;
 const u=new URL(process.env.GPS_TEST_DATABASE_URL);
 return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;
})();
test('route schema lifecycle: explicit atomic migration, advisory coordination, restricted runtime role on isolated PG', {skip:!safeDb,timeout:60000},async t=>{
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
 const suffix=randomUUID().replaceAll('-','');
 const schema='route_lifecycle_'+suffix,role='route_runtime_'+suffix,event='route_rollback_'+suffix,fixtureDb='route_fixture_'+suffix;
 const password=randomBytes(24).toString('hex');
 const local=new URL(safeDb);local.pathname='/'+fixtureDb;local.searchParams.set('sslmode','disable');local.searchParams.set('options','-c search_path='+schema);
 let runtime,db,created=false;
 t.after(async()=>{
  try{
   if(runtime)await runtime.end();
   if(db)await db.end();
   if(created)await pool.query('DROP DATABASE '+fixtureDb);
   await pool.query('DROP ROLE IF EXISTS '+role);
  }finally{await pool.end();}
 });
 // PostgreSQL advisory keys are database-wide; every lock/DDL fixture uses its
 // own fresh test database, so other test workers' schemas cannot interfere.
 await pool.query('CREATE DATABASE '+fixtureDb);created=true;
 db=new pg.Pool({connectionString:local.toString(),ssl:false});
 await db.query('CREATE SCHEMA '+schema);
 for(const path of ['./schema.sql','./migrations/181-employee-removal.sql'])await db.query(await readFile(new URL(path,import.meta.url),'utf8'));
 const operator=(await db.query('SELECT current_user::text AS name')).rows[0].name;
 const target={confirmation:ROUTE_MIGRATION_CONFIRM,database:fixtureDb,schema,operator};
 const bootstrap=createRouteRuntime(db,{DATABASE_URL:local.toString(),ROUTE_DB_NAME:target.database,ROUTE_DB_SCHEMA:schema,ROUTE_COMMANDS_MODE:'off',APP_SCHEMA_BOOTSTRAP:'legacy'});
 const apply=async(options=target)=>{
   const c=await db.connect();try{return await applyRouteSchema(c,options);}finally{c.release();}
 };
 assert.equal(await verifyRouteDbTarget(db,target),true);
 assert.equal(await verifyRouteDbTarget(db,{...target,schema:'public'}),false);
 assert.equal(await readRouteSchemaPresence(db),'absent');
 assert.equal(await readRouteSchemaPresence(async()=>{throw Error('fixture');}),'unknown');
 await assert.rejects(apply({...target,confirmation:'wrong'}),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
 await assert.rejects(apply({...target,database:'wrong'}),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
 await assert.rejects(apply({...target,operator:'wrong'}),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
 assert.equal(await readRouteSchemaPresence(db),'absent');
 await db.query('CREATE TABLE gps_trip_suppressions (dummy int)');
 assert.equal(await readRouteSchemaPresence(db),'partial');
 await assert.rejects(apply(),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
 assert.equal(await readRouteSchemaPresence(db),'partial');
 let calls=0;
 const mustNotBootstrap=async()=>{calls++;};
 assert.equal(await bootstrap.bootstrapLegacy(mustNotBootstrap),false);
 assert.equal(calls,0);
 await db.query('DROP TABLE gps_trip_suppressions');

 // Same actual startup helper: its callback executes only under the held
 // shared transaction lock, and the callback's reads/work are on that client.
 let entered,release;
 const inside=new Promise(resolve=>{entered=resolve;});
 const wait=new Promise(resolve=>{release=resolve;});
 const booting=bootstrap.bootstrapLegacy(async client=>{
  calls++;
  assert.equal(await readRouteSchemaPresence(client),'absent');
  await assert.rejects(apply(),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
  entered();
  await wait;
  assert.equal(await readRouteSchemaPresence(client),'absent');
 });
 try{
  await Promise.race([inside,booting.then(()=>{throw Error('baseline bootstrap callback did not enter');})]);
  await assert.rejects(apply(),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
  assert.equal(await readRouteSchemaPresence(db),'absent');
 }finally{release();await booting;}
 assert.equal(await booting,true);
 assert.equal(calls,1);

 // A shared operation lock and the exclusive migration lock cannot overlap.
 const holder=await db.connect();
 try{
  await holder.query('BEGIN');
  assert.equal(await tryRouteSchemaShared(holder),true);
  await assert.rejects(apply(),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
  assert.equal(await readRouteSchemaPresence(db),'absent');
  await holder.query('ROLLBACK');
  await holder.query('BEGIN');
  await holder.query('SELECT pg_advisory_xact_lock($1::int,$2::int)',[ROUTE_SCHEMA_LOCK_NAMESPACE,ROUTE_SCHEMA_LOCK_KEY]);
  assert.equal(await bootstrap.bootstrapLegacy(mustNotBootstrap),false);
  assert.equal(calls,1);
  const reader=await db.connect();try{
   await reader.query('BEGIN');
   await reader.query('SET LOCAL search_path=public');
   assert.equal((await reader.query('SELECT current_schema() AS name')).rows[0].name,'public');
   // Different schema, same database: the key must still conflict.
   assert.equal(await tryRouteSchemaShared(reader),false);
   await reader.query('ROLLBACK');
  }finally{reader.release();}
  await holder.query('ROLLBACK');
 }finally{holder.release();}

 // Scoped fixture-only event trigger raises during the SECOND reviewed
 // migration, after the first table already exists IN THAT transaction.
 // Other concurrently running schemas cannot satisfy the predicate.
 await db.query(`CREATE FUNCTION ${schema}.force_route_rollback() RETURNS event_trigger LANGUAGE plpgsql AS $f$
 BEGIN
  IF current_schema()='${schema}' AND to_regclass('${schema}.gps_trip_suppressions') IS NOT NULL AND
     EXISTS(SELECT 1 FROM pg_event_trigger_ddl_commands() WHERE object_identity='${schema}.gps_trip_suppression_commands')
  THEN RAISE EXCEPTION 'FIXTURE_ATOMIC_ROLLBACK'; END IF;
 END; $f$;`);
 await db.query('CREATE EVENT TRIGGER '+event+' ON ddl_command_end WHEN TAG IN (\'CREATE TABLE\') EXECUTE FUNCTION '+schema+'.force_route_rollback()');
 try{
  await assert.rejects(apply(),/ROUTE_SCHEMA_MIGRATION_UNAVAILABLE/);
  assert.equal(await readRouteSchemaPresence(db),'absent');
 }finally{await db.query('DROP EVENT TRIGGER '+event);await db.query('DROP FUNCTION force_route_rollback()');}
 assert.deepEqual(await apply(),{ok:true,applied:true});
 assert.equal(await readRouteSchemaPresence(db),'complete');
 assert.deepEqual(await apply(),{ok:true,applied:false});
 assert.equal(await bootstrap.bootstrapLegacy(mustNotBootstrap),false);
 assert.equal(calls,1);
 assert.equal(await verifyRestrictedRouteRuntimeRole(db),false); // migration principal is owner
 await pool.query('CREATE ROLE '+role+" LOGIN PASSWORD '"+password+"'");
 await db.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);
 await db.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA '+schema+' TO '+role);
 await db.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA '+schema+' TO '+role);
 await db.query('REVOKE DELETE, TRUNCATE ON gps_trip_suppressions,gps_trip_suppression_commands,gps_trip_legacy_fences FROM '+role);
 const runtimeUrl=new URL(local);runtimeUrl.username=role;runtimeUrl.password=password;
 runtime=new pg.Pool({connectionString:runtimeUrl.toString(),ssl:false});
 assert.equal(await verifyRouteDbTarget(runtime,target),true);
 assert.equal(await verifyRestrictedRouteRuntimeRole(runtime),true);
 assert.equal(await readRouteSchemaPresence(runtime),'complete');
 await assert.rejects(runtime.query('ALTER TABLE gps_trip_suppression_commands DROP COLUMN intent'),e=>e.code==='42501');
 await assert.rejects(runtime.query('TRUNCATE gps_trip_legacy_fences'),e=>e.code==='42501');
 await assert.rejects(runtime.query('DELETE FROM gps_trip_suppression_commands'),e=>e.code==='42501');
 await db.query('GRANT DELETE ON gps_trip_suppressions TO '+role);
 assert.equal(await verifyRestrictedRouteRuntimeRole(runtime),false);
 await db.query('REVOKE DELETE ON gps_trip_suppressions FROM '+role);
 await db.query('GRANT CREATE ON SCHEMA '+schema+' TO '+role);
 assert.equal(await verifyRestrictedRouteRuntimeRole(runtime),false);
 await db.query('REVOKE CREATE ON SCHEMA '+schema+' FROM '+role);
 assert.equal(await verifyRestrictedRouteRuntimeRole(runtime),true);
 // Ownership itself can retain control even with CREATE revoked.
 await db.query('ALTER SCHEMA '+schema+' OWNER TO '+role);
 await db.query('REVOKE CREATE ON SCHEMA '+schema+' FROM '+role);
 try{
  assert.equal((await runtime.query("SELECT has_schema_privilege(current_user,current_schema(),'CREATE') AS allowed")).rows[0].allowed,false);
  assert.equal(await verifyRestrictedRouteRuntimeRole(runtime),false);
 }finally{await db.query('ALTER SCHEMA '+schema+' OWNER TO '+operator);}
 await db.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);
 assert.equal(await verifyRestrictedRouteRuntimeRole(runtime),true);

 // A dedicated empty local database allows owner denial proof without
 // touching ownership or grants of the shared integration test database.
 const ownedDb='route_owned_'+suffix;
 await pool.query('CREATE DATABASE '+ownedDb+' OWNER '+role);
 let ownerPool,ownerRuntime;
 try{
  const ownerUrl=new URL(local);ownerUrl.pathname='/'+ownedDb;
  ownerPool=new pg.Pool({connectionString:ownerUrl.toString(),ssl:false});
  await ownerPool.query('CREATE SCHEMA '+schema);
  // Same key, different disposable database: no cross-worker contention.
  const exclusive=await db.connect();
  const otherDb=await ownerPool.connect();
  try{
   await exclusive.query('BEGIN');
   await exclusive.query('SELECT pg_advisory_xact_lock($1::int,$2::int)',[ROUTE_SCHEMA_LOCK_NAMESPACE,ROUTE_SCHEMA_LOCK_KEY]);
   await otherDb.query('BEGIN');
   assert.equal(await tryRouteSchemaShared(otherDb),true);
  }finally{
   try{await otherDb.query('ROLLBACK');}finally{otherDb.release();}
   try{await exclusive.query('ROLLBACK');}finally{exclusive.release();}
  }
  for(const path of ['./schema.sql','./migrations/181-employee-removal.sql'])await ownerPool.query(await readFile(new URL(path,import.meta.url),'utf8'));
  const ownerClient=await ownerPool.connect();
  try{assert.deepEqual(await applyRouteSchema(ownerClient,{...target,database:ownedDb}),{ok:true,applied:true});}finally{ownerClient.release();}
  await ownerPool.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);
  await ownerPool.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA '+schema+' TO '+role);
  await ownerPool.query('REVOKE DELETE, TRUNCATE ON gps_trip_suppressions,gps_trip_suppression_commands,gps_trip_legacy_fences FROM '+role);
  await ownerPool.query('REVOKE CREATE ON DATABASE '+ownedDb+' FROM '+role);
  ownerUrl.username=role;ownerUrl.password=password;
  ownerRuntime=new pg.Pool({connectionString:ownerUrl.toString(),ssl:false});
  assert.equal((await ownerRuntime.query("SELECT has_database_privilege(current_user,current_database(),'CREATE') AS allowed")).rows[0].allowed,false);
  assert.equal(await verifyRestrictedRouteRuntimeRole(ownerRuntime),false);
  // Same actual login/grants, but transfer database ownership away in this
  // disposable fixture. Role is then admissible again.
  await ownerPool.query('ALTER DATABASE '+ownedDb+' OWNER TO '+operator);
  assert.equal(await verifyRestrictedRouteRuntimeRole(ownerRuntime),true);
 }finally{
  if(ownerRuntime)await ownerRuntime.end();
  if(ownerPool)await ownerPool.end();
  await pool.query('DROP DATABASE '+ownedDb);
 }
 // Ordinary GPS DML remains authorized despite journal deletion prohibition.
 assert.equal((await runtime.query('SELECT count(*)::int AS n FROM gps_history')).rows[0].n,0);
});
