/**
 * Calculates great-circle distance in meters between two WGS84 coordinates using the Haversine formula.
 */
export function haversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const EARTH_RADIUS_M = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;

  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

export function validateGeofence(params: {
  userLat: number;
  userLng: number;
  targetLat: number | null | undefined;
  targetLng: number | null | undefined;
  radiusMeters: number | null | undefined;
}): { allowed: boolean; distanceMeters?: number; radiusMeters?: number; reason?: string } {
  const { userLat, userLng, targetLat, targetLng, radiusMeters } = params;

  if (
    !Number.isFinite(userLat) ||
    !Number.isFinite(userLng) ||
    userLat < -90 ||
    userLat > 90 ||
    userLng < -180 ||
    userLng > 180
  ) {
    return { allowed: false, reason: 'Invalid GPS coordinates provided' };
  }

  if (targetLat == null || targetLng == null) {
    return { allowed: false, reason: 'Organization geofence coordinates are not configured' };
  }

  const radius = radiusMeters ?? 150;
  const distanceMeters = Math.round(haversineDistanceMeters(userLat, userLng, targetLat, targetLng));

  if (distanceMeters > radius) {
    return {
      allowed: false,
      distanceMeters,
      radiusMeters: radius,
      reason: `Outside authorized geofence (${distanceMeters}m away, allowed radius ${radius}m)`,
    };
  }

  return { allowed: true, distanceMeters, radiusMeters: radius };
}
