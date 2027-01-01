// Stage A: pure complete-candidate validation only. API admission is a separate
// integration stage. Never infer a system from per-slot times or rewrite history.
const DEFAULT_TIMES={
  8:{s1:'06:00',e1:'14:00',s2:'14:00',e2:'22:00'},
  10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
  12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}
};
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const has=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
const override=value=>value!==null&&value!==undefined&&value!=='';
const minute=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
  ? Number(value.slice(0,2))*60+Number(value.slice(3,5)) : null;
const invalid=(reason,extra={})=>({ok:false,reason,...extra});
function validateRange(start,end,hours,slot){
  const a=minute(start),b=minute(end);
  if(a===null||b===null)return invalid('SCHEDULE_TIME_INVALID',{slot});
  const actualMinutes=(b-a+1440)%1440,expectedMinutes=hours*60;
  return actualMinutes===expectedMinutes?{ok:true}:invalid('SCHEDULE_SHIFT_DURATION_MISMATCH',{slot,expectedMinutes,actualMinutes});
}
function slotsFrom(payload){
  // The canonical map is authoritative when present; `week` is a read-only
  // legacy representation and may contain superseded values after a patch.
  if(has(payload,'shifts')){
    if(!object(payload.shifts))return null;
    const slots=[];
    for(const [key,shift] of Object.entries(payload.shifts)){
      const match=/^shift_\d{4}-\d{2}-\d{2}_([12])$/.exec(key);
      if(!match||!object(shift))return null;
      slots.push({slot:key,number:Number(match[1]),shift});
    }
    return slots;
  }
  if(has(payload,'week')){
    if(!Array.isArray(payload.week))return null;
    const slots=[];
    for(const [d,day] of payload.week.entries()){
      if(!object(day)||!Array.isArray(day.shifts)||day.shifts.length>2)return null;
      for(const [i,shift] of day.shifts.entries()){
        if(!object(shift))return null;
        slots.push({slot:`day_${d+1}_${i+1}`,number:i+1,shift});
      }
    }
    return slots;
  }
  return [];
}
export function validateScheduleDuration(payload){
  if(!object(payload))return invalid('SCHEDULE_PAYLOAD_INVALID');
  const slots=slotsFrom(payload);
  if(slots===null)return invalid('SCHEDULE_SLOT_INVALID');
  const planned=slots.some(({shift})=>Boolean(shift.person)||override(shift.startTime)||override(shift.endTime));
  // Vacant, genuinely empty schedules do not need a fictitious planned shift.
  if(payload.config==null){return planned?invalid('SCHEDULE_SYSTEM_REQUIRED'):{ok:true};}
  if(!object(payload.config))return invalid('SCHEDULE_SYSTEM_INVALID');
  const rawHours=payload.config.hours;
  if(rawHours===undefined||rawHours===null)return invalid('SCHEDULE_SYSTEM_REQUIRED');
  if(![8,10,12,'8','10','12'].includes(rawHours))return invalid('SCHEDULE_SYSTEM_INVALID');
  const hours=Number(rawHours);
  // Mirrors the released 8h/10h/12h defaults only when the explicit system is
  // known. Missing system is never silently replaced by the current global one.
  const times=payload.config.times??DEFAULT_TIMES[hours];
  if(!object(times))return invalid('SCHEDULE_TIME_INVALID');
  for(const slot of [1,2]){
    const result=validateRange(times['s'+slot],times['e'+slot],hours,'config_'+slot);
    if(!result.ok)return result;
  }
  for(const {slot,number,shift} of slots){
    if(!shift.person&&!override(shift.startTime)&&!override(shift.endTime))continue;
    const result=validateRange(override(shift.startTime)?shift.startTime:times['s'+number],override(shift.endTime)?shift.endTime:times['e'+number],hours,slot);
    if(!result.ok)return result;
  }
  return {ok:true};
}

export function validateScheduleStorePayload(docId,payload){
  if(!object(payload))return invalid('SCHEDULE_PAYLOAD_INVALID');
  const legacy=has(payload,'weeks')||has(payload,'weekConfigs');
  if(!legacy)return validateScheduleDuration(payload);
  if(docId!=='main')return invalid('SCHEDULE_LEGACY_DOCUMENT_INVALID');
  const weeks=payload.weeks??{},configs=payload.weekConfigs??{};
  if(!object(weeks)||!object(configs))return invalid('SCHEDULE_PAYLOAD_INVALID');
  // Legacy main may contain many weeks. Never substitute its global hours
  // for a missing historic week system; preserve existing bytes on rejection.
  for(const weekId of new Set([...Object.keys(weeks),...Object.keys(configs)])){
    const result=validateScheduleDuration({week:has(weeks,weekId)?weeks[weekId]:[],config:configs[weekId]??null});
    if(!result.ok)return {...result,weekId};
  }
  if(has(payload,'shifts')||has(payload,'week'))return validateScheduleDuration(payload);
  return {ok:true};
}

// Projection for a historical invalid candidate. Only planned-duration inputs
// are included; assignment/person identity, rates, actual time, OFF/recovery
// and other metadata are deliberately not duration changes. Explicit time
// changes anywhere in a still-invalid week require a complete atomic repair.
function durationProjection(payload,weekId){
  if(!object(payload))return null;
  const slots=slotsFrom(payload);
  if(slots===null||payload.config!=null&&!object(payload.config))return null;
  const config=payload.config??{},raw=config.hours??null;
  const known=[8,10,12,'8','10','12'].includes(raw),hours=known?Number(raw):raw;
  const times=config.times??(known?DEFAULT_TIMES[hours]:null);
  if(times!=null&&!object(times))return null;
  const fields=['s1','e1','s2','e2'];
  const defaults=fields.map(key=>times?.[key]??null);
  const explicit=[],incompatible=[];
  for(const item of slots){
    const {shift,number}=item;
    let slot=item.slot;
    // A legacy week may be normalized to canonical slots by PATCH. Compare
    // the same civil dates rather than treating representation as a repair.
    if(slot.startsWith('day_')){
      if(typeof weekId!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(weekId))return null;
      const date=new Date(weekId+'T00:00:00Z');
      if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==weekId)return null;
      date.setUTCDate(date.getUTCDate()+Number(slot.split('_')[1])-1);
      slot='shift_'+date.toISOString().slice(0,10)+'_'+number;
    }
    const a=override(shift.startTime)?shift.startTime:null,b=override(shift.endTime)?shift.endTime:null;
    if(a!==null||b!==null)explicit.push([slot,a,b]);
    if(!shift.person&&a===null&&b===null)continue;
    const start=a??times?.['s'+number]??null,end=b??times?.['e'+number]??null;
    if(!known||!validateRange(start,end,hours,slot).ok)incompatible.push([slot,start,end]);
  }
  const compare=(a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0;
  return {hours,defaults,explicit:explicit.sort(compare),incompatible:incompatible.sort(compare)};
}
function stable(value){
  return JSON.stringify(value,(_,item)=>object(item)?Object.fromEntries(Object.keys(item).sort().map(k=>[k,item[k]])):item);
}
export function validateScheduleDurationTransition(previous,next,weekId){
  const result=validateScheduleDuration(next);
  if(result.ok)return result;
  // A new document (including a transaction placeholder) cannot inherit any
  // historical incompatibility. Do not waive malformed/unknown projections.
  if(!object(previous)||validateScheduleDuration(previous).ok)return result;
  const before=durationProjection(previous,weekId),after=durationProjection(next,weekId);
  if(before&&after&&stable(before)===stable(after))return {ok:true,legacyUnchanged:true};
  return result;
}


// Generic schedule writes may address either canonical civil-week documents
// or UUID records produced by POST. Legacy multiweek main is validated per
// effective week; global settings never supply an implicit week system.
function civilWeek(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value&&d.getUTCDay()===1;
}
const isUuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const multiweek=value=>object(value)&&(has(value,'weeks')||has(value,'weekConfigs'));
function weekShape(payload,weekId){
  if(!object(payload))return invalid('SCHEDULE_PAYLOAD_INVALID');
  if(has(payload,'weekId')&&payload.weekId!==weekId)return invalid('SCHEDULE_WEEK_INVALID');
  if(has(payload,'shifts')){
    if(!object(payload.shifts))return invalid('SCHEDULE_SLOT_INVALID');
    const end=new Date(weekId+'T00:00:00Z');end.setUTCDate(end.getUTCDate()+6);
    const last=end.toISOString().slice(0,10);
    for(const key of Object.keys(payload.shifts)){
      const match=/^shift_(\d{4}-\d{2}-\d{2})_[12]$/.exec(key);
      if(!match||match[1]<weekId||match[1]>last)return invalid('SCHEDULE_SLOT_INVALID');
      const d=new Date(match[1]+'T00:00:00Z');
      if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==match[1])return invalid('SCHEDULE_SLOT_INVALID');
    }
  }else if(has(payload,'week')&&(!Array.isArray(payload.week)||payload.week.length>7)){
    return invalid('SCHEDULE_SLOT_INVALID');
  }
  return {ok:true};
}
function storeWeekTransition(previous,next,weekId){
  const shape=weekShape(next,weekId);
  if(!shape.ok)return shape;
  const before=weekShape(previous,weekId).ok?previous:null;
  return validateScheduleDurationTransition(before,next,weekId);
}
function legacyMaps(payload){
  if(!object(payload))return null;
  const weeks=has(payload,'weeks')?payload.weeks:{};
  const configs=has(payload,'weekConfigs')?payload.weekConfigs:{};
  if(!object(weeks)||!object(configs))return null;
  return {weeks,configs};
}
export function validateScheduleStoreTransition(docId,previous,next){
  if(!object(next))return invalid('SCHEDULE_PAYLOAD_INVALID');
  if(docId==='main'){
    if(has(next,'week')||has(next,'shifts')||has(next,'weekId'))return invalid('SCHEDULE_LEGACY_DOCUMENT_INVALID');
    const maps=legacyMaps(next);
    if(!maps)return invalid('SCHEDULE_PAYLOAD_INVALID');
    const before=object(previous)&&!has(previous,'week')&&!has(previous,'shifts')&&!has(previous,'weekId')?legacyMaps(previous):null;
    if(previous!=null&&!before&&!multiweek(next))return invalid('SCHEDULE_LEGACY_DOCUMENT_INVALID');
    for(const weekId of new Set([...Object.keys(maps.weeks),...Object.keys(maps.configs)])){
      if(!civilWeek(weekId))return invalid('SCHEDULE_WEEK_INVALID',{weekId});
      const prior=before&&(has(before.weeks,weekId)||has(before.configs,weekId))
        ? {week:has(before.weeks,weekId)?before.weeks[weekId]:[],config:before.configs[weekId]??null}:null;
      const candidate={week:has(maps.weeks,weekId)?maps.weeks[weekId]:[],config:maps.configs[weekId]??null};
      const result=storeWeekTransition(prior,candidate,weekId);
      if(!result.ok)return {...result,weekId};
    }
    return {ok:true};
  }
  if(multiweek(next))return invalid('SCHEDULE_LEGACY_DOCUMENT_INVALID');
  if(civilWeek(docId))return storeWeekTransition(multiweek(previous)?null:previous,next,docId);
  if(!isUuid(docId))return invalid('SCHEDULE_WEEK_INVALID');
  if(!has(next,'weekId')||next.weekId==null)return invalid('SCHEDULE_WEEK_REQUIRED');
  if(!civilWeek(next.weekId))return invalid('SCHEDULE_WEEK_INVALID');
  // A UUID record has no civil week in its document ID. A complete explicit
  // identity, one plan representation and explicit system are required.
  if(has(next,'shifts')===has(next,'week'))return invalid('SCHEDULE_LEGACY_DOCUMENT_INVALID');
  const before=object(previous)&&previous.weekId===next.weekId&&!multiweek(previous)
    &&has(previous,'shifts')!==has(previous,'week')?previous:null;
  if(next.config==null&&!before)return invalid('SCHEDULE_SYSTEM_REQUIRED');
  return storeWeekTransition(before,next,next.weekId);
}


// A settings write must not reinterpret a historical occupied week which has
// not yet persisted its own complete week defaults. Match the independent
// clock consumers: AppRuntime/KAMAG prefer week-system defaults and slot
// overrides, while NowDashboard falls back directly to the global active
// times even when the week has explicit hours (and displays default times,
// not per-slot overrides). Public read has a fixed fallback, no dependency.
const settingsRepair=()=>invalid('SCHEDULE_SETTINGS_REPAIR_REQUIRED');
const knownHours=value=>[8,10,12,'8','10','12'].includes(value)?Number(value):null;
const settingsInputs=value=>[value?.hours??null,value?.times??null];
function globalHours(settings){
  if(settings!=null&&!object(settings))return null;
  return knownHours(settings?.hours||10);
}
function globalTimes(settings){
  const hours=globalHours(settings);
  if(hours==null)return null;
  const times=settings?.times;
  if(times!=null&&!object(times))return null;
  const active=times?.[hours]||DEFAULT_TIMES[hours];
  return object(active)?active:null;
}
function clockPair(times,number,shift=null){
  if(!object(times))return null;
  const start=minute(shift?.startTime||times['s'+number]),end=minute(shift?.endTime||times['e'+number]);
  if(start==null||end==null)return null;
  return [start,end,(end-start+1440)%1440||1440];
}
function explicitWeekDefaults(config){
  if(!object(config)||knownHours(config.hours)==null||!object(config.times))return false;
  return [1,2].every(n=>clockPair(config.times,n)!=null);
}
function plannerSignature(config,shift,number,settings){
  if(config!=null&&!object(config))return null;
  const cfg=config??{};
  const hours=cfg.hours?knownHours(cfg.hours):globalHours(settings);
  if(hours==null)return null;
  const weekTimes=cfg.times||DEFAULT_TIMES[hours];
  const dashboardTimes=cfg.times||globalTimes(settings);
  const planned=clockPair(weekTimes,number,shift),dashboard=clockPair(dashboardTimes,number);
  if(!planned||!dashboard)return null;
  // KAMAG explicitly marks a legacy fallback uncertain if the active custom
  // times disagree with system defaults at a non-overridden clock. A known,
  // unchanged discrepancy is a stable signature, not a new reinterpretation.
  let kamagAmbiguous=false;
  if(!cfg.hours&&!cfg.times&&object(settings?.times?.[hours])){
    const fallback=clockPair(settings.times[hours],number);
    if(!fallback)return null;
    const nominal=clockPair(DEFAULT_TIMES[hours],number);
    kamagAmbiguous=(!shift.startTime&&fallback[0]!==nominal[0])||(!shift.endTime&&fallback[1]!==nominal[1]);
  }
  return {hours,planned,dashboard,kamagAmbiguous};
}
function effectiveHistoricalWeeks(state,previous,next){
  if(!object(state)||!Array.isArray(state.documents)||!Array.isArray(state.legacySchedules)||!Array.isArray(state.tombstones))return null;
  const docs=new Map();
  for(const row of state.documents){
    if(!object(row)||typeof row.doc_id!=='string')return null;
    docs.set(row.doc_id,row.payload);
  }
  const deleted=new Set();
  for(const row of state.tombstones){if(!object(row)||typeof row.week_id!=='string')return null;deleted.add(row.week_id);}
  for(const row of state.legacySchedules){
    if(!object(row)||typeof row.week_id!=='string')return null;
    if(!docs.has(row.week_id)&&!deleted.has(row.week_id))docs.set(row.week_id,row.payload);
  }
  const legacy=docs.get('main');docs.delete('main');
  if(!docs.size&&legacy!=null){
    if(!object(legacy))return null;
    if(legacy.weeks!=null){
      if(!object(legacy.weeks)||legacy.weekConfigs!=null&&!object(legacy.weekConfigs))return null;
      for(const [key,week] of Object.entries(legacy.weeks)){
        if(!deleted.has(key))docs.set(key,{week,config:legacy.weekConfigs?.[key]??null});
      }
      // Exact old SQL/KAMAG fallback merge; current settings takes precedence.
      if(previous!=null&&!object(previous)||next!=null&&!object(next))return null;
      previous={...legacy,...previous};next={...legacy,...next};
    }
  }
  return {docs,previous,next};
}
export function validateScheduleSettingsTransition(state,previous,next){
  // Unrelated settings/recovery are never a duration change. Do not require
  // even a plan snapshot when there is no effective default input change.
  if(stable(settingsInputs(previous))===stable(settingsInputs(next)))return {ok:true};
  const historical=effectiveHistoricalWeeks(state,previous,next);
  if(!historical)return settingsRepair();
  for(const [id,payload] of historical.docs){
    if(!object(payload))return settingsRepair();
    const config=payload.config;
    // Fully explicit week clocks/nominal are independent of global defaults,
    // including occupied historical weeks with independent per-slot metadata.
    if(explicitWeekDefaults(config))continue;
    const slots=slotsFrom(payload);
    if(!slots)return settingsRepair();
    const occupied=slots.filter(({shift})=>Boolean(shift.person));
    if(!occupied.length)continue;
    const weekId=civilWeek(id)?id:isUuid(id)&&civilWeek(payload.weekId)?payload.weekId:null;
    if(!weekId||!weekShape(payload,weekId).ok)return settingsRepair();
    for(const {number,shift} of occupied){
      const before=plannerSignature(config,shift,number,historical.previous);
      const after=plannerSignature(config,shift,number,historical.next);
      if(!before||!after||stable(before)!==stable(after))return settingsRepair();
    }
  }
  return {ok:true};
}
