import {createHash} from 'node:crypto';

// Reviewed schema.sql + optional 189-unlinked-access.sql. Encode types and
// nullability as well as names; nothing discovered dynamically is trusted.
const columnInventory={
 users:'id:u! email:t! password_hash:t! display_name:t! person_key:t role:t! disabled:b! created_at:z! updated_at:z! deletion_eligible:b!',
 vehicles:'id:u! registration:t! name:t active:b! created_at:z! updated_at:z!',
 phones:'id:u! name:t! device_token_hash:t! active:b! last_seen_at:z created_at:z! updated_at:z!',
 assignments:'id:u! vehicle_id:u! phone_id:u! user_id:u active:b! created_at:z! updated_at:z!',
 gps_current:'vehicle_id:u! latitude:f! longitude:f! accuracy:f altitude:f speed:f heading:f observed_at:z! received_at:z!',
 gps_history:'id:l! vehicle_id:u! latitude:f! longitude:f! accuracy:f altitude:f speed:f heading:f observed_at:z! received_at:z! driver_key:t driver_name:t driver_color:t shift_date:d shift_number:s shift_started_at:z shift_ended_at:z point_id:t',
 schedules:'week_id:t! payload:j! revision:l! updated_at:z! updated_by:u',
 sessions:'token_hash:t! user_id:u! expires_at:z!',
 documents:'collection_name:t! doc_id:t! payload:j! revision:l! updated_at:z! updated_by:u',
 threegf_admin_pin_security:'singleton:b! pin_hash:t failed_attempts:i! locked_until:z updated_by:u updated_at:z!',
 kamag_bindings:'owner_id:u! person_key:t! created_at:z!',
 kamag_schedule_tombstones:'week_id:t!',
 kamag_rates:'owner_id:u! shift_grosz:i! overtime_hour_grosz:i! updated_at:z!',
 kamag_shifts:'owner_id:u! id:u! person_key:t! starts_at:z! ends_at:z! actual_starts_at:z actual_ends_at:z shift_grosz:i! overtime_hour_grosz:i! overtime_minutes:i! revision:i! cancelled_at:z',
 kamag_corrections:'owner_id:u! shift_id:u! id:u! delta_grosz:i! reason:t! created_at:z!',
 employee_availability:'owner_id:u! id:u! person_key:t! starts_at:z! ends_at:z! revision:i! cancelled_at:z',
 owner_read_grants:'owner_id:u! reader_id:u! binding_key:t!'
};
const types={uuid:'u',text:'t',boolean:'b','timestamp with time zone':'z','double precision':'f',bigint:'l',date:'d',smallint:'s',jsonb:'j',integer:'i'};
// Reviewed FK shape and delete action: c=CASCADE, n=SET NULL, r=RESTRICT.
const knownForeignKeys=[
 'assignments:vehicle_id>vehicles:id:c','assignments:phone_id>phones:id:c',
 'assignments:user_id>users:id:n','gps_current:vehicle_id>vehicles:id:c','gps_history:vehicle_id>vehicles:id:c',
 'schedules:updated_by>users:id:n','sessions:user_id>users:id:c','documents:updated_by>users:id:n',
 'threegf_admin_pin_security:updated_by>users:id:n','kamag_bindings:owner_id>users:id:r',
 'kamag_rates:owner_id>users:id:r','kamag_shifts:owner_id>users:id:r',
 'kamag_corrections:owner_id,shift_id>kamag_shifts:owner_id,id:r',
 'employee_availability:owner_id>users:id:r','owner_read_grants:owner_id>users:id:c',
 'owner_read_grants:reader_id>users:id:c'
];
// Only the reviewed provenance triggers are user-defined. Digests are of
// the trimmed pg_proc.prosrc bodies in migration 181, not SQL pretty printing.
const knownTriggers={
 'users:users_deletion_provenance':['prevent_eligibility_revival',19,'','ff0133998221316357aae727241ab2b881a712ff311a801c84e65face1003984'],
 'sessions:session_deletion_provenance':['mark_account_used',23,'user_id','b3380c91cfd9e6f0b9d22d76361e08cc127d6a379723edf8a5779f84b85112eb'],
 'assignments:assignment_deletion_provenance':['mark_account_used',23,'user_id','b3380c91cfd9e6f0b9d22d76361e08cc127d6a379723edf8a5779f84b85112eb']
};
// Explicitly reviewed additional inventory for the unmounted internal route command mode.
const routeColumns={
 gps_trip_legacy_fences:'vehicle_id:u! generation:l!',
 gps_trip_suppressions:'id:u! vehicle_id:u! trip_anchor_id:l! started_at:z! ended_at:z! evidence:j! membership_fingerprint:t! selection_fingerprint:t! source_snapshot_revision:t! group_source_revision:t! geofence_revision:t! generator_revision:t! created_by:u! created_at:z! restored_by:u restored_at:z revision:l!',
 gps_trip_suppression_commands:'id:u! actor_id:u! vehicle_id:u! intent:j! command_digest:t! state:t! outcome:j created_at:z! terminal_at:z terminal_actor_id:u terminal_reason:t'
};
const routeForeignKeys=[
 'gps_trip_legacy_fences:vehicle_id>vehicles:id:c',
 'gps_trip_suppressions:vehicle_id>vehicles:id:r','gps_trip_suppressions:created_by>users:id:r','gps_trip_suppressions:restored_by>users:id:r',
 'gps_trip_suppression_commands:actor_id>users:id:r','gps_trip_suppression_commands:vehicle_id>vehicles:id:r','gps_trip_suppression_commands:terminal_actor_id>users:id:r'
];
const routeTriggers={
 'gps_trip_suppression_commands:gps_trip_suppression_commands_immutable':['prevent_route_command_mutation',27,'','5dfbd4153826eb94dfca103abb944a71213f91af057eb850d60cd7c833ac8b51'],
 'gps_trip_suppression_commands:gps_trip_suppression_commands_no_truncate':['prevent_route_command_mutation',34,'','5dfbd4153826eb94dfca103abb944a71213f91af057eb850d60cd7c833ac8b51']
};
const sameSet=(actual,expected)=>actual.length===expected.length&&actual.every(x=>expected.includes(x))&&new Set(actual).size===actual.length;

// Explicit command mode also proves provenance and every default on the new
// route tables. Absent defaults are checked by exact set equality.
const routeDefaults=['users:deletion_eligible:false','gps_trip_suppressions:created_at:now()','gps_trip_suppressions:revision:1',
 "gps_trip_suppression_commands:state:'pending'::text",'gps_trip_suppression_commands:created_at:clock_timestamp()'];
export async function verifiedRouteDefaults(client){
 const {rows}=await client.query(`SELECT c.relname,a.attname,pg_get_expr(d.adbin,d.adrelid) AS expression
 FROM pg_attrdef d JOIN pg_class c ON c.oid=d.adrelid JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum=d.adnum
 WHERE c.relnamespace=current_schema()::regnamespace
 AND (c.relname IN ('gps_trip_suppressions','gps_trip_suppression_commands','gps_trip_legacy_fences') OR (c.relname='users' AND a.attname='deletion_eligible'))`);
 return Array.isArray(rows)&&sameSet(rows.map(r=>r.relname+':'+r.attname+':'+r.expression),routeDefaults);
}
// Exact PostgreSQL 16 deparse of reviewed route checks; no grouping normalization.
const routeChecks=[
 ['gps_trip_legacy_fences','gps_trip_legacy_fences_generation_check','generation > 0'],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_trip_anchor_id_check",
  "trip_anchor_id > 0"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_evidence_check",
  "jsonb_typeof(evidence) = 'object'::text"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_membership_fingerprint_check",
  "membership_fingerprint ~ '^[0-9a-f]{64}$'::text"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_selection_fingerprint_check",
  "selection_fingerprint ~ '^[0-9a-f]{64}$'::text"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_source_snapshot_revision_check",
  "source_snapshot_revision ~ '^[0-9a-f]{64}$'::text"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_group_source_revision_check",
  "group_source_revision ~ '^[0-9a-f]{64}$'::text"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_geofence_revision_check",
  "geofence_revision ~ '^[0-9a-f]{64}$'::text"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_generator_revision_check",
  "generator_revision ~ '^[0-9a-f]{64}$'::text"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_revision_check",
  "revision > 0"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_check",
  "ended_at >= started_at"
 ],
 [
  "gps_trip_suppressions",
  "gps_trip_suppressions_check1",
  "restored_by IS NULL AND restored_at IS NULL OR restored_by IS NOT NULL AND restored_at IS NOT NULL AND restored_at >= created_at"
 ],
 [
  "gps_trip_suppression_commands",
  "gps_trip_suppression_commands_intent_check",
  "jsonb_typeof(intent) = 'object'::text"
 ],
 [
  "gps_trip_suppression_commands",
  "gps_trip_suppression_commands_command_digest_check",
  "command_digest ~ '^[0-9a-f]{64}$'::text"
 ],
 [
  "gps_trip_suppression_commands",
  "gps_trip_suppression_commands_state_check",
  "state = ANY (ARRAY['pending'::text, 'committed'::text, 'rejected'::text, 'cancelled'::text])"
 ],
 [
  "gps_trip_suppression_commands",
  "gps_trip_suppression_commands_outcome_check",
  "outcome IS NULL OR jsonb_typeof(outcome) = 'object'::text"
 ],
 [
  "gps_trip_suppression_commands",
  "gps_trip_suppression_commands_check",
  "state = 'pending'::text AND outcome IS NULL AND terminal_at IS NULL OR state <> 'pending'::text AND outcome IS NOT NULL AND terminal_at IS NOT NULL AND terminal_at >= created_at"
 ],
 [
  "gps_trip_suppression_commands",
  "gps_trip_suppression_commands_terminal_audit",
  "state = 'pending'::text AND terminal_actor_id IS NULL AND terminal_reason IS NULL OR state <> 'pending'::text AND terminal_actor_id IS NOT NULL AND terminal_reason IS NOT NULL AND (terminal_reason = 'origin-command'::text AND terminal_actor_id = actor_id OR terminal_reason = 'orphan-inactive'::text AND state = 'cancelled'::text AND terminal_actor_id <> actor_id)"
 ]
];
export async function verifiedRouteChecks(client){
 const {rows}=await client.query(`SELECT c.relname,k.conname,pg_get_expr(k.conbin,k.conrelid,true) AS expression,
 k.convalidated,k.conislocal,k.connoinherit,k.coninhcount,k.condeferrable,k.condeferred
 FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid
 WHERE k.contype='c' AND c.relnamespace=current_schema()::regnamespace
 AND c.relname IN ('gps_trip_suppressions','gps_trip_suppression_commands','gps_trip_legacy_fences')`);
 if(!Array.isArray(rows)||rows.some(r=>r.convalidated!==true||r.conislocal!==true||r.connoinherit!==false||
 Number(r.coninhcount)!==0||r.condeferrable!==false||r.condeferred!==false))return false;
 return sameSet(rows.map(r=>JSON.stringify([r.relname,r.conname,r.expression])),routeChecks.map(r=>JSON.stringify(r)));
}
export async function verifiedRemovalSchema(client,mode='baseline',{readOnly=false}={}){
 if(!['baseline','command-v1'].includes(mode))return false;
 const routeMode=mode==='command-v1';
 const expectedColumns=routeMode?{...columnInventory,...routeColumns}:columnInventory;
 const foreignInventory=routeMode?[...knownForeignKeys,...routeForeignKeys]:knownForeignKeys;
 const triggerInventory=routeMode?{...knownTriggers,...routeTriggers}:knownTriggers;
 // Stabilize catalog objects during the operation. This lock conflicts with
 // table DDL but permits ordinary concurrent DML. Existing bounded lock timeout
 // remains in effect; archive does not use this proof or these locks.
 await client.query(`LOCK TABLE vehicles,phones,assignments,gps_current,gps_history,schedules,sessions,
   documents,threegf_admin_pin_security,kamag_bindings,kamag_schedule_tombstones,kamag_rates,kamag_shifts,
   kamag_corrections,employee_availability,owner_read_grants${routeMode?',gps_trip_suppressions,gps_trip_suppression_commands,gps_trip_legacy_fences':''} IN ${readOnly?'ACCESS SHARE':'SHARE UPDATE EXCLUSIVE'} MODE`);
 const {rows:relations}=await client.query(`SELECT c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
   EXISTS(SELECT 1 FROM pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid) AS inherited,
   EXISTS(SELECT 1 FROM pg_rewrite r WHERE r.ev_class=c.oid) AS rules
   FROM pg_class c WHERE c.relnamespace=current_schema()::regnamespace AND c.relkind IN ('r','p','f')`);
 if(!sameSet(relations.map(r=>r.relname),Object.keys(expectedColumns))||
    relations.some(r=>r.relkind!=='r'||r.relrowsecurity||r.relforcerowsecurity||r.inherited||r.rules))return false;
 const {rows:columns}=await client.query(`SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,
   a.attnotnull,a.attgenerated,a.attidentity FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
   WHERE c.relnamespace=current_schema()::regnamespace AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped`);
 for(const [table,inventory] of Object.entries(expectedColumns)){
   const actual=columns.filter(c=>c.relname===table);
   if(actual.some(c=>!types[c.type]||c.attgenerated||c.attidentity))return false;
   const shape=actual.map(c=>c.attname+':'+types[c.type]+(c.attnotnull?'!':''));
   // The optional manual 189 migration is explicitly recognized but may not
   // yet exist on a freshly created database.
   const expected=inventory.split(' ');
   if(table==='users'&&shape.includes('unlinked_access_approved:b!'))expected.push('unlinked_access_approved:b!');
   if(!sameSet(shape,expected))return false;
 }
 if(routeMode&&(!await verifiedRouteDefaults(client)||!await verifiedRouteChecks(client)))return false;
 if(routeMode){
   const {rows}=await client.query(`SELECT k.contype,k.convalidated,k.condeferrable,k.condeferred,
      ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY AS x(attnum,ord)
        JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.attnum ORDER BY x.ord) AS cols
      FROM pg_constraint k WHERE k.conrelid='gps_trip_legacy_fences'::regclass AND k.contype IN ('p','u','x')`);
   if(rows.length!==1||rows[0].contype!=='p'||rows[0].convalidated!==true||rows[0].condeferrable||rows[0].condeferred||!sameSet(rows[0].cols,['vehicle_id']))return false;
 }
 const {rows:foreignKeys}=await client.query(`SELECT f.relname AS source,t.relname AS target,
   f.relnamespace=current_schema()::regnamespace AND t.relnamespace=current_schema()::regnamespace AS local,
   ARRAY(SELECT a.attname::text FROM unnest(k.conkey) WITH ORDINALITY AS x(attnum,ord)
     JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=x.attnum ORDER BY x.ord) AS source_columns,
   ARRAY(SELECT a.attname::text FROM unnest(k.confkey) WITH ORDINALITY AS x(attnum,ord)
     JOIN pg_attribute a ON a.attrelid=k.confrelid AND a.attnum=x.attnum ORDER BY x.ord) AS target_columns,
   k.confdeltype,k.confupdtype,k.confmatchtype,k.confdelsetcols,k.condeferrable,k.condeferred,k.convalidated
   FROM pg_constraint k JOIN pg_class f ON f.oid=k.conrelid JOIN pg_class t ON t.oid=k.confrelid
   WHERE k.contype='f' AND (f.relnamespace=current_schema()::regnamespace OR t.relnamespace=current_schema()::regnamespace)`);
 if(foreignKeys.some(f=>!f.local||f.confupdtype!=='a'||f.confmatchtype!=='s'||f.confdelsetcols!=null||
    f.condeferrable||f.condeferred||!f.convalidated)||
    !sameSet(foreignKeys.map(f=>f.source+':'+f.source_columns.join(',')+'>'+f.target+':'+f.target_columns.join(',')+':'+f.confdeltype),foreignInventory))return false;
 const {rows:triggers}=await client.query(`SELECT c.relname,t.tgname,t.tgenabled,t.tgisinternal,t.tgconstraint::text,
   t.tgtype,t.tgnargs,t.tgqual IS NULL AS unqualified,
   ARRAY(SELECT a.attname::text FROM unnest(t.tgattr::smallint[]) WITH ORDINALITY AS x(attnum,ord)
     JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=x.attnum ORDER BY x.ord) AS columns,
   p.proname,p.prosrc,p.prosecdef,p.proconfig,p.pronargs,p.prorettype='trigger'::regtype AS trigger_return,
   p.pronamespace=current_schema()::regnamespace AS local,l.lanname
   FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_proc p ON p.oid=t.tgfoid
   JOIN pg_language l ON l.oid=p.prolang WHERE c.relnamespace=current_schema()::regnamespace AND c.relkind='r'`);
 // Altered/disabled internal FK triggers are also unsafe. Their constraint
 // inventory was checked above; reviewed row triggers must match their exact
 // event/action/body/namespace and be enabled in normal mode.
 if(triggers.some(t=>t.tgenabled!=='O'||(t.tgisinternal&&t.tgconstraint==='0')))return false;
 const custom=triggers.filter(t=>!t.tgisinternal);
 if(!sameSet(custom.map(t=>t.relname+':'+t.tgname),Object.keys(triggerInventory)))return false;
 for(const t of custom){
   const expected=triggerInventory[t.relname+':'+t.tgname];
   if(t.tgconstraint!=='0'||Number(t.tgnargs)!==0||!t.unqualified||!t.local||t.lanname!=='plpgsql'||
      t.prosecdef||t.proconfig!=null||Number(t.pronargs)!==0||!t.trigger_return)return false;
   const signature=[t.proname,Number(t.tgtype),t.columns.join(','),createHash('sha256').update(t.prosrc.trim()).digest('hex')];
   if(signature.some((v,i)=>v!==expected[i]))return false;
 }
 return true;
}
