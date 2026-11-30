import type { ComponentProps } from "react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCommuterTheme } from "../../core/theme/ThemeProvider";

const ITEM_KINDS: Record<string, { label: string; icon: ComponentProps<typeof Ionicons>["name"] }> = {
  ACCESSORY: { label: "Accessory", icon: "watch-outline" },
  BAG: { label: "Bag", icon: "bag-outline" },
  WALLET: { label: "Wallet", icon: "wallet-outline" },
  GADGET: { label: "Gadget", icon: "phone-portrait-outline" },
  CLOTHING: { label: "Clothing", icon: "shirt-outline" },
  DOCUMENT: { label: "Document", icon: "document-text-outline" },
  OTHER: { label: "Other item", icon: "cube-outline" },
};

/** The backend stores category as free text, so a value outside the list keeps its own name. */
export function itemKindLabel(category?: string | null): string {
  return category ? ITEM_KINDS[category]?.label ?? category : ITEM_KINDS.OTHER!.label;
}

/** What kind of item it is, in place of a photo (commuters don't see item photos). */
export function ItemKindIcon({ category, size }: { category?: string | null; size: number }) {
  const { colors } = useCommuterTheme();
  return <Ionicons name={(category && ITEM_KINDS[category]?.icon) || "cube-outline"} size={size} color={colors.textSecondary} />;
}
