// Additive, mutually exclusive timing classification. The legacy route metrics
// and segmentation are deliberately not used to invent evidence of movement or parking.
const MAX_GAP=120000,MIN_STOP=600000;
const finite=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&Number.isFinite(Number(value))?Number(value):null;
const timestamp=row=>{
  const value=row?.observed_at;
  if(!(value instanceof Date)&&!(typeof value==='string'&&value.trim()))return null;
  const ms=new Date(value).getTime();
  return Number.isSafeInteger(ms)?ms:null;
};
const sameAlias=(one,two,normalize=String)=>one==null||two==null||normalize(one)===normalize(two);
const driver=value=>String(value??'').toUpperCase();
const identity=(row,vehicleId)=>{
  if(!row||!sameAlias(row.vehicle_id,row.vehicleId)||!sameAlias(row.driver_key,row.driverKey,driver)||
     !sameAlias(row.shift_date,row.shiftDate)||!sameAlias(row.shift_number,row.shiftNumber))return null;
  const v=String(row.vehicle_id??row.vehicleId??vehicleId);
  if(!v||vehicleId&&v!==String(vehicleId))return null;
  return JSON.stringify([v,driver(row.driver_key??row.driverKey),String(row.shift_date??row.shiftDate??''),String(row.shift_number??row.shiftNumber??'')]);
};
function precise(row){
  const accuracy=finite(row.accuracy),latitude=finite(row.latitude),longitude=finite(row.longitude),speed=finite(row.speed);
  if(accuracy==null||accuracy<=0||accuracy>50||latitude==null||longitude==null||Math.abs(latitude)>90||Math.abs(longitude)>180||
     (latitude===0&&longitude===0)||speed==null||speed<0||speed*3.6>200)return null;
  return {latitude,longitude,speed:speed*3.6};
}
// Prepared once per bounded history window, never per group.
export function prepareTripTimingEvidence(rows,index,chronologyValid,vehicleId,activityAsOf,distanceMeters){
  if(!chronologyValid||!Number.isSafeInteger(activityAsOf))return ()=>null;
  const times=rows.map(timestamp);
  if(times.some((time,i)=>time==null||(i>0&&time<times[i-1])))return ()=>null;
  const ids=new Map();
  for(const row of rows){const id=String(row.id??'');ids.set(id,(ids.get(id)||0)+1);}
  const unique=i=>{
    const id=String(rows[i].id??'');
    return !!id&&ids.get(id)===1&&(i===0||times[i-1]!==times[i])&&(i===times.length-1||times[i+1]!==times[i]);
  };
  return (first,last)=>{
    const start=index.get(first),end=index.get(last),expected=identity(first,vehicleId);
    if(start==null||end==null||end<start||times[end]>activityAsOf)return null;
    const wallMs=times[end]-times[start];
    if(!Number.isSafeInteger(wallMs)||wallMs<0)return null;
    let recognizedDrivingMs=0,recognizedDrivingDistanceMeters=0,verifiedStationaryMs=0,longSampleGapMs=0;
    let cluster=null;
    const flush=()=>{if(cluster&&cluster.count>=3&&cluster.lastTime-cluster.startTime>=MIN_STOP)verifiedStationaryMs+=cluster.lastTime-cluster.startTime;cluster=null;};
    const qualified=i=>expected!==null&&identity(rows[i],vehicleId)===expected&&unique(i);
    const begin=(point,time)=>({first:point,last:point,startTime:time,lastTime:time,count:1,noisy:point.speed>1,maxOffset:0});
    for(let i=start+1;i<=end;i++){
      const dt=times[i]-times[i-1];
      if(dt<=0||!qualified(i-1)||!qualified(i)){flush();continue;}
      if(dt>MAX_GAP){flush();longSampleGapMs+=dt;continue;}
      const a=precise(rows[i-1]),b=precise(rows[i]);
      if(!a||!b){flush();continue;}
      const distance=distanceMeters(a,b),derived=distance*3600/dt;
      if(a.speed>5&&b.speed>5&&distance>=12&&distance<=2000&&derived>5&&derived<=200){
        flush();recognizedDrivingMs+=dt;recognizedDrivingDistanceMeters+=distance;continue;
      }
      if(a.speed>=5||b.speed>=5||distance>45){flush();continue;}
      if(!cluster)cluster=begin(a,times[i-1]);
      const offset=distanceMeters(cluster.first,b),maxOffset=Math.max(cluster.maxOffset,offset);
      const noisy=cluster.noisy||b.speed>1;
      if(offset>45||(noisy&&maxOffset>10)){
        // A broken cluster cannot claim the transition. Start only at this fix.
        flush();cluster=begin(b,times[i]);continue;
      }
      cluster.last=b;cluster.lastTime=times[i];cluster.count++;cluster.noisy=noisy;cluster.maxOffset=maxOffset;
    }
    flush();
    const unclassifiedMs=wallMs-recognizedDrivingMs-verifiedStationaryMs-longSampleGapMs;
    if(!Number.isSafeInteger(unclassifiedMs)||unclassifiedMs<0||!Number.isFinite(recognizedDrivingDistanceMeters))return null;
    return {version:1,wallMs,recognizedDrivingMs,recognizedDrivingDistanceMeters,verifiedStationaryMs,longSampleGapMs,unclassifiedMs};
  };
}
