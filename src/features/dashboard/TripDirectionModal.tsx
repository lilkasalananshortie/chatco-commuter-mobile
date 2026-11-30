import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Modal, PanResponder, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Text } from "../../shared/ui/BrandText";
import { WebIcon } from "../../shared/ui/WebIcon";
import { useCommuterTheme } from "../../core/theme/ThemeProvider";
import { useReducedMotion } from "../../shared/useReducedMotion";
import { useWebDialogEntrance } from "../../shared/useWebDialogEntrance";
import { RouteConfirmCard } from "./HailRouteConfirmModal";
import { tripTerminals, type TripDirection } from "./trip-direction";

const KNOB_SIZE = 48;
const TRACK_PADDING = 4;
const COMMIT_RATIO = 0.9;
const SWITCHED_MS = 900;

/** The conductor app's trip direction button, beside Share Ride. */
export function TripDirectionButton({ destination, disabled, onPress }: { destination: string; disabled: boolean; onPress: () => void }) {
  const { colors, isLight } = useCommuterTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={`Trip direction: to ${destination}`} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={{ flex: 1, minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: isLight ? "#FFFFFF" : "#131C2E", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 8, paddingVertical: 10, opacity: disabled ? 0.5 : 1 }}>
    <Ionicons name="git-compare-outline" size={14} color={isLight ? "#6B7280" : "rgba(255,255,255,0.6)"} />
    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ flexShrink: 1, color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}>{`To ${destination}`}</Text>
  </Pressable>;
}

/** Each completed slide flips the direction. The return trip slides right to left. */
function DirectionSlider({ reverse, onSwitch }: { reverse: boolean; onSwitch: () => void }) {
  const { isLight } = useCommuterTheme();
  const reducedMotion = useReducedMotion();
  const [trackWidth, setTrackWidth] = useState(0);
  const [switched, setSwitched] = useState(false);
  const drag = useRef(new Animated.Value(0)).current;
  const dragged = useRef(0);
  const committing = useRef(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Read through a ref: the dashboard re-renders while it polls, and a new
  // callback must not replace the gesture handler in the middle of a slide.
  const latestSwitch = useRef(onSwitch);
  latestSwitch.current = onSwitch;
  const maxDrag = Math.max(trackWidth - KNOB_SIZE - TRACK_PADDING * 2, 1);
  const innerWidth = Math.max(trackWidth - TRACK_PADDING * 2, KNOB_SIZE);
  const accent = isLight ? "#1A5FB4" : "#62A0EA";
  const onAccent = isLight ? "#FFFFFF" : "#111111";

  useEffect(() => () => {
    if (resetTimer.current) clearTimeout(resetTimer.current);
    drag.stopAnimation();
  }, [drag]);

  const { commit, panResponder } = useMemo(() => {
    const release = () => {
      if (committing.current) return;
      dragged.current = 0;
      Animated.spring(drag, { toValue: 0, useNativeDriver: false, bounciness: 5 }).start();
    };
    // The full-width "Switched" fill hides the handle while it moves to its new side.
    const finish = () => {
      committing.current = true;
      dragged.current = 0;
      setSwitched(true);
      latestSwitch.current();
      resetTimer.current = setTimeout(() => {
        drag.setValue(0);
        committing.current = false;
        setSwitched(false);
      }, SWITCHED_MS);
    };
    return {
      commit: () => { if (!committing.current) finish(); },
      panResponder: PanResponder.create({
        onStartShouldSetPanResponder: () => !committing.current,
        onMoveShouldSetPanResponder: () => !committing.current,
        onPanResponderTerminationRequest: () => false,
        onPanResponderMove: (_, gesture) => {
          if (committing.current) return;
          dragged.current = Math.min(Math.max(gesture.dx * (reverse ? -1 : 1), 0), maxDrag);
          drag.setValue(dragged.current);
        },
        onPanResponderRelease: () => {
          if (committing.current) return;
          if (dragged.current / maxDrag < COMMIT_RATIO) { release(); return; }
          committing.current = true;
          Animated.timing(drag, { toValue: maxDrag, duration: reducedMotion ? 0 : 140, useNativeDriver: false }).start(({ finished }) => { if (finished) finish(); });
        },
        onPanResponderTerminate: release,
      }),
    };
  }, [drag, maxDrag, reducedMotion, reverse]);

  const side = reverse ? { right: TRACK_PADDING } : { left: TRACK_PADDING };
  return <View accessible accessibilityRole="button" accessibilityLabel={switched ? "Switched" : "Switch direction"}
    accessibilityActions={[{ name: "activate", label: "Switch direction" }]}
    onAccessibilityAction={event => { if (event.nativeEvent.actionName === "activate") commit(); }}
    onLayout={event => setTrackWidth(event.nativeEvent.layout.width)}
    style={{ height: KNOB_SIZE + TRACK_PADDING * 2, borderRadius: 28, justifyContent: "center", overflow: "hidden", backgroundColor: isLight ? "#EEF2F7" : "#1A2540" }}
    {...panResponder.panHandlers}>
    <Animated.View style={[{ position: "absolute", top: TRACK_PADDING, bottom: TRACK_PADDING, borderRadius: KNOB_SIZE / 2, backgroundColor: accent, width: drag.interpolate({ inputRange: [0, maxDrag], outputRange: [KNOB_SIZE, innerWidth], extrapolate: "clamp" }) }, side]} />
    <Animated.View style={{ paddingLeft: reverse ? 12 : KNOB_SIZE + 16, paddingRight: reverse ? KNOB_SIZE + 16 : 12, opacity: drag.interpolate({ inputRange: [0, maxDrag * 0.55], outputRange: [1, 0], extrapolate: "clamp" }) }}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ textAlign: "center", fontSize: 14, fontWeight: "600", color: isLight ? "#154C90" : "#7AACEA" }}>Slide to switch direction</Text>
    </Animated.View>
    <Animated.View style={[{ position: "absolute", top: TRACK_PADDING, width: KNOB_SIZE, height: KNOB_SIZE, borderRadius: KNOB_SIZE / 2, alignItems: "center", justifyContent: "center", backgroundColor: accent, transform: [{ translateX: reverse ? Animated.multiply(drag, -1) : drag }] }, side]}>
      <Ionicons name={reverse ? "chevron-back" : "chevron-forward"} size={20} color={onAccent} />
    </Animated.View>
    {switched && <View style={[StyleSheet.absoluteFill, { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 28, backgroundColor: accent }]}>
      <WebIcon name="check" size={18} strokeWidth={2.5} color={onAccent} />
      <Text style={{ color: onAccent, fontSize: 14, fontWeight: "600" }}>Switched</Text>
    </View>}
  </View>;
}

/** The conductor app's trip direction popup: slide, Save, then confirm. */
export function TripDirectionModal({ direction, onClose, onSave }: {
  direction: TripDirection;
  onClose: () => void;
  /** Throws a message to show when the route can't change. */
  onSave: (direction: TripDirection) => void;
}) {
  const { colors, isLight } = useCommuterTheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { progress } = useWebDialogEntrance(true);
  const [draft, setDraft] = useState(direction);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState("");
  const centered = width >= 640;
  const [from, to] = tripTerminals(draft);
  const closeConfirmation = () => setConfirming(false);
  const save = () => {
    try { onSave(draft); onClose(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to update trip direction."); }
  };

  return <Modal visible transparent animationType="none" onRequestClose={confirming ? closeConfirmation : onClose}>
    <View style={{ flex: 1, alignItems: "center", justifyContent: centered ? "center" : "flex-end", padding: centered ? 16 : 0 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss trip direction" onPress={onClose} style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.6)" }]} />
      <Animated.View accessibilityViewIsModal={!confirming} importantForAccessibility={confirming ? "no-hide-descendants" : "auto"} style={{ width: "100%", maxWidth: centered ? 384 : undefined, borderTopLeftRadius: 16, borderTopRightRadius: 16, borderBottomLeftRadius: centered ? 16 : 0, borderBottomRightRadius: centered ? 16 : 0, borderWidth: 1, borderColor: colors.border, backgroundColor: isLight ? "#FFFFFF" : "#071A2E", paddingHorizontal: 24, paddingTop: 20, paddingBottom: 24 + (centered ? 0 : insets.bottom), elevation: 12, opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }}>
        <Text style={{ paddingRight: 40, color: colors.textMuted, fontSize: 10, lineHeight: 15, fontWeight: "600", letterSpacing: 0.8 }}>TRIP DIRECTION</Text>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={{ marginTop: 6, color: colors.textPrimary, fontSize: 18, lineHeight: 28, fontWeight: "700" }}>{`${from} → ${to}`}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 22, marginTop: 4, marginBottom: 20 }}>Slide to switch the direction, then save.</Text>
        <DirectionSlider reverse={draft === "REVERSE"} onSwitch={() => setDraft(value => value === "FORWARD" ? "REVERSE" : "FORWARD")} />
        {draft !== direction && <Pressable accessibilityRole="button" onPress={() => { setError(""); setConfirming(true); }} style={{ marginTop: 16, minHeight: 44, borderRadius: 12, backgroundColor: "#1A5FB4", alignItems: "center", justifyContent: "center", paddingHorizontal: 16, paddingVertical: 10 }}><Text style={{ color: "#FFFFFF", fontSize: 14, fontWeight: "700" }}>Save</Text></Pressable>}
        <Pressable accessibilityRole="button" accessibilityLabel="Close trip direction" hitSlop={6} onPress={onClose} style={{ position: "absolute", right: 12, top: 12, width: 32, height: 32, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: isLight ? "#FFFFFF" : "#131C2E", alignItems: "center", justifyContent: "center" }}><WebIcon name="x" size={16} color={colors.textSecondary} /></Pressable>
      </Animated.View>

      {confirming && <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", padding: 16, elevation: 20 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Dismiss direction confirmation" onPress={closeConfirmation} style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0,0,0,0.6)" }]} />
        <RouteConfirmCard title="Change trip direction?" cancelLabel="Cancel" confirmLabel="Confirm" onCancel={closeConfirmation} onConfirm={save}>
          <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 22, marginTop: 4 }}>{`Your route will be set to ${from} → ${to}.`}</Text>
          {!!error && <Text accessibilityRole="alert" style={{ marginTop: 12, padding: 12, borderRadius: 8, backgroundColor: isLight ? "#FEF2F2" : "#450A0A", color: isLight ? "#B91C1C" : "#FCA5A5", fontSize: 12 }}>{error}</Text>}
        </RouteConfirmCard>
      </View>}
    </View>
  </Modal>;
}
