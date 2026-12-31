// Route schema lifecycle policy. No DDL or startup side effects here.
// The two-int advisory lock namespace is disjoint from account/KAMAG locks.
export const ROUTE_SCHEMA_LOCK_NAMESPACE=224;
export const ROUTE_SCHEMA_LOCK_KEY=824756224;
export const ROUTE_TABLES=['gps_trip_suppressions','gps_trip_suppression_commands','gps_trip_legacy_fences'];
const ROUTE_INDEXES=['gps_trip_suppressions_pkey','gps_trip_suppressions_active_anchor','gps_trip_suppressions_vehicle_audit','gps_trip_suppression_commands_pkey','gps_trip_suppression_commands_one_pending_vehicle','gps_trip_suppression_commands_vehicle_audit','gps_trip_legacy_fences_pkey'];
const REVIEWED_TABLES=['users','vehicles','phones','assignments','gps_current','gps_history','schedules','sessions','documents','threegf_admin_pin_security','kamag_bindings','kamag_schedule_tombstones','kamag_rates','kamag_shifts','kamag_corrections','employee_availability','owner_read_grants',...ROUTE_TABLES];
const REVIEWED_FUNCTIONS=['prevent_eligibility_revival','mark_account_used','prevent_route_command_mutation'];
const run=(query,sql,args=[])=>typeof query==='function'?query(sql,args):query.query(sql,args);
const exact=(actual,expected)=>Array.isArray(actual)&&actual.length===expected.length&&new Set(actual).size===actual.length&&expected.every(x=>actual.includes(x));
const validSchema=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(s)&&!/^pg_/i.test(s)&&s!=='information_schema';
const validName=s=>typeof s==='string'&&s.length>0&&s.length<=63&&!s.includes('\0');

// Call inside the operation transaction BEFORE any schema/catalog/actor reads.
export async function tryRouteSchemaShared(query){
 try{
   const r=await run(query,'SELECT pg_try_advisory_xact_lock_shared($1::int,$2::int) AS locked',[ROUTE_SCHEMA_LOCK_NAMESPACE,ROUTE_SCHEMA_LOCK_KEY]);
   return r.rows?.length===1&&r.rows[0].locked===true;
 }catch{return false;}
}

// No schema/name inference on failed catalog reads. Require the exact effective
// search_path: one intended application schema and implicit pg_catalog, no temp
// or other user schema. Strict target check must precede any DDL.
export async function verifyRouteDbTarget(query,{database,schema}={}){
 if(!validName(database)||!validSchema(schema))return false;
 try{
   const {rows}=await run(query,`SELECT current_database() AS database,current_schema() AS schema,
     current_schemas(false)::text[] AS explicit_schemas,current_schemas(true)::text[] AS effective_schemas`);
   const r=rows?.length===1?rows[0]:null;
   return !!r&&r.database===database&&r.schema===schema&&exact(r.explicit_schemas,[schema])&&
     Array.isArray(r.effective_schemas)&&r.effective_schemas.length===2&&r.effective_schemas[0]==='pg_catalog'&&r.effective_schemas[1]===schema;
 }catch{return false;}
}

// Presence is not readiness. A complete named inventory still needs full
// verifiedRemovalSchema proof; any partial/unknown result must fail closed.
export async function readRouteSchemaPresence(query){
 try{
   const {rows}=await run(query,`SELECT current_schema() AS schema,
      ARRAY(SELECT c.relname||':'||c.relkind::text FROM pg_class c
        WHERE c.relnamespace=current_schema()::regnamespace AND left(c.relname,9)='gps_trip_' ORDER BY c.relname) AS relations,
      ARRAY(SELECT p.proname||':'||p.pronargs::text||':'||p.prokind::text FROM pg_proc p
        WHERE p.pronamespace=current_schema()::regnamespace AND p.proname='prevent_route_command_mutation' ORDER BY p.oid) AS functions`);
   const r=rows?.length===1?rows[0]:null;
   if(!r||!validSchema(r.schema)||!Array.isArray(r.relations)||!Array.isArray(r.functions))return 'unknown';
   if(r.relations.length===0&&r.functions.length===0)return 'absent';
   if(exact(r.relations,[...ROUTE_TABLES.map(t=>t+':r'),...ROUTE_INDEXES.map(t=>t+':i')])&&exact(r.functions,['prevent_route_command_mutation:0:f']))return 'complete';
   return 'partial';
 }catch{return 'unknown';}
}

// Runtime must not own/be member of any reviewed object owner, be able to
// create schema objects or triggers, or inherit/SET ROLE to a privileged role.
// Require route SELECT/INSERT/UPDATE only; legacy full clear needs DELETE on
// gps_history, never DELETE/TRUNCATE on the journal, ledger or generation fence.
export async function verifyRestrictedRouteRuntimeRole(client){
 try{
  const {rows}=await run(client,`WITH reviewed AS (
      SELECT c.oid,c.relowner FROM pg_class c WHERE c.relnamespace=current_schema()::regnamespace
      AND c.relkind='r' AND c.relname=ANY($1::text[])
    ), functions AS (
      SELECT p.oid,p.proowner FROM pg_proc p WHERE p.pronamespace=current_schema()::regnamespace
      AND p.proname=ANY($2::text[]) AND p.pronargs=0 AND p.prokind='f'
    ), route_tables AS (
      SELECT c.oid FROM pg_class c WHERE c.relnamespace=current_schema()::regnamespace AND c.relname=ANY($3::text[])
      AND c.relkind='r'
    )
    SELECT current_user=session_user AS same_principal,
      NOT EXISTS(SELECT 1 FROM pg_roles r WHERE
        (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
        AND pg_has_role(current_user,r.oid,'MEMBER')) AS unprivileged,
      NOT has_schema_privilege(current_user,current_schema(),'CREATE') AS no_create,
      NOT has_database_privilege(current_user,current_database(),'CREATE') AS no_database_create,
      EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname=current_schema() AND NOT pg_has_role(current_user,n.nspowner,'MEMBER')) AS schema_not_owner,
      EXISTS(SELECT 1 FROM pg_database d WHERE d.datname=current_database() AND NOT pg_has_role(current_user,d.datdba,'MEMBER')) AS database_not_owner,
      (SELECT count(*) FROM reviewed)::int AS tables,
      (SELECT count(*) FROM functions)::int AS functions,
      (SELECT count(*) FROM route_tables)::int AS routes,
      NOT EXISTS(SELECT 1 FROM reviewed WHERE pg_has_role(current_user,relowner,'MEMBER')
        OR has_table_privilege(current_user,oid,'TRIGGER')) AS table_not_owner,
      NOT EXISTS(SELECT 1 FROM functions WHERE pg_has_role(current_user,proowner,'MEMBER')) AS function_not_owner,
      NOT EXISTS(SELECT 1 FROM route_tables WHERE NOT has_table_privilege(current_user,oid,'SELECT')
        OR NOT has_table_privilege(current_user,oid,'INSERT') OR NOT has_table_privilege(current_user,oid,'UPDATE')
        OR has_table_privilege(current_user,oid,'DELETE') OR has_table_privilege(current_user,oid,'TRUNCATE')
        OR has_table_privilege(current_user,oid,'SELECT WITH GRANT OPTION')
        OR has_table_privilege(current_user,oid,'INSERT WITH GRANT OPTION')
        OR has_table_privilege(current_user,oid,'UPDATE WITH GRANT OPTION')) AS route_dml_only,
      has_table_privilege(current_user,'gps_history','DELETE') AS clear_allowed`,[REVIEWED_TABLES,REVIEWED_FUNCTIONS,ROUTE_TABLES]);
  const r=rows?.length===1?rows[0]:null;
  return !!r&&r.tables===REVIEWED_TABLES.length&&r.functions===REVIEWED_FUNCTIONS.length&&r.routes===ROUTE_TABLES.length&&
    ['same_principal','unprivileged','no_create','no_database_create','schema_not_owner','database_not_owner','table_not_owner','function_not_owner','route_dml_only','clear_allowed'].every(k=>r[k]===true);
 }catch{return false;}
}

// Operator role must be explicitly named and actually own (or be a member of
// the owner roles for) the application schema and existing reviewed objects.
export async function verifyRouteMigrationOperator(client,operator){
 if(!validName(operator))return false;
 try{
  const {rows}=await run(client,`SELECT current_user::text=$1 AND current_user=session_user AS expected,
    has_schema_privilege(current_user,current_schema(),'CREATE') AS can_create,
    EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname=current_schema() AND pg_has_role(current_user,n.nspowner,'MEMBER')) AS schema_owner,
    NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.relnamespace=current_schema()::regnamespace AND c.relkind='r'
      AND c.relname=ANY($2::text[]) AND NOT pg_has_role(current_user,c.relowner,'MEMBER')) AS table_owner,
    NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=current_schema()::regnamespace AND p.proname=ANY($3::text[])
      AND NOT pg_has_role(current_user,p.proowner,'MEMBER')) AS function_owner`,[operator,REVIEWED_TABLES,REVIEWED_FUNCTIONS]);
  const r=rows?.length===1?rows[0]:null;
  return !!r&&['expected','can_create','schema_owner','table_owner','function_owner'].every(k=>r[k]===true);
 }catch{return false;}
}
