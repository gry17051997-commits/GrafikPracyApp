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
