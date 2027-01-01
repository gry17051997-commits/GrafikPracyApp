import {localIso,plusDays} from './kamagViewModel.mjs';
// Czyste helpery grafiku. Zachowują dotychczasowe zachowanie AppRuntime.js.
export function emptyWeek(warehouse='PNT B') {
  return Array.from({length:7},(_,i)=>({dayIndex:i,warehouse,shifts:[
    {id:String(i)+'-1',shift:1,person:null,warehouse,locked:false,manual:false},
    {id:String(i)+'-2',shift:2,person:null,warehouse,locked:false,manual:false}
  ]}));
}

export function generateWeek(rotation='P', warehouse='PNT B') {
  const first=rotation==='P'?'P':'M';
  const second=first==='P'?'M':'P';
  const week=emptyWeek(warehouse);
  const pairs=[[0,first,second],[1,second,first],[2,first,second],[3,second,first],[4,first,second],[5,second,first]];
  pairs.forEach(([day,a,b])=>{week[day].shifts[0].person=a;week[day].shifts[1].person=b;});
  return week;
}

export function cloneWeek(week) {
  return (week||[]).map(day=>({...day,shifts:(day.shifts||[]).map(shift=>({...shift}))}));
}

export function shiftTime(times,slot,shift=null) {
  const start=shift?.startTime||(slot===1?times.s1:times.s2);
  const end=shift?.endTime||(slot===1?times.e1:times.e2);
  return start+'–'+end;
}

export function hexToRgb(hex) {
  const value=String(hex||'').replace('#','');
  const number=parseInt(value,16);
  return {r:(number>>16)&255,g:(number>>8)&255,b:number&255};
}

export function contrastText(hex) {
  const {r,g,b}=hexToRgb(hex);
  const luminance=(0.299*r+0.587*g+0.114*b)/255;
  return luminance>0.62?'#11151c':'#ffffff';
}

// A ready export must represent the committed central week, not a local draft.
// Sort JSON object keys since server JSONB does not preserve insertion order.
function canonicalScheduleJson(value) {
  return JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])) : item);
}
export function canExportConfirmedSchedule({centralAdmin,ownerUid,baselineOwnerUid,localSlots,remoteSlots,localConfig,remoteConfig,pending}) {
  if (!centralAdmin) return true;
  if (pending || !ownerUid || ownerUid!==baselineOwnerUid || !localSlots || !remoteSlots) return false;
  if (!Object.keys(localSlots).length) return false;
  return canonicalScheduleJson(localSlots)===canonicalScheduleJson(remoteSlots)
    && canonicalScheduleJson(localConfig??null)===canonicalScheduleJson(remoteConfig??null);
}

export function confirmedMainPatch(prior,next,priorConfig,nextConfig){
  const slots={},expectedSlots={};
  for(const key of new Set([...Object.keys(prior||{}),...Object.keys(next||{})])){
    if(canonicalScheduleJson(prior?.[key])===canonicalScheduleJson(next?.[key]))continue;
    slots[key]=next?.[key]??null;
    if(Object.hasOwn(prior||{},key))expectedSlots[key]=prior[key];
  }
  const patch={slots,expectedSlots,createIfMissing:true};
  if(canonicalScheduleJson(priorConfig??null)!==canonicalScheduleJson(nextConfig??null)){patch.config=nextConfig??null;patch.expectedConfig=priorConfig??null;}
  return patch;
}
export function checkMainAvailability(slots,config,windows){
  if(!Array.isArray(windows)||windows.some(w=>typeof w?.personKey!=='string'||!Number.isFinite(Date.parse(w.startsAt))||!Number.isFinite(Date.parse(w.endsAt))||Date.parse(w.endsAt)<=Date.parse(w.startsAt)))throw new Error('AVAILABILITY_UNAVAILABLE');
  const systemTimes={10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
  const times=config?.times||systemTimes[config?.hours];
  for(const [key,slot] of Object.entries(slots)){
    if(!slot?.person)continue;
    const m=/^shift_(\d{4}-\d{2}-\d{2})_([12])$/.exec(key);if(!m)throw new Error('AVAILABILITY_UNAVAILABLE');
    const start=slot.startTime||times?.['s'+m[2]],end=slot.endTime||times?.['e'+m[2]];
    if(!start||!end||start===end)throw new Error('AVAILABILITY_UNAVAILABLE');
    const a=Date.parse(localIso(m[1],start)),b=Date.parse(localIso(end<start?plusDays(m[1],1):m[1],end));
    if(windows.some(w=>w.personKey===slot.person&&a<Date.parse(w.endsAt)&&Date.parse(w.startsAt)<b))throw new Error('KAMAG_COLLISION');
  }
}
export const equalMainJson=(a,b)=>canonicalScheduleJson(a)===canonicalScheduleJson(b);
