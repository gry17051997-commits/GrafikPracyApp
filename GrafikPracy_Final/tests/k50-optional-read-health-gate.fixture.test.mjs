'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function createBoundedHealthGate({
  fetchImpl,
  now = Date.now,
  sleep = async () => {},
  maxAttempts = 6,
  connectTimeoutMs = 8000,
  transferTimeoutMs = 20000,
  budgetMs = 180000
}) {
  return async function boundedHealthGate(url, authHeader) {
    const started = now();
    let attempts = 0;
    while (attempts < maxAttempts && now() - started < budgetMs) {
      attempts += 1;
      const remaining = budgetMs - (now() - started);
      const timeoutMs = Math.max(1, Math.min(connectTimeoutMs, transferTimeoutMs, remaining));
      const response = await fetchImpl(url, {
        headers: { authorization: authHeader },
        signal: { timeoutMs }
      });
      if (response.status === 200) {
        const body = await response.json();
        if (body?.ok === true && body?.backend === 'central-api') {
          return { ok: true, attempts };
        }
        throw new Error('CENTRAL_API_HEALTH_INVALID_RESPONSE');
      }
      if (response.status < 500) {
        throw new Error('CENTRAL_API_HEALTH_HTTP_' + response.status);
      }
      if (attempts < maxAttempts) await sleep(1000);
    }
    throw new Error('CENTRAL_API_HEALTH_BUDGET_EXHAUSTED');
  };
}

function createOptionalReadBudget({ isAuthorized, isFresh, maxReads = 1 }) {
  let reads = 0;
  return async function optionalRead(read) {
    if (!isAuthorized() || !isFresh()) throw new Error('OPTIONAL_READ_FAIL_CLOSED');
    if (reads >= maxReads) throw new Error('OPTIONAL_READ_BUDGET_EXHAUSTED');
    reads += 1;
    return read();
  };
}

test('health gate accepts only exact central-api HTTP 200 ok:true', async () => {
  const gate = createBoundedHealthGate({
    fetchImpl: async () => ({
      status: 200,
      json: async () => ({ ok: true, backend: 'central-api' })
    })
  });
  assert.deepEqual(await gate('https://synthetic.invalid/api/health', 'Bearer synthetic'), {
    ok: true,
    attempts: 1
  });
});

test('health gate rejects HTTP 200 with an incorrect body', async () => {
  const gate = createBoundedHealthGate({
    fetchImpl: async () => ({
      status: 200,
      json: async () => ({ ok: true, backend: 'other-api' })
    })
  });
  await assert.rejects(gate('https://synthetic.invalid/api/health', 'Bearer synthetic'),
    /CENTRAL_API_HEALTH_INVALID_RESPONSE/);
});

test('health gate retries at most six times and then fails closed', async () => {
  let calls = 0;
  const gate = createBoundedHealthGate({
    fetchImpl: async (_url, init) => {
      calls += 1;
      assert.equal(init.signal.timeoutMs, 8000);
      return { status: 503, json: async () => ({ ok: false }) };
    },
    sleep: async () => {}
  });
  await assert.rejects(gate('https://synthetic.invalid/api/health', 'Bearer synthetic'),
    /CENTRAL_API_HEALTH_BUDGET_EXHAUSTED/);
  assert.equal(calls, 6);
});

test('optional reads are capped and never bypass authorization or freshness', async () => {
  let authorized = true;
  let fresh = true;
  let calls = 0;
  const read = createOptionalReadBudget({
    isAuthorized: () => authorized,
    isFresh: () => fresh,
    maxReads: 1
  });
  assert.equal(await read(async () => ++calls), 1);
  await assert.rejects(read(async () => ++calls), /OPTIONAL_READ_BUDGET_EXHAUSTED/);
  authorized = false;
  await assert.rejects(read(async () => ++calls), /OPTIONAL_READ_FAIL_CLOSED/);
  fresh = false;
  await assert.rejects(read(async () => ++calls), /OPTIONAL_READ_FAIL_CLOSED/);
  assert.equal(calls, 1);
});

test('health gate passes through a synthetic transient failure only after bounded retry', async () => {
  let calls = 0;
  const gate = createBoundedHealthGate({
    fetchImpl: async () => {
      calls += 1;
      if (calls < 3) return { status: 503, json: async () => ({ ok: false }) };
      return { status: 200, json: async () => ({ ok: true, backend: 'central-api' }) };
    },
    sleep: async () => {}
  });
  assert.deepEqual(await gate('https://synthetic.invalid/api/health', 'Bearer synthetic'), {
    ok: true,
    attempts: 3
  });
});
