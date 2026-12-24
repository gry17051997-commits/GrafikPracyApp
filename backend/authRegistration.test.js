import test from 'node:test';
import assert from 'node:assert/strict';
import {registerUserTransaction} from './authRegistration.js';

class FakePool {
  constructor() {
    this.users = [];
    this.sessions = [];
    this.failSessionInsert = false;
    this.lockTail = Promise.resolve();
    this.events = [];
  }
  async connect() { return new FakeClient(this); }
}

class FakeClient {
  constructor(pool) { this.pool = pool; this.user = null; this.session = null; this.unlock = null; }
  releaseLock() { if (this.unlock) { const unlock = this.unlock; this.unlock = null; unlock(); } }
  async query(sql, params = []) {
    this.pool.events.push(sql);
    if (sql === 'BEGIN') return {rows:[]};
    if (sql.includes('pg_advisory_xact_lock')) {
      const previous = this.pool.lockTail;
      let unlock;
      this.pool.lockTail = new Promise(resolve => { unlock = resolve; });
      await previous;
      this.unlock = unlock;
      return {rows:[]};
    }
    if (sql.startsWith('SELECT COUNT(*)')) return {rows:[{n:this.pool.users.length}]};
    if (sql.startsWith('INSERT INTO users')) {
      this.user = {id:params[0],email:params[1],password_hash:params[2],display_name:params[3],role:params[4]};
      return {rows:[this.user]};
    }
    if (sql.startsWith('INSERT INTO sessions')) {
      if (this.pool.failSessionInsert) throw new Error('SESSION_WRITE_FAILED');
      this.session = {token_hash:params[0],user_id:params[1],session_days:params[2]};
      return {rows:[]};
    }
    if (sql === 'COMMIT') {
      if (this.user) this.pool.users.push(this.user);
      if (this.session) this.pool.sessions.push(this.session);
      this.releaseLock();
      return {rows:[]};
    }
    if (sql === 'ROLLBACK') { this.releaseLock(); return {rows:[]}; }
    throw new Error('UNEXPECTED_SQL: '+sql);
  }
  release() { this.releaseLock(); }
}

const registration = (email) => ({
  pool: currentPool, userId:'uid-'+email, email, passwordHash:'hash',
  displayName:email.split('@')[0], tokenHash:'token-'+email, sessionDays:30
});
let currentPool;

test('parallel first registrations create exactly one admin and deny public enrollment', async () => {
  currentPool = new FakePool();
  const results = await Promise.allSettled([
    registerUserTransaction(registration('first@example.com')),
    registerUserTransaction(registration('second@example.com'))
  ]);
  assert.equal(currentPool.users.length, 1);
  assert.equal(currentPool.sessions.length, 1);
  assert.deepEqual(results.filter(r=>r.status==='fulfilled').map(r=>r.value.role), ['admin']);
  assert.equal(results.find(r=>r.status==='rejected').reason.code,'REGISTRATION_CLOSED');
  assert.equal(currentPool.events.filter(sql => sql.includes('pg_advisory_xact_lock')).length, 2);
});

test('session insert failure rolls back the user insert in the same transaction', async () => {
  currentPool = new FakePool();
  currentPool.failSessionInsert = true;
  await assert.rejects(registerUserTransaction(registration('rollback@example.com')), /SESSION_WRITE_FAILED/);
  assert.equal(currentPool.users.length, 0);
  assert.equal(currentPool.sessions.length, 0);
  assert.ok(currentPool.events.includes('ROLLBACK'));
  assert.ok(!currentPool.events.includes('COMMIT'));
});

test('existing users prevent public registration and session creation',async()=>{
  currentPool=new FakePool();
  currentPool.users.push({id:'owner',role:'admin'});
  await assert.rejects(registerUserTransaction(registration('new@example.com')),{code:'REGISTRATION_CLOSED'});
  assert.equal(currentPool.users.length,1);
  assert.equal(currentPool.sessions.length,0);
  assert.ok(!currentPool.events.some(sql=>sql.startsWith('INSERT')));
});
