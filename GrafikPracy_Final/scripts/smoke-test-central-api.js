'use strict';

const DEFAULTS = Object.freeze({
  maxAttempts: 4,
  budgetMs: 30000,
  requestTimeoutMs: 10000,
  baseDelayMs: 1000,
  maxDelayMs: 10000,
  retry429: true
});

function parseRetryAfter(value, nowMs) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1000);
  const dateMs = Date.parse(value);
  if (!Number.isFinite(dateMs)) return null;
  return Math.max(0, dateMs - nowMs);
}

function retryDelay(response, attempt, nowMs, options) {
  if (response && response.status === 429) {
    const header = response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('retry-after')
      : null;
    const parsed = parseRetryAfter(header, nowMs);
    return parsed === null ? Math.min(options.baseDelayMs, options.maxDelayMs) : parsed;
  }
  return Math.min(options.baseDelayMs * (2 ** (attempt - 1)), options.maxDelayMs);
}

async function requestWithRetry(url, init = {}, overrides = {}) {
  const options = { ...DEFAULTS, ...overrides };
  const fetchImpl = overrides.fetchImpl || globalThis.fetch;
  const sleep = overrides.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const now = overrides.now || Date.now;
  const startedAt = now();
  let lastError;

  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    const elapsed = now() - startedAt;
    if (elapsed >= options.budgetMs) break;

    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(Math.max(1, Math.min(options.requestTimeoutMs, options.budgetMs - elapsed)))
      });
      if (response.status < 500 && (response.status !== 429 || options.retry429 === false)) return response;
      lastError = new Error('HTTP_' + response.status);
      if (attempt === options.maxAttempts) break;
      const delay = retryDelay(response, attempt, now(), options);
      if (now() - startedAt + delay >= options.budgetMs) break;
      await sleep(delay);
    } catch (error) {
      if (error && /^HTTP_/.test(error.message || '')) throw error;
      lastError = error;
      if (attempt === options.maxAttempts) break;
      const delay = retryDelay(null, attempt, now(), options);
      if (now() - startedAt + delay >= options.budgetMs) break;
      await sleep(delay);
    }
  }

  const reason = lastError && lastError.message ? lastError.message : 'retry budget exhausted';
  throw new Error('CENTRAL_API_SMOKE_FAILED: ' + reason + ' (attempts=' + options.maxAttempts + ', budgetMs=' + options.budgetMs + ')');
}

async function runSmokeTest(origin, overrides = {}) {
  if (!origin) throw new Error('API_ORIGIN is required');
  const health = await requestWithRetry(origin.replace(/\/$/, '') + '/api/health', {}, overrides);
  if (!health.ok) throw new Error('CENTRAL_API_HEALTH_HTTP_' + health.status);
  const healthBody = await health.json();
  if (healthBody.ok !== true || healthBody.backend !== 'central-api') {
    throw new Error('CENTRAL_API_HEALTH_INVALID_RESPONSE');
  }

  const login = await requestWithRetry(origin.replace(/\/$/, '') + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ci-invalid-user@example.invalid', password: 'not-a-real-password' })
  }, { ...overrides, retry429: false });
  if (login.status !== 401) throw new Error('CENTRAL_API_LOGIN_EXPECTED_401_GOT_' + login.status);
  const loginBody = await login.json();
  if (loginBody.error !== 'INVALID_CREDENTIALS') throw new Error('CENTRAL_API_LOGIN_INVALID_RESPONSE');
  return { health: 'ok', login: 'invalid credentials rejected' };
}

if (require.main === module) {
  runSmokeTest(process.env.API_ORIGIN)
    .then(() => console.log('Central API health and login smoke test: OK'))
    .catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
}

module.exports = { parseRetryAfter, requestWithRetry, runSmokeTest };
