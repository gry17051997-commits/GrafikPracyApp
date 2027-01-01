import {isStaffProfile} from './accountAccess.js';

const MINUTE=60000, DAY=86400000;
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export class KamagError extends Error {
  constructor(code,status=400){super(code);this.code=code;this.status=status;}
}
const invalid=()=>new KamagError('INVALID_KAMAG_INPUT');
const uncertain=()=>new KamagError('KAMAG_MAIN_UNAVAILABLE',409);
export function kamagOwner(user) {
  if (!user || user.disabled !== false || user.role!=='admin' ||
      typeof user.id !== 'string' || !UUID.test(user.id)) return null;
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
export function validRate(value){return Number.isSafeInteger(value)&&value>=0&&value<=10000000;}
export function validDay(key){
  if(typeof key!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(key)||key<'1900-01-01'||key>'9998-12-31')return false;
  const n=Date.parse(key+'T00:00:00Z');
  return Number.isFinite(n)&&new Date(n).toISOString().slice(0,10)===key;
}
export function addDay(key,n){return new Date(Date.parse(key+'T00:00:00Z')+n*DAY).toISOString().slice(0,10);}
export function validWeek(key){return validDay(key)&&new Date(key+'T00:00:00Z').getUTCDay()===1;}
// Strict absolute timestamp. A local wall clock without explicit offset is not accepted.
export function parseInstant(s){
  if(typeof s!=='string')throw invalid();
  const m=s.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/);
  if(!m||!validDay(m[1])||Number(m[2])>23||Number(m[3])>59||Number(m[4]||0)!==0||Number(m[5]||0)!==0)throw invalid();
  if(m[6]!=='Z'){
    const [h,min]=m[6].slice(1).split(':').map(Number);
    if(h>14||min>59||(h===14&&min!==0))throw invalid();
  }
  const value=Date.parse(s);
  if(!Number.isSafeInteger(value)||value%MINUTE!==0)throw invalid();
  return value;
}
export function parseShift(body){
  if(!body||typeof body!=='object'||Array.isArray(body))throw invalid();
  const start=parseInstant(body.startsAt),end=parseInstant(body.endsAt);
  const a=body.actualStartsAt??null,b=body.actualEndsAt??null;
  if((a===null)!==(b===null)||end<=start||end-start>DAY)throw invalid();
  const actualStart=a===null?null:parseInstant(a),actualEnd=b===null?null:parseInstant(b);
  if(actualStart!==null&&(actualEnd<=actualStart||actualEnd-actualStart>DAY))throw invalid();
  const overtimeMinutes=body.overtimeMinutes;
  if(!Number.isSafeInteger(overtimeMinutes)||overtimeMinutes<0||overtimeMinutes>1440||
     (actualStart===null&&overtimeMinutes!==0)||(actualStart!==null&&overtimeMinutes*MINUTE>actualEnd-actualStart))throw invalid();
  if(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0)throw invalid();
  return {start,end,actualStart,actualEnd,overtimeMinutes,expectedRevision:body.expectedRevision};
}
export function rowIntervals(row){
  const ms=v=>v==null?null:new Date(v).getTime();
  const intervals=[{start:ms(row.starts_at),end:ms(row.ends_at)}];
  if(row.actual_starts_at!=null||row.actual_ends_at!=null)intervals.push({start:ms(row.actual_starts_at),end:ms(row.actual_ends_at)});
  return intervals;
}
export function isRosterPerson(person,settings={}){
  return typeof person==='string'&&(isStaffProfile(person)||(/^E_[a-z0-9]+$/.test(person)&&
    Object.prototype.hasOwnProperty.call(settings.customPeople??{},person)&&!!settings.customPeople[person]&&typeof settings.customPeople[person]==='object'))&&!settings.customPeople?.[person]?.archived;
}
const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const localWall=epoch=>{
  const parts=Object.fromEntries(fmt.formatToParts(new Date(epoch)).map(p=>[p.type,p.value]));
  return Date.UTC(+parts.year,+parts.month-1,+parts.day,+parts.hour,+parts.minute,+parts.second);
};
// KAMAG's planned systems are fixed by Warsaw wall time, not UTC duration.
// A night across a DST transition is still 18:00–06:00 (11 or 13 elapsed h).
export function kamagPlanKind(start,end){
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start%MINUTE!==0||end%MINUTE!==0||end<=start)return null;
  const a=localWall(start),b=localWall(end);
  if(b-a!==12*60*MINUTE)return null;
  const wall=new Date(a);
  if(wall.getUTCMinutes()!==0)return null;
  return wall.getUTCHours()===6?'day':wall.getUTCHours()===18?'night':null;
}
export function validateKamagPlan(parsed,current=null){
  const oldStart=current?new Date(current.starts_at).getTime():null,oldEnd=current?new Date(current.ends_at).getTime():null;
  // Preserve exact historical intervals and allow explicit actual-only settlement.
  if(current&&parsed.start===oldStart&&parsed.end===oldEnd)return;
  if(current&&!kamagPlanKind(oldStart,oldEnd))throw new KamagError('KAMAG_LEGACY_PLAN_LOCKED',409);
  if(!kamagPlanKind(parsed.start,parsed.end))throw new KamagError('INVALID_KAMAG_PLAN',400);
}
function wallEpoch(day,minute,end=false){
  const target=Date.parse(day+'T00:00:00Z')+minute*MINUTE;
  const offsets=[-36,-12,0,12,36].map(h=>{const sample=target+h*3600000;return localWall(sample)-sample;});
  const candidates=[...new Set(offsets)].map(offset=>target-offset).filter(epoch=>localWall(epoch)===target).sort((a,b)=>a-b);
  if(!candidates.length)throw uncertain(); // nonexistent spring-forward wall time
  // Repeated main shift times are conservatively protected across both possible instants.
  return end?candidates.at(-1):candidates[0];
}
function hm(value){
  const m=typeof value==='string'&&value.match(/^(\d{1,2}):(\d{2})$/);
  if(!m||+m[1]>23||+m[2]>59)throw uncertain();
  return +m[1]*60 + +m[2];
}
// Official Grafik Pracy 8h main schedule defaults; KAMAG itself remains 12h D/N.
const DEFAULT_TIMES={8:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
function main8Clock(value){
  if(typeof value!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))throw uncertain();
  return hm(value);
}
function main8Pair(start,end){
  const a=main8Clock(start),b=main8Clock(end);
  if((b-a+1440)%1440!==480)throw uncertain();
  return [a,b];
}
function explicitMain8(config,shift,number,times){
  // Do not convert an unresolved historical global 8h fallback into an
  // authoritative plan. The week itself must name the explicit system.
  if(![8,'8'].includes(config.hours))throw uncertain();
  if(config.times!=null&&(!config.times||typeof config.times!=='object'||Array.isArray(config.times)))throw uncertain();
  for(const n of [1,2])main8Pair(times['s'+n],times['e'+n]);
  const effective=(value,fallback)=>value!==null&&value!==undefined&&value!==''?value:fallback;
  // Validate nominal civil minutes before the existing Warsaw conversion:
  // a legal 8h wall-clock night may elapse 7h/9h across DST.
  return main8Pair(effective(shift.startTime,times['s'+number]),effective(shift.endTime,times['e'+number]));
}
const assigned=(value,key)=>value&&typeof value==='object'&&value.person===key;
function legacySlots(week,weekId){
  if(!Array.isArray(week))return {};
  const out={};
  week.forEach((day,di)=>{
    if(!Array.isArray(day?.shifts))return;
    day.shifts.forEach((shift,si)=>{
      const date=validWeek(weekId)?addDay(weekId,di):weekId;
      out['shift_'+date+'_'+(si+1)]={...shift,warehouse:shift?.warehouse??day?.warehouse};
    });
  });
  return out;
}
/**
 * Canonical server assignments. Present shifts map beats stale legacy week
 * (same precedence as AppRuntime). No local generator or optimistic cache.
 * Missing canonical SQL rows remain protected by legacy fallback until tombstoned.
 */
export function mainPlan({documents=[],legacySchedules=[],tombstones=[],settings={}},person,intervals=null){
  if(!person)throw uncertain();
  const docs=new Map(documents.map(row=>[row.doc_id,row.payload]));
  const deleted=new Set(tombstones.map(row=>row.week_id));
  for(const row of legacySchedules){
    if(!docs.has(row.week_id)&&!deleted.has(row.week_id))docs.set(row.week_id,row.payload);
  }
  const legacy=docs.get('main');
  docs.delete('main');
  if(!docs.size&&legacy?.weeks&&typeof legacy.weeks==='object'){
    for(const [key,week] of Object.entries(legacy.weeks)){
      if(!deleted.has(key))docs.set(key,{week,config:legacy.weekConfigs?.[key]??null});
    }
    settings={...legacy,...settings};
  }
  const out=[];
  for(const [weekId,doc] of docs){
    if(!doc||typeof doc!=='object')continue;
    const slots=doc.shifts&&typeof doc.shifts==='object'?doc.shifts:legacySlots(doc.week,weekId);
    for(const [slot,shift] of Object.entries(slots)){
      if(!assigned(shift,person))continue;
      const m=slot.match(/^shift_(\d{4}-\d{2}-\d{2})_([12])$/);
      if(!validWeek(weekId)||!m||!validDay(m[1])||m[1]<weekId||m[1]>addDay(weekId,6))throw uncertain();
      const date=m[1],number=+m[2],config=doc.config??{};
      const dayUtc=Date.parse(date+'T00:00:00Z');
      if(intervals&&!intervals.some(x=>x.start<dayUtc+2*DAY&&x.end>dayUtc-DAY))continue;
      if(typeof config!=='object'||Array.isArray(config))throw uncertain();
      // CurrentWeekTimes in AppRuntime: config.times || DEFAULT_TIMES[config.hours || settings.hours] || settings times.
      // Live/dashboard variants: explicit persisted settings times if no week config.
      // Mark genuinely ambiguous legacy displays unavailable.
      const hrs=Number(config.hours||settings.hours||10);
      if(!DEFAULT_TIMES[hrs])throw uncertain();
      const times=config.times||DEFAULT_TIMES[hrs];
      // The legacy views can disagree when BOTH week config fields are absent
      // and the persisted settings have non-default times. Do not invent a
      // collision; mark the relevant source unavailable unless both agree.
      if(!config.times&&!config.hours&&settings.times?.[hrs]){
        const fallback=settings.times[hrs];
        if((!shift.startTime&&hm(fallback['s'+number])!==hm(times['s'+number]))||
           (!shift.endTime&&hm(fallback['e'+number])!==hm(times['e'+number])))throw uncertain();
      }
      const [startMin,endMin]=hrs===8?explicitMain8(config,shift,number,times)
        :[hm(shift.startTime||times?.['s'+number]),hm(shift.endTime||times?.['e'+number])];
      const start=wallEpoch(date,startMin),end=wallEpoch(endMin<=startMin?addDay(date,1):date,endMin,true);
      if(end<=start)throw uncertain();
      out.push({start,end,protection:[{start,end}],startsAt:new Date(start).toISOString(),endsAt:new Date(end).toISOString(),
        date,warehouse:String(shift.warehouse||config.warehouse||settings.warehouse||''),shift:number,hours:hrs,shiftGrosz:hrs===12?36000:30000});
    }
  }
  return out.sort((a,b)=>a.start-b.start);
}
export function localWeekBounds(week){if(!validWeek(week))throw invalid();return {start:wallEpoch(week,0),end:wallEpoch(addDay(week,7),0,true)};}
export function publicMainPlan(plan){return plan.map(({start,end,protection,...rest})=>rest);}

export function availabilityBounds(from,to){if(!validDay(from)||!validDay(to)||to<from)throw new KamagError('INVALID_AVAILABILITY_INPUT',400);return {start:wallEpoch(from,0),end:wallEpoch(addDay(to,1),0,true)};}
