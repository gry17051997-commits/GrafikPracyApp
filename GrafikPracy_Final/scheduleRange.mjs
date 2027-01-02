import {plusDays,periodBounds,localIso,warsawFields} from './kamagViewModel.mjs';
import {readLayer,layerPresentation,projectEffectiveKamagTiles,project} from './scheduleLayers.mjs';

const plain=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const own=(value,key)=>Object.prototype.hasOwnProperty.call(value,key);
const time=value=>typeof value==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const text=(value,max=80)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\u0000-\u001f\u007f-\u009f]/.test(value);
// The generic store exposes PostgreSQL BIGINT revisions as canonical decimal strings.
const revisionNumber=value=>{
 const n=typeof value==='number'?value:typeof value==='string'&&/^[1-9][0-9]{0,15}$/.test(value)?Number(value):null;
 return Number.isSafeInteger(n)&&n>0?n:null;
};
const keyOf=value=>typeof value==='string'&&/^(?:P|M|L|E_[a-z0-9]+)$/.test(value);
const roleOf=value=>['admin','employee','locator'].includes(value);
const err=code=>new Error(code);
const monday=date=>{const n=new Date(date+'T00:00:00Z').getUTCDay();return plusDays(date,-((n+6)%7));};
export function planScheduleRange(mode,anchor){
 const date=plusDays(anchor,0);
 if(!['week','two','month'].includes(mode))throw err('INVALID_RANGE');
 const {start,end}=mode==='month'?periodBounds(date,'month'):{start:monday(date),end:plusDays(monday(date),mode==='two'?14:7)};
 const weeks=[];let dayCount=0;
 for(let week=monday(start);week<end;week=plusDays(week,7)){
  const dates=Array.from({length:7},(_,i)=>plusDays(week,i)).filter(d=>d>=start&&d<end);
  dayCount+=dates.length;weeks.push({week,dates});
 }
 if(!dayCount||dayCount>31||weeks.length>6)throw err('INVALID_RANGE');
 return {mode,anchor:date,start,end,dayCount,weeks};
}
function checkedSettings(raw,defaults){
 const rev=revisionNumber(raw?.revision);
 if(raw?.exists!==true||raw.id!=='main'||rev===null||!plain(raw.data)||!plain(defaults))throw err('RANGE_SETTINGS');
 const data=raw.data;
 if(data.customPeople!=null&&!plain(data.customPeople)||data.personColors!=null&&!plain(data.personColors))throw err('RANGE_SETTINGS');
 const people={};
 for(const [key,person] of Object.entries({...defaults,...(data.customPeople||{})})){
  if(!keyOf(key)||!plain(person)||!text(person.name))throw err('RANGE_SETTINGS');
  const color=data.personColors?.[key]??person.color??'#64748b';
  if(typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color))throw err('RANGE_SETTINGS');
  people[key]={name:person.name,color,archived:person.archived===true};
 }
 return {settingsRevision:rev,people};
}
function checkedWeek(raw,week,people){
 const rev=revisionNumber(raw?.revision);
 if(raw?.exists!==true||raw.id!==week||rev===null||!plain(raw.data)||raw.data.weekId!==week||
   !plain(raw.data.shifts)||!plain(raw.data.config))throw err('RANGE_WEEK_UNAVAILABLE');
 const {shifts,config}=raw.data;
 if(![8,10,12].includes(config.hours)||!plain(config.times)||!['s1','e1','s2','e2'].every(k=>time(config.times[k]))||
   config.times.s1===config.times.e1||config.times.s2===config.times.e2)throw err('RANGE_WEEK_UNAVAILABLE');
 const times=Object.fromEntries(['s1','e1','s2','e2'].map(k=>[k,config.times[k]]));
 const expected=new Set(),days=[];
 for(let i=0;i<7;i++){
  const date=plusDays(week,i),day={date,shifts:[]};
  for(let n=1;n<=2;n++){
   const key='shift_'+date+'_'+n;expected.add(key);
   const item=shifts[key];
   if(!own(shifts,key)||!plain(item)||item.shift!==n||(item.person!==null&&!keyOf(item.person))||
     item.startTime!=null&&item.startTime!==''&&!time(item.startTime)||item.endTime!=null&&item.endTime!==''&&!time(item.endTime)||
     item.warehouse!=null&&item.warehouse!==''&&!text(item.warehouse))throw err('RANGE_WEEK_UNAVAILABLE');
   const startTime=item.startTime||times['s'+n],endTime=item.endTime||times['e'+n];
   if(startTime===endTime)throw err('RANGE_WEEK_UNAVAILABLE');
   const person=item.person;
   day.shifts.push({shift:n,person,name:person===null?null:people[person]?.name??'Pracownik spoza bieżącej listy',
     color:person===null?null:people[person]?.color??'#64748b',archived:people[person]?.archived===true,
     warehouse:item.warehouse||'',startTime,endTime});
  }
  days.push(day);
 }
 if(Object.keys(shifts).some(key=>!expected.has(key)))throw err('RANGE_WEEK_UNAVAILABLE');
 return {week,revision:rev,hours:config.hours,times,days,rosterReady:days.every(day=>day.shifts.every(shift=>shift.person===null||own(people,shift.person)))};
}
function layerRowsForDay(kind,rows,date,people,scope,kamagBinding){
 const start=Date.parse(localIso(date,'00:00')),end=Date.parse(localIso(plusDays(date,1),'00:00'));
 const output=[];
 for(const row of rows){
  if(kind==='kamag'&&(!scope.admin||!keyOf(kamagBinding)||row.ownerKey!==kamagBinding)||kind==='availability'&&!scope.admin&&row.person!==scope.personKey)throw err('RANGE_LAYER_SCOPE');
  const a=Math.max(start,row.start),b=Math.min(end,row.end);if(!(a<b))continue;
  const from=warsawFields(a),to=warsawFields(b);
  const label=kind==='kamag'?row.person:'N · '+(people[row.person]?.name??'Niedostępność');
  if(kind==='kamag'&&(!keyOf(row.ownerKey)||!own(people,row.ownerKey)||!['KAMAG','KAMAG · fakt'].includes(label)))throw err('RANGE_LAYER_SCOPE');
  const interval=kind==='kamag'?{startDate:warsawFields(row.start).date,startTime:warsawFields(row.start).time,endDate:warsawFields(row.end).date,endTime:warsawFields(row.end).time}:null;
  output.push({kind,ownerKey:kind==='kamag'?row.ownerKey:row.person,label,time:from.time+'–'+to.time+(to.date!==date?' +1':''),continued:row.start<start,...(interval?{interval}:{})});
 }
 return output;
}
// All-person long range keeps the weekly slot intersections (plan and fact).
// Only carry pieces not already represented in an earlier visible slot survive;
// a partial first week may expose a verified piece from a hidden prior column.
export function projectAllKamagRangeMarks(week,days,times,rows,dates,seen=new Map()){
 const result=Object.fromEntries(dates.map(date=>[date,{slots:[[],[]],outside:[]}]));
 const all=Array.from({length:7},(_,i)=>plusDays(week,i)),first=all.indexOf(dates[0]);
 if(first<0||!dates.length||dates.some((date,i)=>date!==all[first+i]))throw err('RANGE_LAYER_UNAVAILABLE');
 const projected=project(week,days,times,rows,{withBounds:true});
 const next=new Map([...seen].map(([key,list])=>[key,list.slice()]));
 const keyOf=m=>JSON.stringify([m.ownerKey,m.person,m.sourceStart,m.sourceEnd]);
 const midnight=date=>Date.parse(localIso(date,'00:00')),short=date=>date.slice(8,10)+'.'+date.slice(5,7);
 function record(mark,date,destination,reason){
  if(!['KAMAG','KAMAG · fakt'].includes(mark.person)||typeof mark.ownerKey!=='string'||!mark.ownerKey||
    ![mark.start,mark.end,mark.sourceStart,mark.sourceEnd].every(Number.isSafeInteger)||mark.start>=mark.end||
    mark.sourceStart>mark.start||mark.end>mark.sourceEnd)throw err('RANGE_LAYER_UNAVAILABLE');
  const from=warsawFields(mark.start),to=warsawFields(mark.end);
  const label={label:mark.person,time:from.time+'–'+to.time+(to.date!==date?' +1':''),...(reason?{reason}:{}),
   ...(reason==='carry'?{continuation:short(warsawFields(mark.sourceStart).date)+'/'+short(date)}:{})};
  destination.push(label);
  const key=keyOf(mark),list=next.get(key)||[];list.push({start:mark.start,end:mark.end});next.set(key,list);
 }
 for(const date of dates){
  const i=all.indexOf(date),day=result[date];
  for(const slot of [0,1])for(const mark of projected[i+':'+slot]||[])record(mark,date,day.slots[slot]);
  for(const mark of projected[i+':gap']||[])record(mark,date,day.outside,'gap');
 }
 function carry(mark,date,reason){
  let pieces=[{start:Math.max(mark.start,midnight(date)),end:Math.min(mark.end,midnight(plusDays(date,1)))}].filter(p=>p.start<p.end);
  for(const prior of next.get(keyOf(mark))||[])pieces=pieces.flatMap(p=>prior.start>=p.end||prior.end<=p.start?[p]:
   [{start:p.start,end:Math.min(p.end,prior.start)},{start:Math.max(p.start,prior.end),end:p.end}].filter(p=>p.start<p.end));
  for(const piece of pieces)record({...mark,...piece},date,result[date].outside,reason);
 }
 if(first===0)for(const mark of projected['0:carry']||[])carry(mark,dates[0],'carry');
 else for(const slot of [0,1])for(const mark of projected[(first-1)+':'+slot]||[]){
  const reason=warsawFields(mark.sourceStart).date<dates[0]?'carry':'hidden';
  carry(mark,dates[0],reason);
 }
 seen.clear();for(const [key,list] of next)seen.set(key,list);
 return result;
}
// Dedicated read-only seam. Every call uses the same captured credential and
// current scope. No token, private rates/reasons, raw server payload or write
// operation is returned. Multiple docs are verified independently; this is
// not an atomic multi-week database snapshot.
export async function readScheduleRange({plan,scope,layers,defaultPeople,readToken,isCurrent,request}){
 const canonical=planScheduleRange(plan.mode,plan.anchor);
 if(JSON.stringify(plan)!==JSON.stringify(canonical)||!plain(scope)||!text(scope.uid,128)||!roleOf(scope.role)||
   scope.role==='employee'&&!keyOf(scope.personKey)||scope.personKey!=null&&scope.personKey!==''&&!keyOf(scope.personKey)||
   !plain(layers)||typeof layers.kamag!=='boolean'||typeof layers.availability!=='boolean'||
   scope.role!=='admin'&&layers.kamag||scope.role==='locator'&&layers.availability||
   typeof readToken!=='function'||typeof isCurrent!=='function'||typeof request!=='function')throw err('RANGE_SCOPE');
 scope={uid:scope.uid,role:scope.role,personKey:scope.personKey||null};layers={kamag:layers.kamag,availability:layers.availability};
 const token=await readToken();
 if(typeof token!=='string'||!token||isCurrent()!==true)throw err('RANGE_STALE');
 const current=async()=>{if(isCurrent()!==true||await readToken()!==token||isCurrent()!==true)throw err('RANGE_STALE');};
 const get=async path=>{
  await current();
  try{
   const data=await request(path,{method:'GET',expectedToken:token,authorize:()=>isCurrent()===true,timeoutMs:15000,headers:{'Cache-Control':'no-store'}});
   await current();return data;
  }catch(error){await current();throw error;}
 };
 const me=async()=>{
  const user=(await get('/me'))?.user;
  if(user?.uid!==scope.uid||user?.role!==scope.role||user?.disabled!==false||(user?.personKey||null)!==scope.personKey)throw err('RANGE_SCOPE');
 };
 await me();
 const settings=checkedSettings(await get('/store/settings/main'),defaultPeople);
 const cache=new Map();
 const cached=path=>{if(!cache.has(path))cache.set(path,get(path));return cache.get(path);};
 let kamagBinding=null;
 // KAMAG uses a separate owner-scoped binding, not /me.personKey. The same
 // authenticated /kamag response and readLayer supply the actual owner key.
 const openAdmin=async()=>({read:async()=>{
  const data=await cached('/kamag');
  if(data?.personKey!==null&&!keyOf(data?.personKey))throw err('RANGE_LAYER_SCOPE');
  kamagBinding=data.personKey;return data;
 },unavailability:week=>cached('/kamag/unavailability?weekId='+encodeURIComponent(week))});
 const openEmployee=async()=>({read:range=>cached('/availability?from='+encodeURIComponent(range.from)+'&to='+encodeURIComponent(range.to))});
 const weeks=[],allKamagSeen=new Map();
 for(const part of canonical.weeks){
  let checked;
  try{checked=checkedWeek(await get('/store/schedules/'+encodeURIComponent(part.week)),part.week,settings.people);}
  catch(error){await current();if(error?.status===401||error?.status===403||error?.message==='RANGE_STALE')throw error;weeks.push({week:part.week,status:'unavailable',dates:part.dates,days:[]});continue;}
  const layerScope={uid:scope.uid,admin:scope.role==='admin',personKey:scope.personKey??null,week:part.week};
  const ranges=[];
  let layerReady=true,kamagCells=null,allKamagMarks=null;
  for(const kind of ['kamag','availability']){
   if(!layers[kind])continue;
   try{
    const rows=await readLayer(kind,layerScope,openAdmin,openEmployee);
    if(kind==='kamag'&&rows.some(row=>!keyOf(kamagBinding)||row.ownerKey!==kamagBinding||!own(settings.people,row.ownerKey)))throw err('RANGE_LAYER_SCOPE');
    if(kind==='availability'&&rows.some(row=>!own(settings.people,row.person)))throw err('RANGE_LAYER_UNAVAILABLE');
    const presentation=layerPresentation(kind,layerScope,checked.days,checked.times,rows);
    if(!presentation.marks)throw err(presentation.reason||'RANGE_LAYER_UNAVAILABLE');
    if(kind==='kamag'){
     // Legacy all-person layer readiness is independent of the selected
     // source-record projection. Preserve confirmed civil-day legacy marks.
     try{kamagCells=projectEffectiveKamagTiles(part.week,rows,part.dates);}catch{kamagCells=null;}
     if(canonical.mode!=='week')try{allKamagMarks=projectAllKamagRangeMarks(part.week,checked.days,checked.times,rows,part.dates,allKamagSeen);}catch{allKamagMarks=null;}
    }
    ranges.push([kind,rows]);
   }catch(error){await current();if(error?.status===401||error?.status===403||error?.message==='RANGE_STALE')throw error;layerReady=false;}
  }
  const days=checked.days.filter(d=>part.dates.includes(d.date)).map(day=>({...day,
   layers:ranges.flatMap(([kind,rows])=>layerRowsForDay(kind,rows,day.date,settings.people,layerScope,kamagBinding)),
   ...(kamagCells?{kamagCells:kamagCells[day.date]}:{}),...(allKamagMarks?{allKamagMarks:allKamagMarks[day.date]}:{})}));
  weeks.push({week:part.week,status:'confirmed',revision:checked.revision,hours:checked.hours,dates:part.dates,days,layerReady,rosterReady:checked.rosterReady});
 }
 const finalSettings=checkedSettings(await get('/store/settings/main'),defaultPeople);
 if(JSON.stringify(finalSettings)!==JSON.stringify(settings))throw err('RANGE_SETTINGS_CHANGED');
 await me();await current();
 return {plan:canonical,settingsRevision:settings.settingsRevision,people:settings.people,layerSelection:{kamag:layers.kamag,availability:layers.availability},
   ready:weeks.every(week=>week.status==='confirmed'&&week.layerReady&&week.rosterReady),weeks};
}
