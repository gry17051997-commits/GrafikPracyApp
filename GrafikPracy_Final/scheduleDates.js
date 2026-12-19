export const monday = d => {
  const x = new Date(d);
  const n = x.getDay();
  x.setDate(x.getDate() + (n === 0 ? -6 : 1 - n));
  x.setHours(0,0,0,0);
  return x;
};
export const addDays = (d,n) => {
  const x = new Date(d);
  x.setDate(x.getDate()+n);
  return x;
};
export const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export const shortDate = d => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}`;
export const fullDate = d => `${shortDate(d)}.${d.getFullYear()}`;

export const timestampMillis = value => {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Date.parse(value) || 0;
  if (typeof value?.toMillis === 'function') return value.toMillis();
  if (Number.isFinite(Number(value?.seconds))) return Number(value.seconds) * 1000;
  return 0;
};

export const weekDateKey = (weekKey, dayOffset) => {
  const match = String(weekKey).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error('Invalid week key: ' + weekKey);
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + dayOffset));
  return date.getUTCFullYear() + '-' + String(date.getUTCMonth()+1).padStart(2,'0') + '-' + String(date.getUTCDate()).padStart(2,'0');
};
