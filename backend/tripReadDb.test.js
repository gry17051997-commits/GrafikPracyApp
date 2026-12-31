import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createTripReadDb,TripReadUnavailable} from './tripReadDb.js';

function fakePool({failAt,failError,connectError}={}){
  const events=[],clients=[];
  class Pool {
    constructor(options){this.options=options;events.push(['options',options]);}
    on(name,listener){assert.equal(name,'error');assert.equal(typeof listener,'function');}
    connect(callback){
      if(connectError)return callback(connectError);
      const client=Object.assign(new EventEmitter(),{
        async query(config){
          events.push(['query',config]);
          assert.ok(config.query_timeout>0&&config.query_timeout<=6500);
          if(config.text===failAt)throw failError;
          return {rows:[{ok:true}]};
        },
        release(destroy){events.push(['release',destroy]);}
      });
      clients.push(client);
      callback(null,client);
    }
    async end(){events.push(['end']);}
  }
  return {Pool,events,clients};
}
test('trip DB has bounded acquire, read-only transaction and server deadline before each read',async()=>{
  const {Pool,events}=fakePool();
  const db=createTripReadDb(Pool,{ssl:false});
  assert.equal(await db.read(async query=>{
    await query('SELECT 1');
    return (await query('SELECT $1',[42])).rows[0].ok;
  }),true);
  const configs=events.filter(x=>x[0]==='query').map(x=>x[1]);
  assert.equal(events[0][1].max,2);
  assert.equal(events[0][1].connectionTimeoutMillis,1500);
  assert.deepEqual(configs.map(x=>x.text),[
    'BEGIN READ ONLY',"SELECT set_config('statement_timeout',$1,true)",'SELECT 1',
    "SELECT set_config('statement_timeout',$1,true)",'SELECT $1','COMMIT'
  ]);
  assert.ok(configs.filter(x=>x.text.includes('set_config')).every(x=>Number(x.values[0])>0&&Number(x.values[0])<=4500));
  assert.deepEqual(configs[4].values,[42]);
  assert.deepEqual(events.at(-1),['release',false]);
});
test('acquisition rejection is retryable without releasing a nonexistent client',async()=>{
  const {Pool,events}=fakePool({connectError:new Error('timeout exceeded when trying to connect')});
  await assert.rejects(createTripReadDb(Pool,{}).read(()=>assert.fail('work must not run')),TripReadUnavailable);
  assert.ok(!events.some(x=>x[0]==='release'));
});
for(const [name,error] of [
  ['server cancellation',Object.assign(new Error('canceling statement due to statement timeout'),{code:'57014'})],
  ['driver read timeout',new Error('Query read timeout')],
  ['server termination before socket error',Object.assign(new Error('terminating connection'),{code:'57P01'})],
  ['unexpected database failure',new Error('database connection lost')]
]){
  test(name+' destroys the checked-out connection, without commit or idle reuse',async()=>{
    const {Pool,events}=fakePool({failAt:'SELECT 1',failError:error});
    const db=createTripReadDb(Pool,{});
    await assert.rejects(db.read(query=>query('SELECT 1')),name==='unexpected database failure'?error:TripReadUnavailable);
    assert.deepEqual(events.at(-1),['release',true]);
    assert.ok(!events.some(x=>x[0]==='query'&&x[1].text==='COMMIT'));
  });
}
test('control statement and commit failure both destroy the client',async()=>{
  for(const sql of ['BEGIN READ ONLY',"SELECT set_config('statement_timeout',$1,true)",'COMMIT']){
    const {Pool,events}=fakePool({failAt:sql,failError:new Error('Query read timeout')});
    await assert.rejects(createTripReadDb(Pool,{}).read(query=>query('SELECT 1')),TripReadUnavailable);
    assert.deepEqual(events.at(-1),['release',true]);
  }
});
test('exhausted request budget cannot submit another data statement',async()=>{
  const {Pool,events}=fakePool();
  const db=createTripReadDb(Pool,{},{budgetMs:350,acquireMs:100,statementMs:100});
  await assert.rejects(db.read(query=>query('SELECT 1')),TripReadUnavailable);
  assert.ok(!events.some(x=>x[0]==='query'&&x[1].text==='SELECT 1'));
  assert.deepEqual(events.at(-1),['release',true]);
});

test('socket error at checkout, during an active query, or between queries is handled and destroys lease',async()=>{
  for(const phase of ['checkout','active','idle']){
    const events=[];
    let currentClient;
    const error=new Error('socket disconnected');
    class Pool {
      on(){}
      connect(callback){
        const client=Object.assign(new EventEmitter(),{
          query(config){
            events.push(config.text);
            if(phase==='active'&&config.text==='SELECT 1'){
              // Mirrors pg Client._handleErrorEvent: reject active query and
              // emit the error on the connection before promise continuation.
              return new Promise((_resolve,reject)=>process.nextTick(()=>{
                reject(error);
                client.emit('error',error);
              }));
            }
            return Promise.resolve({rows:[{ok:1}]});
          },
          release(destroy){
            assert.equal(this.listenerCount('error'),1,'lease listener must survive through release');
            events.push(['release',destroy]);
          }
        });
        currentClient=client;
        callback(null,client);
        if(phase==='checkout')client.emit('error',error);
        this.client=client;
      }
    }
    const db=createTripReadDb(Pool,{});
    await assert.rejects(db.read(async query=>{
      await query('SELECT 1');
      if(phase==='idle'){
        // Trigger the checked-out client's error outside any active query.
        // The captured client is provided by the test Pool below.
        currentClient.emit('error',error);
        await query('SELECT 2');
      }
    }),TripReadUnavailable);
    assert.deepEqual(events.at(-1),['release',true]);
    assert.ok(!events.includes('COMMIT'));
    assert.equal(currentClient.listenerCount('error'),0);
  }
});

test('isolated PostgreSQL enforces statement_timeout and replaces the failed connection',{skip:!process.env.GPS_TEST_DATABASE_URL},async()=>{
  const {Pool}=await import('pg');
  const db=createTripReadDb(Pool,{connectionString:process.env.GPS_TEST_DATABASE_URL},{budgetMs:2500,acquireMs:700,statementMs:180});
  try{
    let firstPid;
    const start=performance.now();
    await assert.rejects(db.read(async query=>{
      const r=await query("SELECT pg_backend_pid() AS pid,current_setting('transaction_read_only') AS readonly,current_setting('statement_timeout') AS timeout");
      firstPid=r.rows[0].pid;
      assert.equal(r.rows[0].readonly,'on');
      assert.equal(r.rows[0].timeout,'180ms');
      await query('SELECT pg_sleep(8)');
    }),error=>error instanceof TripReadUnavailable&&error.cause?.code==='57014');
    assert.ok(performance.now()-start<5000,'statement must be cancelled well before pg_sleep completes');
    const fresh=await db.read(query=>query('SELECT pg_backend_pid() AS pid,1 AS ok'));
    assert.equal(fresh.rows[0].ok,1);
    assert.notEqual(fresh.rows[0].pid,firstPid);
  }finally{await db.close();}
});
test('isolated PostgreSQL bounds wait for saturated dedicated pool and recovers',{skip:!process.env.GPS_TEST_DATABASE_URL},async()=>{
  const {Pool}=await import('pg');
  const db=createTripReadDb(Pool,{connectionString:process.env.GPS_TEST_DATABASE_URL},{budgetMs:3500,acquireMs:500,statementMs:500});
  let unblock,ready;
  const gate=new Promise(resolve=>{unblock=resolve;});
  const entered=new Promise(resolve=>{ready=resolve;});
  let count=0;
  const hold=()=>db.read(async query=>{await query('SELECT 1');if(++count===2)ready();await gate;});
  const pending=[hold(),hold()];
  try{
    // Do not wait forever if a test connection unexpectedly fails.
    await Promise.race([entered,Promise.all(pending)]);
    assert.equal(count,2);
    const start=performance.now();
    await assert.rejects(db.read(()=>assert.fail('third connection must not be acquired')),TripReadUnavailable);
    assert.ok(performance.now()-start<2500);
    unblock();
    await Promise.all(pending);
    assert.equal((await db.read(query=>query('SELECT 1 AS ok'))).rows[0].ok,1);
  }finally{unblock();await Promise.allSettled(pending);await db.close();}
});

test('isolated PostgreSQL terminating only its own checked-out test backend does not crash the process',{skip:!process.env.GPS_TEST_DATABASE_URL},async()=>{
  const {Pool,Client}=await import('pg');
  const db=createTripReadDb(Pool,{connectionString:process.env.GPS_TEST_DATABASE_URL},{budgetMs:3500,acquireMs:700,statementMs:500});
  const killer=new Client({connectionString:process.env.GPS_TEST_DATABASE_URL});
  try{
    await killer.connect();
    await assert.rejects(db.read(async query=>{
      const result=await query('SELECT pg_backend_pid() AS pid');
      const pid=result.rows[0].pid;
      const killed=await killer.query('SELECT pg_terminate_backend($1,2000) AS ok',[pid]);
      assert.equal(killed.rows[0].ok,true);
      // The error may arrive while awaiting the killer or while the next
      // statement runs. In either case no aborted client can return success.
      await query('SELECT 1');
    }),TripReadUnavailable);
    assert.equal((await db.read(query=>query('SELECT 1 AS ok'))).rows[0].ok,1);
  }finally{await killer.end();await db.close();}
});

test('explicit projected reads use repeatable read without changing legacy reads',async()=>{
  const {Pool,events}=fakePool();
  const db=createTripReadDb(Pool,{ssl:false});
  await db.read(query=>query('SELECT 1'),{repeatableRead:true});
  assert.equal(events.find(x=>x[0]==='query')[1].text,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  assert.deepEqual(events.at(-1),['release',false]);
});

test('route RR users barrier precedes every SELECT and fails closed before work',async()=>{
 const {Pool,events}=fakePool();
 const db=createTripReadDb(Pool,{});
 await db.read(query=>query('SELECT 1'),{repeatableRead:true,routeSchemaBeforeSnapshot:true});
 const sequence=events.filter(x=>x[0]==='query').map(x=>x[1].text);
 assert.equal(sequence[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 assert.match(sequence[1],/^SET LOCAL statement_timeout = '[0-9]+ms'$/);
 assert.deepEqual(sequence.slice(2),['LOCK TABLE users IN ACCESS SHARE MODE',"SELECT set_config('statement_timeout',$1,true)",'SELECT 1','COMMIT']);
 assert.deepEqual(events.at(-1),['release',false]);
 const failed=fakePool({failAt:'LOCK TABLE users IN ACCESS SHARE MODE',failError:Object.assign(new Error('lock wait timeout'),{code:'57014'})});
 await assert.rejects(createTripReadDb(failed.Pool,{}).read(()=>assert.fail('work not admitted'),{repeatableRead:true,routeSchemaBeforeSnapshot:true}),TripReadUnavailable);
 assert.ok(!failed.events.some(x=>x[0]==='query'&&x[1].text.startsWith('SELECT')));
 assert.deepEqual(failed.events.at(-1),['release',true]);
});
