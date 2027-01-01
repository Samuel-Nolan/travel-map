const EARTH_RADIUS_M = 6371000;

export function toRad(deg) {
  return (deg * Math.PI) / 180;
}

export function haversineDistanceMeters(lng1, lat1, lng2, lat2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_M * c);
}

const MODE_CONFIG = {
  walking: { detour: 1.22, speedMps: 1.25, overheadSec: 0 },
  riding: { detour: 1.26, speedMps: 3.9, overheadSec: 60 },
  transit: { detour: 1.35, speedMps: 6.4, overheadSec: 360 },
  driving: { detour: 1.3, speedMps: 7.8, overheadSec: 120 },
};

export function pickDefaultMode(straightMeters) {
  if (straightMeters <= 1600) return 'walking';
  if (straightMeters <= 5500) return 'transit';
  return 'driving';
}

export function buildCurvedPolyline(lng1, lat1, lng2, lat2) {
  const dx = lng2 - lng1;
  const dy = lat2 - lat1;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) {
    return [
      [Number(lng1.toFixed(6)), Number(lat1.toFixed(6))],
      [Number(lng2.toFixed(6)), Number(lat2.toFixed(6))],
    ];
  }
  const nx = -dy / dist;
  const ny = dx / dist;
  const offset = Math.min(dist * 0.08, 0.0045);

  const steps = 6;
  const pts = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const arch = Math.sin(t * Math.PI) * offset;
    pts.push([
      Number((lng1 + dx * t + nx * arch).toFixed(6)),
      Number((lat1 + dy * t + ny * arch).toFixed(6)),
    ]);
  }
  return pts;
}

export function estimateRouteSegment(fromStop, toStop, travelMode) {
  const straight = haversineDistanceMeters(
    fromStop.lng,
    fromStop.lat,
    toStop.lng,
    toStop.lat
  );
  const mode = MODE_CONFIG[travelMode] ? travelMode : pickDefaultMode(straight);
  const cfg = MODE_CONFIG[mode];
  const distance_m = Math.max(50, Math.round(straight * cfg.detour));
  const duration_sec = Math.max(
    60,
    Math.round(distance_m / cfg.speedMps + (straight > 100 ? cfg.overheadSec : 0))
  );
  const polyline = buildCurvedPolyline(
    fromStop.lng,
    fromStop.lat,
    toStop.lng,
    toStop.lat
  );

  return {
    travel_mode: mode,
    distance_m,
    duration_sec,
    polyline_json: JSON.stringify(polyline),
    source: 'estimated',
  };
}
