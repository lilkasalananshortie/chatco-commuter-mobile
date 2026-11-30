/// <reference types="jest" />

import { getNearbyHailableVehicles, hasVehicleInHailRange, onRoute, unavailableHailReason } from "../nearby-hailing";
import { distanceToRouteMeters } from "../trip-direction";
import type { VehicleLocation } from "../../../core/domain/types";

const now = Date.parse("2026-11-02T00:00:00.000Z");
const commuter = { latitude: 14.8459, longitude: 120.8342 };
const vehicle = (overrides: Partial<VehicleLocation> = {}): VehicleLocation => ({
  vehicle_id: "unit-1",
  unit_number: "1",
  plate_number: "ABC-123",
  latitude: 14.846,
  longitude: 120.8342,
  capacity_status: "AVAILABLE",
  updated_at: new Date(now - 30_000).toISOString(),
  ...overrides,
});

test("only fresh, available units within one kilometer can be hailed", () => {
  const results = getNearbyHailableVehicles([
    vehicle({ vehicle_id: "stale", updated_at: new Date(now - 11 * 60_000).toISOString() }),
    vehicle({ vehicle_id: "far", longitude: 120.86 }),
    vehicle({ vehicle_id: "full", capacity_status: "FULL" }),
    vehicle({ vehicle_id: "nearby" }),
  ], commuter, now);

  expect(results.map(({ vehicle: item }) => item.vehicle_id)).toEqual(["nearby"]);
});

test("units without a valid server location timestamp are not hail targets", () => {
  expect(getNearbyHailableVehicles([
    vehicle({ updated_at: null }),
    vehicle({ vehicle_id: "invalid-time", updated_at: "not-a-date" }),
  ], commuter, now)).toEqual([]);
});

test("the nearest hailable unit is selected after removing full units", () => {
  const results = getNearbyHailableVehicles([
    vehicle({ vehicle_id: "full-nearest", capacity_status: "FULL" }),
    vehicle({ vehicle_id: "available", longitude: 120.8344 }),
  ], commuter, now);

  expect(results[0]?.vehicle.vehicle_id).toBe("available");
});

const route: [number, number][] = [[14.8, 120.8], [14.9, 120.8]];
test("route proximity measures road segments rather than distant route vertices", () => {
  expect(distanceToRouteMeters(route, 14.85, 120.8)).toBeLessThan(1);
  expect(unavailableHailReason("available", { latitude: 14.85, longitude: 120.8 }, route)).toBe("no-nearby-units");
});
test("too far applies outside the existing one kilometer route radius", () => {
  expect(unavailableHailReason("available", { latitude: 14.85, longitude: 120.82 }, route)).toBe("out-of-range");
  expect(unavailableHailReason("available", { latitude: 14.85, longitude: 120.805 }, route)).toBe("no-nearby-units");
});
test("missing, denied, or invalid GPS cannot be confused with no nearby units", () => {
  expect(unavailableHailReason("denied", commuter, route)).toBe("denied");
  expect(unavailableHailReason("unavailable", commuter, route)).toBe("unavailable");
  expect(unavailableHailReason("available", null, route)).toBe("unavailable");
  expect(unavailableHailReason("available", { latitude: NaN, longitude: 120.8 }, route)).toBe("unavailable");
  expect(unavailableHailReason("available", commuter, [])).toBe("unavailable");
});

test("only units on the commuter's route can be hailed, nearest first", () => {
  const nearby = getNearbyHailableVehicles([
    vehicle({ vehicle_id: "far-reverse", longitude: 120.8372, trip_direction: "REVERSE" }),
    vehicle({ vehicle_id: "nearest-forward", trip_direction: "FORWARD" }),
    vehicle({ vehicle_id: "near-reverse", longitude: 120.8350, trip_direction: "REVERSE" }),
    vehicle({ vehicle_id: "full-reverse", trip_direction: "REVERSE", capacity_status: "FULL" }),
  ], commuter, now);
  expect(onRoute(nearby, "REVERSE").map(item => item.vehicle.vehicle_id)).toEqual(["near-reverse", "far-reverse"]);
  expect(onRoute(nearby, "FORWARD").map(item => item.vehicle.vehicle_id)).toEqual(["nearest-forward"]);
});

test("a far, stale, or full unit never keeps a hail open", () => {
  for (const sent of [null, { route: "FORWARD", unitIds: ["unit-1"] } as const]) {
    expect(hasVehicleInHailRange([vehicle()], commuter, sent, now)).toBe(true);
    expect(hasVehicleInHailRange([vehicle({ capacity_status: "FULL" })], commuter, sent, now)).toBe(false);
    expect(hasVehicleInHailRange([vehicle({ latitude: 15.2 })], commuter, sent, now)).toBe(false);
    expect(hasVehicleInHailRange([vehicle({ updated_at: new Date(now - 11 * 60_000).toISOString() })], commuter, sent, now)).toBe(false);
    expect(hasVehicleInHailRange([], commuter, sent, now)).toBe(false);
    expect(hasVehicleInHailRange([vehicle()], null, sent, now)).toBe(false);
  }
});

test("an original match keeps a hail open after its conductor switches route", () => {
  const sent = { route: "FORWARD", unitIds: ["unit-1"] } as const;
  expect(hasVehicleInHailRange([vehicle({ trip_direction: "REVERSE" })], commuter, sent, now)).toBe(true);
  expect(hasVehicleInHailRange([vehicle({ vehicle_id: "other", trip_direction: "REVERSE" })], commuter, sent, now)).toBe(false);
  expect(hasVehicleInHailRange([vehicle({ vehicle_id: "other", trip_direction: "FORWARD" })], commuter, sent, now)).toBe(true);
});

test("after the app is reopened, a unit in either direction keeps a hail open", () => {
  expect(hasVehicleInHailRange([vehicle({ vehicle_id: "other", trip_direction: "REVERSE" })], commuter, null, now)).toBe(true);
});
