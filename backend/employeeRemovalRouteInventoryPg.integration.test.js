import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {verifiedRemovalSchema} from './employeeRemovalSchema.js';
import {permanentRemoveAccount} from './employeeRemoval.js';
const safeDb=(()=>{if(!process.env.GPS_TEST_DATABASE_URL)return null;const u=new URL(process.env.GPS_TEST_DATABASE_URL);return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('real isolated PG reviewed route command inventory, dependencies, migration replay and rollback compatibility',{skip:!safeDb,timeout:60000},async t=>{
 const {default:pg}=await import('pg'),root=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
 const schema='route_inventory_'+randomUUID().replaceAll('-','');
 await root.query('CREATE SCHEMA '+schema);const u=new URL(safeDb);u.searchParams.set('sslmode','disable');u.searchParams.set('options','-c search_path='+schema);
 const db=new pg.Pool({connectionString:u.toString(),ssl:false});
 const secondUrl=new URL(u),applicationName=schema+'_remover';secondUrl.searchParams.set('application_name',applicationName);
 const otherDb=new pg.Pool({connectionString:secondUrl.toString(),ssl:false});
 t.after(async()=>{await otherDb.end();await db.end();await root.query('DROP SCHEMA '+schema+' CASCADE');await root.end();});
 const apply=async p=>db.query(await readFile(new URL(p,import.meta.url),'utf8'));
 await apply('./schema.sql');await apply('./migrations/181-employee-removal.sql');
 async function check(mode,alter){
  const c=await db.connect();try{await c.query('BEGIN');await c.query('LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');if(alter)await c.query(alter);return await verifiedRemovalSchema(c,mode);}
  finally{await c.query('ROLLBACK');c.release();}
 }
 assert.equal(await check(),true);
 // Historical baseline omission is not silently changed in the internal mode correction.
 assert.equal(await check(undefined,'ALTER TABLE users ALTER COLUMN deletion_eligible SET DEFAULT TRUE'),true);
 for(let i=0;i<2;i++){await apply('./migrations/224-trip-suppressions.sql');await apply('./migrations/224-trip-suppression-commands.sql');await apply('./migrations/224-trip-suppression-command-actors.sql');}
 assert.equal(await check(),false);
 const checks=(await db.query(`SELECT c.relname,k.conname,pg_get_expr(k.conbin,k.conrelid,true) AS expression,k.convalidated,k.conislocal,k.connoinherit,k.coninhcount,k.condeferrable,k.condeferred FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE k.contype='c' AND c.relnamespace=current_schema()::regnamespace AND c.relname IN ('gps_trip_suppressions','gps_trip_suppression_commands') ORDER BY c.relname,k.conname`)).rows;
 console.log('Reviewed synthetic PG route CHECK catalog',JSON.stringify(checks));assert.equal(checks.length,17);
 assert.equal(await check('command-v1'),true);
 const defaults=(await db.query(`SELECT c.relname,a.attname,pg_get_expr(d.adbin,d.adrelid) AS expression FROM pg_attrdef d JOIN pg_class c ON c.oid=d.adrelid JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=d.adnum WHERE c.relnamespace=current_schema()::regnamespace AND (c.relname IN ('gps_trip_suppressions','gps_trip_suppression_commands') OR (c.relname='users' AND a.attname='deletion_eligible')) ORDER BY c.relname,a.attname`)).rows;
 console.log('Reviewed synthetic PG route defaults',JSON.stringify(defaults));assert.equal(defaults.length,5);
 const catalog=(await db.query(`SELECT t.tgname,t.tgtype,p.proname,p.prosrc FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
 WHERE c.relnamespace=current_schema()::regnamespace AND c.relname='gps_trip_suppression_commands' AND NOT t.tgisinternal ORDER BY t.tgname`)).rows.map(x=>[x.tgname,Number(x.tgtype),x.proname,hash(x.prosrc.trim())]);
 assert.deepEqual(catalog,[['gps_trip_suppression_commands_immutable',27,'prevent_route_command_mutation','5dfbd4153826eb94dfca103abb944a71213f91af057eb850d60cd7c833ac8b51'],['gps_trip_suppression_commands_no_truncate',34,'prevent_route_command_mutation','5dfbd4153826eb94dfca103abb944a71213f91af057eb850d60cd7c833ac8b51']]);
 console.log('Reviewed synthetic PG route trigger signatures',JSON.stringify(catalog));
 const fk=(await db.query(`SELECT conname,confdeltype FROM pg_constraint WHERE contype='f' AND conrelid IN ('gps_trip_suppressions'::regclass,'gps_trip_suppression_commands'::regclass) ORDER BY conname`)).rows;
 assert.equal(fk.length,6);assert.ok(fk.every(x=>x.confdeltype==='r'));console.log('Reviewed synthetic PG route FKs',JSON.stringify(fk));
 for(const ddl of [
  'ALTER TABLE gps_trip_legacy_fences DROP CONSTRAINT gps_trip_legacy_fences_generation_check',
  'ALTER TABLE gps_trip_legacy_fences DROP CONSTRAINT gps_trip_legacy_fences_pkey',
  'ALTER TABLE gps_trip_legacy_fences ALTER COLUMN generation SET DEFAULT 1',
  'ALTER TABLE gps_trip_suppression_commands ADD COLUMN unexpected TEXT',
  'ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit',
  'ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit; ALTER TABLE gps_trip_suppression_commands ADD CONSTRAINT gps_trip_suppression_commands_terminal_audit CHECK (true)',
  'ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit; ALTER TABLE gps_trip_suppression_commands ADD CONSTRAINT gps_trip_suppression_commands_terminal_audit CHECK (true) NOT VALID',
  'ALTER TABLE gps_trip_suppressions DROP CONSTRAINT gps_trip_suppressions_revision_check',
  'ALTER TABLE gps_trip_suppressions ADD CONSTRAINT extra_check CHECK (true)',
  'ALTER TABLE users ALTER COLUMN deletion_eligible SET DEFAULT TRUE',
  'ALTER TABLE gps_trip_suppressions ALTER COLUMN revision SET DEFAULT 99',
  "ALTER TABLE gps_trip_suppression_commands ALTER COLUMN state SET DEFAULT 'committed'",
  "ALTER TABLE gps_trip_suppression_commands ALTER COLUMN intent SET DEFAULT '{}'::jsonb",
  'ALTER TABLE gps_trip_suppression_commands DISABLE TRIGGER gps_trip_suppression_commands_immutable',
  'ALTER TABLE gps_trip_suppression_commands ENABLE ROW LEVEL SECURITY',
  'ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_actor_id_fkey; ALTER TABLE gps_trip_suppression_commands ADD FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE CASCADE',
  "CREATE OR REPLACE FUNCTION prevent_route_command_mutation() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END;'"
 ])assert.equal(await check('command-v1',ddl),false,ddl);
 assert.equal(await check('command-v1'),true);
 const actor=randomUUID(),tokenHash=hash('synthetic-'+randomUUID()),vehicle=randomUUID();
 await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,'fixture','Admin','admin','')",[actor,actor+'@fixture.invalid']);
 await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[tokenHash,actor]);
 await db.query("INSERT INTO vehicles(id,registration) VALUES($1,'FIXTURE-ROUTE-INVENTORY')",[vehicle]);
 const locator=async()=>{const id=randomUUID();await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key,disabled,deletion_eligible) VALUES($1,$2,'fixture','Locator','locator','',true,true)",[id,id+'@fixture.invalid']);return id;};
 const unused=await locator(),creator=await locator(),restorer=await locator(),commandActor=await locator(),terminalActor=await locator(),jsonRef=await locator();
 const digest='a'.repeat(64),ledger=randomUUID(),command=randomUUID(),other=randomUUID(),now=new Date(Date.now()-1000);
 await db.query(`INSERT INTO gps_trip_suppressions(id,vehicle_id,trip_anchor_id,started_at,ended_at,evidence,membership_fingerprint,selection_fingerprint,source_snapshot_revision,group_source_revision,geofence_revision,generator_revision,created_by,restored_by,restored_at,revision)
 VALUES($1,$2,20,$3,$3,'{}',$4,$4,$4,$4,$4,$4,$5,$6,NOW(),2)`,[ledger,vehicle,now,digest,creator,restorer]);
 await db.query("INSERT INTO gps_trip_suppression_commands(id,actor_id,vehicle_id,intent,command_digest,state,outcome,terminal_at,terminal_actor_id,terminal_reason) VALUES($1,$2,$3,'{}',$4,'cancelled','{}',clock_timestamp(),$5,'orphan-inactive')",[command,commandActor,vehicle,digest,terminalActor]);
 await db.query("INSERT INTO gps_trip_suppression_commands(id,actor_id,vehicle_id,intent,command_digest,state,outcome,terminal_at,terminal_actor_id,terminal_reason) VALUES($1,$2,$3,$4::jsonb,$5,'cancelled','{}',clock_timestamp(),$2,'origin-command')",[other,actor,vehicle,JSON.stringify({historicRef:jsonRef}),digest]);
 const remove=(uid,inventoryMode)=>permanentRemoveAccount({pool:db,uid,actorId:actor,tokenHash,confirmation:uid,inventoryMode});
 const exists=async id=>Number((await db.query('SELECT COUNT(*) AS n FROM users WHERE id=$1',[id])).rows[0].n);
 // Prior binary/default inventory cannot delete after additive schema migration.
 const rollback=await remove(unused,undefined);assert.equal(rollback.status,409);assert.ok(rollback.categories.includes('SCHEMA_NOT_VERIFIED'));assert.equal(await exists(unused),1);
 for(const id of [creator,restorer,commandActor,terminalActor,jsonRef]){
  const blocked=await remove(id,'command-v1');assert.equal(blocked.status,409,JSON.stringify(blocked));assert.ok(blocked.categories.includes('DOCUMENTS_AUDIT_LEDGER'));assert.equal(await exists(id),1);
 }
 const expiryTarget=await locator();
 const locker=await db.connect();let pending;
 try{
  await locker.query('BEGIN');await locker.query('LOCK TABLE gps_trip_suppression_commands IN ROW EXCLUSIVE MODE');
  const expiring=hash(randomUUID()),expires=(await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,clock_timestamp()+INTERVAL '1 second') RETURNING expires_at",[expiring,actor])).rows[0].expires_at;
  pending=permanentRemoveAccount({pool:otherDb,uid:expiryTarget,actorId:actor,tokenHash:expiring,confirmation:expiryTarget,inventoryMode:'command-v1'});
  let waiting=false;
  for(let i=0;i<35;i++){
   if((await root.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND query LIKE '%gps_trip_suppression_commands IN SHARE MODE%') AS waiting",[applicationName])).rows[0].waiting){waiting=true;break;}
   await new Promise(r=>setTimeout(r,15));
  }
  assert.equal(waiting,true,'actual second connection waits on route dependency SHARE lock');
  while(!(await root.query('SELECT clock_timestamp()>=$1::timestamptz AS expired',[expires])).rows[0].expired)await new Promise(r=>setTimeout(r,15));
  await locker.query('COMMIT');
  const denied=await pending;assert.deepEqual(denied,{status:403,error:'ADMIN_REQUIRED'});assert.equal(await exists(expiryTarget),1);
 }finally{try{await locker.query('ROLLBACK');}catch{}locker.release();if(pending)await pending.catch(()=>{});}
 assert.deepEqual(await remove(unused,'command-v1'),{ok:true});assert.equal(await exists(unused),0);
 assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM gps_trip_suppressions')).rows[0].n,1);
 assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM gps_trip_suppression_commands')).rows[0].n,2);
 await assert.rejects(db.query('DELETE FROM gps_trip_suppression_commands WHERE id=$1',[command]),/ROUTE_COMMAND_IMMUTABLE/);
 assert.equal(await check('command-v1'),true);
});
