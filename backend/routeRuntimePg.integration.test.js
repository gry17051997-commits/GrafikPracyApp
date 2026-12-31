import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';

// This test starts the actual central API, never a production endpoint. It
// requires the isolated CI/local service and creates a unique database, schema and role.
// Advisory locks are database-wide, so a separate DB avoids interfering with
// parallel synthetic suites that use grafik_pracy_test.
const safeDb=(()=>{
  if(!process.env.GPS_TEST_DATABASE_URL)return null;
  try{
    const u=new URL(process.env.GPS_TEST_DATABASE_URL);
    return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;
  }catch{return null;}
})();
const hash=s=>createHash('sha256').update(s).digest('hex');
const reserveConfirm='RESERVE_ONE_ROUTE_COMMAND';
const executeConfirm={confirmation:'EXECUTE_ONE_ROUTE_COMMAND'};
const cancelConfirm={confirmation:'CANCEL_ONE_ROUTE_COMMAND'};

test('actual server route runtime: off bridge, partial, role, active and keyless drain', {skip:!safeDb,timeout:120000},async t=>{
  const {default:pg}=await import('pg');
  const control=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
  const suffix=randomUUID().replaceAll('-','');
  const database='route_test_'+suffix,schema='route_runtime_'+suffix,role='route_role_'+suffix,password=randomBytes(24).toString('hex');
  let child=null,db=null,owner=null,roleCreated=false,databaseCreated=false;
  async function stop(){
    const running=child;child=null;
    if(!running||running.exitCode!==null||running.signalCode!==null)return;
    const exited=once(running,'exit');
    running.kill();
    if(await Promise.race([exited.then(()=>true),delay(3000).then(()=>false)])===false){
      running.kill('SIGKILL');await exited;
    }
  }
  t.after(async()=>{
    try{
      await stop();
      if(db)await db.end();
      if(owner)await owner.end();
      if(databaseCreated)await control.query('DROP DATABASE '+database);
      if(roleCreated)await control.query('DROP ROLE '+role);
    }finally{await control.end();}
  });
  await control.query('CREATE DATABASE '+database+' TEMPLATE template0');databaseCreated=true;
  const isolated=new URL(safeDb);isolated.pathname='/'+database;
  owner=new pg.Pool({connectionString:isolated.toString(),ssl:false});
  await owner.query('CREATE SCHEMA '+schema);
  const local=new URL(isolated);
  local.searchParams.set('sslmode','disable');
  local.searchParams.set('options','-c search_path='+schema);
  db=new pg.Pool({connectionString:local.toString(),ssl:false});
  const port=await new Promise((resolve,reject)=>{
    const socket=createServer();socket.on('error',reject);socket.listen(0,'127.0.0.1',()=>{const p=socket.address().port;socket.close(()=>resolve(p));});
  });
  const origin='http://127.0.0.1:'+port+'/api';
  const key=randomBytes(32).toString('base64');
  const runtime=new URL(local);runtime.username=role;runtime.password=password;
  async function start({mode='off',bootstrap='legacy',url=local,hmacKey}={}){
    assert.equal(child,null);
    let serverLog='';
    child=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),env:{
      PATH:process.env.PATH,DATABASE_URL:url.toString(),PORT:String(port),TZ:'UTC',
      ROUTE_COMMANDS_MODE:mode,APP_SCHEMA_BOOTSTRAP:bootstrap,ROUTE_DB_SCHEMA:schema,ROUTE_DB_NAME:database,
      ...(hmacKey===undefined?{}:{ROUTE_HANDLE_HMAC_KEY_B64:hmacKey})
    }});
    child.stdout.on('data',v=>serverLog+=v);child.stderr.on('data',v=>serverLog+=v);
    for(let i=0;i<150;i++){
      if(child.exitCode!==null||child.signalCode!==null)throw new Error('test server exit '+serverLog);
      try{const r=await fetch(origin+'/health',{signal:AbortSignal.timeout(600)});if(r.ok)return await r.json();}catch{}
      await delay(50);
    }
    throw new Error('test server did not start '+serverLog);
  }
  const actor={admin:randomUUID(),foreign:randomUUID(),employee:randomUUID(),locator:randomUUID(),unlinked:randomUUID()};
  const tokens=Object.fromEntries(Object.keys(actor).map(k=>[k,randomUUID()]));
  async function request(who,path,method='GET',body){
    const headers={'Content-Type':'application/json'};
    if(who)headers.Authorization='Bearer '+tokens[who];
    const res=await fetch(origin+path,{method,headers,signal:AbortSignal.timeout(15000),...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:res.status,json:await res.json(),cache:res.headers.get('cache-control'),retry:res.headers.get('retry-after'),clear:res.headers.get('x-gps-history-clear')};
  }
  const check=(r,status,error)=>{assert.equal(r.status,status,JSON.stringify(r.json));if(error)assert.equal(r.json.error,error,JSON.stringify(r.json));return r.json;};
  const noStore=r=>{assert.match(r.cache??'',/no-store/);return r;};
  const disabledClear=r=>{check(r,503,'ROUTE_COMMAND_UNAVAILABLE');assert.equal(r.clear,null);assert.ok(r.retry,'disabled clear must be explicitly retryable');return r;};
  const assertNoActive=h=>{assert.equal(h.ok,true);assert.notEqual(h.routeCommandsMode,'active');assert.equal(h.gpsHistoryClearRevision,null);};
  const vehicle=randomUUID(),otherVehicle=randomUUID(),inactive=randomUUID(),phone=randomUUID();
  const list=(who='admin',v=vehicle,range='recent')=>request(who,'/gps/'+v+'/trips?range='+range);
  const detail=(who='admin',v=vehicle,id='trip-20')=>request(who,'/gps/'+v+'/trips/'+id);
  const clear=(who='admin',v=vehicle,method='DELETE')=>request(who,'/gps/'+v+'/trips'+(method==='POST'?'/clear':''),method);
  const cmd=(who,path,body,v=vehicle)=>request(who,'/gps/'+v+'/route-commands'+path,body===undefined?'GET':'POST',body);
  const capability=(who='admin',range='recent',v=vehicle)=>cmd(who,'/capability?range='+range,undefined,v);
  const count=async(v)=>(await db.query('SELECT COUNT(*)::int AS n FROM gps_history WHERE vehicle_id=$1',[v])).rows[0].n;
  const commandRows=async()=>(await db.query('SELECT COUNT(*)::int AS n FROM gps_trip_suppression_commands')).rows[0].n;
  const neutral=(body,...ids)=>{const wire=JSON.stringify(body);for(const id of ids)assert.ok(!wire.includes(id),wire);for(const key of ['suppressionId','tokenHash','requestDigest','actorId','proofRevision','membershipFingerprint','groupSourceRevision'])assert.ok(!wire.includes(key),wire);};
  const privateMe=r=>{assert.match(r.cache??'',/\bprivate\b/i);assert.match(r.cache??'',/\bno-store\b/i);return r;};
  const checkMe=async()=>{const me=check(privateMe(await request('admin','/me')),200);assert.equal(me.user.uid,actor.admin);};
  const checkUnusedAccountRemoval=async(name)=>{
    const user=check(await request('admin','/users','POST',{email:name+'@fixture.invalid',password:'fixture-secret',displayName:name,role:'locator',personKey:''}),201).user;
    check(await request('admin','/users/'+user.uid,'PATCH',{disabled:true}),200);
    check(await request('admin','/users/'+user.uid+'/permanent-delete','POST',{confirmation:user.uid}),200);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM users WHERE id=$1',[user.uid])).rows[0].n,0);
  };

  await t.test('off absent legacy bridge: ordinary history works, destructive full clear unavailable',async()=>{
    const health=await start();assert.equal(health.routeCommandsMode,'off');assertNoActive(health);
    const routeTables=await db.query("SELECT relname FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname LIKE 'gps_trip_%'");
    assert.deepEqual(routeTables.rows,[]);
    for(const [name,r,p] of [['admin','admin',''],['foreign','admin',''],['employee','employee','P'],['locator','locator',''],['unlinked','employee','']]){
      await db.query('INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,$3,$4,$5,$6)',[actor[name],name+'@fixture.invalid','fixture',name,r,p]);
      await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(tokens[name]),actor[name]]);
    }
    for(const [v,reg,active] of [[vehicle,'FIXTURE-ROUTE',true],[otherVehicle,'FIXTURE-OTHER',true],[inactive,'FIXTURE-INACTIVE',false]])await db.query('INSERT INTO vehicles(id,registration,active) VALUES($1,$2,$3)',[v,reg,active]);
    await db.query('INSERT INTO phones(id,name,device_token_hash) VALUES($1,$2,$3)',[phone,'fixture',hash(randomUUID())]);
    await db.query('INSERT INTO assignments(id,vehicle_id,phone_id,user_id) VALUES($1,$2,$3,$4)',[randomUUID(),vehicle,phone,actor.locator]);
    const seedStart=Date.now()-86400000;
    const seed=async(v,base)=>{
      const point=async(id,s,lat,speed,driver='P')=>{
        const at=new Date(seedStart+s*1000).toISOString();
        await db.query('INSERT INTO gps_history(id,vehicle_id,latitude,longitude,accuracy,speed,observed_at,received_at,driver_key,driver_name,shift_date,shift_number,point_id) VALUES($1,$2,$3,$4,5,$5,$6,$6,$7,$7,$8,1,$9)',[base+id,v,lat,17.1,speed,at,driver,new Date(seedStart).toISOString().slice(0,10),'fixture-'+(base+id)]);
      };
      await point(10,-60,51.09,0,'M');
      await point(20,0,51.1,10);
      await point(21,60,51.106,10);
      for(const [i,s] of [0,100,200,300,400,500,600].entries())await point(22+i,70+s,51.106,0);
      await db.query('INSERT INTO gps_current(vehicle_id,latitude,longitude,observed_at) VALUES($1,51.106,17.1,$2)',[v,new Date(seedStart+670000).toISOString()]);
    };
    await seed(vehicle,0);await seed(otherVehicle,100);
    await db.query('INSERT INTO gps_history(id,vehicle_id,latitude,longitude,observed_at) VALUES(900,$1,51,17,NOW())',[inactive]);
    await checkMe();
    check(privateMe(await request(null,'/me')),401,'AUTH_REQUIRED');
    check(privateMe(await request('unlinked','/me')),403,'ACCOUNT_APPROVAL_REQUIRED');
    const before=await count(vehicle);
    const legacy=check(noStore(await list()),200);
    assert.deepEqual(legacy.trips.map(x=>x.id),['trip-20']);
    assert.equal(legacy.routeProjectionContract,'legacy-v1');assert.equal(legacy.range,'recent');
    check(noStore(await capability()),503,'ROUTE_COMMAND_UNAVAILABLE');
    assert.equal(check(await detail('locator'),200).trip.id,'trip-20');
    check(await detail('locator',otherVehicle,'trip-120'),403,'GPS_VEHICLE_FORBIDDEN');
    check(await list('unlinked'),403,'ACCOUNT_APPROVAL_REQUIRED');
    disabledClear(noStore(await clear()));assert.equal(await count(vehicle),before);
    check(noStore(await cmd('admin','/pending')),503,'ROUTE_COMMAND_UNAVAILABLE');
    await checkUnusedAccountRemoval('baseline-unused');
  });
  const apply=async p=>db.query(await readFile(new URL('./migrations/'+p,import.meta.url),'utf8'));
  await t.test('operator exclusive lease prevents legacy bootstrap and history fallback during actual process startup',async()=>{
    await stop();
    const before=await count(vehicle);
    const holder=await db.connect();
    try{
      await holder.query('BEGIN');
      await holder.query('SELECT pg_advisory_xact_lock(224,824756224)');
      const health=await start();
      assert.equal(health.routeCommandsMode,'unavailable');
      await checkMe();
      check(noStore(await list()),503,'GPS_TRIP_READ_UNAVAILABLE');
      check(noStore(await capability()),503,'ROUTE_COMMAND_UNAVAILABLE');
      disabledClear(noStore(await clear()));
      assert.equal(await count(vehicle),before);
      const tables=await db.query("SELECT relname FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relname LIKE 'gps_trip_%'");
      assert.deepEqual(tables.rows,[]);
    }finally{await holder.query('ROLLBACK');holder.release();}
  });
  await t.test('partial schema cannot fall back to raw history even in off legacy mode',async()=>{
    await stop();
    await apply('224-trip-suppressions.sql');
    const before=await count(vehicle);
    const health=await start();assertNoActive(health);assert.equal(health.routeCommandsMode,'unavailable');
    check(noStore(await list()),503,'GPS_TRIP_READ_UNAVAILABLE');
    check(noStore(await detail()),503,'GPS_TRIP_READ_UNAVAILABLE');
    check(noStore(await capability()),503,'ROUTE_COMMAND_UNAVAILABLE');
    disabledClear(noStore(await clear()));assert.equal(await count(vehicle),before);
    await checkMe();
  });
  await t.test('complete schema: owner rejected; restricted verify role succeeds',async()=>{
    await stop();
    await apply('224-trip-suppression-commands.sql');
    await apply('224-trip-suppression-command-actors.sql');
    const rejected=await start({mode:'active',bootstrap:'verify',hmacKey:key});
    assertNoActive(rejected);assert.equal(rejected.routeCommandsMode,'unavailable');check(noStore(await list()),503,'GPS_TRIP_READ_UNAVAILABLE');
    disabledClear(noStore(await clear()));await checkMe();
    await stop();
    await owner.query("CREATE ROLE "+role+" LOGIN PASSWORD '"+password+"' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS");roleCreated=true;
    await owner.query('GRANT USAGE ON SCHEMA '+schema+' TO '+role);
    await owner.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA '+schema+' TO '+role);
    await owner.query('REVOKE DELETE, TRUNCATE ON TABLE '+schema+'.gps_trip_suppression_commands, '+schema+'.gps_trip_suppressions, '+schema+'.gps_trip_legacy_fences FROM '+role);
    await owner.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA '+schema+' TO '+role);
    await owner.query('GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA '+schema+' TO '+role);
    // Verify the fixture's runtime principal independently before relying
    // on the server startup check. Ordinary DML is granted, DDL is not.
    const client=new pg.Client({connectionString:runtime.toString(),ssl:false});await client.connect();
    try{
      const data=(await client.query("SELECT current_user AS name, has_schema_privilege(current_user,current_schema(),'USAGE') AS usage, has_schema_privilege(current_user,current_schema(),'CREATE') AS create")).rows[0];
      assert.deepEqual(data,{name:role,usage:true,create:false});
      await assert.rejects(client.query('CREATE TABLE runtime_must_not_own(id int)'),e=>e.code==='42501');
      await assert.rejects(client.query('ALTER TABLE gps_trip_suppressions ADD COLUMN runtime_must_not_alter int'),e=>e.code==='42501');
      await assert.rejects(client.query('DELETE FROM gps_trip_suppression_commands WHERE FALSE'),e=>e.code==='42501');
    }finally{await client.end();}
    const health=await start({mode:'active',bootstrap:'verify',url:runtime,hmacKey:key});
    assert.equal(health.routeCommandsMode,'active');assert.equal(health.routeCommandsRevision,'opaque-v1');assert.equal(health.gpsHistoryClearRevision,'v1');
    await checkMe();await checkUnusedAccountRemoval('command-v1-unused');
  });

  const hide=async(who,v,tripId)=>{
    const commandId=randomUUID();
    const p=check(noStore(await cmd(who,'/'+commandId+'/preview?tripId='+tripId+'&range=recent',undefined,v)),200);
    check(noStore(await cmd(who,'/'+commandId+'/reserve',{kind:'hide',tripId,range:'recent',proofRevision:p.proofRevision,confirmation:reserveConfirm},v)),200);
    return commandId;
  };
  const reserveRestore=async(who,tripId)=>{
    const items=check(noStore(await cmd(who,'/management?range=recent')),200).items;
    const item=items.find(i=>i.tripId===tripId);assert.ok(item,JSON.stringify(items));
    const id=randomUUID(),receipt=check(noStore(await cmd(who,'/'+id+'/reserve',{kind:'restore',range:'recent',tripId,handle:item.handle,confirmation:reserveConfirm})),200);
    return {id,receipt};
  };
  let hideId,restoreId,originalCount;
  await t.test('active actual middleware: pending fence, hide exact route, restore receipt redacted',async()=>{
    originalCount=await count(vehicle);
    const initial=check(noStore(await list('employee')),200);
    assert.equal(initial.routeProjectionContract,'suppression-v1');assert.equal(initial.range,'recent');
    const older=check(noStore(await list('employee',vehicle,'older')),200);
    assert.equal(older.routeProjectionContract,'suppression-v1');assert.equal(older.range,'older');
    const cap=check(noStore(await capability()),200);
    assert.deepEqual(cap,{vehicleId:vehicle,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'0'});
    const foreignCap=check(noStore(await capability('foreign','older')),200);
    assert.deepEqual(foreignCap,{...cap,range:'older'});neutral(foreignCap,actor.admin,actor.foreign);
    for(const who of ['employee','locator'])check(noStore(await capability(who)),403,'ADMIN_REQUIRED');
    check(noStore(await capability('admin','all')),400,'ROUTE_COMMAND_CONTEXT_INVALID');
    check(noStore(await capability('admin','recent',inactive)),404,'VEHICLE_NOT_FOUND');
    const holder=await db.connect();
    try{
      await holder.query('BEGIN');await holder.query('SELECT pg_advisory_xact_lock(224,824756224)');
      check(noStore(await capability()),503,'ROUTE_COMMAND_UNAVAILABLE');
      for(const path of [await list(),await detail()]){
        const locked=noStore(path);check(locked,503,'GPS_TRIP_READ_UNAVAILABLE');
        assert.equal(locked.retry,'2');assert.deepEqual(locked.json,{error:'GPS_TRIP_READ_UNAVAILABLE',retryAfter:2});
      }
    }finally{await holder.query('ROLLBACK');holder.release();}
    assert.deepEqual(check(await capability(),200),cap);
    check(noStore(await list()),200);check(noStore(await detail()),200);
    const shown=check(noStore(await detail('locator')),200);
    assert.equal(shown.routeProjectionContract,'suppression-v1');assert.equal(Object.hasOwn(shown,'range'),false);
    assert.deepEqual(initial.trips.map(x=>x.id),['trip-20']);
    check(await cmd('employee','/pending'),403,'ADMIN_REQUIRED');
    hideId=await hide('admin',vehicle,'trip-20');
    assert.equal(check(await list('locator'),200).routeCommandPending,true);
    const pendingCap=check(noStore(await capability('foreign')),200);
    assert.equal(pendingCap.pending,true);assert.ok(BigInt(pendingCap.gateRevision)>BigInt(cap.gateRevision));neutral(pendingCap,hideId,actor.admin);
    assert.deepEqual(check(noStore(await capability('foreign','recent',otherVehicle)),200),{...cap,vehicleId:otherVehicle});
    const blocked=noStore(await clear());check(blocked,409,'ROUTE_COMMAND_PENDING');assert.equal(blocked.clear,null);assert.equal(await count(vehicle),originalCount);
    const foreignPending=check(await cmd('foreign','/pending'),200);assert.equal(foreignPending.pending,true);assert.equal(foreignPending.command,null);neutral(foreignPending,hideId,actor.admin);
    check(noStore(await cmd('admin','/'+hideId+'/execute',executeConfirm)),200);
    const hidden=check(noStore(await list('employee')),200);assert.deepEqual(hidden.trips,[]);assert.equal(hidden.routeCommandPending,false);assert.equal(hidden.routeProjectionContract,'suppression-v1');assert.equal(hidden.range,'recent');
    check(noStore(await detail('locator')),410,'TRIP_HIDDEN');neutral(hidden,hideId);assert.equal(await count(vehicle),originalCount);
    const restore=await reserveRestore('foreign','trip-20');restoreId=restore.id;neutral(restore.receipt,hideId,actor.admin);
    assert.equal(check(await list('employee'),200).routeCommandPending,true);
    check(await clear('admin',vehicle,'POST'),409,'ROUTE_COMMAND_PENDING');
  });
  await t.test('keyless drain recovery is live and preserves projection; new mutations stay disabled',async()=>{
    await stop();
    const health=await start({mode:'drain',bootstrap:'verify',url:runtime});
    assert.equal(health.routeCommandsMode,'drain');assert.equal(health.routeCommandsRevision,'opaque-v1');assert.equal(health.gpsHistoryClearRevision,null);
    const cap=check(noStore(await capability('foreign')),200);
    assert.equal(cap.mode,'drain');assert.equal(cap.canMutate,false);assert.equal(cap.canRecover,true);assert.equal(cap.pending,true);
    neutral(cap,hideId,restoreId,actor.admin);
    const pending=check(noStore(await cmd('foreign','/pending')),200);assert.equal(pending.pending,true);assert.equal(pending.command.id,restoreId);neutral(pending,hideId);
    const status=check(noStore(await cmd('foreign','/'+restoreId)),200);assert.equal(status.command.state,'pending');neutral(status,hideId);
    check(noStore(await cmd('foreign','/'+restoreId+'/execute',executeConfirm)),503,'ROUTE_COMMAND_UNAVAILABLE');
    check(noStore(await cmd('foreign','/management?range=recent')),503,'ROUTE_COMMAND_UNAVAILABLE');
    check(noStore(await cmd('admin','/'+randomUUID()+'/preview?tripId=trip-20&range=recent')),503,'ROUTE_COMMAND_UNAVAILABLE');
    disabledClear(noStore(await clear()));
    const cancelled=check(noStore(await cmd('foreign','/'+restoreId+'/cancel',cancelConfirm)),200);assert.equal(cancelled.command.state,'cancelled');neutral(cancelled,hideId);
    assert.deepEqual(check(await list('employee'),200).trips,[]);
    check(await detail('locator'),410,'TRIP_HIDDEN');
    assert.equal(await count(vehicle),originalCount);
    await checkMe();
  });
  await t.test('keyless drain orphan recovery is neutral; active mode restores and clears separately',async()=>{
    await stop();
    const health=await start({mode:'active',bootstrap:'verify',url:runtime,hmacKey:key});assert.equal(health.routeCommandsMode,'active');
    const restore=await reserveRestore('foreign','trip-20');neutral(restore.receipt,hideId);
    // Account revocation is fixture-only owner DML, not a production action.
    await db.query('UPDATE users SET disabled=true WHERE id=$1',[actor.foreign]);
    await stop();
    const drain=await start({mode:'drain',bootstrap:'verify',url:runtime});assert.equal(drain.routeCommandsMode,'drain');
    const gate=check(noStore(await cmd('admin','/gate')),200);assert.equal(gate.pending,true);assert.match(gate.revision,/^(0|[1-9][0-9]*)$/);neutral(gate,hideId,restore.id,actor.foreign);
    const orphan=check(noStore(await cmd('admin','/orphan/cancel',{confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND',expectedRevision:gate.revision})),200);
    assert.equal(orphan.pending,false);assert.equal(orphan.cancelled,true);neutral(orphan,hideId,restore.id,actor.foreign);
    assert.deepEqual(check(await list('employee'),200).trips,[]);
    await stop();
    const active=await start({mode:'active',bootstrap:'verify',url:runtime,hmacKey:key});assert.equal(active.routeCommandsMode,'active');
    const next=await reserveRestore('admin','trip-20');neutral(next.receipt,hideId);
    const restored=check(noStore(await cmd('admin','/'+next.id+'/execute',executeConfirm)),200);
    assert.equal(restored.command.outcome.revision,'2');assert.equal(restored.command.outcome.restored,true);neutral(restored,hideId);
    assert.deepEqual(check(await list('employee'),200).trips.map(x=>x.id),['trip-20']);
    assert.equal(await count(vehicle),originalCount);
    // Full raw history clear only against separate synthetic fixture vehicle,
    // after terminal cancellation; legacy success header and physical count.
    const separate=await hide('admin',otherVehicle,'trip-120');
    check(await clear('admin',otherVehicle,'POST'),409,'ROUTE_COMMAND_PENDING');
    check(await cmd('admin','/'+separate+'/cancel',cancelConfirm,otherVehicle),200);
    const otherBefore=await count(otherVehicle),cleared=noStore(await clear('admin',otherVehicle,'POST'));
    assert.equal(cleared.status,200,JSON.stringify(cleared.json));assert.equal(cleared.clear,'v1');assert.equal(cleared.json.deletedCount,otherBefore);assert.equal(cleared.json.vehicleId,otherVehicle);
    assert.equal(await count(otherVehicle),0);assert.equal(await count(vehicle),originalCount);
  });
  await t.test('altered complete catalog cannot become active or reflect hidden/raw fallback',async()=>{
    await stop();
    const rows=await commandRows();
    await db.query('ALTER TABLE gps_trip_suppression_commands DROP CONSTRAINT gps_trip_suppression_commands_terminal_audit');
    const health=await start({mode:'active',bootstrap:'verify',url:runtime,hmacKey:key});
    assertNoActive(health);assert.equal(health.routeCommandsMode,'unavailable');
    check(noStore(await list('employee')),503,'GPS_TRIP_READ_UNAVAILABLE');
    check(noStore(await detail()),503,'GPS_TRIP_READ_UNAVAILABLE');
    disabledClear(noStore(await clear()));assert.equal(await count(vehicle),originalCount);
    check(noStore(await cmd('admin','/management?range=recent')),503,'ROUTE_COMMAND_UNAVAILABLE');
    assert.equal(await commandRows(),rows);await checkMe();
  });
});
