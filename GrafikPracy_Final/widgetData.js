import {addDays, iso, monday, shortDate, timestampMillis} from './scheduleDates.js';
import {formatReportDuration, parseReportDurationMinutes} from './reportHelpers.js';

const names = ['GrafikTeraz','GrafikAuto','GrafikRaport'];
const GPS_STALE_MS = 3 * 60000; // Same threshold as NowDashboard.
const actions = ['WIDGET_ADDED','WIDGET_UPDATE','WIDGET_RESIZED'];
const hidden = () => ({message:'Otwórz Grafik Pracy'});
const text = value => typeof value === 'string' ? value.trim() : '';
const clock = date => [date.getHours(),date.getMinutes()].map(n => String(n).padStart(2,'0')).join(':');

function atTime(day, value) {
  if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(text(value))) return null;
  const [hours,minutes] = value.split(':').map(Number);
  const date = new Date(day);
  date.setHours(hours,minutes,0,0);
  return date;
}

function shiftData(state, person, now) {
  // Yesterday covers overnight shifts even when the week has changed.
  const today = new Date(now);
  let best;
  for (let offset = -1; offset < 14; offset++) {
    const day = addDays(today,offset);
    const weekKey = iso(monday(day));
    const week = state.weeks?.[weekKey];
    if (!Array.isArray(week)) continue;
    const row = week[(day.getDay()+6)%7];
    if (!Array.isArray(row?.shifts)) continue;
    const config = state.weekConfigs?.[weekKey];
    const times = config?.times || state.times?.[config?.hours || state.hours] || state.times;
    for (const [index,shift] of row.shifts.slice(0,2).entries()) {
      if (shift?.person !== person) continue;
      const start = atTime(day,shift.startTime || times?.['s'+(index+1)]);
      let end = atTime(day,shift.endTime || times?.['e'+(index+1)]);
      if (!start || !end) continue;
      if (end <= start) end = addDays(end,1);
      if (end <= now || (best && best.start <= start)) continue;
      best = {start,end,warehouse:text(shift.warehouse) || text(row.warehouse) || text(config?.warehouse) || text(state.warehouse)};
    }
  }
  if (!best) return {};
  const {start,end,warehouse} = best;
  const active = start <= now;
  const date = !active && iso(start) !== iso(today) ? shortDate(start)+' ' : '';
  return {
    person:active ? 'Moja zmiana' : 'Następna zmiana',
    warehouse,
    time:date+clock(start)+'–'+clock(end),
    remaining:(active ? '' : 'za ')+formatReportDuration(Math.ceil(((active ? end : start)-now)/60000))
  };
}

function reportData(state, user, now) {
  if (state.reportsEnabled === false || !Array.isArray(state.reportHistory)) return {};
  let last, created = 0;
  for (const entry of state.reportHistory) {
    if (entry?.uid !== user.uid || entry.person !== user.personKey) continue;
    const time = timestampMillis(entry.createdAt);
    if (time > created && time <= now) {
      created = time;
      last = entry;
    }
  }
  if (!last) return {};
  const minutes = last.durationMinutes ?? parseReportDurationMinutes(last.duration);
  const base = Number.isFinite(minutes) && minutes >= 0 ? minutes : 0;
  return {
    status:text(last.status) || 'Raport',
    detail:[text(last.warehouse),text(last.ramp) && 'R'+text(last.ramp)].filter(Boolean).join(' · '),
    time:clock(new Date(created)),
    duration:formatReportDuration(base+(now-created)/60000)
  };
}

function validCoordinate(value, limit) {
  return (typeof value === 'number' || !!text(value)) && Math.abs(Number(value)) <= limit;
}

// /gps/mine is scoped to the logged-in driver. Local GPS keys belong to the transmitter.
function vehicleData(car, now) {
  if (!car?.id) return {status:'Brak przypisanego auta'};
  const vehicle = text(car.registration);
  const observed = timestampMillis(car.observed_at);
  if (!(observed > 0 && observed <= now) || !validCoordinate(car.latitude,90) || !validCoordinate(car.longitude,180)) {
    return {vehicle,status:'Brak pomiaru GPS'};
  }
  return {
    vehicle,
    status:now-observed > GPS_STALE_MS ? 'Nieaktualna pozycja GPS' : 'Aktualna pozycja GPS',
    updated:'Pomiar '+shortDate(new Date(observed))+' '+clock(new Date(observed))
  };
}

export async function readWidget(name, source, at) {
  if (!names.includes(name)) return hidden();
  try {
    const token = await source.getToken();
    if (!text(token)) return hidden();
    const state = await source.getState();
    if (!state?.myPerson || state.pinEnabled !== false || state.customPeople?.[state.myPerson]?.archived) return hidden();
    const user = await source.getUser();
    if (user?.role !== 'employee' || user.disabled !== false || !text(user.uid) ||
        !text(user.personKey) || user.personKey !== state.myPerson) return hidden();

    const car = name === 'GrafikAuto' ? await source.getVehicle() : null;
    // A logout or account switch can race any of the async reads above.
    if ((await source.getToken()) !== token) return hidden();
    const now = at ?? Date.now();
    switch (name) {
      case 'GrafikAuto': return vehicleData(car,now);
      case 'GrafikTeraz': return shiftData(state,user.personKey,now);
      case 'GrafikRaport': return reportData(state,user,now);
    }
  } catch {
    return {message:'Brak danych. Otwórz aplikację'};
  }
}

export async function handleWidgetTask(props, load, render) {
  const name = props?.widgetInfo?.widgetName;
  if (!names.includes(name) || !actions.includes(props.widgetAction)) return;
  render(name,await load(name));
}
