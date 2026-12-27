// Server liveness is only a temporary observation, never evidence of movement or completion.
const FRESH_MS=180000;
const UNKNOWN='Status zakończenia niedostępny';
const UNCONFIRMED='Koniec niepotwierdzony';
export function activityClock(){
  return {wall:Date.now(),mono:typeof globalThis.performance?.now==='function'?globalThis.performance.now():null};
}
const validClock=clock=>Number.isFinite(clock?.wall)&&Number.isFinite(clock?.mono);
function validRecent(trip){
  const observed=typeof trip?.endedAt==='string'?Date.parse(trip.endedAt):NaN;
  return trip?.completed===false&&trip.activityStatus==='recent_open'&&Number.isFinite(observed)&&
    Number.isSafeInteger(trip.activityAsOf)&&Number.isSafeInteger(trip.activityExpiresAt)&&
    trip.activityExpiresAt===observed+FRESH_MS&&trip.activityAsOf>=observed&&trip.activityAsOf<=trip.activityExpiresAt;
}
// Charge the entire request duration against the server's remaining freshness,
// and also cap by absolute server expiry (slow local clock cannot extend the budget).
export function captureActivityEvidence(trip,start){
  // Never trust a similarly named field from an API response.
  if(!validRecent(trip)||!validClock(start)){
    if(trip&&Object.prototype.hasOwnProperty.call(trip,'_activityEvidence')){
      const {_activityEvidence,...rest}=trip;
      return rest;
    }
    return trip;
  }
  return {...trip,_activityEvidence:{wall:start.wall,mono:start.mono}};
}
function hasRecentEvidence(trip,now){
  const start=trip?._activityEvidence;
  if(validRecent(trip)&&validClock(start)&&validClock(now)){
    const budget=trip.activityExpiresAt-trip.activityAsOf;
    const wallElapsed=now.wall-start.wall,monoElapsed=now.mono-start.mono;
    if(wallElapsed>=0&&monoElapsed>=0&&Math.max(wallElapsed,monoElapsed)<budget&&
       Math.abs(now.wall-trip.activityAsOf)<=FRESH_MS&&now.wall<trip.activityExpiresAt)
      return true;
  }
  return false;
}
export function activityStatusLabel(trip,now=activityClock(),allowRecent=true,listTrip=undefined){
  const sameListTrip=listTrip===undefined||!!listTrip&&!!String(trip?.id??'')&&!!String(trip?.vehicleId??'')&&
    String(listTrip.id??'')===String(trip?.id??'')&&String(listTrip.vehicleId??'')===String(trip?.vehicleId??'');
  if(trip?.completed===true&&trip.activityStatus==='completed')
    return sameListTrip&&(listTrip===undefined||listTrip.completed===true&&listTrip.activityStatus==='completed')?'Zakończona':UNKNOWN;
  // The legacy boolean may mean only that the last fix was in another
  // warehouse; explicit unconfirmed activity must not be overridden by it.
  if(trip?.completed===true&&trip.activityStatus==='historical_unconfirmed')return UNCONFIRMED;
  if(trip?.completed!==false)return UNKNOWN;
  // Details need their own fresh evidence and that of the current list entry.
  // Undefined is only for a list row; null explicitly means missing list evidence.
  if(allowRecent&&sameListTrip&&hasRecentEvidence(trip,now)&&(listTrip===undefined||hasRecentEvidence(listTrip,now)))
    return 'Aktualne dane GPS · koniec niepotwierdzony';
  return UNCONFIRMED;
}
