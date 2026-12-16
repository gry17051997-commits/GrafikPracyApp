export const compactWarehouse = value => String(value || '').replace(/\s+/g,'').toUpperCase();

export const parseReportDurationMinutes = value => {
  const text = String(value || '').toLowerCase().replace(',', '.');
  const hm = text.match(/(\d+(?:\.\d+)?)\s*h(?:\s*(\d+)\s*min)?/);
  if (hm) return Math.round(Number(hm[1]) * 60 + Number(hm[2] || 0));
  const mm = text.match(/(\d+)\s*min/);
  return mm ? Number(mm[1]) : 0;
};

export const formatReportDuration = minutes => {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  const h = Math.floor(m / 60);
  const min = m % 60;
  if (h && min) return h + ' h ' + min + ' min';
  if (h) return h + ' h';
  return min + ' min';
};
