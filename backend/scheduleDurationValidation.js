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
