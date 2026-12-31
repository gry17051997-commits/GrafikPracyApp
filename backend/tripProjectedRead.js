// Internal candidate only; not mounted in production. Ordinary authorization
// is supplied by the existing authenticated read path, never by client input.
import {buildTrips,buildWarehouseStops} from './tripHistory.js';
import {getSuppressionGeneratorRevision,readSuppressionContext} from './tripSuppressionPreview.js';
import {readCommandGate} from './tripSuppressionCommand.js';
import {fetchProjection} from './tripSuppressionWrite.js';
import {tryRouteSchemaShared,readRouteSchemaPresence,verifyRouteDbTarget} from './routeSchemaLifecycle.js';
import {requireReviewedRouteSchemaReadOnly} from './tripSchemaAdmission.js';
import {readWarehouseGeo} from './warehouseGeoRead.js';
const MAX_DETAIL=40000;
const fail=(status,error)=>({status,body:{error}});
// Keep the anchor and bounded window in one query, exactly as legacy GET.
export const readTripHistoryRows=(query,vehicleId,{older=false,tripAnchorId=null}={})=>{
 const windowQuery=tripAnchorId===null?'SELECT $2::boolean AS older':
  "SELECT observed_at < NOW()-INTERVAL '30 days' AS older FROM gps_history WHERE vehicle_id=$1 AND id=$2 AND observed_at>=NOW()-INTERVAL '400 days'";
 return query(`WITH history_window AS (${windowQuery})
 SELECT h.*,w.older AS history_older FROM history_window w CROSS JOIN LATERAL (
  SELECT id,latitude,longitude,accuracy,altitude,speed,heading,observed_at,received_at,driver_key,driver_name,driver_color,shift_date,shift_number,shift_started_at,shift_ended_at
  FROM gps_history WHERE vehicle_id=$1
  AND observed_at >= CASE WHEN w.older THEN NOW()-INTERVAL '400 days' ELSE NOW()-INTERVAL '30 days' END
  AND observed_at < CASE WHEN w.older THEN NOW()-INTERVAL '30 days' ELSE 'infinity'::timestamptz END
  ORDER BY observed_at DESC,id DESC LIMIT 120000
 ) h`,[vehicleId,tripAnchorId===null?older:tripAnchorId]);
};
export function createProjectedTripReads({tripReadDb,canReadGpsVehicle,runtime=null}){
  const read=async(user,vehicleId,{older=false,detailTripId=null}={})=>{
    try{
      return await tripReadDb.read(async query=>{
        let legacy=false;
        if(runtime){
          const mode=runtime.readMode();
          if(!mode||!await tryRouteSchemaShared(query)||!await verifyRouteDbTarget(query,runtime.target))
            return fail(503,'GPS_TRIP_READ_UNAVAILABLE');
          const presence=await readRouteSchemaPresence(query);
          if(mode==='legacy'&&presence==='absent')legacy=true;
          else if(mode==='projected'&&presence==='complete')await requireReviewedRouteSchemaReadOnly(query,{target:runtime.target});
          else return fail(503,'GPS_TRIP_READ_UNAVAILABLE');
        }
        const vehicle=(await query('SELECT id,registration,name FROM vehicles WHERE id=$1 AND active=true',[vehicleId])).rows[0];
        if(!vehicle)return fail(404,'VEHICLE_NOT_FOUND');
        if(!await canReadGpsVehicle(user,vehicle.id,query))return fail(403,'GPS_VEHICLE_FORBIDDEN');
        let tripAnchorId=null;
        if(detailTripId!==null){
          const match=String(detailTripId).match(/^trip-(\d+)$/);
          if(!match)return fail(400,'INVALID_TRIP_ID');
          tripAnchorId=match[1];
        }
        const result=await readTripHistoryRows(query,vehicle.id,{older,tripAnchorId});
        if(detailTripId!==null&&!result.rows.length)return fail(404,'TRIP_NOT_FOUND');
        if(result.rows.length){
          if(typeof result.rows[0].history_older!=='boolean'||result.rows.some(row=>row.history_older!==result.rows[0].history_older))
            return fail(503,'GPS_TRIP_READ_UNAVAILABLE');
          older=result.rows[0].history_older;
        }
        const rows=result.rows.map(({history_older,...row})=>row);
        let warehouseGeo,gate={pending:false},projection={hidden:new Set(),reviewRequired:false};
        if(legacy)warehouseGeo=await readWarehouseGeo(query,{strict:true});
        else{
          const source=await readSuppressionContext({query,vehicleId:vehicle.id});
          if(source.error)return fail(503,'GPS_TRIP_READ_UNAVAILABLE');
          warehouseGeo=source.warehouseGeo;
          gate=await readCommandGate(query,vehicle.id);
          projection=await fetchProjection(query,vehicle.id,older?'older':'recent',await getSuppressionGeneratorRevision(),rows);
        }
        const options={vehicleId:vehicle.id,warehouseGeo,requireWarehouseEndpoints:true,allowOutsideWarehouseTrips:true};
        // Explicit DTO: no command/ledger ID, hash, revision, or management data.
        const base={vehicleId:vehicle.id,registration:vehicle.registration,name:vehicle.name,routeCommandPending:gate.pending,routeReviewRequired:projection.reviewRequired,
          routeProjectionContract:legacy?'legacy-v1':'suppression-v1',...(detailTripId===null?{range:older?'older':'recent'}:{})};
        if(detailTripId!==null){
          if(projection.hidden.has(detailTripId))return fail(410,'TRIP_HIDDEN');
          const trip=buildTrips(rows,{...options,includePoints:true,detailTripId,maxDetailPoints:MAX_DETAIL})[0];
          if(!trip)return fail(404,'TRIP_NOT_FOUND');
          if(trip.pointsOmitted)return {status:413,body:{error:'GPS_TRIP_DETAIL_TOO_LARGE',pointCount:trip.pointCount,maxPoints:MAX_DETAIL}};
          return {status:200,body:{...base,trip}};
        }
        const trips=buildTrips(rows,{...options,includePoints:false}).filter(trip=>!projection.hidden.has(trip.id));
        const warehouseStops=buildWarehouseStops(rows,{warehouseGeo}).map(stop=>({...stop,vehicleId:vehicle.id}));
        return {status:200,body:{...base,trips,warehouseStops}};
      },{repeatableRead:true,...(runtime?{routeSchemaBeforeSnapshot:true}:{})});
    }catch{
      // Do not leak driver error details, SQL, or management identifiers.
      return fail(503,'GPS_TRIP_READ_UNAVAILABLE');
    }
  };
  return {list:(user,vehicleId,range)=>read(user,vehicleId,{older:range==='older'}),detail:(user,vehicleId,tripId)=>read(user,vehicleId,{detailTripId:tripId})};
}
