function validCoordinate(value: number, min: number, max: number) {
  return Number.isFinite(value) && value >= min && value <= max;
}

export function haversineDistanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  if (!validCoordinate(a.latitude, -90, 90) || !validCoordinate(b.latitude, -90, 90) || !validCoordinate(a.longitude, -180, 180) || !validCoordinate(b.longitude, -180, 180)) throw new Error('Invalid coordinates');
  const toRad = (v: number) => v * Math.PI / 180;
  const earthRadius = 6371008.8;
  const dLat = toRad(b.latitude - a.latitude); const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude); const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  const distance = 2 * earthRadius * Math.asin(Math.sqrt(Math.min(1, h)));
  if (!Number.isFinite(distance)) throw new Error('Unable to calculate distance');
  return distance;
}
export function verifyGeofence(point: {latitude:number; longitude:number; accuracy:number}, office: {latitude:number; longitude:number; radiusMeters:number}, maxAccuracy: number, maxBoundaryAllowance = Number.POSITIVE_INFINITY) {
  if (!validCoordinate(point.latitude, -90, 90) || !validCoordinate(point.longitude, -180, 180) || !Number.isFinite(point.accuracy) || point.accuracy <= 0 || !validCoordinate(office.latitude, -90, 90) || !validCoordinate(office.longitude, -180, 180) || !Number.isFinite(office.radiusMeters) || office.radiusMeters <= 0 || !Number.isFinite(maxAccuracy) || maxAccuracy <= 0) throw new Error('Invalid geolocation data');
  const distanceFromOffice = haversineDistanceMeters(point, office);
  const accuracyVerified = point.accuracy <= maxAccuracy;
  // GPS coordinates describe an uncertainty circle, not an exact point. Near
  // the boundary, include that uncertainty so a phone reading 25m away with
  // +/-40m accuracy is not incorrectly rejected by a 20m office radius.
  // The allowance can be capped so a very rough reading (e.g. a laptop) cannot stretch the radius too far.
  const locationVerified = accuracyVerified && distanceFromOffice <= office.radiusMeters + Math.min(point.accuracy, maxBoundaryAllowance);
  return { distanceFromOffice, accuracyVerified, locationVerified };
}
