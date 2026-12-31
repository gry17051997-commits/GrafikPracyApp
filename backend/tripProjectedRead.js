// Internal candidate only; not mounted in production. Ordinary authorization
// is supplied by the existing authenticated read path, never by client input.
import {buildTrips,buildWarehouseStops} from './tripHistory.js';
import {getSuppressionGeneratorRevision,readSuppressionContext} from './tripSuppressionPreview.js';
import {readCommandGate} from './tripSuppressionCommand.js';
import {fetchProjection} from './tripSuppressionWrite.js';
const MAX_DETAIL=40000;
const fail=(status,error)=>({status,body:{error}});
const rowsFor=async(query,vehicleId,older)=>(await query(`SELECT id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at FROM gps_history
 WHERE vehicle_id=$1 AND observed_at>=CASE WHEN $2::boolean THEN NOW()-INTERVAL '400 days' ELSE NOW()-INTERVAL '30 days' END
 AND observed_at<CASE WHEN $2::boolean THEN NOW()-INTERVAL '30 days' ELSE 'infinity'::timestamptz END
 ORDER BY observed_at DESC,id DESC LIMIT 120000`,[vehicleId,older])).rows;
export function createProjectedTripReads({tripReadDb,canReadGpsVehicle}){
  const read=async(user,vehicleId,{older=false,detailTripId=null}={})=>{
    try{
      return await tripReadDb.read(async query=>{
        const vehicle=(await query('SELECT id,registration,name FROM vehicles WHERE id=$1 AND active=true',[vehicleId])).rows[0];
        if(!vehicle)return fail(404,'VEHICLE_NOT_FOUND');
        if(!await canReadGpsVehicle(user,vehicle.id,query))return fail(403,'GPS_VEHICLE_FORBIDDEN');
        if(detailTripId!==null){
          const match=String(detailTripId).match(/^trip-(\d+)$/);
          if(!match)return fail(400,'INVALID_TRIP_ID');
          const anchor=(await query("SELECT observed_at<NOW()-INTERVAL '30 days' AS older FROM gps_history WHERE vehicle_id=$1 AND id=$2 AND observed_at>=NOW()-INTERVAL '400 days'",[vehicle.id,match[1]])).rows[0];
          if(!anchor)return fail(404,'TRIP_NOT_FOUND');
          older=anchor.older;
        }
        const rows=await rowsFor(query,vehicle.id,older);
        const source=await readSuppressionContext({query,vehicleId:vehicle.id});
        if(source.error)return fail(503,'GPS_TRIP_READ_UNAVAILABLE');
        const gate=await readCommandGate(query,vehicle.id);
        const projection=await fetchProjection(query,vehicle.id,older?'older':'recent',await getSuppressionGeneratorRevision(),rows);
        const options={vehicleId:vehicle.id,warehouseGeo:source.warehouseGeo,requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true};
        // Explicit DTO: no command/ledger ID, hash, revision, or management data.
        const base={vehicleId:vehicle.id,registration:vehicle.registration,name:vehicle.name,routeCommandPending:gate.pending,routeReviewRequired:projection.reviewRequired};
        if(detailTripId!==null){
          if(projection.hidden.has(detailTripId))return fail(410,'TRIP_HIDDEN');
          const trip=buildTrips(rows,{...options,includePoints:true,detailTripId,maxDetailPoints:MAX_DETAIL})[0];
          if(!trip)return fail(404,'TRIP_NOT_FOUND');
          if(trip.pointsOmitted)return {status:413,body:{error:'GPS_TRIP_DETAIL_TOO_LARGE',pointCount:trip.pointCount,maxPoints:MAX_DETAIL}};
          return {status:200,body:{...base,trip}};
        }
        const trips=buildTrips(rows,{...options,includePoints:false}).filter(trip=>!projection.hidden.has(trip.id));
        const warehouseStops=buildWarehouseStops(rows,{warehouseGeo:source.warehouseGeo}).map(stop=>({...stop,vehicleId:vehicle.id}));
        return {status:200,body:{...base,trips,warehouseStops}};
      },{repeatableRead:true});
    }catch{
      // Do not leak driver error details, SQL, or management identifiers.
      return fail(503,'GPS_TRIP_READ_UNAVAILABLE');
    }
  };
  return {list:(user,vehicleId,range)=>read(user,vehicleId,{older:range==='older'}),detail:(user,vehicleId,tripId)=>read(user,vehicleId,{detailTripId:tripId})};
}
