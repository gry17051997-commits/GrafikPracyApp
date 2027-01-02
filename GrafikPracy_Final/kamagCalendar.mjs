import {periodBounds,plusDays,localIso,warsawFields} from './kamagViewModel.mjs';
export function monthDays(date){
 const {start,end}=periodBounds(date,'month');
 const offset=(new Date(start+'T12:00:00Z').getUTCDay()+6)%7;
 const days=Array(offset).fill(null);
 for(let d=start;d<end;d=plusDays(d,1))days.push(d);
 while(days.length%7)days.push(null);
 return days;
}
export function markDays(rows){
 const marks={};
 for(const row of rows||[]){
  const a=Date.parse(row.startsAt),b=Date.parse(row.endsAt);
  if(!Number.isFinite(a)||!Number.isFinite(b)||b<=a||b-a>86400000)continue;
  const start=warsawFields(a).date;
  // KAMAG is a shift assigned to its planned Warsaw start day, not
  // an availability interval. Keep the full row (and end time) unchanged.
  const end=row.source==='kamag'?start:warsawFields(b-1).date;
  for(let d=start;d<=end;d=plusDays(d,1))(marks[d]??=[]).push(row);
 }
 return marks;
}
export function availabilityPayload(draft){
 const startsAt=localIso(draft.date,draft.start),endsAt=localIso(draft.overnight?plusDays(draft.date,1):draft.date,draft.end);
 const duration=(Date.parse(endsAt)-Date.parse(startsAt))/60000;
 if(!Number.isInteger(duration)||duration<=0||duration>1440||!Number.isSafeInteger(draft.revision)||draft.revision<0)throw new Error('INVALID_INTERVAL');
 return {startsAt,endsAt,expectedRevision:draft.revision};
}
export function validateAvailability(data,personKey,range){
 if(data?.personKey!==personKey||!Array.isArray(data.intervals))throw new Error('INVALID_RESPONSE');
 const ids=new Set();
 const iso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)&&Number.isFinite(Date.parse(v));
 for(const row of data.intervals){
  if(!row||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id)||ids.has(row.id.toLowerCase())||!iso(row.startsAt)||!iso(row.endsAt)||!Number.isSafeInteger(row.revision)||row.revision<1||(row.cancelledAt!=null&&!iso(row.cancelledAt)))throw new Error('INVALID_RESPONSE');
  const duration=(Date.parse(row.endsAt)-Date.parse(row.startsAt))/60000;
  if(!Number.isInteger(duration)||duration<=0||duration>1440)throw new Error('INVALID_RESPONSE');
  if(range&&(warsawFields(row.startsAt).date>range.to||warsawFields(Date.parse(row.endsAt)-1).date<range.from))throw new Error('INVALID_RESPONSE');
  ids.add(row.id.toLowerCase());
 }
 return data.intervals.map(({id,startsAt,endsAt,revision,cancelledAt})=>({id,startsAt,endsAt,revision,cancelledAt:cancelledAt??null}));
}
