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

export const parseHM = value => {
  const m = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

export const getLastReportForStatus = (history, status, person) => {
  return (history || [])
    .filter(report => report && report.status === status && (!report.person || report.person === person))
    .sort((a,b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())[0] || null;
};
