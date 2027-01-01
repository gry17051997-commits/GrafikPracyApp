// KAMAG is private and is never read from or written to local schedule storage.
// Timezone is a business rule independent from device settings.
const TZ = 'Europe/Warsaw';
const formatter = new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const MIN = 60000;
const DAY = 86400000;
const validRate = n => Number.isSafeInteger(n) && n >= 0 && n <= 10000000;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const serialDate = value => {
  const match=String(value||'').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if(!match) throw new Error('INVALID_DATE');
  const [y,m,d]=match.slice(1).map(Number);
  const date=new Date(Date.UTC(y,m-1,d));
  if(y<1900||y>2100||date.getUTCFullYear()!==y||date.getUTCMonth()!==m-1||date.getUTCDate()!==d) throw new Error('INVALID_DATE');
  return date.getTime();
};
const dateString = ms => new Date(ms).toISOString().slice(0,10);
export const plusDays = (date,days) => dateString(serialDate(date)+days*DAY);
export function warsawFields(instant) {
  const d=new Date(instant);
  if(!Number.isFinite(d.getTime())) throw new Error('INVALID_DATE');
  const p=Object.fromEntries(formatter.formatToParts(d).map(({type,value})=>[type,value]));
  return {date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`};
}
export function localIso(date,time) {
  const day=serialDate(date), match=String(time||'').match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if(!match) throw new Error('INVALID_TIME');
  const wall=day+(Number(match[1])*60+Number(match[2]))*MIN;
  // The actual Warsaw offset in the supported modern schedule years is derived
  // from Intl. Include all plausible quarter-hour UTC offsets rather than using
  // the device timezone or assuming summer/winter rules.
  const candidates=[];
  for(let offset=0;offset<=180;offset+=15){
    const instant=wall-offset*MIN;
    const p=warsawFields(instant);
    if(p.date===date&&p.time===time)candidates.push(instant);
  }
  if(candidates.length!==1)throw new Error(candidates.length?'AMBIGUOUS_LOCAL_TIME':'NONEXISTENT_LOCAL_TIME');
  return new Date(candidates[0]).toISOString();
}
export function parseMoney(value,{signed=false}={}){
  const cleaned=String(value??'').trim().replace(',','.');
  if(!new RegExp((signed?'^-?':'^')+'\\d{1,6}(?:\\.\\d{1,2})?$').test(cleaned)) throw new Error('INVALID_RATE');
  const [a,b='']=cleaned.replace(/^-/,'').split('.');
  const n=(Number(a)*100+Number(b.padEnd(2,'0')))*(cleaned.startsWith('-')?-1:1);
  if(!validRate(Math.abs(n)))throw new Error('INVALID_RATE');return n;
}
export const moneyText = n => `${(n/100).toFixed(2).replace('.',',')} zł`;
export const timeText = n => `${Math.floor(n/60)} h ${n%60} min`;
export function createId(){
  if(typeof globalThis.crypto?.randomUUID==='function')return globalThis.crypto.randomUUID();
  // Identifier for idempotent writes, never a secret or access credential.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g,c=>{
    const n=Math.floor(Math.random()*16);return (c==='x'?n:(n&3)|8).toString(16);
  });
}
export function kamagPlanKind(startsAt,endsAt){
  const a=Date.parse(startsAt),b=Date.parse(endsAt);
  if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a%MIN!==0||b%MIN!==0||b<=a)return null;
  const start=warsawFields(startsAt),end=warsawFields(endsAt);
  if(start.time==='06:00'&&end.time==='18:00'&&end.date===start.date)return 'day';
  if(start.time==='18:00'&&end.time==='06:00'&&end.date===plusDays(start.date,1))return 'night';
  return null;
}
export function selectKamagPlan(draft,kind,date=draft.startDate){
  if(draft.planKind==='legacy'||!['day','night'].includes(kind))throw new Error('INVALID_KAMAG_PLAN');
  return {...draft,planKind:kind,startDate:date,startTime:kind==='day'?'06:00':'18:00',
    endDate:kind==='day'?date:plusDays(date,1),endTime:kind==='day'?'18:00':'06:00'};
}
export function moveKamagDraftDate(draft,date){
  if(draft.planKind==='legacy')return draft;
  return draft.planKind?selectKamagPlan(draft,draft.planKind,date):{...draft,startDate:date,endDate:date};
}
export function buildShiftPayload(draft){
  let startsAt,endsAt;
  if(draft.planKind==='legacy'&&draft.revision>0&&draft.legacyPlan){
    ({startsAt,endsAt}=draft.legacyPlan);
    const start=warsawFields(startsAt),end=warsawFields(endsAt);
    if(start.date!==draft.startDate||start.time!==draft.startTime||end.date!==draft.endDate||end.time!==draft.endTime)throw new Error('KAMAG_LEGACY_PLAN_LOCKED');
  }else{
    const fixed=selectKamagPlan(draft,draft.planKind);
    if(fixed.startTime!==draft.startTime||fixed.endTime!==draft.endTime||fixed.endDate!==draft.endDate)throw new Error('INVALID_KAMAG_PLAN');
    startsAt=localIso(fixed.startDate,fixed.startTime);endsAt=localIso(fixed.endDate,fixed.endTime);
  }
  const actualValues=['actualStartDate','actualStartTime','actualEndDate','actualEndTime'].map(k=>String(draft[k]||'').trim());
  let actualStartsAt=null,actualEndsAt=null;
  if(actualValues.some(Boolean)){
    if(!actualValues.every(Boolean))throw new Error('INCOMPLETE_ACTUAL');
    actualStartsAt=localIso(actualValues[0],actualValues[1]);actualEndsAt=localIso(actualValues[2],actualValues[3]);
  }
  function duration(a,b){const n=(Date.parse(b)-Date.parse(a))/MIN;if(!Number.isInteger(n)||n<=0||n>1440)throw new Error('INVALID_INTERVAL');return n;}
  duration(startsAt,endsAt);const actualMins=actualStartsAt?duration(actualStartsAt,actualEndsAt):0;
  const overtimeText=String(draft.overtimeMinutes??'0').trim();
  if(!/^\d{1,4}$/.test(overtimeText))throw new Error('INVALID_OVERTIME');
  const overtimeMinutes=Number(overtimeText);
  if(overtimeMinutes>actualMins)throw new Error('INVALID_OVERTIME');
  return {startsAt,endsAt,actualStartsAt,actualEndsAt,overtimeMinutes,expectedRevision:draft.revision};
}
export function draftShift(shift,date=warsawFields(new Date()).date,{copy=false}={}){
  const start=shift?warsawFields(shift.startsAt):{date,time:''};
  const end=shift?warsawFields(shift.endsAt):{date,time:''};
  const kind=shift?kamagPlanKind(shift.startsAt,shift.endsAt):null;
  const actualStart=!copy&&shift?.actualStartsAt?warsawFields(shift.actualStartsAt):{};
  const actualEnd=!copy&&shift?.actualEndsAt?warsawFields(shift.actualEndsAt):{};
  const draft={id:shift&&!copy?shift.id:createId(),revision:shift&&!copy?shift.revision:0,planKind:null,
    startDate:copy?date:start.date,startTime:'',endDate:copy?date:start.date,endTime:'',
    actualStartDate:actualStart.date||'',actualStartTime:actualStart.time||'',actualEndDate:actualEnd.date||'',actualEndTime:actualEnd.time||'',
    overtimeMinutes:String(!copy&&shift?shift.overtimeMinutes:0)};
  if(kind)return selectKamagPlan(draft,kind,draft.startDate);
  if(shift&&!copy)return {...draft,planKind:'legacy',legacyPlan:{startsAt:shift.startsAt,endsAt:shift.endsAt},
    startDate:start.date,startTime:start.time,endDate:end.date,endTime:end.time};
  return draft;
}
export function periodBounds(date,period){
  const d=new Date(serialDate(date));let start,stop;
  if(period==='week'){start=serialDate(date)-((d.getUTCDay()+6)%7)*DAY;stop=start+7*DAY;}
  else if(period==='month'){start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1);stop=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);}
  else if(period==='year'){start=Date.UTC(d.getUTCFullYear(),0,1);stop=Date.UTC(d.getUTCFullYear()+1,0,1);}
  else throw new Error('INVALID_PERIOD');
  return {start:dateString(start),end:dateString(stop),last:dateString(stop-DAY)};
}
export const movePeriod = (date,period,direction) => {
  const {start,end}=periodBounds(date,period);
  const next=direction>0?end:plusDays(start,-1);
  try{serialDate(next);return next;}catch{return date;}
};
const verifiedIso = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
const duration = (a,b) => (Date.parse(b)-Date.parse(a))/MIN;
const validInterval = (a,b) => verifiedIso(a)&&verifiedIso(b)&&Number.isSafeInteger(duration(a,b))&&duration(a,b)>0&&duration(a,b)<=1440;
const validShift = s => s&&uuidPattern.test(s.id)&&validInterval(s.startsAt,s.endsAt)&&Number.isSafeInteger(s.revision)&&s.revision>=1&&validRate(s.shiftGrosz)&&validRate(s.overtimeHourGrosz)
  && ((s.actualStartsAt==null&&s.actualEndsAt==null)||(validInterval(s.actualStartsAt,s.actualEndsAt)))
  && Number.isSafeInteger(s.overtimeMinutes)&&s.overtimeMinutes>=0&&s.overtimeMinutes<=(s.actualStartsAt?duration(s.actualStartsAt,s.actualEndsAt):0)
  && (s.cancelledAt==null||verifiedIso(s.cancelledAt))&&Array.isArray(s.corrections)&&s.corrections.every(c=>c&&typeof c.id==='string'&&uuidPattern.test(c.id)&&Number.isSafeInteger(c.deltaGrosz)&&validRate(Math.abs(c.deltaGrosz))&&typeof c.reason==='string'&&c.reason.trim().length>0&&verifiedIso(c.createdAt))
  && new Set(s.corrections.map(c=>c.id.toLowerCase())).size===s.corrections.length;
export function validateKamag(data){
  if(!data||typeof data!=='object'||!Object.prototype.hasOwnProperty.call(data,'personKey')||(data.personKey!==null&&typeof data.personKey!=='string')||
    (data.rates!==null&&(!validRate(data.rates?.shiftGrosz)||!validRate(data.rates?.overtimeHourGrosz)))||!Array.isArray(data.shifts)||!data.shifts.every(validShift)||new Set(data.shifts.map(s=>s.id)).size!==data.shifts.length)throw new Error('KAMAG_INVALID_RESPONSE');
  // Do not guess missing or unreadable main schedule information, especially on
  // an admin session whose own employee identity must be explicitly linked.
  const main=data.mainShifts;
  const mainShifts=data.personKey&&!data.mainUnavailable&&Array.isArray(main)&&main.every(s=>s&&validInterval(s.startsAt,s.endsAt)&&validRate(s.shiftGrosz)&&Number.isSafeInteger(s.hours)&&s.hours>0&&s.hours<=24)?main:null;
  // A complete authenticated snapshot can request adjudication of a concrete
  // interval even when the server explicitly cannot summarize the full plan.
  // Malformed or contradictory DTOs remain fail-closed. This is permission to
  // request a server check, NOT evidence that a selected interval is free.
  const planRequestAllowed=!!data.personKey&&!!data.rates&&(mainShifts!==null||(data.mainUnavailable===true&&main===null));
  return {...data,mainShifts,planRequestAllowed};
}
export function summarizeKamag(data,date,period){
  const bounds=periodBounds(date,period);
  const belongs=s=>{const d=warsawFields(s.startsAt).date;return d>=bounds.start&&d<bounds.end;};
  const visible=data.shifts.filter(s=>belongs(s));
  const planned=visible.filter(s=>!s.cancelledAt);
  const actual=planned.filter(s=>s.actualStartsAt&&s.actualEndsAt);
  const sum=(arr,fn)=>arr.reduce((a,b)=>a+fn(b),0);
  const amounts=s=>s.shiftGrosz+Math.round(s.overtimeHourGrosz*s.overtimeMinutes/60)+sum(s.corrections,c=>c.deltaGrosz);
  const kamag={shifts:planned.length,minutes:sum(planned,s=>duration(s.startsAt,s.endsAt)),grosz:sum(planned,s=>s.shiftGrosz),actualShifts:actual.length,actualMinutes:sum(actual,s=>duration(s.actualStartsAt,s.actualEndsAt)),overtimeMinutes:sum(actual,s=>s.overtimeMinutes),settledGrosz:sum(actual,amounts)};
  const mainRows=data.mainShifts===null?null:data.mainShifts.filter(belongs);
  const main=mainRows===null?null:{shifts:mainRows.length,minutes:sum(mainRows,s=>s.hours*60),grosz:sum(mainRows,s=>s.shiftGrosz)};
  const total=main===null?null:{shifts:main.shifts+kamag.shifts,minutes:main.minutes+kamag.minutes,grosz:main.grosz+kamag.grosz};
  return {bounds,main,kamag,total,rows:[...(mainRows||[]).map(s=>({...s,source:'main'})),...visible.map(s=>({...s,source:'kamag'}))].sort((a,b)=>Date.parse(a.startsAt)-Date.parse(b.startsAt))};
}
