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
