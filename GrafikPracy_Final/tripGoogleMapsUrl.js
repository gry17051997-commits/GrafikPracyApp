// Google Maps recalculates driving directions, not the recorded GPS trace.
// Default to start/end. Intermediate GPS samples require an explicit choice.
export function tripGoogleMapsUrl(points, {viaGpsPoints=false}={}) {
  if (!Array.isArray(points)) return null;
  const coordinate=value=>typeof value==='number'||(typeof value==='string'&&value.trim()!=='')?Number(value):NaN;
  const cleaned=points.map(p=>{
    if(!p)return null;
    const lat=coordinate(p.latitude),lon=coordinate(p.longitude);
    const stamp=p.observedAt||p.observed_at;
    const time=typeof stamp==='string'&&stamp.trim()?Date.parse(stamp):NaN;
    const accuracy=p.accuracy==null?null:coordinate(p.accuracy);
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180||
       (lat===0&&lon===0)||!Number.isFinite(time)||
       (accuracy!==null&&(!Number.isFinite(accuracy)||accuracy<0||accuracy>100)))return null;
    return {key:lat.toFixed(6)+','+lon.toFixed(6),time};
  }).filter(Boolean).sort((a,b)=>a.time-b.time);
  const coords=cleaned.filter((p,i)=>!i||p.key!==cleaned[i-1].key).map(p=>p.key);
  if(coords.length<2)return null;
  const encode=encodeURIComponent;
  const directions='https://www.google.com/maps/dir/?api=1&origin='+encode(coords[0])+
    '&destination='+encode(coords.at(-1))+'&travelmode=driving';
  if(!viaGpsPoints)return coords[0]===coords.at(-1)?null:directions;
  // Three intermediary points are supported even by mobile browsers.
  const intermediate=coords.slice(1,-1);
  const indices=intermediate.length<=3?intermediate.map((_,i)=>i):[1,2,3].map(n=>Math.floor(n*(intermediate.length+1)/4)-1);
  // A closed loop can have an out-and-back detour smaller than the sampling interval.
  // Never send a loop with only the origin repeated when a distinct GPS point exists.
  if(coords[0]===coords.at(-1)&&indices.every(i=>intermediate[i]===coords[0])){
    const detour=intermediate.findIndex(key=>key!==coords[0]);
    if(detour<0)return null;
    indices[indices.reduce((nearest,i,k)=>Math.abs(i-detour)<Math.abs(indices[nearest]-detour)?k:nearest,0)]=detour;
    indices.sort((a,b)=>a-b);
  }
  const waypoints=indices.map(i=>intermediate[i]);
  return directions+(waypoints.length?'&waypoints='+encode(waypoints.join('|')):'');
}
