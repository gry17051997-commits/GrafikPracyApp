import {plusDays,localIso,warsawFields,kamagPlanKind} from './kamagViewModel.mjs';

const OWNER_DAYS=['Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota','Niedziela'];
function ownerInstant(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/.test(value))throw Error('OWNER_READ_INVALID_DATA');
  const ms=Date.parse(value);
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,16)!==value.slice(0,16))throw Error('OWNER_READ_INVALID_DATA');
  return ms;
}
// The server has already scoped this DTO. Project only the granted redacted
// intervals into Warsaw civil days, never private pay/notes/identifiers.
export function buildOwnerWeek(week,data){
  if(typeof week!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(week)||plusDays(week,0)!==week||
    new Date(week+'T00:00:00Z').getUTCDay()!==1||!Array.isArray(data?.main)||!Array.isArray(data?.kamag))throw Error('OWNER_READ_INVALID_DATA');
  const boundaries=Array.from({length:8},(_,i)=>Date.parse(localIso(plusDays(week,i),'00:00')));
  const days=Array.from({length:7},(_,i)=>({date:plusDays(week,i),name:OWNER_DAYS[i],blocks:[]}));
  const add=(start,end,kind,details={})=>{
    if(start==null||end==null)throw Error('OWNER_READ_INVALID_DATA');
    const from=ownerInstant(start),to=ownerInstant(end);
    if(to<=from||to<=boundaries[0]||from>=boundaries[7])throw Error('OWNER_READ_INVALID_DATA');
    for(let i=0;i<7;i++){
      const lo=boundaries[i],hi=boundaries[i+1];
      if(from>=hi||to<=lo)continue;
      days[i].blocks.push({kind,...details,start:from<lo?'00:00':warsawFields(from).time,
        end:to>=hi?'24:00':warsawFields(to).time,continued:from<lo,continues:to>hi});
    }
  };
  for(const row of data.main){
    if(!row||![1,2].includes(row.shift)||(row.warehouse!=null&&typeof row.warehouse!=='string'))throw Error('OWNER_READ_INVALID_DATA');
    add(row.startsAt,row.endsAt,'main',{shift:row.shift,warehouse:row.warehouse||'—'});
  }
  for(const row of data.kamag){
    if(!row)throw Error('OWNER_READ_INVALID_DATA');
    const plan=row.startsAt!=null||row.endsAt!=null,actual=row.actualStartsAt!=null||row.actualEndsAt!=null;
    if(!plan&&!actual)throw Error('OWNER_READ_INVALID_DATA');
    if(plan)add(row.startsAt,row.endsAt,'plan');
    if(actual)add(row.actualStartsAt,row.actualEndsAt,'actual');
  }
  for(const day of days)day.blocks.sort((a,b)=>a.start.localeCompare(b.start)||['main','plan','actual'].indexOf(a.kind)-['main','plan','actual'].indexOf(b.kind));
  return days;
}

// Preserve complete validated UTC intervals for the exact existing main-grid
// geometry (including cross-midnight slots). Never carry private fields.
export function buildOwnerLayerRows(week,data){
  buildOwnerWeek(week,data);
  const rows=[];
  for(const row of data.kamag){
    if(row.startsAt!=null)rows.push({start:ownerInstant(row.startsAt),end:ownerInstant(row.endsAt),person:'KAMAG'});
    if(row.actualStartsAt!=null)rows.push({start:ownerInstant(row.actualStartsAt),end:ownerInstant(row.actualEndsAt),person:'KAMAG · fakt'});
  }
  return rows.sort((a,b)=>a.start-b.start);
}


// Association-preserving display-only projection of already redacted rows.
// Select actual over plan within the single authorized DTO row; never infer
// a missing plan from a different row or carry a tile into another civil day.
export function buildOwnerEffectiveTileRows(week,data){
  buildOwnerWeek(week,data);
  const endWeek=plusDays(week,7),tiles=[];
  const fromTo=(start,end)=>{
    const a=warsawFields(start),b=warsawFields(end);
    const offset=(Date.parse(b.date+'T00:00:00Z')-Date.parse(a.date+'T00:00:00Z'))/86400000;
    return {a,b,time:a.time+'–'+b.time+(offset?' +'+offset:'')};
  };
  for(const row of data.kamag){
    const plan=row.startsAt!=null,actual=row.actualStartsAt!=null;
    const start=ownerInstant(actual?row.actualStartsAt:row.startsAt),end=ownerInstant(actual?row.actualEndsAt:row.endsAt);
    const {a,time}=fromTo(start,end);
    if(a.date<week||a.date>=endWeek)continue;
    const planKind=plan?kamagPlanKind(row.startsAt,row.endsAt):null;
    const suffix=planKind==='day'?' D':planKind==='night'?' N':'';
    const item={date:a.date,slot:planKind==='day'?0:planKind==='night'?1:'gap',label:(actual?'KAMAG · fakt':'KAMAG')+suffix,time};
    if(actual&&plan&&(start!==ownerInstant(row.startsAt)||end!==ownerInstant(row.endsAt))){
      const p=fromTo(row.startsAt,row.endsAt);
      item.planText='Plan: '+p.a.date+' '+p.a.time+' – '+p.b.date+' '+p.b.time;
    }
    tiles.push(item);
  }
  const rank=slot=>slot==='gap'?2:slot;
  return tiles.sort((a,b)=>a.date.localeCompare(b.date)||rank(a.slot)-rank(b.slot)||a.time.localeCompare(b.time)||a.label.localeCompare(b.label));
}

const clock=new Intl.DateTimeFormat('pl-PL',{
  timeZone:'Europe/Warsaw',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
});
function stamp(iso){
  const p=Object.fromEntries(clock.formatToParts(new Date(iso)).map(({type,value})=>[type,value]));
  return p.day+'.'+p.month+' '+p.hour+':'+p.minute;
}
export const formatRange=(start,end)=>stamp(start)+' – '+stamp(end);

export async function readOnce(expected,token,request,live){
  const check=async()=>{
    if(!expected||await token()!==expected||!live())throw Error('SESSION_CHANGED');
  };
  await check();
  const data=await request();
  await check();
  return data;
}

const wallClock={now:Date.now,set:(fn,ms)=>setTimeout(fn,ms),clear:id=>clearTimeout(id)};
const interval=5000, lifetime=10000;

// Only a fresh projection followed by a matching grant can renew the display.
// Measure freshness from request start so a slow response cannot buy extra time.
export function watchOwner({revision,read,check,publish,close,clock=wallClock}){
  let active=true,timer,expiry,deadline=clock.now()+lifetime;
  function stop(){
    active=false;
    clock.clear(timer);
    clock.clear(expiry);
  }
  function expire(){
    if(!active)return;
    stop();
    close();
  }
  async function refresh(){
    const start=clock.now();
    if(!active||start>=deadline)return expire();
    try{
      const data=await read();
      if(!active||clock.now()>=deadline||!Array.isArray(data?.main)||!Array.isArray(data?.kamag))return expire();
      const access=await check();
      const now=clock.now();
      if(!active||now>=deadline||!revision||access?.ok!==true||access.revision!==revision)return expire();
      deadline=start+lifetime;
      if(now>=deadline)return expire();
      clock.clear(expiry);
      expiry=clock.set(expire,deadline-now);
      publish(data);
      timer=clock.set(refresh,Math.max(0,start+interval-now));
    }catch{expire();}
  }
  expiry=clock.set(expire,lifetime);
  refresh();
  return stop;
}
