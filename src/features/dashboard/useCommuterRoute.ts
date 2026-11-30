import { useCallback, useEffect, useState } from "react";
import { appStorage } from "../../core/storage/app-storage";
import { toTripDirection, type TripDirection } from "./trip-direction";

export const ROUTE_STORAGE_KEY = "chatco_commuter_route";

// The dashboard unmounts on tab changes; keep the choice so it never flashes the default.
let saved: TripDirection | null = null;

/** The commuter's route, remembered on this device. Not `ready` until storage was read. */
export function useCommuterRoute() {
  const [route, setRoute] = useState<TripDirection>(saved ?? "FORWARD");
  const [ready, setReady] = useState(saved !== null);

  useEffect(() => {
    if (saved !== null) return;
    let active = true;
    void appStorage.getItem(ROUTE_STORAGE_KEY).catch(() => null).then(value => {
      // A choice made while storage was loading wins over the older one.
      saved ??= toTripDirection(value);
      if (!active) return;
      setRoute(saved);
      setReady(true);
    });
    return () => { active = false; };
  }, []);

  const saveRoute = useCallback((next: TripDirection) => {
    saved = next;
    setRoute(next);
    setReady(true);
    // If storage fails, the choice still applies until the app closes.
    void appStorage.setItem(ROUTE_STORAGE_KEY, next).catch(() => {});
  }, []);

  return { route, ready, saveRoute };
}
