export const parseHM = value => {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
};

export const compactWarehouse = value => String(value || '').replace(/\s+/g,'').toUpperCase();

export const parseReportDurationMinutes = value => {
  const text = String(value || '').toLowerCase().replace(',', '.');
  const hoursAndMinutes = text.match(/(\d+(?:\.\d+)?)\s*h(?:\s*(\d+)\s*min)?/);
  if (hoursAndMinutes) return Math.round(Number(hoursAndMinutes[1]) * 60 + Number(hoursAndMinutes[2] || 0));
  const minutes = text.match(/(\d+)\s*min/);
  return minutes ? Number(minutes[1]) : 0;
};

export const formatReportDuration = minutes => {
  const total = Math.max(0, Math.round(Number(minutes) || 0));
  const hours = Math.floor(total / 60);
  const remainder = total % 60;
  if (hours && remainder) return hours + ' h ' + remainder + ' min';
  if (hours) return hours + ' h';
  return remainder + ' min';
};

export const getLastReportForStatus = (history, status, person) => {
  return (history || [])
    .filter(report => report && report.status === status && (!report.person || report.person === person))
    .sort((a,b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())[0] || null;
};
