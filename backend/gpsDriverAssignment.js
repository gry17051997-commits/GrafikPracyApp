const DEFAULT_TIMES = {
  10: {s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
  12: {s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}
};
const DEFAULT_PEOPLE = {
  P:{name:'Paweł Błoński',color:'#4f8cff'},
  M:{name:'Mateusz Liber',color:'#8f6cff'},
  L:{name:'Łukasz Kołodziej',color:'#35c98a'}
};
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
const zonedLocalToEpoch=(key,minute)=>{
  const [y,m,d]=key.split('-').map(Number);
  const target=Date.UTC(y,m-1,d,Math.floor(minute/60),minute%60);
  let guess=target;
  for(let i=0;i<3;i++){
    const parts=new Intl.DateTimeFormat('en-GB',{
      timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
    }).formatToParts(new Date(guess));
    const values=Object.fromEntries(parts.map(p=>[p.type,p.value]));
    const represented=Date.UTC(Number(values.year),Number(values.month)-1,Number(values.day),Number(values.hour),Number(values.minute),Number(values.second));
    guess+=target-represented;
  }
  return guess;
};
const localParts=value=>{
  const parts=new Intl.DateTimeFormat('en-GB',{
    timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
  }).formatToParts(value);
  const out=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return {key:dateKey(Number(out.year),Number(out.month),Number(out.day)),
    millis:Date.UTC(Number(out.year),Number(out.month)-1,Number(out.day),Number(out.hour),Number(out.minute),Number(out.second))};
};
export async function resolveGpsDriverAssignment(dbQuery, observedAt) {
  const local=localParts(observedAt);
  const todayWeek=mondayKey(local.key);
  const yesterday=shiftDate(local.key,-1);
  const yesterdayWeek=mondayKey(yesterday);
  const weekKeys=[...new Set([todayWeek,yesterdayWeek])];
  const scheduleRows=await dbQuery(
    "SELECT doc_id,payload FROM documents WHERE collection_name='schedules' AND doc_id=ANY($1::text[])",
    [weekKeys]
  );
  const schedules=new Map(scheduleRows.rows.map(row=>[row.doc_id,row.payload||{}]));
  const candidates=[];
  for(const dayKey of [yesterday,local.key]){
    const weekKey=mondayKey(dayKey);
    const schedule=schedules.get(weekKey);
    if(!schedule)continue;
    const config=schedule.config||{};
    const hours=Number(config.hours)||10;
    const times=config.times||DEFAULT_TIMES[hours]||DEFAULT_TIMES[10];
    for(const number of [1,2]){
      const shift=schedule.shifts?.['shift_'+dayKey+'_'+number];
      const person=String(shift?.person||'').trim();
      if(!person)continue;
      const start=parseHM(number===1?shift.startTime||times.s1:shift.startTime||times.s2);
      let end=parseHM(number===1?shift.endTime||times.e1:shift.endTime||times.e2);
      if(start==null||end==null)continue;
      const [y,m,d]=dayKey.split('-').map(Number);
      const startAt=Date.UTC(y,m-1,d,Math.floor(start/60),start%60);
      let endAt=Date.UTC(y,m-1,d,Math.floor(end/60),end%60);
      if(end<=start)endAt+=86400000;
      if(local.millis>=startAt&&local.millis<endAt){
        candidates.push({person,dayKey,number,startAt,endAt,config});
      }
    }
  }
  candidates.sort((a,b)=>b.startAt-a.startAt);
  const selected=candidates[0];
  if(!selected)return {driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null};
  const settingsResult=await dbQuery("SELECT payload FROM documents WHERE collection_name='settings' AND doc_id='main' LIMIT 1");
  const settings=settingsResult.rows[0]?.payload||{};
  const person=selected.person;
  const custom=settings.customPeople&&typeof settings.customPeople==='object'?settings.customPeople:{};
  const profile={...DEFAULT_PEOPLE,...custom};
  return {
    driverKey:person,
    driverName:profile[person]?.name||person,
    driverColor:settings.personColors?.[person]||profile[person]?.color||'#64748b',
    shiftDate:selected.dayKey,
    shiftNumber:selected.number,
    shiftStartedAt:new Date(zonedLocalToEpoch(selected.dayKey,parseHM(selected.number===1?(selected.config?.times?.s1||DEFAULT_TIMES[Number(selected.config?.hours)||10].s1):(selected.config?.times?.s2||DEFAULT_TIMES[Number(selected.config?.hours)||10].s2)))).toISOString(),
    shiftEndedAt:new Date(zonedLocalToEpoch(shiftDate(selected.dayKey,selected.number===1&&selected.endAt-selected.startAt>0&&selected.endAt>Date.UTC(...selected.dayKey.split('-').map(Number))?0:1),parseHM(selected.number===1?(selected.config?.times?.e1||DEFAULT_TIMES[Number(selected.config?.hours)||10].e1):(selected.config?.times?.e2||DEFAULT_TIMES[Number(selected.config?.hours)||10].e2)))).toISOString()
  };
}
