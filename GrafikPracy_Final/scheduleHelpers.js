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


// A weekly system determines the planned duration, not a particular start time.
export function validateShiftLength(start,end,hours) {
  const system=Number(hours);
  if(system!==10&&system!==12)return {ok:false,reason:'INVALID_SYSTEM'};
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
      if(!shift||(!shift.startTime&&!shift.endTime))continue;
      const slot=shiftIndex+1;
      const result=validateShiftLength(shift.startTime||times['s'+slot],shift.endTime||times['e'+slot],hours);
      if(!result.ok)return {...result,slot,dayIndex};
    }
  }
  return {ok:true};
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
