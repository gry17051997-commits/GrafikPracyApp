import {findNearestWarehouse} from '../GrafikPracy_Final/warehouseLocations.js';
import {prepareTripTimingEvidence} from './tripTimingEvidence.js';

const TRIP_GAP_MS = 45 * 60 * 1000;
const WAREHOUSE_STOP_SPLIT_MS = 10 * 60 * 1000;
const MIN_TRIP_STOP_MS = 10 * 60 * 1000;
const MAX_SEGMENT_GAP_MS = 2 * 60 * 1000;
const MAX_WAREHOUSE_SAMPLE_GAP_MS = 30 * 60 * 1000;
const MIN_MOVING_SPEED_KMH = 5;
const MIN_TRIP_DISTANCE_METERS = 500;
const MAX_POINT_ACCURACY_METERS = 50;
const ACTIVITY_FRESH_MS = 180000;
const DRIVER_NAMES = {P:'Paweł',M:'Mateusz',L:'Łukasz'};

const asMillis = value => {
  const result = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
};
const numeric = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const speedKmh = value => {
  const speed = numeric(value);
  if (speed == null || speed < 0) return null;
  const kmh = speed * 3.6;
  return kmh <= 200 ? kmh : null;
};
const radians = value => value * Math.PI / 180;

export function distanceMeters(a,b) {
  if(!a||!b)return 0;
  const lat1=numeric(a.latitude),lon1=numeric(a.longitude);
  const lat2=numeric(b.latitude),lon2=numeric(b.longitude);
  if([lat1,lon1,lat2,lon2].some(value=>value==null))return 0;
  const dLat=radians(lat2-lat1),dLon=radians(lon2-lon1);
  const h=Math.sin(dLat/2)**2+Math.cos(radians(lat1))*Math.cos(radians(lat2))*Math.sin(dLon/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
}

function orderedRows(rows) {
  return (Array.isArray(rows)?rows:[])
    .filter(row=>row&&row.id!=null&&asMillis(row.observed_at)!=null
      &&Number.isFinite(Number(row.latitude))&&Number.isFinite(Number(row.longitude)))
    .slice()
    .sort((a,b)=>asMillis(a.observed_at)-asMillis(b.observed_at)||Number(a.id)-Number(b.id));
}

const usableFix=row=>numeric(row.accuracy)==null||numeric(row.accuracy)<=MAX_POINT_ACCURACY_METERS;
const validRows=rows=>orderedRows(rows).filter(usableFix);

// The API scopes rows to one vehicle. Keep coarse fixes out of route metrics.
function detectTripStops(raw,first,last,warehouseGeo,vehicleId) {
  const identity=row=>JSON.stringify([String(row.vehicle_id??row.vehicleId??vehicleId),
    String(row.driver_key??row.driverKey??'').toUpperCase(),
    String(row.shift_date??row.shiftDate??''),String(row.shift_number??row.shiftNumber??'')]);
  const tripIdentity=identity(raw[first]);
  const stops=[];
  let start=null,best=null,previous=null,count=0,estimated=false,noisySpeed=false,maxOffset=0;
  function flush(){
    if(count>=3 && previous.time-start.time>=MIN_TRIP_STOP_MS && (!noisySpeed||maxOffset<=10) &&
       !findNearestWarehouse(start,warehouseGeo) && !findNearestWarehouse(best,warehouseGeo)){
      stops.push({id:'stop-'+start.id,startedAt:new Date(start.time).toISOString(),
        endedAt:new Date(previous.time).toISOString(),durationSeconds:Math.floor((previous.time-start.time)/1000),
        latitude:best.latitude,longitude:best.longitude,accuracy:best.accuracy,estimated});
    }
    start=best=previous=null;
    count=0;estimated=false;noisySpeed=false;maxOffset=0;
  }
  for(let i=first;i<=last;i++){
    const row=raw[i];
    const speed=speedKmh(row.speed),accuracy=numeric(row.accuracy);
    const latitude=numeric(row.latitude),longitude=numeric(row.longitude);
    if(speed==null||speed>=MIN_MOVING_SPEED_KMH||identity(row)!==tripIdentity||accuracy==null||accuracy<=0||accuracy>100||
       latitude==null||longitude==null||Math.abs(latitude)>90||Math.abs(longitude)>180||
       (latitude===0&&longitude===0)||row.observed_at==null||
       (vehicleId && String(row.vehicle_id??row.vehicleId??vehicleId)!==String(vehicleId))){
      flush();continue;
    }
    const p={id:row.id,time:asMillis(row.observed_at),latitude,longitude,accuracy};
    const gap=previous?p.time-previous.time:0;
    if(start&&(gap>1800000||distanceMeters(start,p)>45||
       distanceMeters(best,p)>45))flush();
    if(!start)start=p;
    // At low non-zero speed require a tighter cluster to exclude crawling traffic.
    if(speed>1)noisySpeed=true;
    maxOffset=Math.max(maxOffset,distanceMeters(start,p));
    if(!best||accuracy<best.accuracy)best=p;
    if(accuracy>50||(previous&&gap>MAX_SEGMENT_GAP_MS))estimated=true;
    if(!previous||gap>0)count++;
    previous=p;
  }
  flush();
  return stops;
}

function pointView(row) {
  return {
    id:String(row.id),
    latitude:Number(row.latitude),
    longitude:Number(row.longitude),
    accuracy:numeric(row.accuracy),
    altitude:numeric(row.altitude),
    speedKmh:speedKmh(row.speed),
    heading:numeric(row.heading),
    observedAt:new Date(row.observed_at).toISOString(),
    receivedAt:row.received_at?new Date(row.received_at).toISOString():null,
    driverKey:String(row.driver_key||row.driverKey||'').toUpperCase()||null,
    driverName:row.driver_name||row.driverName||null,
    driverColor:row.driver_color||row.driverColor||null,
    shiftDate:row.shift_date?String(row.shift_date).slice(0,10):(row.shiftDate||null),
    shiftNumber:row.shift_number==null?(row.shiftNumber==null?null:Number(row.shiftNumber)):Number(row.shift_number),
    shiftStartedAt:row.shift_started_at?new Date(row.shift_started_at).toISOString():(row.shiftStartedAt||null),
    shiftEndedAt:row.shift_ended_at?new Date(row.shift_ended_at).toISOString():(row.shiftEndedAt||null)
  };
}

function summarizeTrip(rows,vehicleId,includePoints,driverKey='',excludedWarehouseStopSeconds=0) {
  // Lists and oversized details need exactly the same metrics without retaining
  // a second array of every formatted point. Keep only the endpoints and previous fix.
  const points=includePoints?[]:null;
  let first=null,last=null;
  let distance=0,drivingMs=0,maxSpeed=0,speedSum=0,speedCount=0;
  let previous=null;
  for(const row of rows){
    const point=pointView(row);
    if(!first)first=point;
    last=point;
    if(points)points.push(point);
    if(point.speedKmh!=null){
      maxSpeed=Math.max(maxSpeed,point.speedKmh);
      if(point.speedKmh>MIN_MOVING_SPEED_KMH){speedSum+=point.speedKmh;speedCount++;}
    }
    if(previous){
      const a=asMillis(previous.observedAt),b=asMillis(point.observedAt);
      const dt=b-a,segmentDistance=distanceMeters(previous,point);
      const derivedSpeed=dt>0?segmentDistance/(dt/1000)*3.6:Infinity;
      const validSegment=dt>0&&dt<=MAX_SEGMENT_GAP_MS&&segmentDistance<=2000&&derivedSpeed<=200;
      const measuredMoving=(previous.speedKmh??0)>MIN_MOVING_SPEED_KMH||(point.speedKmh??0)>MIN_MOVING_SPEED_KMH;
      const inferredMoving=previous.speedKmh==null&&point.speedKmh==null&&derivedSpeed>MIN_MOVING_SPEED_KMH;
      if(validSegment&&(measuredMoving||inferredMoving)){
        distance+=segmentDistance;
        drivingMs+=dt;
      }
    }
    previous=point;
  }
  const startMs=asMillis(first.observedAt),endMs=asMillis(last.observedAt);
  const elapsedSeconds=Math.max(0,Math.round((endMs-startMs)/1000)-Math.max(0,Number(excludedWarehouseStopSeconds)||0));
  const drivingSeconds=Math.min(elapsedSeconds,Math.round(drivingMs/1000));
  const distanceKm=distance/1000;
  const movingAverage=drivingSeconds>0?distanceKm/(drivingSeconds/3600):(speedCount?speedSum/speedCount:0);
  const wholeAverage=elapsedSeconds>0?distanceKm/(elapsedSeconds/3600):0;
  const trip={
    id:`trip-${first.id}`,
    vehicleId,
    driverKey:driverKey||first.driverKey,
    driverName:first.driverName||DRIVER_NAMES[driverKey]||'Nieprzypisany',
    driverColor:first.driverColor||null,
    shiftDate:first.shiftDate,
    shiftNumber:first.shiftNumber,
    shiftStartedAt:first.shiftStartedAt,
    shiftEndedAt:first.shiftEndedAt,
    startedAt:first.observedAt,
    endedAt:last.observedAt,
    start:{latitude:first.latitude,longitude:first.longitude},
    end:{latitude:last.latitude,longitude:last.longitude},
    pointCount:rows.length,
    distanceKm:Number(distanceKm.toFixed(2)),
    distanceMetersExact:distance,
    durationSeconds:elapsedSeconds,
    drivingSeconds,
    stopSeconds:Math.max(0,elapsedSeconds-drivingSeconds),
    averageSpeedKmh:Number(movingAverage.toFixed(1)),
    averageIncludingStopsKmh:Number(wholeAverage.toFixed(1)),
    maxSpeedKmh:Number(maxSpeed.toFixed(1)),
    stops:[]
  };
  if(points)trip.points=points;
  return trip;
}

/** Build independent warehouse dwell events. The ten-minute dwell is not part of a trip leg. */
export function buildWarehouseStops(rows,{warehouseGeo={},minimumStopMs=WAREHOUSE_STOP_SPLIT_MS}={}) {
  const valid=validRows(rows);
  const stops=[];
  let cluster=[],warehouse=null,previous=null;
  const flush=()=>{
    if(cluster.length>=2){
      const start=asMillis(cluster[0].observed_at),end=asMillis(cluster[cluster.length-1].observed_at);
      if(start!=null&&end-start>=minimumStopMs){
        const first=cluster[0],last=cluster[cluster.length-1];
        const match=findNearestWarehouse(first,warehouseGeo);
        if(match)stops.push({
          id:`warehouse-stop-${first.id}`,
          type:'warehouse_stop',
          warehouseName:match.name,
          startedAt:new Date(start).toISOString(),
          endedAt:new Date(end).toISOString(),
          durationSeconds:Math.round((end-start)/1000),
          latitude:Number(first.latitude),
          longitude:Number(first.longitude),
          vehicleId:'',
          driverKey:String(first.driver_key||first.driverKey||'').toUpperCase()||null,
          driverName:first.driver_name||first.driverName||null
        });
      }
    }
    cluster=[];warehouse=null;
  };
  for(const row of valid){
    const match=findNearestWarehouse(row,warehouseGeo);
    const t=asMillis(row.observed_at),pt=previous?asMillis(previous.observed_at):null;
    const dt=pt==null?0:t-pt;
    const movement=previous&&dt>0&&dt<=MAX_WAREHOUSE_SAMPLE_GAP_MS?distanceMeters(previous,row):Infinity;
    const measured=speedKmh(row.speed);
    const stationary=measured!=null?measured<=MIN_MOVING_SPEED_KMH:(movement<=12);
    const sameWarehouse=!!match&&!!warehouse&&match.name===warehouse.name;
    if(!match||!stationary||(cluster.length&&(!sameWarehouse||dt>MAX_WAREHOUSE_SAMPLE_GAP_MS)))flush();
    if(match&&stationary){
      if(!cluster.length)warehouse=match;
      cluster.push(row);
    }
    previous=row;
  }
  flush();
  return stops.reverse();
}

/**
 * Split history into warehouse-to-warehouse legs.
 * A leg is completed only after a stationary dwell of at least ten minutes at a different warehouse.
 * A dwell at the origin warehouse is shown separately and excluded from route time, but does not complete the leg.
 * With requireWarehouseEndpoints=true, legs starting outside a known warehouse are excluded
 * unless allowOutsideWarehouseTrips is enabled. That opt-in preserves the warehouse rules
 * and completes an outside-origin leg only at the start of a confirmed stationary dwell.
 */
export function buildTrips(rows,{
  vehicleId='',
  includePoints=false,
  gapMs=TRIP_GAP_MS,
  stationarySplitMs=30*60*1000,
  warehouseStopSplitMs=WAREHOUSE_STOP_SPLIT_MS,
  warehouseGeo={},
  requireWarehouseEndpoints=false,
  allowOutsideWarehouseTrips=false,
  detailTripId=null,
  maxDetailPoints=40000,
  activityAsOf=Date.now(),
  recentWindow=true,
  onSuppressionProof=null,
  suppressionProofTripIds=null,
  suppressionMembershipLimit=0
}={}) {
  const raw=orderedRows(rows);
  const valid=raw.filter(usableFix);
  const index=new Map(raw.map((row,i)=>[row,i]));
  const groups=[];
  const isAtWarehouse=point=>!!findNearestWarehouse(point,warehouseGeo);
  let current=[],stationary=[],previous=null,splitAfterWarehouseStop=false;
  let stationaryWarehouseStopHandled=false,excludeCurrentStationaryStop=false,currentExcludedStopSeconds=0;
  let outsideCandidate=null,splitAfterOutsideStop=false,outsideDepartureAnchor=null;
  const collectSuppressionProof=typeof onSuppressionProof==='function';
  // Only an actual, fully-reset identity transition is a supported left
  // boundary in this staging proof. Other origins stay unverified.
  let leftBoundary=null;
  // The SQL window can contain 120k rows. A spread call may exceed V8's
  // maximum arguments before a large legitimate segment can be summarized.
  const appendStationary=(count=stationary.length)=>{
    for(let i=0;i<count;i++)current.push(stationary[i]);
  };
  const flush=(completedOutside=false,closure=null)=>{if(current.length)groups.push({rows:current,excludedStopSeconds:currentExcludedStopSeconds,completedOutside,leftBoundary,closure});current=[];currentExcludedStopSeconds=0;leftBoundary=null;};
  const stationaryDuration=()=>stationary.length<2?0:
    asMillis(stationary[stationary.length-1].observed_at)-asMillis(stationary[0].observed_at);
  const isWarehouseStop=()=>stationary.length>=2
    &&stationaryDuration()>=warehouseStopSplitMs
    &&isAtWarehouse(stationary[0]);
  let classifiedOrigin=null,classifiedOutside=false;
  const outsideOrigin=()=>{
    if(!allowOutsideWarehouseTrips||!current.length)return false;
    if(current[0]!==classifiedOrigin){classifiedOrigin=current[0];classifiedOutside=!isAtWarehouse(classifiedOrigin);}
    return classifiedOutside;
  };
  const isObservedStationary=row=>{
    const speed=speedKmh(row.speed),accuracy=numeric(row.accuracy);
    const lat=numeric(row.latitude),lon=numeric(row.longitude);
    return speed!=null&&speed<MIN_MOVING_SPEED_KMH&&accuracy!=null&&accuracy>0&&accuracy<=MAX_POINT_ACCURACY_METERS&&
      lat!=null&&lon!=null&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&(lat!==0||lon!==0)&&
      (!vehicleId||String(row.vehicle_id??row.vehicleId??vehicleId)===String(vehicleId));
  };
  // The legacy warehouse completion boolean is intentionally unchanged. A
  // completed activity label needs positive destination dwell evidence anchored
  // to the final fix of this leg, including raw samples excluded by the flush.
  // Never re-anchor on a later stop across a gap, invalid fix or identity change.
  // Segmentation deliberately discards structurally invalid input. For proof,
  // keep such observations as barriers rather than bridging over them.
  let evidenceRows=raw,evidenceIndex=index,evidenceChronologyValid=true;
  if(Array.isArray(rows)&&raw.length!==rows.length){
    evidenceChronologyValid=rows.every(row=>row&&row.observed_at!=null&&asMillis(row.observed_at)!=null);
    if(evidenceChronologyValid){
      evidenceRows=rows.slice().sort((a,b)=>asMillis(a.observed_at)-asMillis(b.observed_at)||Number(a.id)-Number(b.id));
      evidenceIndex=new Map(evidenceRows.map((row,i)=>[row,i]));
    }
  }
  const timingEvidenceFor=prepareTripTimingEvidence(evidenceRows,evidenceIndex,evidenceChronologyValid,vehicleId,activityAsOf,distanceMeters);
  const verifiedArrivalDwell=(last,destinationWarehouse)=>{
    if(!Number.isSafeInteger(activityAsOf)||!evidenceChronologyValid)return null;
    const sameIdentity=row=>
      String(row.driver_key||row.driverKey||'').toUpperCase()===String(last.driver_key||last.driverKey||'').toUpperCase()&&
      String(row.shift_date||'')===String(last.shift_date||'')&&
      String(row.shift_number||'')===String(last.shift_number||'')&&
      String(row.vehicle_id??row.vehicleId??vehicleId)===String(last.vehicle_id??last.vehicleId??vehicleId);
    const trustworthy=row=>{
      const at=asMillis(row.observed_at);
      const realNumber=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&numeric(value)!=null;
      return row.id!=null&&String(row.id)!==''&&row.observed_at!=null&&at!=null&&at<=activityAsOf&&sameIdentity(row)&&
        [row.speed,row.accuracy,row.latitude,row.longitude].every(realNumber)&&isObservedStationary(row)&&
        (row.vehicle_id==null||row.vehicleId==null||String(row.vehicle_id)===String(row.vehicleId))&&
        (!destinationWarehouse||findNearestWarehouse(row,warehouseGeo)?.name===destinationWarehouse);
    };
    if(!trustworthy(last))return null;
    const start=evidenceIndex.get(last),startTime=asMillis(last.observed_at);
    const observedIds=new Set([String(last.id)]);
    let previous=last,previousTime=startTime,distinct=1,noisy=speedKmh(last.speed)>1,maxOffset=0;
    for(let i=start+1;i<evidenceRows.length;i++){
      const row=evidenceRows[i];if(!trustworthy(row)||observedIds.has(String(row.id)))return null;
      observedIds.add(String(row.id));
      const at=asMillis(row.observed_at),gap=at-previousTime;
      const offset=distanceMeters(last,row);maxOffset=Math.max(maxOffset,offset);
      noisy=noisy||speedKmh(row.speed)>1;
      if(gap<=0||gap>MAX_SEGMENT_GAP_MS||offset>45||distanceMeters(previous,row)>45||(noisy&&maxOffset>10))return null;
      distinct++;previous=row;previousTime=at;
      if(distinct>=3&&at-startTime>=MIN_TRIP_STOP_MS)return row;
    }
    return null;
  };
  const resetOutside=()=>{outsideCandidate=null;splitAfterOutsideStop=false;outsideDepartureAnchor=null;};
  // Completing a route is stronger evidence than displaying an estimated stop marker.
  // Require recurring precise fixes with known stationary speeds and no telemetry gap.
  const observeOutsideStop=row=>{
    if(!isObservedStationary(row)){outsideCandidate=null;return false;}
    const t=asMillis(row.observed_at),noisy=speedKmh(row.speed)>1;
    const old=outsideCandidate;
    const offset=old?distanceMeters(old.first,row):0;
    const gap=old?t-old.lastTime:0;
    const maxOffset=old?Math.max(old.maxOffset,offset):0;
    if(!old||gap>MAX_SEGMENT_GAP_MS||index.get(row)!==index.get(old.last)+1||offset>45||
       distanceMeters(old.last,row)>45||((old.noisy||noisy)&&maxOffset>10)){
      outsideCandidate={first:row,last:row,lastTime:t,count:1,noisy,maxOffset:0};
      return false;
    }
    old.last=row;old.lastTime=t;old.noisy=old.noisy||noisy;old.maxOffset=maxOffset;
    if(gap>0)old.count++;
    return old.count>=3&&t-asMillis(old.first.observed_at)>=MIN_TRIP_STOP_MS;
  };

  for(const row of valid){
    const rowDriver=String(row.driver_key||row.driverKey||'').toUpperCase();
    const previousDriver=previous?String(previous.driver_key||previous.driverKey||'').toUpperCase():rowDriver;
    const sameShift=!!previous&&previous.shift_date!=null&&row.shift_date!=null
      &&previous.shift_number!=null&&row.shift_number!=null
      &&String(previous.shift_date).slice(0,10)===String(row.shift_date).slice(0,10)
      &&String(previous.shift_number)===String(row.shift_number);
    if(!previous){current=[row];previous=row;continue;}
    if(rowDriver!==previousDriver
      ||String(previous.shift_date||'')!==String(row.shift_date||'')
      ||String(previous.shift_number||'')!==String(row.shift_number||'')){
      if(stationary.length&&!splitAfterWarehouseStop){
        if(excludeCurrentStationaryStop)currentExcludedStopSeconds+=Math.round(stationaryDuration()/1000);
        appendStationary();
      }
      flush();stationary=[];splitAfterWarehouseStop=false;stationaryWarehouseStopHandled=false;excludeCurrentStationaryStop=false;
      resetOutside();
      if(collectSuppressionProof)leftBoundary={kind:'identity_reset',prior:previous,first:row};
      current=[row];previous=row;continue;
    }
    const previousTime=asMillis(previous.observed_at),rowTime=asMillis(row.observed_at);
    const gap=previousTime==null?0:rowTime-previousTime;
    if(gap>gapMs&&!sameShift&&(!requireWarehouseEndpoints||outsideOrigin()||splitAfterOutsideStop)){
      if(stationary.length&&!splitAfterWarehouseStop){
        if(excludeCurrentStationaryStop)currentExcludedStopSeconds+=Math.round(stationaryDuration()/1000);
        if(stationaryDuration()<stationarySplitMs||excludeCurrentStationaryStop)appendStationary();
      }
      flush();stationary=[];splitAfterWarehouseStop=false;stationaryWarehouseStopHandled=false;excludeCurrentStationaryStop=false;
      resetOutside();
      current=[row];previous=row;continue;
    }
    const movement=gap>0&&gap<=MAX_SEGMENT_GAP_MS?distanceMeters(previous,row):0;
    const measuredSpeed=speedKmh(row.speed);
    const isMoving=measuredSpeed!=null?measuredSpeed>MIN_MOVING_SPEED_KMH:movement>=12;
    if(isMoving){
      if(stationary.length){
        if(!splitAfterWarehouseStop){
          if(excludeCurrentStationaryStop)currentExcludedStopSeconds+=Math.round(stationaryDuration()/1000);
          appendStationary();
        }else if(splitAfterOutsideStop){
          // Do not connect a new movement to an old, unobserved location after a gap.
          current=outsideDepartureAnchor&&rowTime-asMillis(outsideDepartureAnchor.observed_at)<=MAX_SEGMENT_GAP_MS?[outsideDepartureAnchor]:[];
        }else current=[stationary[stationary.length-1]];
        stationary=[];
        stationaryWarehouseStopHandled=false;
        excludeCurrentStationaryStop=false;
      }
      resetOutside();
      splitAfterWarehouseStop=false;
      current.push(row);
    }else if(current.length||stationary.length){
      if(splitAfterOutsideStop){
        if(isObservedStationary(row))outsideDepartureAnchor=row;
        // The arriving leg is already closed; only the departure anchor matters.
        stationary=[row];
        previous=row;
        continue;
      }
      stationary.push(row);
      if(!splitAfterWarehouseStop&&outsideOrigin()){
        // The leg arrived from outside warehouses. Complete only on measured dwell,
        // even if its destination happens to be a warehouse. Never split a warehouse-origin leg here.
        if(observeOutsideStop(row)){
          const firstStopIndex=stationary.indexOf(outsideCandidate.first);
          appendStationary(firstStopIndex+1);
          flush(true,collectSuppressionProof?{kind:'outside_dwell',row}:null);
          stationary=[row];
          splitAfterWarehouseStop=true;
          splitAfterOutsideStop=true;
          outsideDepartureAnchor=row;
          outsideCandidate=null;
        }
      }else if(!splitAfterWarehouseStop&&!stationaryWarehouseStopHandled&&isWarehouseStop()){
        stationaryWarehouseStopHandled=true;
        const stopWarehouse=findNearestWarehouse(stationary[0],warehouseGeo)?.name||null;
        const startWarehouse=current.length?findNearestWarehouse(current[0],warehouseGeo)?.name||null:null;
        if(!startWarehouse||stopWarehouse!==startWarehouse){
          // A different warehouse completes the arriving leg at the first stationary fix.
          if(current.length)current.push(stationary[0]);
          flush(false,collectSuppressionProof?{kind:'warehouse_dwell',row}:null);
          splitAfterWarehouseStop=true;
        }else if(current.length<=1){
          // The first warehouse dwell is the trip origin; begin the route after the dwell.
          current=[stationary[stationary.length-1]];
          currentExcludedStopSeconds=0;
          splitAfterWarehouseStop=true;
        }else if(!current.some(point=>findNearestWarehouse(point,warehouseGeo)?.name!==stopWarehouse)){
          // The history query may start with a warehouse dwell and a few noisy
          // fixes around its boundary. Do not retain those as the route origin.
          current=[stationary[stationary.length-1]];
          currentExcludedStopSeconds=0;
          splitAfterWarehouseStop=true;
        }else{
          // A dwell at the same warehouse as the trip origin is visible as an event,
          // but does not complete the trip. Exclude its full duration when the cluster ends.
          excludeCurrentStationaryStop=true;
        }
      }
    }
    previous=row;
  }
  if(stationary.length&&!splitAfterWarehouseStop){
    if(excludeCurrentStationaryStop)currentExcludedStopSeconds+=Math.round(stationaryDuration()/1000);
    appendStationary();
  }
  if(current.length)groups.push({rows:current,excludedStopSeconds:currentExcludedStopSeconds,completedOutside:false,openTail:true,leftBoundary});
  // Select only after full, identical segmentation to preserve list/detail IDs.
  // The cap limits serialized point materialization, never truncates the route or its metrics.
  const pointLimit=Number.isSafeInteger(maxDetailPoints)&&maxDetailPoints>=0?Math.min(maxDetailPoints,40000):40000;
  return groups
    .filter(group=>group.rows.length>=2)
    .filter(group=>detailTripId==null||`trip-${String(group.rows[0].id)}`===detailTripId)
    .map(group=>{
      const first=group.rows[0],last=group.rows[group.rows.length-1];
      const pointsOmitted=detailTripId!=null&&includePoints&&group.rows.length>pointLimit;
      const trip=summarizeTrip(group.rows,vehicleId,includePoints&&!pointsOmitted,String(first.driver_key||first.driverKey||'').toUpperCase(),group.excludedStopSeconds);
      if(pointsOmitted)trip.pointsOmitted=true;
      trip.stops=detectTripStops(raw,index.get(first),index.get(last),warehouseGeo,vehicleId);
      const startWarehouse=findNearestWarehouse(trip.start,warehouseGeo)?.name||null;
      const endWarehouse=findNearestWarehouse(trip.end,warehouseGeo)?.name||null;
      const completed=allowOutsideWarehouseTrips&&!startWarehouse?group.completedOutside:!!endWarehouse&&endWarehouse!==startWarehouse;
      // Do not promote earlier groups or a hidden successor to a current route.
      // Liveness requires a trustworthy actual latest observation; it is not completion.
      const observed=asMillis(last.observed_at),accuracy=numeric(last.accuracy);
      const lat=numeric(last.latitude),lon=numeric(last.longitude);
      const sameVehicle=!vehicleId||String(last.vehicle_id??last.vehicleId??vehicleId)===String(vehicleId);
      const recentOpen=!completed&&recentWindow===true&&group.openTail===true&&last===raw[raw.length-1]&&
        last===valid[valid.length-1]&&sameVehicle&&accuracy!=null&&accuracy>0&&accuracy<=MAX_POINT_ACCURACY_METERS&&
        lat!=null&&lon!=null&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&(lat!==0||lon!==0)&&
        Number.isSafeInteger(activityAsOf)&&observed!=null&&activityAsOf>=observed&&activityAsOf-observed<=ACTIVITY_FRESH_MS;
      const outsideCompleted=allowOutsideWarehouseTrips&&!startWarehouse;
      const arrivalWitness=completed?verifiedArrivalDwell(last,outsideCompleted?null:endWarehouse):null;
      const verifiedCompleted=arrivalWitness!=null;
      const activityStatus=verifiedCompleted?'completed':recentOpen?'recent_open':'historical_unconfirmed';
      if(collectSuppressionProof&&(!suppressionProofTripIds||suppressionProofTripIds.has(trip.id))){
        const validBoundaryFix=row=>{
          if(!row||!evidenceChronologyValid||!Number.isSafeInteger(activityAsOf))return false;
          const time=asMillis(row.observed_at),accuracy=numeric(row.accuracy);
          const lat=numeric(row.latitude),lon=numeric(row.longitude);
          const realNumber=value=>(typeof value==='number'||typeof value==='string'&&value.trim()!=='')&&numeric(value)!=null;
          return [row.speed,row.accuracy,row.latitude,row.longitude].every(realNumber)&&time!=null&&time<=activityAsOf&&accuracy!=null&&accuracy>0&&accuracy<=MAX_POINT_ACCURACY_METERS&&
            lat!=null&&lon!=null&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&(lat!==0||lon!==0)&&
            speedKmh(row.speed)!=null&&row.id!=null&&String(row.id)!==''&&
            (!vehicleId||String(row.vehicle_id??row.vehicleId??vehicleId)===String(vehicleId))&&
            (row.vehicle_id==null||row.vehicleId==null||String(row.vehicle_id)===String(row.vehicleId));
        };
        const position=evidenceIndex.get(first),left=group.leftBoundary;
        // An arbitrary raw neighbor, or a skipped invalid/coarse observation
        // between a valid predecessor and this group, is not a trusted reset.
        const leftVerified=left?.kind==='identity_reset'&&left.first===first&&position>0&&
          evidenceRows[position-1]===left.prior&&validBoundaryFix(left.prior)&&validBoundaryFix(first)&&
          String(left.prior.id)!==String(first.id)&&asMillis(left.prior.observed_at)<asMillis(first.observed_at);
        const pointIdTime=row=>({id:String(row.id),observedAt:new Date(row.observed_at).toISOString()});
        onSuppressionProof({tripId:trip.id,left:leftVerified?pointIdTime(left.prior):null,
          right:arrivalWitness?pointIdTime(arrivalWitness):null,
          closure:group.closure&&validBoundaryFix(group.closure.row)?{kind:group.closure.kind,...pointIdTime(group.closure.row)}:null,
          ...(suppressionMembershipLimit>0?{members:group.rows.length<=suppressionMembershipLimit?group.rows.map(pointIdTime):null}:{})});
      }
      return {...trip,startWarehouse,endWarehouse,completed,activityStatus,timingEvidence:timingEvidenceFor(first,last),
        ...(recentOpen?{activityAsOf,activityExpiresAt:observed+ACTIVITY_FRESH_MS}:{})};
    })
    .filter(trip=>trip.distanceMetersExact>=MIN_TRIP_DISTANCE_METERS)
    .filter(trip=>!requireWarehouseEndpoints||allowOutsideWarehouseTrips||!!trip.startWarehouse)
    .reverse();
}

