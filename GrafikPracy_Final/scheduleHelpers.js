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

export const hasSupportedWeekSystem=hours=>[8,10,12,'8','10','12'].includes(hours);
const hasOverride=value=>value!==null&&value!==undefined&&value!=='';
export const hasPlannedShifts=week=>(week||[]).some(day=>(day?.shifts||[]).some(shift=>shift&&(shift.person||hasOverride(shift.startTime)||hasOverride(shift.endTime))));
// A weekly system determines the planned duration, not a particular start time.
export function validateShiftLength(start,end,hours) {
  const system=Number(hours);
  if(!hasSupportedWeekSystem(hours))return {ok:false,reason:'INVALID_SYSTEM'};
  const toMinutes=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? Number(value.slice(0,2))*60+Number(value.slice(3,5)) : null;
  const a=toMinutes(start),b=toMinutes(end);
  if(a===null||b===null)return {ok:false,reason:'INVALID_TIME'};
  const minutes=(b-a+1440)%1440;
  return minutes===system*60?{ok:true,minutes}:{ok:false,reason:'WRONG_LENGTH',minutes};
}

export function validateWeeklyTimes(times,hours,week=[]) {
  for(const slot of [1,2]){
    const result=validateShiftLength(times?.['s'+slot],times?.['e'+slot],hours);
    if(!result.ok)return {...result,slot};
  }
  // Retain existing explicit overrides; never silently normalize historical shifts.
  for(const [dayIndex,day] of (week||[]).entries()){
    for(const [shiftIndex,shift] of (day?.shifts||[]).entries()){
      if(!shift||(!hasOverride(shift.startTime)&&!hasOverride(shift.endTime)))continue;
      const slot=shiftIndex+1;
      const result=validateShiftLength(hasOverride(shift.startTime)?shift.startTime:times['s'+slot],hasOverride(shift.endTime)?shift.endTime:times['e'+slot],hours);
      if(!result.ok)return {...result,slot,dayIndex};
    }
  }
  return {ok:true};
}


export function validateWeekPlan({config,week,hours,times}) {
  if(hasPlannedShifts(week)&&!hasSupportedWeekSystem(config?.hours))return {ok:false,reason:'SYSTEM_REQUIRED'};
  return validateWeeklyTimes(times,hours,week);
}

const isFlatBackupTimes=value=>value&&typeof value==='object'&&['s1','e1','s2','e2'].some(field=>Object.prototype.hasOwnProperty.call(value,field));
export const backupDefaultTimes=(data,defaults)=>isFlatBackupTimes(data.times)?data.times:(data.times?.[data.hours]??defaults[data.hours]);
export function validateBackupWeekTimes(data,defaults) {
  const weeks=data.weeks||{},configs=data.weekConfigs||{};
  for(const key of new Set([...Object.keys(weeks),...Object.keys(configs)])){
    const week=weeks[key]||[],config=configs[key];
    if(!hasSupportedWeekSystem(config?.hours)){
      if(config?.hours!==undefined&&config.hours!==null)return {ok:false,reason:'INVALID_SYSTEM',weekId:key};
      if(hasPlannedShifts(week)||config?.times)return {ok:false,reason:'SYSTEM_REQUIRED',weekId:key};
      continue;
    }
    const result=validateWeeklyTimes(config.times??defaults[config.hours],config.hours,week);
    if(!result.ok)return {...result,weekId:key};
  }
  if(isFlatBackupTimes(data.times)){
    const result=validateWeeklyTimes(data.times,data.hours);
    if(!result.ok)return {...result,weekId:'ustawienia domyślne'};
  }
  for(const system of [8,10,12]){
    if(data.times?.[system]!==undefined){
      const result=validateWeeklyTimes(data.times[system],system);
      if(!result.ok)return {...result,weekId:'ustawienia domyślne'};
    }
  }
  return {ok:true};
}

// Plan every addition first; one invalid future configuration aborts the batch.
export function planAutomaticWeeks({keys,weeks,configs,baseKey,baseConfig,defaults}) {
  const pending=keys.filter(key=>!weeks[key]);
  if(!pending.length)return {ok:true,additions:{},nextConfigs:{}};
  const validation=validateWeekPlan({config:configs[baseKey],week:weeks[baseKey],hours:baseConfig.hours,times:baseConfig.times??defaults[baseConfig.hours]});
  if(!validation.ok)return {...validation,weekId:baseKey};
  const additions={},nextConfigs={};
  for(const key of pending){
    const existing=configs[key];
    const config=existing||{hours:baseConfig.hours,rotation:baseConfig.rotation,warehouse:baseConfig.warehouse,times:baseConfig.times??defaults[baseConfig.hours]};
    if(!hasSupportedWeekSystem(config.hours))return {ok:false,reason:'SYSTEM_REQUIRED',weekId:key};
    const week=generateWeek(config.rotation||baseConfig.rotation,config.warehouse||baseConfig.warehouse);
    const result=validateWeeklyTimes(config.times??defaults[config.hours],config.hours,week);
    if(!result.ok)return {...result,weekId:key};
    additions[key]=week;
    if(!existing)nextConfigs[key]=config;
  }
  return {ok:true,additions,nextConfigs};
}

// Build an explicit, non-mutating proposal. Never silently clear overrides or
// invent an invalid start. Existing non-time fields are carried through unchanged.
export function advanceDurationConfirmationContext(previous,next) {
  const {session,epoch:ignoredEpoch,fingerprint:ignoredFingerprint,...data}=next;
  const fingerprint=canonicalScheduleJson(data);
  const same=previous?.session===session&&previous?.fingerprint===fingerprint;
  return {...data,session,fingerprint,epoch:same?previous.epoch:{}};
}

export function planWeeklyDurationRepair({week,oldTimes,newTimes,hours}) {
  const valid=validateWeeklyTimes(newTimes,hours);
  if(!valid.ok)return valid;
  if(!Array.isArray(week))return {ok:false,reason:'INVALID_TIME'};
  const next=cloneWeek(week),repairs=[],changes=[];
  const minutes=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)?Number(value.slice(0,2))*60+Number(value.slice(3,5)):null;
  const text=value=>String(value??'?');
  const endAfter=start=>{const m=(minutes(start)+Number(hours)*60)%1440;return String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0');};
  for(const [di,day] of next.entries())for(const [si,shift] of (day.shifts||[]).entries()){
    const slot=si+1,source=week[di].shifts[si],override=hasOverride(source.startTime)||hasOverride(source.endTime);
    const oldStart=hasOverride(source.startTime)?source.startTime:oldTimes?.['s'+slot],oldEnd=hasOverride(source.endTime)?source.endTime:oldTimes?.['e'+slot];
    let start=hasOverride(source.startTime)?source.startTime:newTimes['s'+slot],end=hasOverride(source.endTime)?source.endTime:newTimes['e'+slot];
    if(override&&!validateShiftLength(start,end,hours).ok){
      if(minutes(start)===null)return {ok:false,reason:'INVALID_TIME',dayIndex:di,slot};
      end=endAfter(start);shift.startTime=start;shift.endTime=end;
      repairs.push({dayIndex:di,slot});
    }
    if(oldStart!==start||oldEnd!==end)changes.push({dayIndex:di,slot,oldStart:text(oldStart),oldEnd:text(oldEnd),start,end,locked:source.locked===true});
  }
  const validation=validateWeeklyTimes(newTimes,hours,next);
  return validation.ok?{ok:true,week:next,repairs,changes}:validation;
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
  const systemTimes={8:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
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
