export function normalizeRecoveryBalances(value, keys=['P','M','L']) {
  const source = value && typeof value === 'object' ? value : {};
  return Object.fromEntries(keys.map(key => {
    const n = Number(source[key] ?? 0);
    return [key, Number.isFinite(n) && n >= 0 ? n : 0];
  }));
}

export function normalizeRecoveryLedger(value, keys=['P','M','L']) {
  if (!Array.isArray(value)) return [];
  return value.filter(entry =>
    entry && typeof entry === 'object'
    && keys.includes(entry.person)
    && Number.isFinite(Number(entry.delta))
    && Number(entry.delta) !== 0
    && typeof entry.reason === 'string'
    && String(entry.id || '').length > 0
  ).slice(0,500);
}
