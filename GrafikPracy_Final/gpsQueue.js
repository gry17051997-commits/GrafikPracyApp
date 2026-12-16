export const GPS_QUEUE_MAX_ITEMS = 5000;

export function createGpsQueuePayload(location, now = Date.now(), random = Math.random) {
  const coords = location?.coords;
  if (!coords) return null;
  const latitude = Number(coords.latitude);
  const longitude = Number(coords.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  const observedAt = Number(location.timestamp || now);
  const suffix = String(random().toString(36).slice(2, 10) || '0').replace(/[^A-Za-z0-9]/g, '') || '0';
  return {
    latitude,
    longitude,
    accuracy: Number(coords.accuracy || 0),
    altitude: Number(coords.altitude || 0),
    speed: Number.isFinite(coords.speed) ? Number(coords.speed) : null,
    heading: Number.isFinite(coords.heading) ? Number(coords.heading) : null,
    observedAt,
    pointId: String(Math.round(observedAt)) + ':' + String(Math.round(latitude * 1e6)) + ':' + String(Math.round(longitude * 1e6)) + ':' + suffix
  };
}

export function appendGpsQueue(queue, payload, maxItems = GPS_QUEUE_MAX_ITEMS) {
  const next = [...(Array.isArray(queue) ? queue : []), payload];
  const dropped = Math.max(0, next.length - maxItems);
  return {items: dropped ? next.slice(dropped) : next, dropped};
}

export function removeGpsQueueItem(queue, pointId) {
  return (Array.isArray(queue) ? queue : []).filter(item => item?.pointId !== pointId);
}

export function shouldUpdateCurrentGps(previous, next) {
  if (!previous) return true;
  const previousAt = Number(previous.observedAt);
  const nextAt = Number(next?.observedAt);
  if (!Number.isFinite(previousAt)) return true;
  return Number.isFinite(nextAt) && nextAt >= previousAt;
}
