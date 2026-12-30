import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';

const safeDb=(()=>{
  if(!process.env.GPS_TEST_DATABASE_URL)return null;
  const u=new URL(process.env.GPS_TEST_DATABASE_URL);
  return ['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.pathname==='/grafik_pracy_test'?u:null;
})();
const hash=s=>createHash('sha256').update(s).digest('hex');
test('employee removal over real HTTP and isolated PostgreSQL', {skip:!safeDb,timeout:60000},async t=>{
  const {default:pg}=await import('pg');
  const pool=new pg.Pool({connectionString:safeDb.toString(),ssl:false});
  const schema='removal_test_'+randomUUID().replaceAll('-','');
  await pool.query('CREATE SCHEMA '+schema);
  const local=new URL(safeDb);
  local.searchParams.set('sslmode','disable');
  local.searchParams.set('options','-c search_path='+schema);
  const db=new pg.Pool({connectionString:local.toString(),ssl:false});
  const oldSchema=(await readFile(new URL('./schema.sql',import.meta.url),'utf8')).replace('ALTER TABLE users ADD COLUMN IF NOT EXISTS deletion_eligible BOOLEAN NOT NULL DEFAULT FALSE;','');
  for(const sql of oldSchema.split(';').map(x=>x.trim()).filter(Boolean))await db.query(sql);
  const legacy=randomUUID();
  await db.query("INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,'legacy@fixture.invalid','fixture','Legacy','employee','M')",[legacy]);
  let child;
  t.after(async()=>{
    if(child&&!child.killed){child.kill();await Promise.race([new Promise(r=>child.once('exit',r)),delay(4000)]);}
    await db.end();await pool.query('DROP SCHEMA '+schema+' CASCADE');await pool.end();
  });
  const port=await new Promise((resolve,reject)=>{const s=createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  let log='';
  child=spawn(process.execPath,['server.js'],{cwd:new URL('.',import.meta.url),env:{PATH:process.env.PATH,DATABASE_URL:local.toString(),PORT:String(port),TZ:'UTC'}});
  child.stdout.on('data',v=>log+=v);child.stderr.on('data',v=>log+=v);
  for(let i=0;i<100;i++){if(child.exitCode!==null)throw new Error(log);try{if((await fetch('http://127.0.0.1:'+port+'/api/health')).ok)break;}catch{}await delay(60);}
  assert.match(log,/central API listening/);
  const migration=await readFile(new URL('./migrations/181-employee-removal.sql',import.meta.url),'utf8');
  await db.query(migration); // reapply startup migration and confirm default remains conservative
  const actor=randomUUID(),other=randomUUID(),actorToken=randomUUID(),otherToken=randomUUID();
  for(const [id,role,key,token] of [[actor,'admin','',actorToken],[other,'employee','L',otherToken]]){
    await db.query('INSERT INTO users(id,email,password_hash,display_name,role,person_key) VALUES($1,$2,$3,$4,$5,$6)',[id,id+'@fixture.invalid','fixture',role,role,key]);
    await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash(token),id]);
  }
  async function api(token,path,method='GET',body){
    const headers={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;
    const r=await fetch('http://127.0.0.1:'+port+'/api'+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:r.status,json:await r.json()};
  }
  const check=(r,status,error)=>{assert.equal(r.status,status,JSON.stringify(r.json));if(error)assert.equal(r.json.error,error);return r.json;};
  const archive=id=>api(actorToken,'/users/'+id,'PATCH',{disabled:true});
  const permanent=(id,token=actorToken,confirmation=id)=>api(token,'/users/'+id+'/permanent-delete','POST',{confirmation});
  const create=async(name)=>check(await api(actorToken,'/users','POST',{email:name+'@fixture.invalid',password:'fixture-secret',displayName:name,role:'locator',personKey:''}),201).user;
  const count=async(id)=>(await db.query('SELECT COUNT(*)::int AS n FROM users WHERE id=$1',[id])).rows[0].n;

  await t.test('legacy migration, self, last admin, and authorization',async()=>{
    assert.equal((await db.query('SELECT deletion_eligible FROM users WHERE id=$1',[legacy])).rows[0].deletion_eligible,false);
    check(await permanent(actor),400,'CANNOT_DELETE_SELF');
    check(await archive(actor),400,'CANNOT_DELETE_SELF');
    check(await permanent(actor.toUpperCase()),400,'CANNOT_DELETE_SELF');
    check(await archive(actor.toUpperCase()),400,'CANNOT_DELETE_SELF');
    check(await permanent(legacy,otherToken),403,'ADMIN_REQUIRED');
    check(await permanent(legacy,null),401,'AUTH_REQUIRED');
    check(await permanent(legacy,actorToken,'invalid'),400,'DELETE_CONFIRMATION_REQUIRED');
    assert.equal(await count(actor),1);
    const former=randomUUID();
    await db.query("INSERT INTO users(id,email,password_hash,display_name,role,disabled) VALUES($1,'former-admin@fixture.invalid','fixture','Former','admin',true)",[former]);
    check(await permanent(former),409,'ADMIN_ACCOUNT_PROTECTED');
    assert.equal(await count(former),1);
  });
  await t.test('unused new unlinked account: archive first, explicit delete, concurrent requests exactly once',async()=>{
    const user=await create('unused');
    check(await permanent(user.uid),409,'USER_DELETE_BLOCKED');
    check(await archive(user.uid),200);
    assert.equal((await db.query('SELECT deletion_eligible FROM users WHERE id=$1',[user.uid])).rows[0].deletion_eligible,true);
    const outcomes=await Promise.all([permanent(user.uid),permanent(user.uid)]);
    assert.deepEqual(outcomes.map(x=>x.status).sort(),[200,404]);
    assert.equal(await count(user.uid),0);
    const audit=await db.query("SELECT updated_by FROM documents WHERE collection_name='audit' AND payload->>'targetUid'=$1 AND payload->>'event'='user.permanent-delete'",[user.uid]);
    assert.equal(audit.rowCount,1);assert.equal(audit.rows[0].updated_by,actor);
  });
  await t.test('historical employee data is retained, no session or reference cascade',async()=>{
    await db.query("INSERT INTO documents(collection_name,doc_id,payload,updated_by) VALUES('audit','legacy',$1,$2)",[{employee:{key:'M',uid:legacy}},legacy]);
    await db.query("INSERT INTO schedules(week_id,payload,updated_by) VALUES('legacy',$1,$2)",[{slot:{person:'M'}},legacy]);
    await db.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 day')",[hash('legacy-token'),legacy]);
    check(await archive(legacy),200);
    check(await permanent(legacy),409,'USER_DELETE_BLOCKED');
    assert.equal(await count(legacy),1);
    assert.equal((await db.query("SELECT updated_by FROM documents WHERE doc_id='legacy'")).rows[0].updated_by,legacy);
    assert.equal((await db.query("SELECT updated_by FROM schedules WHERE week_id='legacy'")).rows[0].updated_by,legacy);
    assert.equal((await db.query('SELECT user_id FROM sessions WHERE user_id=$1',[legacy])).rowCount,1);
    check(await api('legacy-token','/me'),401);
    check(await api(actorToken,'/users/'+legacy,'PATCH',{disabled:false}),200);
    check(await api('legacy-token','/me'),200); // existing unexpired session resumes on restore
    check(await archive(legacy),200);
  });
  await t.test('non-FK nested references and unknown schema fail closed',async()=>{
    const user=await create('nested');
    await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('audit','nested',$1)",[{nested:{[user.uid]:'preserve'}}]);
    check(await archive(user.uid),200);
    const r=check(await permanent(user.uid),409,'USER_DELETE_BLOCKED');
    assert.ok(r.categories.includes('DOCUMENTS_AUDIT_LEDGER'));
    assert.equal(await count(user.uid),1);
    const candidate=await create('unknown');check(await archive(candidate.uid),200);
    await db.query('CREATE TABLE future_reference (user_id uuid REFERENCES users(id) ON DELETE CASCADE)');
    const blocked=check(await permanent(candidate.uid),409,'USER_DELETE_BLOCKED');
    assert.ok(blocked.categories.includes('SCHEMA_NOT_VERIFIED'));
    assert.equal(await count(candidate.uid),1);
    await db.query('DROP TABLE future_reference');
  });
  await t.test('unknown non-FK column in a known table blocks deletion without touching either record',async()=>{
    const user=await create('column-ref');check(await archive(user.uid),200);
    await db.query('ALTER TABLE documents ADD COLUMN future_owner uuid');
    await db.query("INSERT INTO documents(collection_name,doc_id,payload,future_owner) VALUES('audit','future-owner','{}',$1)",[user.uid]);
    try{
      const blocked=check(await permanent(user.uid),409,'USER_DELETE_BLOCKED');
      assert.ok(blocked.categories.includes('SCHEMA_NOT_VERIFIED'));
      assert.equal(await count(user.uid),1);
      const another=await create('archive-during-drift');
      check(await archive(another.uid),200);
      assert.equal((await db.query('SELECT disabled FROM users WHERE id=$1',[another.uid])).rows[0].disabled,true);
      assert.equal((await db.query("SELECT future_owner FROM documents WHERE doc_id='future-owner'")).rows[0].future_owner,user.uid);
    }finally{
      await db.query("DELETE FROM documents WHERE doc_id='future-owner'");
      await db.query('ALTER TABLE documents DROP COLUMN future_owner');
    }
  });
  await t.test('unreviewed user deletion trigger cannot execute',async()=>{
    const user=await create('trigger-ref');check(await archive(user.uid),200);
    await db.query("INSERT INTO documents(collection_name,doc_id,payload) VALUES('audit','trigger-sentinel','{}')");
    await db.query("CREATE FUNCTION fixture_trigger() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM documents WHERE doc_id='trigger-sentinel'; RETURN OLD; END; $$");
    await db.query('CREATE TRIGGER fixture_delete BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION fixture_trigger()');
    try{
      const blocked=check(await permanent(user.uid),409,'USER_DELETE_BLOCKED');
      assert.ok(blocked.categories.includes('SCHEMA_NOT_VERIFIED'));assert.equal(await count(user.uid),1);
      assert.equal((await db.query("SELECT count(*)::int AS n FROM documents WHERE doc_id='trigger-sentinel'")).rows[0].n,1);
    }finally{
      await db.query('DROP TRIGGER fixture_delete ON users');await db.query('DROP FUNCTION fixture_trigger()');
    }
  });
  await t.test('changed inbound foreign key action fails closed',async()=>{
    const user=await create('fk-action');check(await archive(user.uid),200);
    await db.query('ALTER TABLE assignments DROP CONSTRAINT assignments_user_id_fkey');
    await db.query('ALTER TABLE assignments ADD CONSTRAINT assignments_user_id_fkey FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE');
    try{
      const blocked=check(await permanent(user.uid),409,'USER_DELETE_BLOCKED');
      assert.ok(blocked.categories.includes('SCHEMA_NOT_VERIFIED'));assert.equal(await count(user.uid),1);
    }finally{
      await db.query('ALTER TABLE assignments DROP CONSTRAINT assignments_user_id_fkey');
      await db.query('ALTER TABLE assignments ADD CONSTRAINT assignments_user_id_fkey FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL');
    }
  });
  await t.test('reviewed optional #189 column is accepted, altered reviewed trigger function is rejected',async()=>{
    await db.query('ALTER TABLE users ADD COLUMN unlinked_access_approved boolean NOT NULL DEFAULT false');
    const known=await create('known-189');check(await archive(known.uid),200);
    check(await permanent(known.uid),200);assert.equal(await count(known.uid),0);
    const changed=await create('changed-trigger-body');check(await archive(changed.uid),200);
    await db.query("CREATE OR REPLACE FUNCTION mark_account_used() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$");
    try{
      const blocked=check(await permanent(changed.uid),409,'USER_DELETE_BLOCKED');
      assert.ok(blocked.categories.includes('SCHEMA_NOT_VERIFIED'));assert.equal(await count(changed.uid),1);
    }finally{await db.query(migration);}
    check(await permanent(changed.uid),200);assert.equal(await count(changed.uid),0);
  });
  await t.test('successful login then logout does not restore eligibility; database marker survives API rollback',async()=>{
    const user=await create('logged');
    const login=check(await api(null,'/auth/login','POST',{email:'logged@fixture.invalid',password:'fixture-secret'}),200);
    check(await api(login.token,'/auth/logout','POST',{}),200);
    check(await archive(user.uid),200);
    const r=check(await permanent(user.uid),409,'USER_DELETE_BLOCKED');
    assert.ok(r.categories.includes('HISTORY_NOT_PROVEN_ABSENT'));
    assert.equal(await count(user.uid),1);
    const assigned=await create('assigned');
    const vehicle=randomUUID(),phone=randomUUID();
    await db.query('INSERT INTO vehicles(id,registration) VALUES($1,$2)',[vehicle,'FIXTURE181']);
    await db.query('INSERT INTO phones(id,name,device_token_hash) VALUES($1,$2,$3)',[phone,'fixture',hash('phone-181')]);
    await db.query('INSERT INTO assignments(id,vehicle_id,phone_id,user_id) VALUES($1,$2,$3,$4)',[randomUUID(),vehicle,phone,assigned.uid]);
    await db.query('DELETE FROM assignments WHERE user_id=$1',[assigned.uid]);
    check(await archive(assigned.uid),200);
    assert.ok(check(await permanent(assigned.uid),409,'USER_DELETE_BLOCKED').categories.includes('HISTORY_NOT_PROVEN_ABSENT'));
  });
});
