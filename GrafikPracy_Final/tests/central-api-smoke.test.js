'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRetryAfter, requestWithRetry, runSmokeTest } = require('../scripts/smoke-test-central-api');

function response(status, retryAfter) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: name => name.toLowerCase() === 'retry-after' ? retryAfter || null : null }
  };
}

test('parses Retry-After seconds and HTTP dates', () => {
  assert.equal(parseRetryAfter('3', 1000), 3000);
  assert.equal(parseRetryAfter('invalid', 1000), null);
  assert.equal(parseRetryAfter(new Date(5000).toUTCString(), 1000), 4000);
});

test('returns immediately on HTTP 200', async () => {
  let calls = 0;
  const result = await requestWithRetry('https://example.invalid', {}, {
    fetchImpl: async () => { calls += 1; return response(200); }
  });
  assert.equal(result.status, 200);
  assert.equal(calls, 1);
});

test('retries 429 with bounded fallback when Retry-After is absent', async () => {
  let calls = 0;
  let clock = 0;
  const result = await requestWithRetry('https://example.invalid', {}, {
    maxAttempts: 3,
    budgetMs: 5000,
    baseDelayMs: 1000,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async () => (++calls === 1 ? response(429) : response(200))
  });
  assert.equal(result.status, 200);
  assert.equal(calls, 2);
  assert.equal(clock, 1000);
});

test('honors Retry-After for HTTP 429', async () => {
  let calls = 0;
  let clock = 0;
  await requestWithRetry('https://example.invalid', {}, {
    maxAttempts: 3,
    budgetMs: 5000,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async () => (++calls === 1 ? response(429, '2') : response(200))
  });
  assert.equal(clock, 2000);
  assert.equal(calls, 2);
});

test('honors HTTP-date Retry-After for HTTP 429', async () => {
  let calls = 0;
  let clock = 0;
  await requestWithRetry('https://example.invalid', {}, {
    maxAttempts: 3,
    budgetMs: 5000,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async () => (++calls === 1
      ? response(429, new Date(3000).toUTCString())
      : response(200))
  });
  assert.equal(clock, 3000);
  assert.equal(calls, 2);
});

test('uses the fallback delay for an invalid Retry-After on HTTP 429', async () => {
  let calls = 0;
  let clock = 0;
  await requestWithRetry('https://example.invalid', {}, {
    maxAttempts: 3,
    budgetMs: 5000,
    baseDelayMs: 400,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async () => (++calls === 1 ? response(429, 'not-a-date') : response(200))
  });
  assert.equal(clock, 400);
  assert.equal(calls, 2);
});

test('runSmokeTest retries health 429 but never retries login 429', async () => {
  let clock = 0;
  let healthCalls = 0;
  let loginCalls = 0;
  await assert.rejects(runSmokeTest('https://example.invalid', {
    maxAttempts: 3,
    budgetMs: 5000,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async url => {
      if (url.endsWith('/api/health')) {
        healthCalls += 1;
        if (healthCalls === 1) return response(429, '1');
        return {
          ...response(200),
          json: async () => ({ ok: true, backend: 'central-api' })
        };
      }
      loginCalls += 1;
      return response(429, '1');
    }
  }), /CENTRAL_API_LOGIN_EXPECTED_401_GOT_429/);
  assert.equal(healthCalls, 2);
  assert.equal(loginCalls, 1);
  assert.equal(clock, 1000);
});

test('runSmokeTest accepts a single valid login rejection response', async () => {
  let healthCalls = 0;
  let loginCalls = 0;
  const result = await runSmokeTest('https://example.invalid', {
    fetchImpl: async url => {
      if (url.endsWith('/api/health')) {
        healthCalls += 1;
        return {
          ...response(200),
          json: async () => ({ ok: true, backend: 'central-api' })
        };
      }
      loginCalls += 1;
      return {
        ...response(401),
        json: async () => ({ error: 'INVALID_CREDENTIALS' })
      };
    }
  });
  assert.deepEqual(result, { health: 'ok', login: 'invalid credentials rejected' });
  assert.equal(healthCalls, 1);
  assert.equal(loginCalls, 1);
});

test('does not sleep past the hard retry budget', async () => {
  let calls = 0;
  let clock = 0;
  await assert.rejects(requestWithRetry('https://example.invalid', {}, {
    maxAttempts: 5,
    budgetMs: 1500,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async () => { calls += 1; return response(429, '2'); }
  }), /CENTRAL_API_SMOKE_FAILED/);
  assert.equal(calls, 1);
  assert.equal(clock, 0);
});

test('does not retry ordinary 4xx responses', async () => {
  let calls = 0;
  const result = await requestWithRetry('https://example.invalid', {}, {
    fetchImpl: async () => { calls += 1; return response(403); }
  });
  assert.equal(result.status, 403);
  assert.equal(calls, 1);
});

test('retries 5xx with bounded exponential delay', async () => {
  let calls = 0;
  let clock = 0;
  await requestWithRetry('https://example.invalid', {}, {
    maxAttempts: 3,
    budgetMs: 5000,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async () => (++calls === 1 ? response(503) : response(200))
  });
  assert.equal(calls, 2);
  assert.equal(clock, 1000);
});

test('retries network errors only within the configured budget', async () => {
  let calls = 0;
  let clock = 0;
  await requestWithRetry('https://example.invalid', {}, {
    maxAttempts: 2,
    budgetMs: 5000,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error('network unavailable');
      return response(200);
    }
  });
  assert.equal(calls, 2);
  assert.equal(clock, 1000);
});
