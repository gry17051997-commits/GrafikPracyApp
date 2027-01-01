// Display only the independently classified additive contract; legacy timing
// is never used as evidence of driving, parking, gaps or speed.
const nonnegativeInt=value=>Number.isSafeInteger(value)&&value>=0;
const endpoint=value=>{
  if(typeof value!=='string')return NaN;
  const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:?\d{2})$/.exec(value);
  if(!match)return NaN;
  const [,y,m,d,h,min,sec]=match;
  const local=new Date(0);local.setUTCFullYear(Number(y),Number(m)-1,Number(d));local.setUTCHours(Number(h),Number(min),Number(sec),0);
  if(local.getUTCFullYear()!==Number(y)||local.getUTCMonth()!==Number(m)-1||local.getUTCDate()!==Number(d)||
     local.getUTCHours()!==Number(h)||local.getUTCMinutes()!==Number(min)||local.getUTCSeconds()!==Number(sec))return NaN;
  return Date.parse(value);
};
const durationKeys=['recognizedDrivingMs','verifiedStationaryMs','longSampleGapMs','unclassifiedMs'];
export function readTripTiming(trip){
  const started=endpoint(trip?.startedAt),ended=endpoint(trip?.endedAt);
  const wallMs=Number.isSafeInteger(ended-started)&&ended>=started?ended-started:null;
  const legacyIncludedSeconds=wallMs!==null&&nonnegativeInt(trip?.durationSeconds)&&trip.durationSeconds<=Math.round(wallMs/1000)?trip.durationSeconds:null;
  const e=trip?.timingEvidence;
  let evidence=null,averageKmh=null;
  if(e?.version===1&&wallMs!==null&&e.wallMs===wallMs&&nonnegativeInt(e.wallMs)&&durationKeys.every(key=>nonnegativeInt(e[key]))&&
    durationKeys.reduce((sum,key)=>sum+e[key],0)===wallMs&&
    (e.verifiedStationaryMs===0||e.verifiedStationaryMs>=600000)&&(e.longSampleGapMs===0||e.longSampleGapMs>120000)&&Number.isFinite(e.recognizedDrivingDistanceMeters)&&e.recognizedDrivingDistanceMeters>=0){
    const speed=e.recognizedDrivingMs>0?e.recognizedDrivingDistanceMeters*3600/e.recognizedDrivingMs:null;
    if((speed===null&&e.recognizedDrivingDistanceMeters===0)||(Number.isFinite(speed)&&speed>5&&speed<=200.0000001&&e.recognizedDrivingDistanceMeters>=12)){
      evidence=e;averageKmh=speed;
    }
  }
  return {wallMs,legacyIncludedSeconds,evidence,averageKmh};
}
export function formatTimingMs(ms){
  if(!nonnegativeInt(ms))return 'brak danych';
  const h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),sec=Math.floor(ms%60000/1000),fraction=ms%1000;
  const seconds=fraction?sec+','+String(fraction).padStart(3,'0')+' s':sec?sec+' s':'';
  return [h?h+' godz.':'',m||h||!seconds?m+' min':'',seconds].filter(Boolean).join(' ');
}
export function formatTripPeriod(trip){
  const start=endpoint(trip?.startedAt),end=endpoint(trip?.endedAt);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return 'Okres pomiarów: brak danych';
  const a=new Date(start),b=new Date(end);
  const date=d=>d.toLocaleDateString('pl-PL',{day:'2-digit',month:'2-digit',year:'numeric'});
  const time=d=>d.toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  return date(a)+' '+time(a)+' – '+(date(a)===date(b)?'':date(b)+' ')+time(b);
}
export function aggregateTripTiming(trips){
  let recognizedDrivingMs=0,timingCount=0,km=0,distanceCount=0;
  for(const trip of trips){
    const {evidence}=readTripTiming(trip);
    if(evidence){recognizedDrivingMs+=evidence.recognizedDrivingMs;timingCount++;}
    if(Number.isFinite(trip.distanceKm)&&trip.distanceKm>=0){km+=trip.distanceKm;distanceCount++;}
  }
  return {count:trips.length,recognizedDrivingMs:timingCount||!trips.length?recognizedDrivingMs:null,timingCount,km:distanceCount||!trips.length?km:null,distanceCount};
}

export function formatRecognizedDistance(meters){
  if(!Number.isFinite(meters)||meters<0)return 'brak danych';
  return meters<1000?Math.round(meters)+' m':(meters/1000).toFixed(2)+' km';
}
