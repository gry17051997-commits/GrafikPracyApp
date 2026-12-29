// EK-017 foundation. No write endpoint until both schedule writers share a lock.
export function kamagOwner(user) {
  if (!user || user.disabled !== false || !['admin','employee'].includes(user.role) ||
      typeof user.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(user.id)) return null;
  return user.id;
}
export function overlaps(a,b) {
  for (const x of [a,b]) {
    if (!x || !Number.isSafeInteger(x.start) || !Number.isSafeInteger(x.end) || x.end <= x.start) throw new Error('INVALID_INTERVAL');
  }
  return a.start < b.end && b.start < a.end;
}
export function kamagPay({shiftGrosz,overtimeHourGrosz,overtimeMinutes}) {
  for (const x of [shiftGrosz,overtimeHourGrosz]) if (!Number.isSafeInteger(x)||x<0||x>10000000) throw new Error('INVALID_RATE');
  if (!Number.isSafeInteger(overtimeMinutes)||overtimeMinutes<0||overtimeMinutes>1440) throw new Error('INVALID_OVERTIME');
  return shiftGrosz + Math.round(overtimeHourGrosz * overtimeMinutes / 60);
}
