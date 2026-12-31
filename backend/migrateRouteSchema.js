// Operator-only explicit migration entry; never called by runtime bootstrap.
// All three reviewed scripts run inside ONE transaction. Verify exact bytes
// before stripping only the reviewed outer BEGIN/COMMIT lines. Partial or
// altered pre-existing route schema is not automatically repaired.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
import {ROUTE_SCHEMA_LOCK_NAMESPACE,ROUTE_SCHEMA_LOCK_KEY,readRouteSchemaPresence,verifyRouteDbTarget,verifyRouteMigrationOperator} from './routeSchemaLifecycle.js';

export const ROUTE_MIGRATION_CONFIRM='APPLY_REVIEWED_ROUTE_SCHEMA_224';
const files=[
 ['224-trip-suppressions.sql','b52cf8bfee5e90cdce0c5cc9a3d311a61e0ee22b8ec8d5e89ee53adb7913f8c6'],
 ['224-trip-suppression-commands.sql','658fe2681d630f2c81dfd3349e780f6280807bdae9e34d375f1e6df97c5e14ad'],
 ['224-trip-suppression-command-actors.sql','6264132b142370f371b8f63d23f087f790808532bd299704a508054cb49aed6a']
];
class RouteMigrationUnavailable extends Error{
 constructor(){super('ROUTE_SCHEMA_MIGRATION_UNAVAILABLE');this.name='RouteMigrationUnavailable';}
}
const unavailable=()=>new RouteMigrationUnavailable();
async function reviewedBodies(){
 const bodies=[];
 for(const [name,digest] of files){
  const bytes=await readFile(new URL('./migrations/'+name,import.meta.url));
  if(createHash('sha256').update(bytes).digest('hex')!==digest)throw unavailable();
  const sql=bytes.toString('utf8'),first=sql.indexOf('\nBEGIN;\n'),last=sql.lastIndexOf('\nCOMMIT;\n');
  if(first<0||last<=first||last!==sql.length-'\nCOMMIT;\n'.length||!sql.slice(0,first).split('\n').every(line=>line.startsWith('--')))throw unavailable();
  bodies.push(sql.slice(0,first)+'\n'+sql.slice(first+'\nBEGIN;\n'.length,last)+'\n');
 }
 return bodies;
}

// Caller supplies an exclusive, idle direct client, never a caller txn.
export async function applyRouteSchema(client,{confirmation,database,schema,operator}={}){
 if(confirmation!==ROUTE_MIGRATION_CONFIRM)throw unavailable();
 let begun=false;
 try{
  const bodies=await reviewedBodies();
  await client.query('BEGIN');begun=true;
  await client.query("SET LOCAL lock_timeout='1500ms'");
  await client.query("SET LOCAL statement_timeout='10000ms'");
  // Inspect the exact target before any DDL. The operator must explicitly
  // supply the expected database, schema and principal, not infer them from
  // an ambient application DSN.
  if(!await verifyRouteDbTarget(client,{database,schema})||!await verifyRouteMigrationOperator(client,operator))throw unavailable();
  const {rows}=await client.query('SELECT pg_try_advisory_xact_lock($1::int,$2::int) AS locked',[ROUTE_SCHEMA_LOCK_NAMESPACE,ROUTE_SCHEMA_LOCK_KEY]);
  if(rows?.length!==1||rows[0].locked!==true)throw unavailable();
  // Pair with RR route readers' pre-snapshot ACCESS SHARE barrier.
  // Exclusive advisory is already held; this maintenance-only table lock
  // intentionally waits for admitted reads before installing the schema.
  await client.query('LOCK TABLE users IN ACCESS EXCLUSIVE MODE');
  const present=await readRouteSchemaPresence(client);
  if(present==='complete'){
   if(!await verifiedRemovalSchema(client,'command-v1'))throw unavailable();
   await client.query('COMMIT');begun=false;
   return {ok:true,applied:false};
  }
  if(present!=='absent'||!await verifiedRemovalSchema(client,'baseline'))throw unavailable();
  for(const sql of bodies)await client.query(sql);
  if(await readRouteSchemaPresence(client)!=='complete'||!await verifiedRemovalSchema(client,'command-v1'))throw unavailable();
  await client.query('COMMIT');begun=false;
  return {ok:true,applied:true};
 }catch{
  if(begun)try{await client.query('ROLLBACK');}catch{}
  // No DSN, role, database, schema, SQL text or internal catalog error output.
  throw unavailable();
 }
}

async function main(){
 let client;
 try{
  if(process.argv.length!==3||process.argv[2]!=='--apply-route-schema'||process.env.ROUTE_SCHEMA_MIGRATION_CONFIRM!==ROUTE_MIGRATION_CONFIRM)throw unavailable();
  const url=new URL(process.env.ROUTE_SCHEMA_MIGRATION_DATABASE_URL??'');
  if(!['postgresql:','postgres:'].includes(url.protocol)||!url.hostname||url.hostname.includes('-pooler')||!url.username)throw unavailable();
  const database=process.env.ROUTE_SCHEMA_EXPECT_DB,schema=process.env.ROUTE_SCHEMA_EXPECT_SCHEMA,operator=process.env.ROUTE_SCHEMA_EXPECT_OPERATOR;
  if(!database||!schema||!operator)throw unavailable();
  const {default:pg}=await import('pg');
  client=new pg.Client({connectionString:url.toString(),connectionTimeoutMillis:5000});
  await client.connect();
  const result=await applyRouteSchema(client,{confirmation:ROUTE_MIGRATION_CONFIRM,database,schema,operator});
  console.log(result.applied?'Reviewed route schema applied.':'Reviewed route schema already complete.');
 }catch{
  console.error('ROUTE_SCHEMA_MIGRATION_UNAVAILABLE');process.exitCode=1;
 }finally{if(client)try{await client.end();}catch{}}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)await main();
