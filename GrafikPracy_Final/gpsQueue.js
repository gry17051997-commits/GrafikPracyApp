export const GPS_QUEUE_MAX_ITEMS = 5000;
export const GPS_QUEUE_MAX_SEGMENTS = 10000;

const isBlankNumericString = value => typeof value === 'string' && value.trim() === '';
const isInvalidNumericValue = value => value === null || value === undefined ||
  typeof value === 'boolean' || isBlankNumericString(value) || !Number.isFinite(Number(value));

export function createGpsQueuePayload(location, now = Date.now(), random = Math.random) {
  const coords = location?.coords;
  if (!coords || isInvalidNumericValue(coords.latitude) || isInvalidNumericValue(coords.longitude)) return null;
  const latitude = Number(coords.latitude);
  const longitude = Number(coords.longitude);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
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

export function normalizeGpsQueue(queue) {
  if (!Array.isArray(queue)) throw new Error('GPS_QUEUE_INVALID_STORAGE');
  return queue.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.pointId !== 'string' || !item.pointId.trim() ||
        isInvalidNumericValue(item.observedAt) ||
        isInvalidNumericValue(item.latitude) ||
        isInvalidNumericValue(item.longitude) ||
        Number(item.latitude) < -90 || Number(item.latitude) > 90 ||
        Number(item.longitude) < -180 || Number(item.longitude) > 180) {
      throw new Error('GPS_QUEUE_INVALID_ENTRY_' + index);
    }
    return {
      ...item,
      observedAt: Number(item.observedAt),
      latitude: Number(item.latitude),
      longitude: Number(item.longitude)
    };
  });
}

export function normalizeGpsQueueSegments(segments, maxItems = GPS_QUEUE_MAX_ITEMS) {
  if (!Array.isArray(segments)) throw new Error('GPS_QUEUE_SEGMENTS_INVALID');
  const ids = new Set();
  return segments.map((segment, index) => {
    if (!segment || typeof segment.id !== 'string' || !segment.id ||
        ids.has(segment.id) || !Array.isArray(segment.items)) {
      throw new Error('GPS_QUEUE_SEGMENT_INVALID_' + index);
    }
    ids.add(segment.id);
    const items = normalizeGpsQueue(segment.items);
    if (items.length > maxItems) throw new Error('GPS_QUEUE_SEGMENT_OVER_LIMIT_' + index);
    return {id: segment.id, items};
  }).filter(segment => segment.items.length > 0);
}

export function nextGpsQueueSegmentId(segments) {
  const normalized = normalizeGpsQueueSegments(segments);
  const nextNumber = normalized.reduce((max, segment) => {
    const match = /^(\d+)$/.exec(segment.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
  return String(nextNumber).padStart(8, '0');
}

export function appendGpsQueue(queue, payload, maxItems = GPS_QUEUE_MAX_ITEMS) {
  const current = normalizeGpsQueue(queue);
  const [nextPayload] = normalizeGpsQueue([payload]);
  if (current.some(item => item.pointId === nextPayload.pointId)) {
    return {items: current, dropped: 0, capacityReached: false, accepted: false, duplicate: true};
  }
  const limit = Math.max(1, Math.floor(Number(maxItems) || GPS_QUEUE_MAX_ITEMS));
  if (current.length >= limit) {
    return {items: current, dropped: 0, capacityReached: true, accepted: false, duplicate: false};
  }
  return {items: [...current, nextPayload], dropped: 0, capacityReached: false, accepted: true, duplicate: false};
}

export function appendGpsQueueSegment(segments, payload, maxItems = GPS_QUEUE_MAX_ITEMS) {
  const current = normalizeGpsQueueSegments(segments, maxItems);
  const [nextPayload] = normalizeGpsQueue([payload]);
  if (current.some(segment => segment.items.some(item => item.pointId === nextPayload.pointId))) {
    return {segments: current, accepted: false, duplicate: true, createdSegment: false};
  }
  const last = current[current.length - 1];
  if (last && last.items.length < maxItems) {
    return {
      segments: [...current.slice(0, -1), {...last, items: [...last.items, nextPayload]}],
      accepted: true, duplicate: false, createdSegment: false
    };
  }
  if (current.length >= GPS_QUEUE_MAX_SEGMENTS) {
    return {segments: current, accepted: false, duplicate: false, createdSegment: false, segmentLimitReached: true};
  }
  const id = nextGpsQueueSegmentId(current);
  return {
    segments: [...current, {id, items: [nextPayload]}],
    accepted: true, duplicate: false, createdSegment: true
  };
}

export function removeGpsQueueItem(queue, pointId) {
  return normalizeGpsQueue(queue).filter(item => item.pointId !== pointId);
}

export function removeGpsQueueSegmentItem(segments, pointId, maxItems = GPS_QUEUE_MAX_ITEMS) {
  const current = normalizeGpsQueueSegments(segments, maxItems);
  let removed = false;
  const next = [];
  for (const segment of current) {
    const items = segment.items.filter(item => {
      if (!removed && item.pointId === pointId) { removed = true; return false; }
      return true;
    });
    if (items.length) next.push({...segment, items});
  }
  return {segments: next, removed};
}

export function shouldUpdateCurrentGps(previous, next) {
  if (!previous) return true;
  const previousAt = Number(previous.observedAt);
  const nextAt = Number(next?.observedAt);
  if (!Number.isFinite(previousAt)) return true;
  return Number.isFinite(nextAt) && nextAt >= previousAt;
}
