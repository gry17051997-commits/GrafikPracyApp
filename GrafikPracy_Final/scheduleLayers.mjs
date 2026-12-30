import {localIso,plusDays,validateKamag,warsawFields} from './kamagViewModel.mjs';
import {validateAvailability} from './kamagCalendar.mjs';

export function windows(rows,owner){
  if(!Array.isArray(rows))throw new Error('INVALID_LAYER');
  return rows.filter(r=>r?.cancelledAt==null).map(r=>{
    const person=owner??r.personKey;
    const start=Date.parse(r.startsAt),end=Date.parse(r.endsAt);
    const zoned=value=>typeof value==='string'&&/T.*(Z|[+-]\d\d:\d\d)$/.test(value);
    if(typeof person!=='string'||!person.trim()||!zoned(r.startsAt)||!zoned(r.endsAt)||!(start<end))throw new Error('INVALID_LAYER');
    return {start,end,person};
  }).sort((a,b)=>a.start-b.start);
}

export async function readLayer(kind,{uid,admin,personKey,week},openAdmin,openEmployee){
  if(!uid)throw new Error('NO_PROFILE');
  if(!admin){
    if(kind!=='availability'||!personKey)throw new Error('NO_ACCESS');
    const session=await openEmployee(uid,personKey);
    const range={from:week,to:plusDays(week,7)};
    return windows(validateAvailability(await session.read(range),personKey,range),personKey);
  }
  const session=await openAdmin(uid);
  if(kind==='kamag'){
    const {shifts}=validateKamag(await session.read());
    const actual=shifts.filter(r=>r.actualStartsAt).map(r=>({
      startsAt:r.actualStartsAt,endsAt:r.actualEndsAt,cancelledAt:r.cancelledAt
    }));
    return [...windows(shifts,'KAMAG'),...windows(actual,'KAMAG · fakt')];
  }
  // Admin windows are clipped by the API at Monday midnight.
  const [current,next]=await Promise.all([week,plusDays(week,7)].map(async key=>{
    const rows=windows((await session.unavailability(key)).unavailable);
    const start=Date.parse(localIso(key,'00:00')),end=Date.parse(localIso(plusDays(key,7),'00:00'));
    if(rows.some(r=>r.start<start||r.end>end))throw new Error('WRONG_WEEK');
    return rows;
  }));
  for(const row of next){
    const prior=current.find(r=>r.person===row.person&&r.end===row.start);
    if(prior)prior.end=row.end;
    else current.push(row);
  }
  return current;
}

// Half-open intersections. Keep time outside both shifts on its calendar day.
export function project(week,days,times,rows){
  const marks={};
  if(!rows.length)return marks;
  const slots=[];
  const midnight=date=>Date.parse(localIso(date,'00:00'));
  function mark(key,date,start,end){
    for(const row of rows){
      const a=Math.max(start,row.start),b=Math.min(end,row.end);
      if(a>=b)continue;
      const from=warsawFields(a),to=warsawFields(b);
      const time=from.time+'–'+to.time+(to.date!==date?' +1':'');
      (marks[key]??=[]).push({person:row.person,time});
    }
  }
  days.forEach((day,i)=>{
    const date=plusDays(week,i);
    day.shifts.forEach((shift,j)=>{
      const a=shift.startTime||times['s'+(j+1)],b=shift.endTime||times['e'+(j+1)];
      if(!a||!b||a===b)throw new Error('INVALID_SLOT');
      const start=Date.parse(localIso(date,a)),end=Date.parse(localIso(b<a?plusDays(date,1):date,b));
      slots.push({start,end});
      mark(i+':'+j,date,start,end);
    });
  });
  slots.sort((a,b)=>a.start-b.start);
  days.forEach((_,i)=>{
    const date=plusDays(week,i),end=midnight(plusDays(date,1));
    let cursor=midnight(date);
    for(const slot of slots){
      if(slot.start>=end)break;
      if(slot.start>cursor)mark(i+':gap',date,cursor,slot.start);
      cursor=Math.max(cursor,slot.end);
    }
    if(cursor<end)mark(i+':gap',date,cursor,end);
  });
  return marks;
}
