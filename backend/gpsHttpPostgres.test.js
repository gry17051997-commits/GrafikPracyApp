// Characterization of the legacy endpoint. Only the remaining RISK case expects unsafe behavior.
// Local Linux: install PostgreSQL and backend deps, then as an unprivileged user
// GPS_EPHEMERAL_PG=1 node --test backend/gpsHttpPostgres.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawn} from 'node:child_process';
import {createHash, randomInt, randomUUID} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const enabled = process.env.GPS_EPHEMERAL_PG === '1' ||
  (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_WORKFLOW === 'Central API Check'
    && process.env.RUNNER_ENVIRONMENT === 'github-hosted');

test('legacy GPS HTTP with disposable PostgreSQL', {skip: !enabled, timeout: 60000}, async t => {
  const {default: pg} = await import('pg');
  const dir = await mkdtemp('/tmp/gps-pg-');
  const data = dir + '/db';
  const env = {PATH: process.env.PATH, LC_ALL: 'C', PGHOST: dir, PGUSER: 'postgres',
    PGDATABASE: 'postgres', PGPORT: '5432', PORT: String(randomInt(20000, 30000))};
  const run = (bin, ...args) => execFileSync(bin, args, {env, encoding:'utf8', timeout:15000});
  let running = false, db, server;
  t.after(async () => {
    try {
      if (server && server.exitCode === null && !server.signalCode) {
        const done = once(server, 'exit');
        server.kill();
        await done;
      }
    } finally {
      await db?.end().catch(() => {});
      if (running) run(ctl, '-D', data, '-m', 'immediate', '-w', 'stop');
      await rm(dir, {recursive:true, force:true});
    }
  });
  const bin = run('pg_config', '--bindir').trim();
  const ctl = bin + '/pg_ctl';
  run(bin + '/initdb', '-U', 'postgres', '-D', data, '--auth-local=trust', '--auth-host=reject', '-E', 'UTF8');
  run(ctl, '-D', data, '-l', dir + '/log', '-o', "-k " + dir + " -c listen_addresses=''", '-w', 'start');
  running = true;
  db = new pg.Client({host:dir, port:5432, user:'postgres', database:'postgres', ssl:false, query_timeout:5000});
  await db.connect();
  const q = async (sql, args) => (await db.query(sql, args)).rows;
  assert.equal((await q('SHOW data_directory'))[0].data_directory, data);
  t.diagnostic((await q('SELECT version() AS v'))[0].v);
  await db.query(await readFile(new URL('./schema.sql', import.meta.url), 'utf8'));
  server = spawn(process.execPath, ['server.js'], {
    cwd:fileURLToPath(new URL('.', import.meta.url)), env, stdio:['ignore','pipe','pipe']
  });
  let errors = '';
  server.stderr.on('data', chunk => { errors += chunk; });
  const ready = await Promise.race([
    once(server.stdout, 'data').then(([chunk]) => String(chunk)),
    once(server, 'exit').then(() => errors),
    delay(8000, 'timeout', {ref:false})
  ]);
  assert.match(ready, /central API listening/);
  const post = async (token, body) => {
    const res = await fetch('http://127.0.0.1:' + env.PORT + '/api/gps', {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(6000),
      headers:{'content-type':'application/json','x-device-token':token}, body:JSON.stringify(body)
    });
    return {status:res.status,retry:res.headers.get('retry-after'), ...await res.json()};
  };
  const time = Date.now() - 120000;
  const point = (pointId, n=0) => ({pointId, latitude:n, longitude:n, observedAt:time+n*60000});
  const vehicle = async () => {
    const id = randomUUID();
    await q('INSERT INTO vehicles(id,registration) VALUES($1,$2)', [id, 'QA-'+id]);
    return id;
  };
  async function device() {
    const id = randomUUID(), token = randomUUID(), car = await vehicle();
    await q("INSERT INTO phones(id,name,device_token_hash) VALUES($1,'QA',$2)",
      [id, createHash('sha256').update(token).digest('hex')]);
    const assign = async (v, start) => q('INSERT INTO assignments(id,vehicle_id,phone_id,created_at) VALUES($1,$2,$3,$4)',
      [randomUUID(), v, id, new Date(start)]);
    await assign(car, time-60000);
    return {id, car, send:body => post(token, body), async move() {
      const next = await vehicle();
      await q('UPDATE assignments SET active=false WHERE phone_id=$1', [id]);
      await assign(next, Date.now());
      return next;
    }};
  }
  async function state(car) {
    const cols = 'latitude,longitude,observed_at FROM ';
    const rows = async table => (await q('SELECT ' + cols + table + ' WHERE vehicle_id=$1' +
      (table === 'gps_history' ? ' ORDER BY id' : ''), [car]))
      .map(r => [r.latitude,r.longitude,r.observed_at.getTime()]);
    return [await rows('gps_history'), await rows('gps_current')];
  }
  const first = [0,0,time], second = [1,1,time+60000];
  function accepted(reply, car, duplicate=false) {
    assert.equal(reply.status, 200);
    assert.equal(reply.ok, true);
    assert.equal(reply.vehicleId, car);
    assert.equal(reply.duplicate, duplicate);
    assert.equal(reply.inserted, !duplicate);
  }

  await t.test('control: two devices with distinct cars and matching retries', async () => {
    const d = await device(), f = await device();
    for (const {car,send} of [d,f]) {
      const initial=await send(point('shared'));
      accepted(initial,car);
      assert.equal(initial.pointId,'shared');
      const retry=await send(point('shared'));
      accepted(retry,car,true);
      assert.equal(retry.pointId,'shared');
      assert.equal(retry.currentUpdated,false);
      assert.deepEqual(await state(car), [[first],[first]]);
    }
  });
  await t.test('legacy device authorization precedes validation and pointId stays optional', async () => {
    const {car,send}=await device();
    assert.equal((await post(randomUUID(),{})).status,401);
    assert.equal((await send({})).status,400);
    assert.deepEqual(await state(car),[[],[]]);
    const ack=await send(point(undefined));
    accepted(ack,car);
    assert.equal(ack.pointId,null);
    assert.deepEqual(await state(car),[[first],[first]]);
  });
  await t.test('control: equal time adds history without replacing current', async () => {
    const {car,send} = await device();
    accepted(await send(point('one')), car);
    const ack = await send({...point('two',1), observedAt:time});
    accepted(ack, car);
    assert.equal(ack.currentUpdated, false);
    assert.deepEqual(await state(car), [[first,[1,1,time]],[first]]);
  });
  await t.test('QA-GPS-004: changed retry returns 409 without moving current', async () => {
    const {car,send} = await device();
    accepted(await send(point('changed')), car);
    const ack = await send(point('changed',1));
    assert.equal(ack.status,409);
    assert.equal(ack.error,'GPS_POINT_CONFLICT');
    assert.deepEqual(await state(car), [[first],[first]]);
    for (const field of ['speed','heading','accuracy','altitude']) {
      assert.equal((await send({...point('changed'),[field]:0})).status,409);
    }
    assert.deepEqual(await state(car), [[first],[first]]);
  });
  await t.test('RISK QA-GPS-001: offline point and retry after reassignment go to B', async () => {
    const d = await device();
    accepted(await d.send(point('retry')), d.car);
    const b = await d.move();
    accepted(await d.send(point('retry')), b);
    accepted(await d.send(point('offline',1)), b);
    assert.deepEqual(await state(d.car), [[first],[first]]);
    assert.deepEqual(await state(b), [[first,second],[second]]);
  });
  await q("ALTER TABLE gps_history ADD CONSTRAINT qa_reject CHECK (point_id <> 'reject')");
  for (const seeded of [false,true]) {
    await t.test('QA-GPS-005: rejected history rolls back, seeded='+seeded, async () => {
      const {car,send} = await device();
      if (seeded) accepted(await send(point('valid')),car);
      const ack = await send(point('reject',seeded ? 1 : 0));
      assert.equal(ack.status,500);
      assert.equal(ack.error,'INTERNAL_SERVER_ERROR');
      assert.deepEqual(await state(car),seeded ? [[first],[first]] : [[],[]]);
    });
  }
  await t.test('QA-GPS-005: late failure rolls back history and current', async () => {
    const {id,car,send} = await device();
    await q("ALTER TABLE phones ADD CONSTRAINT qa_last_seen CHECK (last_seen_at IS NULL) NOT VALID");
    try {
      assert.equal((await send(point('late'))).status,500);
      assert.deepEqual(await state(car),[[],[]]);
      assert.equal((await q('SELECT last_seen_at FROM phones WHERE id=$1',[id]))[0].last_seen_at,null);
    } finally {
      await q('ALTER TABLE phones DROP CONSTRAINT qa_last_seen');
    }
    accepted(await send(point('late')),car);
  });
  await t.test('commit-time failure cannot produce a positive ACK', async () => {
    const {car,send} = await device();
    await db.query(`CREATE FUNCTION qa_abort() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'qa_commit_error'; END; $$;
      CREATE CONSTRAINT TRIGGER qa_commit AFTER INSERT ON gps_history
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.point_id='deferred')
      EXECUTE FUNCTION qa_abort()`);
    assert.equal((await send(point('deferred'))).status,500);
    assert.deepEqual(await state(car),[[],[]]);
  });
  await t.test('concurrent conflicting sends commit just one consistent point', async () => {
    const {car,send} = await device();
    const replies=await Promise.all([send(point('race')),send(point('race',1))]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    const winner=replies[0].status===200 ? first : second;
    assert.deepEqual(await state(car),[[winner],[winner]]);
  });
  for (const revoke of [true,false]) {
    await t.test('in-flight authorization waits for '+(revoke?'revocation':'reassignment'), async () => {
      const {id,car,send}=await device();
      const next=await vehicle();
      await q('BEGIN');
      let pending;
      try {
        if (revoke) {
          await q('UPDATE phones SET active=false WHERE id=$1',[id]);
        } else {
          await q('UPDATE assignments SET active=false WHERE phone_id=$1',[id]);
          await q('INSERT INTO assignments(id,vehicle_id,phone_id) VALUES($1,$2,$3)',[randomUUID(),next,id]);
        }
        pending=send(point('during'));
        let blocked=false;
        for (let i=0;i<100 && !blocked;i++) {
          blocked=(await q('SELECT pid FROM pg_stat_activity WHERE pg_backend_pid()=ANY(pg_blocking_pids(pid))')).length>0;
          if (!blocked) await delay(20);
        }
        assert.ok(blocked,'POST must wait for uncommitted assignment/phone update');
        await q('COMMIT');
      } finally {
        await q('ROLLBACK');
      }
      assert.equal((await pending).status,401);
      assert.deepEqual(await state(car),[[],[]]);
      assert.deepEqual(await state(next),[[],[]]);
    });
  }
  await t.test('control: concurrent identical retries insert exactly once', async () => {
    const {car,send} = await device();
    const replies = await Promise.all([send(point('parallel')),send(point('parallel'))]);
    replies.sort((a,b) => Number(a.duplicate)-Number(b.duplicate));
    accepted(replies[0],car);
    accepted(replies[1],car,true);
    assert.deepEqual(await state(car), [[first],[first]]);
  });

  await t.test('QA-GPS-006: omitted time replays only proven server timestamps', async () => {
    const {car,send}=await device();
    const sample={pointId:'clock',latitude:1,longitude:2,accuracy:3};
    const ack=await send(sample);
    accepted(ack,car);
    const before=await state(car);
    assert.deepEqual(before,[[[1,2,Date.parse(ack.observedAt)]],[[1,2,Date.parse(ack.observedAt)]]]);
    await delay(20);
    const retry=await send(sample);
    accepted(retry,car,true);
    assert.equal(retry.observedAt,ack.observedAt);
    assert.equal(retry.currentUpdated,false);
    assert.equal((await send({...sample,accuracy:4})).status,409);
    assert.equal((await send({...sample,observedAt:time})).status,409);
    assert.deepEqual(await state(car),before);
    const explicit={...sample,pointId:'explicit',observedAt:time};
    accepted(await send(explicit),car);
    assert.equal((await send({...explicit,observedAt:undefined})).status,409);
    accepted(await send(explicit),car,true);
  });
  await t.test('GPS rate limit separates phones on one IP, no mutation on 429', async () => {
    const d=await device(), f=await device();
    const sample=point('offline-burst');
    accepted(await d.send(sample),d.car);
    for(let i=1;i<120;i++) accepted(await d.send(sample),d.car,true);
    const before=await state(d.car);
    const blocked=await d.send(point('wait',1));
    assert.equal(blocked.status,429);
    assert.equal(blocked.error,'GPS_RATE_LIMITED');
    assert.ok(Number(blocked.retry)>0);
    assert.deepEqual(await state(d.car),before);
    accepted(await f.send(sample),f.car);
    await delay(Number(blocked.retry)*1000+100);
    accepted(await d.send(point('wait',1)),d.car);
    assert.deepEqual(await state(d.car),[[first,second],[second]]);
  });
  await t.test('rotating invalid credentials hit the bounded admission limit', async () => {
    const d=await device();
    let result;
    for(let i=0;i<601;i++){
      result=await post(randomUUID(),point('unknown'));
      if(result.status===429)break;
      assert.equal(result.status,401);
    }
    assert.equal(result.status,429);
    assert.ok(Number(result.retry)>0);
    assert.deepEqual(await state(d.car),[[],[]]);
    assert.doesNotMatch(errors,/ERR_ERL_/);
  });
});
