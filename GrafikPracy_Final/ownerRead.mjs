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
