import {randomUUID} from 'node:crypto';
import {lockKamagSchedule} from './kamagStore.js';

const knownTables=[
  'users','vehicles','phones','assignments','gps_current','gps_history','schedules','sessions',
  'documents','threegf_admin_pin_security','kamag_bindings','kamag_schedule_tombstones',
  'kamag_rates','kamag_shifts','kamag_corrections','employee_availability','owner_read_grants'
];
const knownReferences=[
  'assignments:user_id','schedules:updated_by','sessions:user_id','documents:updated_by',
  'threegf_admin_pin_security:updated_by','kamag_bindings:owner_id','kamag_rates:owner_id',
  'kamag_shifts:owner_id','employee_availability:owner_id','owner_read_grants:owner_id',
  'owner_read_grants:reader_id'
];
const sameSet=(actual,expected)=>actual.length===expected.length&&actual.every(x=>expected.includes(x))&&new Set(actual).size===actual.length;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A narrow positive proof, NOT a blanket absence assumption. Account holders
// with any possible driver/person-key history must remain archived.
export function accountRemovalCategories(user){
  const result=[];
  if(user?.disabled!==true)result.push('ARCHIVE_FIRST');
  if(user?.role!=='locator'||user?.person_key!==''||user?.deletion_eligible!==true)
    result.push('HISTORY_NOT_PROVEN_ABSENT');
  return result;
}

export async function permanentRemoveAccount({pool,uid,actorId,tokenHash,confirmation}){
  if(typeof uid!=='string'||!uuid.test(uid)||confirmation!==uid)return {status:400,error:'DELETE_CONFIRMATION_REQUIRED'};
  if(uid.toLowerCase()===actorId.toLowerCase())return {status:400,error:'CANNOT_DELETE_SELF'};
  const client=await pool.connect();
  const fail=async(status,error,categories)=>{await client.query('ROLLBACK');return {status,error,...(categories?{categories}:{})};};
  try{
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='1500ms'");
    await client.query("SET LOCAL statement_timeout='4000ms'");
    await client.query('SELECT pg_advisory_xact_lock($1)',[824756129]);
    await lockKamagSchedule(client);
    await client.query('LOCK TABLE users IN SHARE UPDATE EXCLUSIVE MODE');
    // Acquire the actor and target rows after the global admin/schedule locks.
    // Revalidate the actual session, not only the earlier middleware snapshot.
    const actor=(await client.query(`SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id
      WHERE u.id=$1 AND s.token_hash=$2 AND s.expires_at>clock_timestamp() AND u.role='admin' AND NOT u.disabled FOR UPDATE OF u`,[actorId,tokenHash])).rows[0];
    if(!actor)return await fail(403,'ADMIN_REQUIRED');
    const target=(await client.query('SELECT id,email,display_name,role,person_key,disabled,deletion_eligible FROM users WHERE id=$1 FOR UPDATE',[uid])).rows[0];
    if(!target)return await fail(404,'USER_NOT_FOUND');
    if(target.role==='admin')return await fail(409,'ADMIN_ACCOUNT_PROTECTED');
    const categories=accountRemovalCategories(target);
    if(categories.length)return await fail(409,'USER_DELETE_BLOCKED',categories);
    // Unknown schema or reference shape is a blocker; never let a newly-added
    // CASCADE or SET NULL reference perform unreviewed side effects.
    const tables=(await client.query(`SELECT relname FROM pg_class WHERE relnamespace=current_schema()::regnamespace
      AND relkind IN ('r','p','f')`)).rows.map(x=>x.relname);
    const references=(await client.query(`SELECT n.nspname AS namespace,c.relname,a.attname, cardinality(k.conkey) AS arity
      FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=ANY(k.conkey)
      WHERE k.contype='f' AND k.confrelid='users'::regclass`)).rows;
    const here=(await client.query('SELECT current_schema() AS name')).rows[0].name;
    if(!sameSet(tables,knownTables)||references.some(r=>r.namespace!==here||Number(r.arity)!==1)||
       !sameSet(references.map(r=>r.relname+':'+r.attname),knownReferences))
      return await fail(409,'USER_DELETE_BLOCKED',['SCHEMA_NOT_VERIFIED']);
    // Non-FK documents can contain a UID as a key or value; serialize their
    // writes while checking. Existing target accounts with uncertain history
    // do not qualify for deletion even if every query below finds zero.
    await client.query('LOCK TABLE documents,schedules IN SHARE MODE');
    const deps=(await client.query(`SELECT
      EXISTS (SELECT 1 FROM assignments WHERE user_id=$1) AS "ASSIGNMENTS",
      EXISTS (SELECT 1 FROM sessions WHERE user_id=$1) AS "SESSIONS",
      EXISTS (SELECT 1 FROM owner_read_grants WHERE owner_id=$1 OR reader_id=$1) AS "GRANTS",
      EXISTS (SELECT 1 FROM threegf_admin_pin_security WHERE updated_by=$1) AS "SECURITY_AUDIT",
      EXISTS (SELECT 1 FROM kamag_bindings WHERE owner_id=$1 UNION ALL SELECT 1 FROM kamag_rates WHERE owner_id=$1
        UNION ALL SELECT 1 FROM kamag_shifts WHERE owner_id=$1 UNION ALL SELECT 1 FROM kamag_corrections WHERE owner_id=$1) AS "SETTLEMENTS",
      EXISTS (SELECT 1 FROM employee_availability WHERE owner_id=$1) AS "AVAILABILITY",
      EXISTS (SELECT 1 FROM schedules WHERE updated_by=$1 OR strpos(lower(payload::text),lower($1::text))>0) AS "SCHEDULES",
      EXISTS (SELECT 1 FROM documents WHERE updated_by=$1 OR strpos(lower(doc_id),lower($1::text))>0
        OR strpos(lower(payload::text),lower($1::text))>0 OR strpos(lower(payload::text),lower($2::text))>0) AS "DOCUMENTS_AUDIT_LEDGER",
      EXISTS (SELECT 1 FROM gps_history WHERE driver_key=$1::text) AS "TRIPS"`,[uid,target.email])).rows[0];
    for(const [category,present] of Object.entries(deps))if(present!==false)categories.push(category);
    if(categories.length)return await fail(409,'USER_DELETE_BLOCKED',categories);
    // Do not cascade manually; the dependency proof and locked row make this
    // a one-row operation. Foreign key inserts must first lock the target row.
    const removed=await client.query('DELETE FROM users WHERE id=$1 AND disabled AND deletion_eligible RETURNING id',[uid]);
    if(removed.rowCount!==1)return await fail(409,'USER_DELETE_BLOCKED',['HISTORY_NOT_PROVEN_ABSENT']);
    await client.query("INSERT INTO documents(collection_name,doc_id,payload,updated_by) VALUES('audit',$1,$2,$3)",[randomUUID(),{event:'user.permanent-delete',targetUid:target.id},actorId]);
    await client.query('COMMIT');
    return {ok:true};
  }catch(error){
    try{await client.query('ROLLBACK');}catch{}
    // No DB metadata or dependent records are exposed to the caller.
    return {status:503,error:'USER_DELETE_UNAVAILABLE'};
  }finally{client.release();}
}
