import type { VehicleLocation } from "../../core/domain/types";
import { distanceMeters, PICKUP_RADIUS_METERS } from "./route-data";
import type { SentHail } from "./sent-hail";
import { distanceToRouteMeters, toTripDirection, type TripDirection } from "./trip-direction";

export function unavailableHailReason(
  gpsStatus: "loading" | "available" | "denied" | "unavailable",
  location: { latitude: number; longitude: number } | null,
  route: [number, number][],
): "denied" | "unavailable" | "out-of-range" | "no-nearby-units" {
  if (gpsStatus === "denied") return "denied";
  if (gpsStatus !== "available" || !location) return "unavailable";
  const distance = distanceToRouteMeters(route, location.latitude, location.longitude);
  if (!Number.isFinite(distance)) return "unavailable";
  return distance > PICKUP_RADIUS_METERS ? "out-of-range" : "no-nearby-units";
}

export const HAIL_LOCATION_MAX_AGE_MS = 10 * 60 * 1000;

export interface NearbyHailableVehicle {
  vehicle: VehicleLocation;
  distanceMeters: number;
  etaMinutes: number;
}

export function vehicleId(vehicle: VehicleLocation): string {
  return String(vehicle.vehicle_id || vehicle.id || "");
}

/** The nearby units running the commuter's route: the only ones they can hail. */
export function onRoute(nearby: NearbyHailableVehicle[], route: TripDirection): NearbyHailableVehicle[] {
  return nearby.filter(({ vehicle }) => toTripDirection(vehicle.trip_direction) === route);
}

/**
 * Whether a live unit within 1 km keeps a hail open: one on its route now, or
 * one that matched when it was sent, even if its conductor switched since.
 * When `sent` is unknown (the app was reopened), any unit counts. Full units
 * never do; on-break ones still do.
 */
export function hasVehicleInHailRange(
  vehicles: VehicleLocation[],
  userLocation: { latitude: number; longitude: number } | null | undefined,
  sent: SentHail | null,
  now = Date.now(),
): boolean {
  if (!userLocation) return false;
  return vehicles.some((vehicle) => {
    const latitude = Number(vehicle.latitude ?? (vehicle as any).lat);
    const longitude = Number(vehicle.longitude ?? (vehicle as any).lng);
    const updatedAt = Date.parse(String(vehicle.updated_at ?? (vehicle as any).last_update ?? ""));
    const age = now - updatedAt;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude === 0 && longitude === 0) return false;
    if (!Number.isFinite(updatedAt) || age < 0 || age > HAIL_LOCATION_MAX_AGE_MS) return false;
    const capacity = String(vehicle.capacity_status ?? (vehicle as any).vehicle_capacity_status ?? "");
    if (capacity.toUpperCase() === "FULL") return false;
    if (sent && toTripDirection(vehicle.trip_direction) !== sent.route && !sent.unitIds.includes(vehicleId(vehicle))) return false;
    const distance = distanceMeters(userLocation, { latitude, longitude });
    return Number.isFinite(distance) && distance <= PICKUP_RADIUS_METERS;
  });
}

export function getNearbyHailableVehicles(
  vehicles: VehicleLocation[],
  userLocation: { latitude: number; longitude: number } | null | undefined,
  now = Date.now(),
): NearbyHailableVehicle[] {
  if (!userLocation) return [];

  return vehicles.flatMap((vehicle) => {
    const latitude = Number(vehicle.latitude ?? (vehicle as any).lat);
    const longitude = Number(vehicle.longitude ?? (vehicle as any).lng);
    const updatedAt = Date.parse(String(vehicle.updated_at ?? (vehicle as any).last_update ?? ""));
    const age = now - updatedAt;
    const capacity = vehicle.capacity_status ?? (vehicle as any).vehicle_capacity_status;
    const onBreak = Boolean((vehicle as any).is_on_break || (vehicle as any).isOnBreak);

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude === 0 && longitude === 0) return [];
    if (!Number.isFinite(updatedAt) || age < 0 || age > HAIL_LOCATION_MAX_AGE_MS) return [];
    if (capacity === "FULL" || capacity === "Full" || onBreak) return [];

    const distance = distanceMeters(userLocation, { latitude, longitude });
    if (!Number.isFinite(distance) || distance > PICKUP_RADIUS_METERS) return [];

    return [{
      vehicle,
      distanceMeters: Math.round(distance),
      etaMinutes: Math.max(1, Math.round(distance / 416)),
    }];
  }).sort((a, b) => a.distanceMeters - b.distanceMeters);
}
