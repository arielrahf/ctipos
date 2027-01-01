const EARTH_RADIUS_METERS = 6_371_000;

export function getDistanceBetweenCoordinatesMeters(first, second) {
  const firstLatitude = Number(first?.latitude);
  const firstLongitude = Number(first?.longitude);
  const secondLatitude = Number(second?.latitude);
  const secondLongitude = Number(second?.longitude);
  if (
    !Number.isFinite(firstLatitude) ||
    !Number.isFinite(firstLongitude) ||
    !Number.isFinite(secondLatitude) ||
    !Number.isFinite(secondLongitude) ||
    Math.abs(firstLatitude) > 90 ||
    Math.abs(secondLatitude) > 90 ||
    Math.abs(firstLongitude) > 180 ||
    Math.abs(secondLongitude) > 180
  ) {
    throw new Error("Koordinat lokasi tidak valid.");
  }

  const toRadians = degrees => degrees * Math.PI / 180;
  const latitudeDelta = toRadians(secondLatitude - firstLatitude);
  const longitudeDelta = toRadians(secondLongitude - firstLongitude);
  const haversine =
    Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(toRadians(firstLatitude)) *
      Math.cos(toRadians(secondLatitude)) *
      Math.sin(longitudeDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function isWithinAttendanceGeofence(position, location) {
  if (!location) return false;
  const radius = Number(location.radius_m);
  if (!Number.isFinite(radius) || radius <= 0) return false;
  return getDistanceBetweenCoordinatesMeters(position, location) <= radius;
}
