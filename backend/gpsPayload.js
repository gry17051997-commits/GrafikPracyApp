export function normalizeGpsPayload(body={},now=Date.now()) {
  const numberOrNull=value=>{
    if(value===null||value===undefined||String(value).trim()==='')return null;
    const parsed=Number(value);
    return Number.isFinite(parsed)?parsed:null;
  };
  const latitude=numberOrNull(body.latitude);
  const longitude=numberOrNull(body.longitude);
  if(latitude===null||longitude===null||latitude < -90||latitude > 90||longitude < -180||longitude > 180) {
    return {ok:false,error:'INVALID_COORDINATES'};
  }
  const observedRaw=body.observedAt;
  const hasObservedValue=observedRaw!==null&&observedRaw!==undefined&&String(observedRaw).trim()!=='';
  const numericObserved=hasObservedValue?Number(observedRaw):now;
  const observedValue=Number.isFinite(numericObserved)?numericObserved:Date.parse(String(observedRaw));
  if(!Number.isFinite(observedValue))return {ok:false,error:'INVALID_OBSERVED_AT'};
  const observed=new Date(observedValue);
  if(!Number.isFinite(observed.getTime()))return {ok:false,error:'INVALID_OBSERVED_AT'};
  const rawPointId=String(body.pointId??'').trim();
  if(rawPointId.length>128||(rawPointId&&!/^[A-Za-z0-9._:-]+$/.test(rawPointId))) {
    return {ok:false,error:'INVALID_POINT_ID'};
  }
  return {
    ok:true,
    latitude,
    longitude,
    accuracy:numberOrNull(body.accuracy),
    altitude:numberOrNull(body.altitude),
    speed:numberOrNull(body.speed),
    heading:numberOrNull(body.heading),
    observed,
    serverAssignedTime:!hasObservedValue,
    pointId:rawPointId||null
  };
}
