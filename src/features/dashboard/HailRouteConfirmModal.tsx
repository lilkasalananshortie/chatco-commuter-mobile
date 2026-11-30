import type { ReactNode } from "react";
import { Modal, Pressable, View } from "react-native";
import { Text } from "../../shared/ui/BrandText";
import { useCommuterTheme } from "../../core/theme/ThemeProvider";
import { useReducedMotion } from "../../shared/useReducedMotion";
import { tripTerminals, type TripDirection } from "./trip-direction";

/** The web's confirm card, shared by the hail question and the route change. */
export function RouteConfirmCard({ title, cancelLabel, confirmLabel, onCancel, onConfirm, children }: {
  title: string;
  cancelLabel: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const { colors, isLight } = useCommuterTheme();
  const button = { flex: 1, minHeight: 44, borderRadius: 12, paddingHorizontal: 16, paddingVertical: 10, alignItems: "center", justifyContent: "center" } as const;
  return <View accessibilityViewIsModal accessibilityRole="alert" style={{ width: "100%", maxWidth: 384, padding: 24, borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: isLight ? "#FFFFFF" : "#071A2E", elevation: 20 }}>
    <Text accessibilityRole="header" style={{ color: colors.textPrimary, fontSize: 18, lineHeight: 28, fontWeight: "700" }}>{title}</Text>
    {children}
    <View style={{ flexDirection: "row", gap: 8, marginTop: 20 }}>
      <Pressable accessibilityRole="button" onPress={onCancel} style={[button, { borderWidth: 1, borderColor: colors.border, backgroundColor: isLight ? "#FFFFFF" : "#131C2E" }]}><Text style={{ color: colors.textPrimary, fontSize: 14, fontWeight: "700" }}>{cancelLabel}</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={onConfirm} style={[button, { backgroundColor: "#1A5FB4" }]}><Text style={{ color: "#FFFFFF", fontSize: 14, fontWeight: "700" }}>{confirmLabel}</Text></Pressable>
    </View>
  </View>;
}

/** Asked after every completed hold, before a hail is sent. Android Back means No. */
export function HailRouteConfirmModal({ visible, route, onCancel, onConfirm }: {
  visible: boolean;
  route: TripDirection;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { colors } = useCommuterTheme();
  const reducedMotion = useReducedMotion();
  const [from, to] = tripTerminals(route);
  return <Modal visible={visible} transparent animationType={reducedMotion ? "none" : "fade"} onRequestClose={onCancel}>
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16, backgroundColor: "rgba(0,0,0,0.6)" }}>
      <RouteConfirmCard title="Is this your route?" cancelLabel="No" confirmLabel="Yes, hail" onCancel={onCancel} onConfirm={onConfirm}>
        <Text style={{ color: colors.textPrimary, fontSize: 16, lineHeight: 24, fontWeight: "600", marginTop: 12 }}>{`${from} → ${to}`}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 22, marginTop: 4 }}>Only units on this route will get your hail. To change it, choose No and switch your route.</Text>
      </RouteConfirmCard>
    </View>
  </Modal>;
}
