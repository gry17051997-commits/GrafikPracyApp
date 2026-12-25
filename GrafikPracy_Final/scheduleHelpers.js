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


export const hasSupportedWeekSystem=hours=>[10,12,'10','12'].includes(hours);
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
  for(const system of [10,12]){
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
