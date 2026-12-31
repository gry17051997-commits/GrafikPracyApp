// Internal test-only HTTP boundary. No production import/bootstrap.
import {createHash} from 'node:crypto';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const noStore=(req,res,next)=>{res.set('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');res.set('Pragma','no-cache');res.set('Expires','0');next();};
const fail=(res,status,error)=>{if(status===503)res.set('Retry-After','2');return res.status(status).json({error});};
const retry=res=>{res.set('Retry-After','2');return res.status(503).json({error:'GPS_TRIP_READ_UNAVAILABLE',retryAfter:2});};
const tripId=v=>typeof v==='string'&&/^trip-[0-9]+$/.test(v);
const scalar=v=>v==null||['string','number','boolean'].includes(typeof v);
const primitiveObject=(o,keys)=>exact(o,keys)&&Object.values(o).every(scalar);
const pointKeys=['id','latitude','longitude','accuracy','altitude','speedKmh','heading','observedAt','receivedAt','driverKey','driverName','driverColor','shiftDate','shiftNumber','shiftStartedAt','shiftEndedAt'];
const stopKeys=['id','startedAt','endedAt','durationSeconds','latitude','longitude','accuracy','estimated'];
const warehouseKeys=['id','type','warehouseName','startedAt','endedAt','durationSeconds','latitude','longitude','vehicleId','driverKey','driverName'];
const timingKeys=['version','wallMs','recognizedDrivingMs','recognizedDrivingDistanceMeters','verifiedStationaryMs','longSampleGapMs','unclassifiedMs'];
const tripScalars=['id','vehicleId','driverKey','driverName','driverColor','shiftDate','shiftNumber','shiftStartedAt','shiftEndedAt','startedAt','endedAt','pointCount','distanceKm','distanceMetersExact','durationSeconds','drivingSeconds','stopSeconds','averageSpeedKmh','averageIncludingStopsKmh','maxSpeedKmh','startWarehouse','endWarehouse','completed','activityStatus'];
function validTrip(t,vehicle,detail){
 const keys=[...tripScalars,'start','end','stops','timingEvidence',...(detail?['points']:[]),
  ...(t?.activityStatus==='recent_open'?['activityAsOf','activityExpiresAt']:[])];
 return exact(t,keys)&&tripId(t.id)&&t.vehicleId===vehicle&&tripScalars.every(k=>scalar(t[k]))&&
  primitiveObject(t.start,['latitude','longitude'])&&primitiveObject(t.end,['latitude','longitude'])&&
  Array.isArray(t.stops)&&t.stops.every(s=>primitiveObject(s,stopKeys))&&
  (t.timingEvidence===null||primitiveObject(t.timingEvidence,timingKeys))&&
  (t.activityStatus!=='recent_open'||Number.isSafeInteger(t.activityAsOf)&&Number.isSafeInteger(t.activityExpiresAt))&&
  (!detail||Array.isArray(t.points)&&t.points.length===t.pointCount&&t.points.every(p=>primitiveObject(p,pointKeys)));
}
const baseKeys=['vehicleId','registration','name','routeCommandPending','routeReviewRequired','routeProjectionContract'];
const validBase=(b,v)=>b.vehicleId===v&&typeof b.registration==='string'&&scalar(b.name)&&
 typeof b.routeCommandPending==='boolean'&&typeof b.routeReviewRequired==='boolean'&&
 ['legacy-v1','suppression-v1'].includes(b.routeProjectionContract)&&
 (b.routeProjectionContract!=='legacy-v1'||!b.routeCommandPending&&!b.routeReviewRequired);
const readErrors={400:'INVALID_TRIP_ID',403:'GPS_VEHICLE_FORBIDDEN',410:'TRIP_HIDDEN'};
const matchOk=m=>exact(m,['matchedSegments','matched'])&&typeof m.matched==='boolean'&&Array.isArray(m.matchedSegments)&&
 m.matched===(m.matchedSegments.length>0)&&m.matchedSegments.every(s=>Array.isArray(s)&&s.length>=2&&s.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)));
export function mountProjectedTripReadHttp(app,{auth,rate,slot,ready,reads,matcher}={}){
 if(!app||[auth,rate,slot,ready,reads?.list,reads?.detail,matcher].some(f=>typeof f!=='function'))throw Error('GPS_PROJECTED_HTTP_NOT_READY');
 const base='/api/gps/:vehicleId/trips';
 const wrap=detail=>slot(async(req,res)=>{
  try{
   if(await ready()!==true)return retry(res);
   const v=String(req.params.vehicleId||''),id=detail?String(req.params.tripId||''):null;
   const result=detail?await reads.detail(req.user,v,id):await reads.list(req.user,v,req.query?.range);
   const b=result?.body,status=result?.status;
   if(status!==200){
    if(status===503&&exact(b,['error'])&&b.error==='GPS_TRIP_READ_UNAVAILABLE')return retry(res);
    if(status===413&&detail&&exact(b,['error','pointCount','maxPoints'])&&b.error==='GPS_TRIP_DETAIL_TOO_LARGE'&&
       Number.isSafeInteger(b.pointCount)&&b.pointCount>40000&&b.maxPoints===40000)return res.status(413).json(b);
    if(exact(b,['error'])&&(status===404&&['VEHICLE_NOT_FOUND','TRIP_NOT_FOUND'].includes(b.error)||readErrors[status]===b.error))return fail(res,status,b.error);
    return retry(res);
   }
   if(!exact(b,[...baseKeys,...(detail?['trip']:['range','trips','warehouseStops'])])||!validBase(b,v))return retry(res);
   if(detail){
    if(!validTrip(b.trip,v,true)||b.trip.id!==id)return retry(res);
    if(req.query?.matched==='1'){
      const matched=await matcher(b.trip.points.map(p=>({...p,observed_at:p.observedAt})),{vehicleId:v,tripId:id});
      if(!matchOk(matched))return retry(res);
      return res.json({...b,matchedSegments:matched.matchedSegments,matched:matched.matched});
    }
   }else if(b.range!==(req.query?.range==='older'?'older':'recent')||!Array.isArray(b.trips)||!b.trips.every(t=>validTrip(t,v,false))||
      !Array.isArray(b.warehouseStops)||!b.warehouseStops.every(s=>primitiveObject(s,warehouseKeys)&&s.vehicleId===v))return retry(res);
   return res.json(b);
  }catch{return retry(res);}
 });
 app.get(base,noStore,auth,rate,wrap(false));
 app.get(base+'/:tripId',noStore,auth,rate,wrap(true));
}

const clearErrors={400:'ROUTE_COMMAND_CONTEXT_INVALID',403:'ADMIN_REQUIRED',404:'VEHICLE_NOT_FOUND',409:'ROUTE_COMMAND_PENDING',503:'ROUTE_COMMAND_UNAVAILABLE'};
export function mountLegacyTripClearHttp(app,{auth,admin,rate,slot,ready,clear}={}){
 if(!app||[auth,admin,rate,slot,ready,clear].some(f=>typeof f!=='function'))throw Error('GPS_CLEAR_HTTP_NOT_READY');
 const base='/api/gps/:vehicleId/trips';
 const handle=slot(async(req,res)=>{
  const raw=req.headers?.authorization,token=typeof raw==='string'&&raw.startsWith('Bearer ')?raw.slice(7).trim():'';
  if(!token||!req.user?.id)return fail(res,401,'AUTH_REQUIRED');
  if(req.user.role!=='admin'||req.user.disabled!==false)return fail(res,403,'ADMIN_REQUIRED');
  try{
   if(await ready()!==true)return fail(res,503,'ROUTE_COMMAND_UNAVAILABLE');
   const vehicleId=String(req.params.vehicleId||''),method=req.method;
   const result=await clear({actorId:req.user.id,tokenHash:createHash('sha256').update(token).digest('hex'),vehicleId,method});
   const b=result?.body,status=result?.status;
   if(status!==200){
    if(exact(b,['error'])&&clearErrors[status]===b.error)return fail(res,status,b.error);
    return fail(res,503,'ROUTE_COMMAND_UNAVAILABLE');
   }
   if(!exact(b,['ok','deletedCount','vehicleId','method'])||b.ok!==true||b.vehicleId!==vehicleId||b.method!==method||
      !Number.isSafeInteger(b.deletedCount)||b.deletedCount<0)return fail(res,503,'ROUTE_COMMAND_UNAVAILABLE');
   res.set('X-GPS-History-Clear','v1');return res.json(b);
  }catch{return fail(res,503,'ROUTE_COMMAND_UNAVAILABLE');}
 });
 app.post(base+'/clear',noStore,auth,admin,rate,handle);
 app.delete(base,noStore,auth,admin,rate,handle);
}
