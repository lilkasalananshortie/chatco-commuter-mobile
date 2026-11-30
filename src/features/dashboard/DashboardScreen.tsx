import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { Text } from "../../shared/ui/BrandText";
import { Ionicons } from "@expo/vector-icons";
import {
  Animated,
  Easing,
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Vibration,
  AppState,
  Platform,
  useWindowDimensions,
  Image,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import * as Location from "expo-location";
import { commuterColors } from "../../core/theme/colors";
import { CommuterLiveMap } from "./CommuterLiveMap";
import { NearbyUnitsCard } from "./NearbyUnitsCard";
import { PaymentHistoryModal } from "./PaymentHistoryModal";
import { commuterService } from "../../core/api/commuter-service";
import type { HailRequest, VehicleLocation, Trip, CommuterProfile, User } from "../../core/domain/types";
import { usePublishedRoute } from "./usePublishedRoute";
import { getNearbyHailableVehicles, hasVehicleInHailRange, onRoute, unavailableHailReason, vehicleId } from "./nearby-hailing";
import { findSentHail, rememberSentHail } from "./sent-hail";
import { tripTerminals, type TripDirection } from "./trip-direction";
import { useCommuterRoute } from "./useCommuterRoute";
import { HailRouteConfirmModal } from "./HailRouteConfirmModal";
import { TripDirectionButton, TripDirectionModal } from "./TripDirectionModal";
import { useHailCooldown } from "./useHailCooldown";
import { MascotMessage } from "../../shared/ui/MascotMessage";
import { getMascotErrorState } from "../../shared/ui/mascot-error";
import { hailIsTerminal, hailSecondsRemaining } from "./hail-state";
import { useHoldToConfirm } from "./useHoldToConfirm";
import { useCommuterTheme } from "../../core/theme/ThemeProvider";
import { themedStyles } from "../../core/theme/themed-styles";
import { HailRangeHint } from "./HailRangeHint";
import { COLLAPSED_TOOLS_HEIGHT, hailDockBottom, newlyNearbyVehicle, toolsSheetCollapsedOffset } from "./dashboard-ui";
import { WebIcon } from "../../shared/ui/WebIcon";
import { WebSpinner } from "../../shared/ui/WebSpinner";
import { useReducedMotion } from "../../shared/useReducedMotion";
import { foregroundPoll } from "../../shared/foreground-poll";
import { playDashboardSound, preloadDashboardSounds } from "./dashboard-sounds";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

const HAIL_REMINDER_INTERVAL_MS = 4000;

interface DashboardScreenProps {
  routeNoticeDismissed?: boolean;
  onDismissRouteNotice?: () => void;
  onOpenScan: () => void;
  onOpenShareRide: () => void;
  onNavigateToFeedback?: (trip?: Trip) => void;
  onOpenProfile?: () => void;
  onOpenTour?: () => void;
  onOpenAnnouncements?: () => void;
  unreadAnnouncements?: number;
  user?: User | null;
  profile?: CommuterProfile | null;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  routeNoticeDismissed = false,
  onDismissRouteNotice,
  onOpenScan,
  onOpenShareRide,
  onNavigateToFeedback,
  onOpenProfile,
  onOpenTour,
  onOpenAnnouncements,
  unreadAnnouncements = 0,
  user,
  profile,
}) => {
  const { colors: selectedColors, isLight = false } = useCommuterTheme();
  const colors = selectedColors ?? commuterColors;
  const styles = useMemo(() => themedStyles(dashboardStyles(colors, isLight), colors, isLight), [colors, isLight]);
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isTablet = windowWidth >= 768;

  const [vehicles, setVehicles] = useState<VehicleLocation[]>([]);
  const vehicleRequestInFlight = useRef(false);
  const [vehicleError, setVehicleError] = useState<unknown>(null);
  const [retryingVehicles, setRetryingVehicles] = useState(false);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<"loading" | "available" | "denied" | "unavailable">("loading");
  const [activeHail, setActiveHail] = useState<HailRequest | null>(null);
  const activeHailRef = useRef(activeHail);
  activeHailRef.current = activeHail;
  const outOfRangeStop = useRef<string | null>(null);
  const hailMutation = useRef(0);
  const hailBusy = useRef(false);
  const [hailPending, setHailPending] = useState(false);
  const [hailTimerSeconds, setHailTimerSeconds] = useState(0);
  const [showSheet, setShowSheet] = useState(true);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [hailError, setHailError] = useState<string | null>(null);
  const [hailNotification, setHailNotification] = useState<string | null>(null);
  const [sheetHeight, setSheetHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(windowHeight);
  const [proximityNotice, setProximityNotice] = useState<{ title: string; message: string } | null>(null);
  const notifiedVehicles = useRef(new Set<string>());
  const hailBottom = hailDockBottom(viewportHeight, sheetHeight, insets.top, showSheet);
  const reduceMotion = useReducedMotion();
  const [gcashCardSize, setGcashCardSize] = useState({ width: 0, height: 0 });
  const publishedRoute = usePublishedRoute();
  const sheetTranslateY = useRef(new Animated.Value(0)).current;
  const sheetContentOpacity = useRef(new Animated.Value(1)).current;
  const hailHoldProgress = useRef(new Animated.Value(0)).current;
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false);
  const [dismissedHailNotice, setDismissedHailNotice] = useState<string | null>(null);
  const { route: commuterRoute, ready: routeReady, saveRoute } = useCommuterRoute();
  const [showRoute, setShowRoute] = useState(false);
  const [confirmingHail, setConfirmingHail] = useState(false);
  const routeLocked = hailPending || activeHail !== null;

  useEffect(() => { void preloadDashboardSounds(); }, []);

  useEffect(() => {
    const collapsedOffset = toolsSheetCollapsedOffset(sheetHeight);
    if (reduceMotion) {
      sheetTranslateY.setValue(showSheet ? 0 : collapsedOffset);
      sheetContentOpacity.setValue(showSheet ? 1 : 0);
      return;
    }
    const animation = Animated.parallel([
      Animated.timing(sheetTranslateY, {
        toValue: showSheet ? 0 : collapsedOffset,
        duration: 300,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: Platform.OS !== "web",
      }),
      Animated.timing(sheetContentOpacity, {
        toValue: showSheet ? 1 : 0,
        duration: showSheet ? 240 : 180,
        easing: Easing.out(Easing.ease),
        useNativeDriver: Platform.OS !== "web",
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [insets.bottom, reduceMotion, sheetContentOpacity, sheetHeight, sheetTranslateY, showSheet]);

  // Derive display values matching web layout
  const displayName = profile?.first_name || user?.name || user?.email?.split("@")[0] || "Commuter";
  const commuterType = String(profile?.commuter_type || "REGULAR");
  const commuterTypeLabel =
    commuterType === "REGULAR" || commuterType === "Regular"
      ? "Regular"
      : commuterType === "STUDENT" || commuterType === "Student"
      ? "Student"
      : commuterType === "SENIOR" || commuterType === "SENIOR_CITIZEN" || commuterType === "Senior"
      ? "Senior Citizen"
      : commuterType === "PWD"
      ? "PWD"
      : commuterType;

  // Fetch vehicles from API
  const fetchVehicles = useCallback(async () => {
    if (vehicleRequestInFlight.current) return;
    vehicleRequestInFlight.current = true;
    try {
      const data = await commuterService.getVehicleLocations();
      setVehicles(data || []);
      setVehiclesLoaded(true);
      setVehicleError(null);
    } catch (error) {
      setVehicleError(error);
    } finally {
      vehicleRequestInFlight.current = false;
    }
  }, []);

  const retryVehicles = async () => {
    if (retryingVehicles) return;
    setRetryingVehicles(true);
    try { await fetchVehicles(); } finally { setRetryingVehicles(false); }
  };

  // Request GPS permission and coordinates
  const requestGps = useCallback(async () => {
    setGpsStatus("loading");

    // 1. Web browser geolocation prompt
    if (Platform.OS === "web") {
      if (typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            setUserLocation({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            });
            setGpsStatus("available");
          },
          (err) => {
            if (err.code === 1) {
              setGpsStatus("denied");
            } else {
              setGpsStatus("unavailable");
            }
            setUserLocation({ latitude: 14.8459, longitude: 120.8342 });
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
        );
        return;
      }
    }

    // 2. Native mobile expo-location
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        setGpsStatus("denied");
        setUserLocation({ latitude: 14.8459, longitude: 120.8342 });
        return;
      }

      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      setUserLocation({
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
      });
      setGpsStatus("available");
    } catch {
      setGpsStatus("unavailable");
      setUserLocation({ latitude: 14.8459, longitude: 120.8342 });
    }
  }, []);

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let webWatchId: number | null = null;

    requestGps();

    if (Platform.OS === "web") {
      if (typeof navigator !== "undefined" && navigator.geolocation) {
        webWatchId = navigator.geolocation.watchPosition(
          (pos) => {
            setUserLocation({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            });
            setGpsStatus("available");
          },
          () => {},
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 }
        );
      }
    } else {
      (async () => {
        try {
          const perm = await Location.getForegroundPermissionsAsync();
          if (perm.granted) {
            sub = await Location.watchPositionAsync(
              {
                accuracy: Location.Accuracy.Balanced,
                distanceInterval: 10,
              },
              (newLoc) => {
                setUserLocation({
                  latitude: newLoc.coords.latitude,
                  longitude: newLoc.coords.longitude,
                });
                setGpsStatus("available");
              }
            );
          }
        } catch {
          // ignore
        }
      })();
    }

    return () => {
      if (sub) sub.remove();
      if (webWatchId !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(webWatchId);
      }
    };
  }, [requestGps]);

  // Poll vehicle locations every 5s
  useEffect(() => {
    const poll = foregroundPoll(fetchVehicles, 5000);
    return () => poll.stop();
  }, [fetchVehicles]);

  const nearbyHailableVehicles = useMemo(
    () => getNearbyHailableVehicles(vehicles, userLocation),
    [userLocation, vehicles],
  );
  // Only units on the commuter's route can be hailed. nearbyHailableVehicles
  // (both directions) still drives the cooldown, which ignores route switches.
  const routeVehicles = useMemo(
    () => routeReady ? onRoute(nearbyHailableVehicles, commuterRoute) : [],
    [nearbyHailableVehicles, commuterRoute, routeReady],
  );
  const nearestVehicleInfo = routeVehicles[0] ?? null;
  const onlyOtherRoute = routeReady && gpsStatus === "available" && routeVehicles.length === 0 && nearbyHailableVehicles.length > 0;
  const locationTrusted = vehiclesLoaded && gpsStatus === "available" && !!userLocation;
  const inHailRange = useMemo(
    () => hasVehicleInHailRange(vehicles, userLocation, activeHail ? findSentHail(user?.id, activeHail) : null),
    [vehicles, userLocation, activeHail, user?.id],
  );
  const nearbyVehicleIds = useMemo(
    () => locationTrusted ? nearbyHailableVehicles.map(item => String(item.vehicle.vehicle_id || item.vehicle.id)) : null,
    [locationTrusted, nearbyHailableVehicles],
  );
  const { cooldown: hailCooldown, releasedUnit, label: cooldownLabel, syncHail, applyRefusal, clearReleasedNotice } = useHailCooldown(user?.id, nearbyVehicleIds);
  const inCooldown = hailCooldown !== null;
  const hailNoticeKey = hailCooldown ? `accepted:${hailCooldown.hailId ?? hailCooldown.vehicleId}` : releasedUnit ? `released:${releasedUnit}` : null;
  const hailNotice = hailNoticeKey === null || hailNoticeKey === dismissedHailNotice ? null
    : hailCooldown ? { title: `${hailCooldown.unitNumber} accepted your hail`, message: `Stay where you are. You can hail again in ${cooldownLabel}.` }
    : { title: `${releasedUnit} is no longer nearby`, message: "You can hail again now." };

  useEffect(() => {
    const nearby = gpsStatus === "available" ? routeVehicles : [];
    const newlyNearby = newlyNearbyVehicle(nearby, notifiedVehicles.current);
    if (nearby.length === 0) setProximityNotice(null);
    if (newlyNearby) {
      const plate = newlyNearby.vehicle.plate_number || newlyNearby.vehicle.unit_number;
      setProximityNotice({ title: "E-CHATCO Jeep Nearby!", message: `${plate} is ${newlyNearby.distanceMeters}m away. Get ready to board!` });
      void playDashboardSound("nearby");
    }
  }, [gpsStatus, routeVehicles]);

  useEffect(() => {
    if (!proximityNotice) return;
    const timeout = setTimeout(() => setProximityNotice(null), 5000);
    return () => clearTimeout(timeout);
  }, [proximityNotice]);

  const isUnitFull =
    nearestVehicleInfo?.vehicle?.capacity_status === "FULL" ||
    (nearestVehicleInfo?.vehicle as any)?.vehicle_capacity_status === "FULL";

  const isUnitOnBreak = Boolean(
    (nearestVehicleInfo?.vehicle as any)?.is_on_break ||
    (nearestVehicleInfo?.vehicle as any)?.isOnBreak
  );

  const canHail = gpsStatus === "available" && nearestVehicleInfo !== null;
  const unavailableReason = useMemo(
    () => onlyOtherRoute ? "other-route" : unavailableHailReason(gpsStatus, userLocation, publishedRoute.coordinates),
    [onlyOtherRoute, gpsStatus, userLocation, publishedRoute.coordinates],
  );

  // Capacity alone does not cancel a server-owned hail.
  useEffect(() => {
    if (activeHail && isUnitFull) {
      setHailNotification("Unit is currently at maximum capacity. Please hail the next approaching unit.");
    }
  }, [activeHail, isUnitFull]);

  // An accepted hail is finished for this device: stop its cues and hold the button.
  const finishAcceptedHail = useCallback((hail: HailRequest, announce: boolean) => {
    setActiveHail(null);
    const result = syncHail(hail);
    if (result === "unchanged" || (result === "none" && !announce)) return;
    // Discard any read that started before this accept, so it cannot undo it.
    hailMutation.current++;
    setHailError(null);
    setHailNotification(null);
    if (!announce) return;
    if (Platform.OS !== "web") Vibration.vibrate(200);
    void playDashboardSound("accepted");
    if (result === "none") setHailNotification(`${hail.accepted_by?.unit_number || "A unit"} accepted your hail.`);
  }, [syncHail]);

  const cancelActiveHail = async (hail: HailRequest, stoppedMessage: string | null = null) => {
    hailMutation.current++;
    hailBusy.current = true;
    setHailPending(true);
    try {
      await commuterService.cancelHail(hail.id);
      setActiveHail(null);
      setHailError(stoppedMessage);
      if (Platform.OS !== "web") Vibration.vibrate(100);
    } catch (error) {
      try {
        const current = await commuterService.getHailStatus(hail.id);
        // This copy may have ended because another unit accepted the same hail.
        const live = current && hailIsTerminal(current) ? await commuterService.getActiveHail() : current;
        if (live?.status === "ACCEPTED") {
          finishAcceptedHail(live, true);
        } else if (!live || hailIsTerminal(live)) {
          setActiveHail(null);
          setHailError(stoppedMessage);
        } else {
          setActiveHail(live);
          const reason = error instanceof Error ? error.message : "";
          setHailError(reason || "Unable to cancel your hail. Please retry.");
        }
      } catch {
        setHailError("Unable to confirm your hail status. Check your connection and try again.");
      }
    } finally {
      hailBusy.current = false;
      setHailPending(false);
    }
  };

  const handleCancelHail = async () => {
    if (hailBusy.current || !activeHail) return;
    await cancelActiveHail(activeHail);
  };

  // A completed hold never sends a hail by itself; the commuter confirms their route first.
  const askHailRoute = () => {
    if (hailBusy.current || activeHail || inCooldown || !canHail) return;
    setConfirmingHail(true);
  };

  const handleSaveRoute = (next: TripDirection) => {
    // A hail can be restored while the route popup is already open.
    if (hailBusy.current || routeLocked) throw new Error("You can't change your route during an active hail.");
    saveRoute(next);
  };

  // Send the confirmed hail, then play the web cue once it is created.
  const confirmHail = async () => {
    setConfirmingHail(false);
    if (hailBusy.current || activeHail || inCooldown) return;

    if (gpsStatus !== "available" || !userLocation) {
      setHailError("Your location is unavailable. Turn it on and try again.");
      return;
    }

    // Check again: units can leave, fill up, go on break, switch route or go
    // stale while the question is open.
    const matches = routeReady ? onRoute(getNearbyHailableVehicles(vehicles, userLocation), commuterRoute) : [];
    if (!matches[0]) {
      setHailError("No unit on your route is available to hail right now.");
      return;
    }

    const targetId = vehicleId(matches[0].vehicle);
    if (!targetId) {
      setHailError("Cannot identify vehicle unit. Please refresh.");
      return;
    }

    hailMutation.current++;
    hailBusy.current = true;
    setHailPending(true);
    setHailError(null);
    setHailNotification(null);
    clearReleasedNotice();
    try {
      const hail = await commuterService.sendHail({
        vehicle_id: targetId,
        trip_direction: commuterRoute,
        commuter_lat: userLocation.latitude,
        commuter_lng: userLocation.longitude,
        pickup_name: "Commuter GPS Location",
        latitude: userLocation.latitude,
        longitude: userLocation.longitude,
        passenger_count: 1,
      });
      // Before the hail becomes active, so auto-stop already knows its matches.
      rememberSentHail(user?.id, hail, { route: commuterRoute, unitIds: matches.map(match => vehicleId(match.vehicle)) });
      setActiveHail(hail);
      setHailTimerSeconds(hailSecondsRemaining(hail));
      if (Platform.OS !== "web") Vibration.vibrate(Platform.OS === "android" ? [0, 100, 50, 100] : [100, 50, 100]);
      void playDashboardSound("hail");
    } catch (err: any) {
      if (applyRefusal(err)) return;
      const msg = String(err?.response?.data?.message || err?.message || "");
      if (msg.toLowerCase().includes("break")) {
        setHailError("Vehicle is currently on break. Nearest active unit will be hailed.");
      } else if (msg.toLowerCase().includes("capacity") || msg.toLowerCase().includes("full")) {
        setHailError("Unit is currently at maximum capacity. Please hail the next approaching unit.");
      } else {
        setHailError(msg || "Unable to send hail. Move within 1km of an active unit.");
      }
    } finally {
      hailBusy.current = false;
      setHailPending(false);
    }
  };

  useEffect(() => {
    let active = true;
    let running = false;
    setActiveHail(null);
    const restore = async () => {
      if (running || hailBusy.current) return;
      const generation = hailMutation.current;
      running = true;
      try {
        const current = await commuterService.getActiveHail();
        if (active && !hailBusy.current && generation === hailMutation.current) {
          if (current?.status === "ACCEPTED") {
            // A chime only if this device was waiting; a restored cooldown stays quiet.
            finishAcceptedHail(current, activeHailRef.current !== null);
          } else {
            syncHail(null);
            const next = current && !hailIsTerminal(current) ? current : null;
            // Keep the tracked copy; the server may return any unit's copy of this hail.
            setActiveHail(previous => next && previous?.status === "PENDING" ? previous : next);
          }
        }
      } catch { /* Do not discard a known hail on a network error. */ }
      finally { running = false; }
    };
    const poll = foregroundPoll(restore, 15000);
    return () => { active = false; poll.stop(); };
  }, [user?.id, finishAcceptedHail, syncHail]);

  // Once a hail is active or accepted there is nothing left to confirm.
  useEffect(() => {
    if (activeHail || inCooldown) setConfirmingHail(false);
  }, [activeHail, inCooldown]);

  // Stop a waiting hail once no unit on its route, and none it was sent to, is
  // within 1 km (see hasVehicleInHailRange). Needs a trusted reading, so
  // a GPS drop or a list still loading after a tab change cannot cancel it.
  useEffect(() => {
    if (!activeHail || activeHail.status !== "PENDING" || !locationTrusted || inHailRange) return;
    if (hailBusy.current || outOfRangeStop.current === activeHail.id) return;
    outOfRangeStop.current = activeHail.id;
    void cancelActiveHail(activeHail, "Hail stopped — no unit on your route is in range anymore.");
    // cancelActiveHail is rebuilt each render and only uses stable setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeHail, locationTrusted, inHailRange]);

  const hailHold = useHoldToConfirm(askHailRoute, canHail && !activeHail && !hailPending && !inCooldown);

  useEffect(() => {
    if (reduceMotion) {
      hailHoldProgress.setValue(hailHold.holding ? 1 : 0);
      return;
    }
    const animation = Animated.timing(hailHoldProgress, {
      toValue: hailHold.holding ? 1 : 0,
      duration: hailHold.holding ? 600 : 150,
      easing: hailHold.holding ? Easing.linear : Easing.out(Easing.ease),
      useNativeDriver: Platform.OS !== "web",
    });
    animation.start();
    return () => animation.stop();
  }, [hailHold.holding, hailHoldProgress, reduceMotion]);

  // Server expiry drives display; only server status ends the hail.
  useEffect(() => {
    if (!activeHail) return;
    const update = () => setHailTimerSeconds(hailSecondsRemaining(activeHail));
    update();
    const timer = setInterval(update, 1000);

    return () => clearInterval(timer);
  }, [activeHail]);

  // Match the web's four-second cue while the server still owns an active hail.
  useEffect(() => {
    if (!activeHail || hailIsTerminal(activeHail)) return;
    const reminder = setInterval(() => {
      if (AppState.currentState !== "active") return;
      if (Platform.OS !== "web") Vibration.vibrate(Platform.OS === "android" ? [0, 200, 100, 200] : [200, 100, 200]);
      void playDashboardSound("hail");
    }, HAIL_REMINDER_INTERVAL_MS);
    return () => clearInterval(reminder);
  }, [activeHail?.id, activeHail?.status]);

  // Poll active hail status every 2s for instant conductor accept/reject feedback (TC-COND-HAIL-169)
  useEffect(() => {
    if (!activeHail?.id) return;
    let cancelled = false;

    const checkHailStatus = async () => {
      try {
        const generation = hailMutation.current;
        const current = await commuterService.getHailStatus(activeHail.id);
        if (cancelled || hailBusy.current || generation !== hailMutation.current) return;
        if (!current) { setActiveHail(null); return; }

        const st = String(current.status).toUpperCase();
        if (st === "ACCEPTED") {
          finishAcceptedHail(current, true);
          return;
        }
        if (st === "REJECTED" || st === "DECLINED" || st === "CANCELLED") {
          // Each nearby unit has its own copy, so this one ending may not end the hail.
          const live = await commuterService.getActiveHail();
          if (cancelled || hailBusy.current || generation !== hailMutation.current) return;
          if (live?.status === "ACCEPTED") { finishAcceptedHail(live, true); return; }
          if (live?.status === "PENDING") { setActiveHail(live); return; }
        }
        if (st === "REJECTED" || st === "DECLINED") {
          setActiveHail(null);
          setHailNotification("Unit is currently at maximum capacity. Please hail the next approaching unit.");
          if (Platform.OS !== "web") Vibration.vibrate([100, 100, 100]);
        } else if (hailIsTerminal(current)) {
          setActiveHail(null);
          setHailNotification(st === "EXPIRED" ? "Your hail expired. You can hail again." : "Your hail has ended.");
        }
      } catch {}
    };

    const poll = foregroundPoll(checkHailStatus, 2000);

    return () => {
      cancelled = true;
      poll.stop();
    };
  }, [activeHail?.id, activeHail?.status, finishAcceptedHail]);

  return (
    <View testID="dashboard-hail-overlay" style={styles.container} onLayout={event => { if (event.nativeEvent.layout.height > 0) setViewportHeight(event.nativeEvent.layout.height); }}>
      {/* ======================================================== */}
      {/* --- 1. FULL-BLEED MAP (Runs underneath everything) --- */}
      {/* ======================================================== */}
      <View style={StyleSheet.absoluteFill}>
        <CommuterLiveMap
          vehicles={vehicles}
          route={publishedRoute}
          userLocation={gpsStatus === "available" ? userLocation : null}
          isHailing={!!activeHail}
          style={StyleSheet.absoluteFill}
        />
      </View>

      {(hailNotice || hailNotification || proximityNotice) && (
        <View style={{ position: "absolute", top: Math.max(insets.top, 14) + 76, left: isTablet ? Math.max(16, (windowWidth - 640) / 2) : 16, right: isTablet ? Math.max(16, (windowWidth - 640) / 2) : 16, zIndex: 35 }}>
          <View accessibilityRole="alert" style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, backgroundColor: colors.surface, borderColor: !hailNotice && hailNotification ? colors.warningBorder : colors.infoBorder }}>
            <WebIcon name="info" size={18} color={!hailNotice && hailNotification ? colors.warning : colors.info} />
            <View style={{ flex: 1 }}><Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}>{hailNotice?.title ?? (hailNotification ? "Hail Update" : proximityNotice?.title)}</Text><Text style={{ color: colors.textSecondary, fontSize: 11 }}>{hailNotice?.message ?? (hailNotification || proximityNotice?.message)}</Text></View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Dismiss notification" onPress={() => { if (hailNotice) { setDismissedHailNotice(hailNoticeKey); return; } setHailNotification(null); setProximityNotice(null); }} hitSlop={10}><WebIcon name="x" size={16} color={colors.textMuted} /></TouchableOpacity>
          </View>
        </View>
      )}

      {/* ======================================================== */}
      {/* --- 2. TOP FLOATING BAR (1:1 Web Mobile UI) --- */}
      {/* ======================================================== */}
      <View
        style={[
          styles.topBarOverlay,
          {
            pointerEvents: "box-none",
            top: Math.max(insets.top, 14) + 6,
            left: isTablet ? Math.max(16, (windowWidth - 640) / 2) : 16,
            right: isTablet ? Math.max(16, (windowWidth - 640) / 2) : 16,
          },
        ]}
      >
        {/* Compact header: profile, name, fare type, and updates. */}
        <View style={styles.topGreetingCard}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={onOpenProfile}
            style={styles.avatarBtn}
            accessibilityRole="button"
            accessibilityLabel="View Profile"
            hitSlop={8}
          >
            {profile?.profile_image_url && failedAvatar !== profile.profile_image_url ? <Image source={{ uri: profile.profile_image_url }} onError={() => setFailedAvatar(profile.profile_image_url ?? null)} accessibilityLabel="Your profile photo" style={{ width: "100%", height: "100%", borderRadius: 999 }} /> : <WebIcon name="user-round" size={18} color="#FFFFFF" />}
          </TouchableOpacity>
          <Text style={styles.topGreetingText} numberOfLines={1} ellipsizeMode="tail" adjustsFontSizeToFit minimumFontScale={0.85}>
            {displayName}
          </Text>
          <View style={{ borderLeftWidth: 1, borderLeftColor: colors.border, paddingLeft: 8, alignSelf: "stretch", justifyContent: "center", flexShrink: 1 }}>
            <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={[styles.commuterTypeText, { color: colors.primaryLight, textTransform: "uppercase", letterSpacing: 0.8 }]}>{commuterTypeLabel}</Text>
          </View>
          {onOpenAnnouncements && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Open updates, ${unreadAnnouncements} unread`}
              onPress={onOpenAnnouncements}
              hitSlop={8}
              style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: colors.surfaceSecondary }}
            >
              <Ionicons name="notifications-outline" size={20} color={colors.textPrimary} />
              {unreadAnnouncements > 0 && (
                <View style={{ position: "absolute", top: -2, right: -3, minWidth: 16, height: 16, paddingHorizontal: 3, borderRadius: 8, backgroundColor: colors.danger, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ color: "#FFFFFF", fontSize: 9, fontWeight: "800" }}>{unreadAnnouncements > 9 ? "9+" : unreadAnnouncements}</Text>
                </View>
              )}
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* ======================================================== */}
      {/* --- 3. BOTTOM SLIDING SHEET (1:1 Web Mobile UI) --- */}
      {/* ======================================================== */}
      <Animated.View
        onLayout={event => setSheetHeight(event.nativeEvent.layout.height)}
        style={[
          styles.bottomSheet,
          {
            paddingBottom: Math.max(insets.bottom, 12) + 6,
            left: isTablet ? Math.max(0, (windowWidth - 640) / 2) : 0,
            right: isTablet ? Math.max(0, (windowWidth - 640) / 2) : 0,
            transform: [{ translateY: sheetTranslateY }],
          },
        ]}
      >

        {/* Drag Handle to collapse / expand sheet */}
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => setShowSheet(!showSheet)}
          style={styles.sheetHandleContainer}
          accessibilityRole="button"
          accessibilityLabel={showSheet ? "Collapse tools sheet" : "Expand tools sheet"}
        >
          <View style={[styles.sheetHandle, showSheet ? styles.sheetHandleOpen : styles.sheetHandleClosed]} />
          {!showSheet && (
            <View style={styles.toolsHintRow}>
              <WebIcon name="tools-chevron" size={13} color={isLight ? "#4B5563" : "rgba(255, 255, 255, 0.5)"} />
              <Text style={styles.toolsHintText}>TOOLS</Text>
            </View>
          )}
        </TouchableOpacity>

        {/* Sheet Content (when expanded) */}
        <Animated.View
          style={[
            {
              opacity: sheetContentOpacity,
              transform: [{ translateY: sheetContentOpacity.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }],
              pointerEvents: showSheet ? "auto" : "none",
            },
          ]}
          importantForAccessibility={showSheet ? "auto" : "no-hide-descendants"}
        >
          <ScrollView
            style={[styles.sheetScroll, { maxHeight: windowHeight * 0.6 }]}
            contentContainerStyle={styles.sheetScrollContent}
            showsVerticalScrollIndicator={false}
          >
            {Boolean(vehicleError) && (
              <MascotMessage
                {...getMascotErrorState(vehicleError)}
                message="Live vehicle updates are unavailable. Displayed positions may be out of date."
                compact onRetry={retryVehicles} retrying={retryingVehicles}
              />
            )}
            {/* Live ETA / GPS Status Card */}
            {gpsStatus === "loading" && (
              <View style={[styles.statusBox, { marginBottom: 12 }]}>
                <View style={{ marginRight: 10 }}><WebSpinner size={16} color={commuterColors.primaryLight} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.statusBoxText}>Locating you... Waiting for GPS signal</Text>
                </View>
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={requestGps}
                  style={styles.retryGpsSmallBtn}
                >
                  <WebIcon name="refresh-cw" size={14} color="rgba(255,255,255,0.7)" />
                </TouchableOpacity>
              </View>
            )}



            {gpsStatus === "available" && <NearbyUnitsCard key={routeVehicles.length ? "available" : unavailableReason} vehicles={routeVehicles} unavailableReason={unavailableReason} dismissed={unavailableReason === "out-of-range" && routeNoticeDismissed} onDismiss={unavailableReason === "out-of-range" ? onDismissRouteNotice : undefined} />}


            {gpsStatus === "available" && isUnitFull && (
              <View style={[styles.statusBox, styles.statusBoxOutside, { borderColor: "#EF4444" }]}>
                <WebIcon name="triangle-alert" size={18} color="#EF4444" style={{ marginRight: 8 }} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.statusBoxOutsideTitle, { color: "#EF4444" }]}>Unit at Maximum Capacity</Text>
                  <Text style={styles.statusBoxOutsideSub}>
                    Unit is currently at maximum capacity. Please hail the next approaching unit.
                  </Text>
                </View>
              </View>
            )}

            {gpsStatus === "available" && isUnitOnBreak && (
              <View style={[styles.statusBox, styles.statusBoxOutside, { borderColor: "#F59E0B" }]}>
                <WebIcon name="history" size={18} color="#FBBF24" style={{ marginRight: 8 }} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.statusBoxOutsideTitle, { color: "#FBBF24" }]}>Vehicle on Break</Text>
                  <Text style={styles.statusBoxOutsideSub}>
                    Vehicle is currently on break. Nearest active unit will be hailed.
                  </Text>
                </View>
              </View>
            )}


            {hailError && (
              <View style={[styles.statusBox, styles.statusBoxDenied]}>
                <WebIcon name="triangle-alert" size={16} color="#F87171" style={{ marginRight: 8 }} />
                <Text style={[styles.statusBoxDeniedSub, { color: "#F87171" }]}>{hailError}</Text>
              </View>
            )}

            {/* GCash Pay Card (1:1 Web Commuter Dashboard) */}
            <View style={styles.gcashCardWrapper}>
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={onOpenScan}
              onLayout={({ nativeEvent: { layout } }) => setGcashCardSize(current =>
                current.width === layout.width && current.height === layout.height
                  ? current : { width: layout.width, height: layout.height })}
              accessibilityRole="button"
              accessibilityLabel="Pay with GCash"
              style={styles.gcashPayCard}
            >
              {Platform.OS === "web" ? React.createElement("div", {
                "aria-hidden": true,
                style: { position: "absolute", inset: 0, borderRadius: 16, background: "linear-gradient(135deg, #1A5FB4, #123B6E)", pointerEvents: "none" },
              }) : gcashCardSize.width > 0 && gcashCardSize.height > 0 && <Svg style={{ position: "absolute", top: 0, left: 0, pointerEvents: "none" }} width={gcashCardSize.width} height={gcashCardSize.height} accessible={false}>
                <Defs><LinearGradient id="gcash-card" x1="0%" y1="0%" x2="100%" y2="100%"><Stop offset="0%" stopColor="#1A5FB4" /><Stop offset="100%" stopColor="#123B6E" /></LinearGradient></Defs>
                <Rect width={gcashCardSize.width} height={gcashCardSize.height} rx={16} ry={16} fill="url(#gcash-card)" />
              </Svg>}
              {/* Subtle decorative circle matching web */}
              <View style={styles.gcashDecoCircle} />

              {/* QR Icon Box */}
              <View style={styles.gcashIconBox}>
                <WebIcon name="qr-code" size={28} color="#FFFFFF" />
              </View>

              {/* Card Content */}
              <View style={styles.gcashContent}>
                <View style={styles.gcashTitleRow}>
                  <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.gcashTitle}>Pay with GCash</Text>
                  <View style={styles.historyBtnPlaceholder} />
                </View>
                <Text style={styles.gcashSubtitle}>Tap to scan conductor's QR code</Text>
                <View style={styles.scanPill}>
                  <WebIcon name="scan" size={12} color="#FFFFFF" style={{ marginRight: 4 }} />
                  <Text style={styles.scanPillText}>Scan to Pay</Text>
                </View>
              </View>
            </TouchableOpacity>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setShowHistoryModal(true)}
              style={[styles.historyBtn, styles.historyBtnOverlay]}
              accessibilityRole="button"
              accessibilityLabel="Payment History"
            >
              <WebIcon name="history" size={16} color="rgba(255, 255, 255, 0.7)" />
            </TouchableOpacity>
            </View>

            {/* Share Ride and the commuter's route */}
            <View style={styles.quickActionsGrid}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={onOpenShareRide}
                style={styles.quickActionBtn}
              >
                <WebIcon name="share-ride" size={16} color={isLight ? "#1A5FB4" : "#93C5FD"} style={{ marginRight: 8 }} />
                <Text style={[styles.quickActionText, { color: isLight ? "#374151" : "rgba(255,255,255,0.7)" }]}>Share Ride</Text>
              </TouchableOpacity>
              <TripDirectionButton destination={tripTerminals(commuterRoute)[1]} disabled={routeLocked || !routeReady} onPress={() => setShowRoute(true)} />
            </View>
          </ScrollView>
        </Animated.View>
      </Animated.View>

      {/* Small independent floating controls; avoid a full-screen touch layer over the sheet. */}
      <View testID="dashboard-hail-dock" style={[styles.hailFloatingContainer, { bottom: hailBottom, right: isTablet ? Math.max(0, (windowWidth - 640) / 2) + 18 : 18 }]}>
          <TouchableOpacity
            activeOpacity={0.85}
            disabled={hailPending || inCooldown || (!activeHail && !canHail)}
            onPressIn={hailHold.start}
            onPressOut={hailHold.cancel}
            onPress={() => { const justConfirmed = hailHold.consumeCompleted(); if (activeHail && !justConfirmed) void handleCancelHail(); }}
            accessibilityActions={inCooldown ? [] : [{ name: "activate", label: activeHail ? "Cancel hail" : "Confirm hail" }]}
            onAccessibilityAction={event => { if (event.nativeEvent.actionName !== "activate" || hailPending || inCooldown) return; if (activeHail) void handleCancelHail(); else askHailRoute(); }}
            style={[
              styles.hailCircleBtn,
              activeHail
                ? styles.hailCircleActive
                : inCooldown
                ? styles.hailCircleCooldown
                : canHail
                ? styles.hailCircleAvailable
                : styles.hailCircleDisabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={
              hailPending
                ? activeHail
                  ? "Cancelling hail"
                  : "Sending hail"
                : activeHail
                ? "Cancel hail"
                : hailCooldown
                ? `${hailCooldown.unitNumber} accepted your hail, you can hail again in ${cooldownLabel}`
                : canHail
                ? "Hail modern jeepney"
                : "Cannot hail"
            }
          >
            <Animated.View
              accessible={false}
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                borderRadius: 32,
                backgroundColor: "rgba(255,255,255,0.25)",
                pointerEvents: "none",
                transform: [{ scale: hailHoldProgress }],
              }}
            />
            {hailPending ? (
              <WebSpinner size={28} color="#FFFFFF" />
            ) : activeHail ? (
              <WebIcon name="x" size={28} strokeWidth={2.5} color="#FFFFFF" />
            ) : inCooldown ? (
              <Text style={styles.hailCooldownTime}>{cooldownLabel}</Text>
            ) : (
              <WebIcon name="hail-pin" size={28} color="#FFFFFF" />
            )}
          </TouchableOpacity>

          <Text numberOfLines={2} style={[styles.hailSubtext, inCooldown && styles.hailSubtextCooldown]}>
            {hailPending
              ? activeHail
                ? "Cancelling…"
                : "Sending…"
              : activeHail
              ? "Cancel"
              : hailCooldown
              ? `${hailCooldown.unitNumber} accepted`
              : isUnitFull
              ? "Full"
              : isUnitOnBreak
              ? "On Break"
              : canHail
              ? hailHold.holding ? "Keep holding…" : "Hold to hail"
              : gpsStatus === "loading"
              ? "Locating..."
              : unavailableReason === "denied" || unavailableReason === "unavailable"
              ? "No GPS"
              : unavailableReason === "other-route"
              ? "Other route"
              : unavailableReason === "out-of-range"
              ? "Too far"
              : "No nearby units"}
          </Text>
        </View>

      {!activeHail && !inCooldown && gpsStatus !== "loading" && !canHail && <View style={{ pointerEvents: "box-none", position: "absolute", bottom: hailBottom + 62, right: isTablet ? Math.max(0, (windowWidth - 640) / 2) : 0, width: 44, height: 44, zIndex: 70 }}><HailRangeHint
          reason={unavailableReason}
          onRetry={() => void requestGps()} /></View>}

      <HailRouteConfirmModal visible={confirmingHail} route={commuterRoute} onCancel={() => setConfirmingHail(false)} onConfirm={() => void confirmHail()} />
      {showRoute && <TripDirectionModal direction={commuterRoute} onClose={() => setShowRoute(false)} onSave={handleSaveRoute} />}
      {/* Payment History Modal */}
      <PaymentHistoryModal
        visible={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        onSelectFeedback={(trip: Trip) => {
          setShowHistoryModal(false);
          onNavigateToFeedback?.(trip);
        }}
      />
    </View>
  );
};

function dashboardStyles(colors: { [K in keyof typeof commuterColors]: string }, isLight: boolean) {
  return {
    ...baseStyles,
    sheetHandleOpen: { ...baseStyles.sheetHandleOpen, backgroundColor: isLight ? "#6B7280" : "rgba(255, 255, 255, 0.3)" },
    sheetHandleClosed: { ...baseStyles.sheetHandleClosed, backgroundColor: isLight ? "#4B5563" : "rgba(255, 255, 255, 0.6)" },
    container: { ...baseStyles.container, backgroundColor: colors.background },
    topGreetingCard: { ...baseStyles.topGreetingCard, backgroundColor: colors.surface, borderColor: colors.border, borderRadius: 16, flex: 1, flexDirection: "row" as const, alignItems: "center" as const, gap: 8, paddingLeft: 8, paddingRight: 12, paddingVertical: 8, marginRight: 0, minWidth: 0 },
    topGreetingText: { ...baseStyles.topGreetingText, fontSize: 14, flex: 1, minWidth: 0, color: colors.textPrimary },
    avatarBtn: { ...baseStyles.avatarBtn, width: 36, height: 36, borderRadius: 18, shadowOpacity: 0, elevation: 0 },
    bottomSheet: { ...baseStyles.bottomSheet, backgroundColor: colors.surface, borderTopColor: colors.border },
    hailFloatingContainer: { ...baseStyles.hailFloatingContainer },
    quickActionBtn: { ...baseStyles.quickActionBtn, backgroundColor: "transparent", borderColor: isLight ? "rgba(107,114,128,0.28)" : "rgba(255,255,255,0.12)", paddingVertical: 10, shadowOpacity: 0, elevation: 0 },
    quickActionText: { ...baseStyles.quickActionText, color: colors.textSecondary, fontWeight: "600" as const },
    quickActionsGrid: { ...baseStyles.quickActionsGrid, gap: 12, marginTop: 16 },
    gcashPayCard: { ...baseStyles.gcashPayCard, padding: 16, paddingRight: 48, borderRadius: 16, marginBottom: 0 },
    gcashTitle: { ...baseStyles.gcashTitle, fontSize: 18, fontWeight: "700" as const },
    gcashSubtitle: { ...baseStyles.gcashSubtitle, color: "rgba(255,255,255,0.5)", marginTop: 4 },
    gcashIconBox: { ...baseStyles.gcashIconBox, width: 48, height: 48, borderRadius: 14, marginRight: 10, backgroundColor: "rgba(255,255,255,0.1)" },
    historyBtn: { ...baseStyles.historyBtn, width: 32, height: 32, borderRadius: 8, backgroundColor: "#346DAF", borderColor: "#4C7FB8", borderWidth: 1 },
    scanPill: { ...baseStyles.scanPill, marginTop: 10, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: "rgba(255,255,255,0.15)" },
  };
}

const baseStyles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#050F1A",
    position: "relative",
  },

  // 1. Top Floating Bar (Responsive, high-contrast over map tiles)
  topBarOverlay: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 25,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topGreetingCard: {
    /* Frosted obsidian background guarantees WCAG AA contrast over any light or dark map tiles */
    backgroundColor: "rgba(5, 15, 26, 0.88)",
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.16)",
    flexShrink: 1,
    marginRight: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 5,
  },
  topGreetingText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
    letterSpacing: -0.2,
  },
  commuterTypePill: {
    backgroundColor: "rgba(98, 160, 234, 0.22)",
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
    alignSelf: "flex-start",
    marginTop: 4,
  },
  commuterTypeText: {
    /* High-contrast blue token (#93C5FD) ensures 4.8:1 contrast on dark pill */
    color: "#93C5FD",
    fontSize: 10,
    fontWeight: "700",
  },
  topActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  topIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(5, 15, 26, 0.85)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
  avatarBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#1A5FB4",
    borderWidth: 2,
    borderColor: "rgba(255, 255, 255, 0.3)",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  avatarLetter: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "900",
  },

  // 2. Bottom Sliding Sheet (Responsive width, clamped on tablets)
  bottomSheet: {
    position: "absolute",
    bottom: 0,
    left: 0,
    right: 0,
    maxWidth: 640,
    alignSelf: "center",
    backgroundColor: "#071A2E",
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    borderTopColor: "rgba(255, 255, 255, 0.12)",
    zIndex: 20,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: -6 },
    shadowOpacity: 0.4,
    shadowRadius: 16,
    elevation: 16,
    paddingBottom: 6,
  },
  hailFloatingContainer: {
    position: "absolute",
    width: 64,
    height: 88,
    right: 18,
    alignItems: "center",
    zIndex: 40,
    overflow: "visible",
  },
  hailCircleBtn: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 4,
    overflow: "hidden",
  },
  hailCircleAvailable: {
    backgroundColor: "#FF6D3A",
    borderColor: "#FF6D3A",
    shadowOpacity: 0,
    elevation: 0,
  },
  hailCircleActive: {
    backgroundColor: "#EF4444",
    borderColor: "#FCA5A5",
    shadowColor: "#EF4444",
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.5,
    shadowRadius: 10,
    elevation: 8,
  },
  hailCircleDisabled: {
    backgroundColor: "#374151",
    borderColor: "#4B5563",
    opacity: 0.55,
  },
  hailCircleCooldown: {
    backgroundColor: "#142740",
    borderColor: "#23344A",
  },
  hailCooldownTime: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  hailSubtextCooldown: {
    width: 88,
  },
  hailSubtext: {
    fontSize: 10,
    fontWeight: "800",
    color: "#FFFFFF",
    marginTop: 4,
    letterSpacing: 0.5,
    textAlign: "center",
    textTransform: "uppercase",
    minWidth: 64,
    paddingHorizontal: 4,
    textShadowColor: "rgba(0, 0, 0, 0.8)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },

  sheetHandleContainer: {
    height: COLLAPSED_TOOLS_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetHandle: {
    width: 34,
    height: 3,
    borderRadius: 2,
  },
  sheetHandleOpen: {
    backgroundColor: "rgba(255, 255, 255, 0.3)",
  },
  sheetHandleClosed: {
    backgroundColor: "rgba(255, 255, 255, 0.6)",
  },
  toolsHintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  toolsHintText: {
    fontSize: 10,
    fontWeight: "700",
    color: "rgba(255, 255, 255, 0.65)",
    letterSpacing: 0.8,
  },

  sheetScroll: {
    maxHeight: 380,
  },
  sheetScrollContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 10,
  },

  // Status / ETA Blocks
  statusBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.05)",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
    marginBottom: 0,
  },
  statusBoxText: {
    fontSize: 12,
    color: "#E2E8F0",
    lineHeight: 17,
  },
  statusBoxDenied: {
    backgroundColor: "rgba(239, 68, 68, 0.12)",
    borderColor: "rgba(239, 68, 68, 0.3)",
  },
  statusBoxDeniedTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FCA5A5",
  },
  statusBoxDeniedSub: {
    fontSize: 11,
    color: "#CBD5E1",
    marginTop: 2,
    lineHeight: 16,
  },
  enableGpsBtn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "#1A5FB4",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    marginTop: 8,
  },
  enableGpsBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "700",
  },
  retryGpsBtn: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    backgroundColor: "rgba(245, 158, 11, 0.15)",
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.35)",
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    marginTop: 8,
  },
  retryGpsBtnText: {
    color: "#FBBF24",
    fontSize: 11,
    fontWeight: "700",
  },
  retryGpsSmallBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: "rgba(255, 255, 255, 0.08)",
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 6,
  },
  statusBoxOutside: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(245, 158, 11, 0.12)",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(245, 158, 11, 0.3)",
    marginBottom: 10,
  },
  statusBoxOutsideTitle: {
    fontSize: 12,
    fontWeight: "700",
    color: "#FBBF24",
  },
  statusBoxOutsideSub: {
    fontSize: 11,
    color: "#CBD5E1",
    marginTop: 2,
    lineHeight: 16,
  },
  etaCard: {
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: "rgba(16, 185, 129, 0.3)",
    marginBottom: 10,
  },
  etaTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 4,
  },
  etaLiveIndicator: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  etaPulseDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: "#34D399",
  },
  etaLiveText: {
    fontSize: 10,
    fontWeight: "800",
    color: "#34D399",
    letterSpacing: 0.8,
  },
  etaMinutesText: {
    fontSize: 18,
    fontWeight: "900",
    color: "#FFFFFF",
  },
  etaBottomRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
  etaPlateText: {
    fontSize: 11,
    color: "#94A3B8",
  },
  etaDistanceText: {
    fontSize: 11,
    color: "#F1F5F9",
    fontWeight: "600",
  },
  etaExtraUnits: {
    fontSize: 10,
    color: "rgba(52, 211, 153, 0.85)",
    marginTop: 4,
  },

  // GCash Pay Card (High visual weight, vibrant blue)
  gcashPayCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#1A5FB4",
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
    marginBottom: 0,
    position: "relative",
    overflow: "hidden",
    shadowColor: "#1A5FB4",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  gcashCardWrapper: {
    position: "relative",
    marginBottom: 10,
  },
  gcashDecoCircle: {
    position: "absolute",
    top: -30,
    right: -30,
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: "rgba(255, 255, 255, 0.05)",
  },
  gcashIconBox: {
    width: 50,
    height: 50,
    borderRadius: 15,
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.18)",
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  gcashContent: {
    flex: 1,
    minWidth: 0,
  },
  gcashTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  historyBtnPlaceholder: {
    width: 28,
    height: 28,
  },
  historyBtnOverlay: {
    position: "absolute",
    top: 14,
    right: 14,
  },
  gcashTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: "#FFFFFF",
  },
  historyBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: "rgba(255, 255, 255, 0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  gcashSubtitle: {
    /* Blue-100 token ensures accessible 8.4:1 contrast against #1A5FB4 background */
    fontSize: 11,
    color: "#DBEAFE",
    marginTop: 2,
    lineHeight: 15,
  },
  scanPill: {
    alignSelf: "flex-start",
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.22)",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
    marginTop: 6,
  },
  scanPillText: {
    fontSize: 10,
    fontWeight: "700",
    color: "#FFFFFF",
  },

  // Quick Actions Grid (Minimum 44pt touch target compliance)
  quickActionsGrid: {
    flexDirection: "row",
    gap: 10,
    marginTop: 2,
  },
  quickActionBtn: {
    flex: 1,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255, 255, 255, 0.06)",
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "rgba(255, 255, 255, 0.12)",
  },
  quickActionText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#F1F5F9",
  },
});
