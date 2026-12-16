import {findNearestWarehouse} from '../GrafikPracy_Final/warehouseLocations.js';

const DEFAULT_TIMES = {
  10: {s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
  12: {s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}
};
const DEFAULT_PEOPLE = {
  P:{name:'Paweł Błoński',color:'#4f8cff'},
  M:{name:'Mateusz Liber',color:'#8f6cff'},
  L:{name:'Łukasz Kołodziej',color:'#35c98a'}
};
const HANDOVER_WINDOW_MS=30*60*1000;
const MAX_CONSECUTIVE_GPS_GAP_MS=3*60*1000;
const MAX_STATIONARY_DRIFT_METERS=12;
const parseHM=value=>{
  const match=String(value||'').match(/^(\d{1,2}):(\d{2})$/);
  if(!match)return null;
  const h=Number(match[1]),m=Number(match[2]);
  return h<24&&m<60?h*60+m:null;
};
const dateKey=(y,m,d)=>String(y).padStart(4,'0')+'-'+String(m).padStart(2,'0')+'-'+String(d).padStart(2,'0');
const shiftDate=(key,days)=>{
  const [y,m,d]=key.split('-').map(Number);
  const x=new Date(Date.UTC(y,m-1,d+days));
  return dateKey(x.getUTCFullYear(),x.getUTCMonth()+1,x.getUTCDate());
};
const mondayKey=key=>{
  const [y,m,d]=key.split('-').map(Number),x=new Date(Date.UTC(y,m-1,d));
  const day=x.getUTCDay();
  x.setUTCDate(x.getUTCDate()+(day===0?-6:1-day));
  return dateKey(x.getUTCFullYear(),x.getUTCMonth()+1,x.getUTCDate());
};
const localWallMillis=epoch=>{
  const parts=new Intl.DateTimeFormat('en-GB',{
    timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).formatToParts(new Date(epoch));
  const values=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return Date.UTC(Number(values.year),Number(values.month)-1,Number(values.day),Number(values.hour),Number(values.minute),Number(values.second));
};
const zonedLocalToEpoch=(key,minute,disambiguation='earlier')=>{
  const [y,m,d]=key.split('-').map(Number);
  const target=Date.UTC(y,m-1,d,Math.floor(minute/60),minute%60);
  // Sample both sides of the target so DST gaps and repeated local times are explicit.
  const offsets=[-36,-12,0,12,36].map(hours=>{
    const sample=target+hours*3600000;
    return localWallMillis(sample)-sample;
  });
  const candidates=[...new Set(offsets)].map(offset=>target-offset);
  const exact=candidates.filter(epoch=>localWallMillis(epoch)===target).sort((a,b)=>a-b);
  if(exact.length)return disambiguation==='later'?exact[exact.length-1]:exact[0];
  // A local time inside the spring-forward gap does not exist. Use the first
  // real local instant after the gap instead of oscillating between offsets.
  const next=candidates.map(epoch=>({epoch,wall:localWallMillis(epoch)}))
    .filter(candidate=>candidate.wall>target)
    .sort((a,b)=>a.wall-b.wall||a.epoch-b.epoch)[0];
  if(next)return next.epoch;
  return Math.max(...candidates);
};
const localParts=value=>{
  const parts=new Intl.DateTimeFormat('en-GB',{
    timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).formatToParts(value);
  const out=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return {
    key:dateKey(Number(out.year),Number(out.month),Number(out.day)),
    millis:Date.UTC(Number(out.year),Number(out.month)-1,Number(out.day),Number(out.hour),Number(out.minute),Number(out.second))
  };
};
const asMillis=value=>{
  const result=value instanceof Date?value.getTime():new Date(value).getTime();
  return Number.isFinite(result)?result:null;
};
const radians=value=>value*Math.PI/180;
const distanceMeters=(a,b)=>{
  if(!a||!b)return Infinity;
  const lat1=Number(a.latitude),lon1=Number(a.longitude),lat2=Number(b.latitude),lon2=Number(b.longitude);
  if([lat1,lon1,lat2,lon2].some(value=>!Number.isFinite(value)))return Infinity;
  const dLat=radians(lat2-lat1),dLon=radians(lon2-lon1);
  const h=Math.sin(dLat/2)**2+Math.cos(radians(lat1))*Math.cos(radians(lat2))*Math.sin(dLon/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
};
const emptyAssignment=()=>({driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null});
const normalizeShiftDate=value=>{
  if(value instanceof Date)return Number.isFinite(value.getTime())?value.toISOString().slice(0,10):null;
  const text=String(value||'').trim();
  const iso=text.match(/^(\\d{4}-\\d{2}-\\d{2})/);
  if(iso)return iso[1];
  const parsed=new Date(text);
  return Number.isFinite(parsed.getTime())?parsed.toISOString().slice(0,10):null;
};
const previousAssignment=previousPoint=>{
  const driverKey=String(previousPoint?.driver_key||previousPoint?.driverKey||'').trim();
  if(!driverKey)return null;
  return {
    driverKey,
    driverName:previousPoint.driver_name||previousPoint.driverName||driverKey,
    driverColor:previousPoint.driver_color||previousPoint.driverColor||'#64748b',
    shiftDate:normalizeShiftDate(previousPoint.shift_date??previousPoint.shiftDate),
    shiftNumber:previousPoint.shift_number==null?(previousPoint.shiftNumber==null?null:Number(previousPoint.shiftNumber)):Number(previousPoint.shift_number),
    shiftStartedAt:previousPoint.shift_started_at?new Date(previousPoint.shift_started_at).toISOString():(previousPoint.shiftStartedAt||null),
    shiftEndedAt:previousPoint.shift_ended_at?new Date(previousPoint.shift_ended_at).toISOString():(previousPoint.shiftEndedAt||null)
  };
};

export async function resolveGpsDriverAssignment(dbQuery,observedAt,{point=null,previousPoint=null,previousAssignedPoint=previousPoint,warehouseGeo={}}={}) {
  const observed=asMillis(observedAt);
  if(observed==null)return previousAssignment(previousPoint)||previousAssignment(previousAssignedPoint)||emptyAssignment();
  const local=localParts(new Date(observed));
  const dayKeys=[shiftDate(local.key,-1),local.key,shiftDate(local.key,1)];
  const weekKeys=[...new Set(dayKeys.map(mondayKey))];
  const scheduleRows=await dbQuery(
    "SELECT doc_id,payload FROM documents WHERE collection_name='schedules' AND doc_id=ANY($1::text[])",
    [weekKeys]
  );
  const schedules=new Map(scheduleRows.rows.map(row=>[row.doc_id,row.payload||{}]));
  const candidates=[];
  for(const dayKey of dayKeys){
    const schedule=schedules.get(mondayKey(dayKey));
    if(!schedule)continue;
    const config=schedule.config||{};
    const hours=Number(config.hours)||10;
    const times=config.times||DEFAULT_TIMES[hours]||DEFAULT_TIMES[10];
    for(const number of [1,2]){
      const shift=schedule.shifts?.['shift_'+dayKey+'_'+number];
      const person=String(shift?.person||'').trim();
      if(!person)continue;
      const start=parseHM(shift.startTime||(number===1?times.s1:times.s2));
      const end=parseHM(shift.endTime||(number===1?times.e1:times.e2));
      if(start==null||end==null)continue;
      const startAt=Date.UTC(...dayKey.split('-').map(Number).map((value,index)=>index===1?value-1:value),Math.floor(start/60),start%60);
      let endAt=Date.UTC(...dayKey.split('-').map(Number).map((value,index)=>index===1?value-1:value),Math.floor(end/60),end%60);
      let endDay=dayKey;
      if(end<=start){endAt+=86400000;endDay=shiftDate(dayKey,1);}
      candidates.push({
        driverKey:person,
        dayKey,
        number,
        startAt,
        endAt,
        startAtUtc:zonedLocalToEpoch(dayKey,start),
        endAtUtc:zonedLocalToEpoch(endDay,end,'later')
      });
    }
  }
  const scheduled=candidates
    .filter(candidate=>observed>=candidate.startAtUtc&&observed<candidate.endAtUtc)
    .sort((a,b)=>b.startAtUtc-a.startAtUtc)[0]||null;
  const upcoming=candidates
    .filter(candidate=>candidate.startAtUtc>observed&&candidate.startAtUtc-observed<=HANDOVER_WINDOW_MS)
    .sort((a,b)=>a.startAtUtc-b.startAtUtc)[0]||null;

  const previous=previousAssignment(previousPoint)||previousAssignment(previousAssignedPoint);
  const currentAtSp3=!!point&&findNearestWarehouse(point,warehouseGeo)?.name==='SP3';
  const previousAtSp3=!!previousPoint&&findNearestWarehouse(previousPoint,warehouseGeo)?.name==='SP3';
  const previousAssignedAt=asMillis(previousAssignedPoint?.observed_at||previousAssignedPoint?.observedAt);
  const previousAt=asMillis(previousPoint?.observed_at||previousPoint?.observedAt);
  const handoverReference=previousPoint||previousAssignedPoint;
  const handoverReferenceAt=previousAt??previousAssignedAt;
  const handoverReferenceAtSp3=previousAtSp3||(!previousPoint&&!!previousAssignedPoint&&findNearestWarehouse(previousAssignedPoint,warehouseGeo)?.name==='SP3');
  const handoverConsecutive=handoverReferenceAt!=null&&handoverReferenceAt<observed&&observed-handoverReferenceAt<=MAX_CONSECUTIVE_GPS_GAP_MS;
  const stationaryAtSp3=currentAtSp3&&handoverReferenceAtSp3&&handoverConsecutive
    &&distanceMeters(point,handoverReference)<=MAX_STATIONARY_DRIFT_METERS;

  const lastAssigned=previous;
  let selected=null;
  if(lastAssigned){
    if(stationaryAtSp3){
      // A scheduled handover is confirmed only when two consecutive fixes show
      // the vehicle remaining at SP3. A geofence pass-through is not sufficient.
      selected=scheduled&&scheduled.driverKey!==lastAssigned.driverKey?scheduled:(upcoming||scheduled||lastAssigned);
    }else{
      // Do not change the driver merely because the clock crossed a shift boundary.
      selected=lastAssigned;
    }
  }else{
    // Initial attribution can use the active shift. An upcoming worker is only
    // assigned early when the vehicle is already stationary at SP3.
    selected=stationaryAtSp3?(scheduled||upcoming||previousAssignment(previousAssignedPoint)):(previousAssignment(previousAssignedPoint)||scheduled);
  }

  if(!selected)return emptyAssignment();
  const sameSchedule=!!lastAssigned&&selected.driverKey===lastAssigned.driverKey&&selected.dayKey===lastAssigned.shiftDate&&selected.number===lastAssigned.shiftNumber&&selected.startAtUtc===asMillis(lastAssigned.shiftStartedAt)&&selected.endAtUtc===asMillis(lastAssigned.shiftEndedAt);
  if(lastAssigned&&(selected===lastAssigned||sameSchedule))return lastAssigned;

  const settingsResult=await dbQuery("SELECT payload FROM documents WHERE collection_name='settings' AND doc_id='main' LIMIT 1");
  const settings=settingsResult.rows[0]?.payload||{};
  const custom=settings.customPeople&&typeof settings.customPeople==='object'?settings.customPeople:{};
  const profile={...DEFAULT_PEOPLE,...custom};
  const person=selected.driverKey;
  return {
    driverKey:person,
    driverName:profile[person]?.name||person,
    driverColor:settings.personColors?.[person]||profile[person]?.color||'#64748b',
    shiftDate:selected.dayKey,
    shiftNumber:selected.number,
    shiftStartedAt:new Date(selected.startAtUtc).toISOString(),
    shiftEndedAt:new Date(selected.endAtUtc).toISOString()
  };
}
