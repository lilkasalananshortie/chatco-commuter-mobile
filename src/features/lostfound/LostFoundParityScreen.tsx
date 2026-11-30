import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Animated, Easing, Image, Modal, RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useCommuterTheme } from "../../core/theme/ThemeProvider";
import { themedStyles } from "../../core/theme/themed-styles";
import { Text, TextInput } from "../../shared/ui/BrandText";
import { Mascot } from "../../shared/ui/Mascot";
import { commuterService } from "../../core/api/commuter-service";
import type { ClaimData, ClaimStatus, LostItem } from "../../core/domain/types";
import { WebIcon } from "../../shared/ui/WebIcon";
import { ItemKindIcon, itemKindLabel } from "./item-kind";
import { LostFoundSkeleton } from "./LostFoundSkeleton";
import { pickClaimProofImages, type ClaimProofImage } from "./claim-proof-images";
import { useReducedMotion } from "../../shared/useReducedMotion";

type Tab = "ALL" | "WATCHLIST" | "MY_CLAIMS";
type Category = "ACCESSORY" | "BAG" | "WALLET" | "GADGET" | "CLOTHING" | "DOCUMENT" | "OTHER";
type ClaimFilter = "ALL" | "PENDING" | "VALIDATED" | "RELEASED" | "REJECTED";
type Range = "ALL" | "today" | "week" | "month" | "year";

const CATEGORIES: { label: string; value: Category }[] = [
  { label: "Accessories", value: "ACCESSORY" }, { label: "Bags & Backpacks", value: "BAG" },
  { label: "Wallets & Purses", value: "WALLET" }, { label: "Gadgets & Electronics", value: "GADGET" },
  { label: "Clothing & Apparel", value: "CLOTHING" }, { label: "Documents & IDs", value: "DOCUMENT" }, { label: "Other Belongings", value: "OTHER" },
];
const STATUS_FILTERS: { label: string; value: ClaimFilter }[] = [
  { label: "All Statuses", value: "ALL" }, { label: "Pending", value: "PENDING" }, { label: "Approved", value: "VALIDATED" }, { label: "Released", value: "RELEASED" }, { label: "Rejected", value: "REJECTED" },
];
const RANGES: { label: string; value: Range }[] = [
  { label: "Any time", value: "ALL" }, { label: "Today", value: "today" }, { label: "This week", value: "week" }, { label: "This month", value: "month" }, { label: "This year", value: "year" },
];

type Day = { key: string; label: string; date: string; count: number; trips: { key: string; plate: string; crew: string; items: LostItem[] }[] };

function groupByTrip(items: LostItem[]): Day[] {
  const result = new Map<string, Day>();
  const now = new Date();
  for (const item of items) {
    const date = new Date(item.datePosted || item.found_at || "");
    const valid = Number.isFinite(date.getTime());
    const key = valid ? `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}` : "unknown";
    let day = result.get(key);
    if (!day) {
      const start = valid ? new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() : 0;
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const diff = valid ? Math.round((today - start) / 86_400_000) : -1;
      day = { key, label: !valid ? "Date unavailable" : diff === 0 ? "Today" : diff === 1 ? "Yesterday" : date.toLocaleDateString("en-US", { weekday: "long" }), date: valid ? date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) }) : "", count: 0, trips: [] };
      result.set(key, day);
    }
    const tripKey = [item.plateNumber || "", item.driverName || "", item.conductorName || ""].join("|");
    let trip = day.trips.find((value) => value.key === tripKey);
    if (!trip) { trip = { key: tripKey, plate: item.plateNumber || "Plate unavailable", crew: `${item.driverName || "Driver unavailable"} · ${item.conductorName || "Conductor unavailable"}`, items: [] }; day.trips.push(trip); }
    trip.items.push(item); day.count += 1;
  }
  return [...result.values()];
}

function statusColor(status: ClaimStatus, isLight = false) {
  if (isLight) return status === "PENDING" ? "#B45309" : status === "VALIDATED" ? "#047857" : status === "RELEASED" ? "#1A5FB4" : "#B91C1C";
  return status === "PENDING" ? "#FBBF24" : status === "VALIDATED" ? "#34D399" : status === "RELEASED" ? "#62A0EA" : "#F87171";
}

function statusText(status: ClaimStatus) {
  return status === "PENDING" ? "Pending" : status === "VALIDATED" ? "Approved" : status === "RELEASED" ? "Released" : status === "REJECTED" ? "Rejected" : "";
}

export const LostFoundParityScreen: React.FC = () => {
  const styles = useLostFoundStyles();
  const { colors, isLight } = useCommuterTheme();
  const inactiveIcon = isLight ? colors.textMuted : "rgba(255,255,255,0.5)";
  const inputPlaceholder = isLight ? colors.textMuted : "rgba(255,255,255,0.4)";
  const [tab, setTab] = useState<Tab>("ALL");
  const [items, setItems] = useState<LostItem[]>([]);
  const [claims, setClaims] = useState<ClaimData[]>([]);
  const [watchlist, setWatchlist] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const requestId = useRef(0);
  const [categories, setCategories] = useState<Category[]>([]);
  const [claimFilter, setClaimFilter] = useState<ClaimFilter>("ALL");
  const [range, setRange] = useState<Range>("ALL");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterPanelMounted, setFilterPanelMounted] = useState(false);
  const filterProgress = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReducedMotion();
  const [page, setPage] = useState(1);
  const [lastPage, setLastPage] = useState(1);
  const [detail, setDetail] = useState<LostItem | null>(null);
  const [claimTarget, setClaimTarget] = useState<LostItem | null>(null);
  const [proof, setProof] = useState("");
  const [contact, setContact] = useState("");
  const [proofPhotos, setProofPhotos] = useState<ClaimProofImage[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<ClaimData | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (filtersOpen) setFilterPanelMounted(true);
    if (reduceMotion) {
      filterProgress.setValue(filtersOpen ? 1 : 0);
      if (!filtersOpen) setFilterPanelMounted(false);
      return;
    }
    const animation = Animated.timing(filterProgress, {
      toValue: filtersOpen ? 1 : 0,
      duration: 200,
      easing: Easing.out(Easing.ease),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !filtersOpen) setFilterPanelMounted(false);
    });
    return () => animation.stop();
  }, [filtersOpen, reduceMotion, filterProgress]);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 400);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => () => { requestId.current += 1; }, []);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true); setError("");
    const params = { page, per_page: 15, search: debouncedSearch || undefined, date_from: dateFrom || undefined, date_to: dateTo || undefined, range: range === "ALL" ? undefined : range, categories };
    try {
      if (tab === "MY_CLAIMS") {
        const data = await commuterService.getMyClaims({ ...params, status: claimFilter === "ALL" ? undefined : claimFilter === "VALIDATED" ? "APPROVED" : claimFilter });
        if (id !== requestId.current) return;
        setClaims(data.claims || []); setLastPage(data.lastPage || 1);
      } else if (tab === "WATCHLIST") {
        const data = await commuterService.getMyWatchlist(params);
        if (id !== requestId.current) return;
        setItems(data.items || []); setWatchlist(new Set((data.items || []).map((item) => item.id))); setLastPage(data.lastPage || 1);
      } else {
        const data = await commuterService.getLostItems(params);
        if (id !== requestId.current) return;
        setItems(data.items || []); setLastPage(data.lastPage || 1);
      }
    } catch (cause) {
      if (id !== requestId.current) return;
      setError(cause instanceof Error ? cause.message : "Unable to load Lost & Found.");
      if (tab === "MY_CLAIMS") setClaims([]); else setItems([]);
    } finally { if (id === requestId.current) { setLoading(false); setRefreshing(false); } }
  }, [categories, claimFilter, dateFrom, dateTo, page, range, debouncedSearch, tab]);

  useEffect(() => { void load(); }, [load]);
  const claimByItem = useMemo(() => new Map(claims.filter((claim) => claim.item).map((claim) => [claim.item!.id, claim])), [claims]);
  const groups = useMemo(() => groupByTrip(items), [items]);
  const filterCount = categories.length + Number(Boolean(dateFrom || dateTo)) + Number(range !== "ALL") + Number(tab === "MY_CLAIMS" && claimFilter !== "ALL");
  const filterActionColor = isLight ? (filtersOpen || filterCount > 0 ? colors.primary : colors.textSecondary) : (filtersOpen || filterCount > 0 ? "#FFFFFF" : "rgba(255,255,255,0.7)");
  const filterChevronRotation = filterProgress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "180deg"] });

  const selectTab = (next: Tab) => { setTab(next); setPage(1); setFiltersOpen(false); };
  const toggleCategory = (value: Category) => { setPage(1); setCategories((current) => current.includes(value) ? current.filter((item) => item !== value) : [...current, value]); };
  const openClaim = (item: LostItem) => { setClaimTarget(item); setProof(""); setContact(""); setProofPhotos([]); };
  const addProofPhotos = async () => {
    try { const picked = await pickClaimProofImages(proofPhotos.length); setProofPhotos(current => [...current, ...picked].slice(0, 3)); }
    catch (cause) { Alert.alert("Unable to add photo", cause instanceof Error ? cause.message : "Choose a JPG, PNG or WebP image."); }
  };
  const toggleWatch = async (item: LostItem) => {
    const watched = watchlist.has(item.id) || Boolean(item.is_watched);
    setWatchlist((current) => { const next = new Set(current); watched ? next.delete(item.id) : next.add(item.id); return next; });
    try { await commuterService.toggleWatchlist(item.id, !watched); } catch { setWatchlist((current) => { const next = new Set(current); watched ? next.add(item.id) : next.delete(item.id); return next; }); }
  };
  const submitClaim = async () => {
    if (!claimTarget || !proof.trim()) { Alert.alert("Required", "Please describe identifying details or unique marks."); return; }
    setSubmitting(true);
    try { await commuterService.claimLostItem(claimTarget.id, { proof: proof.trim(), claimant_contact: contact.trim(), images: proofPhotos }); setClaimTarget(null); setProofPhotos([]); Alert.alert("Claim submitted", "Track its review status in Claims."); void load(); } catch (cause) { Alert.alert("Submission failed", cause instanceof Error ? cause.message : "Could not submit claim."); } finally { setSubmitting(false); }
  };
  const cancelClaim = async () => {
    if (!cancelTarget || cancelling) return;
    setCancelling(true);
    try { await commuterService.cancelClaim(cancelTarget.claimId); setCancelTarget(null); Alert.alert("Claim cancelled", "Your pending claim has been withdrawn."); void load(); } catch (cause) { Alert.alert("Unable to cancel", cause instanceof Error ? cause.message : "Could not cancel claim."); } finally { setCancelling(false); }
  };

  return <View style={styles.container}>
    <View style={styles.header}><Text style={styles.title}>Lost & Found</Text><Text style={styles.subtitle}>{tab === "ALL" ? `${items.length} items found on board` : tab === "WATCHLIST" ? "Items you bookmarked" : "Track the status of items you claimed"}</Text><View style={styles.tabs}>{([["ALL", "All Items", "cube-outline"], ["WATCHLIST", "Bookmark", "bookmark-outline"], ["MY_CLAIMS", "Claims", "clipboard-outline"]] as const).map(([key, label, icon]) => <TouchableOpacity key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} onPress={() => selectTab(key)} style={[styles.tab, tab === key && styles.tabActive]}>{key === "MY_CLAIMS" ? <WebIcon name="clipboard-list" size={16} color={tab === key ? (isLight ? "#000000" : "#FFFFFF") : inactiveIcon} /> : <Ionicons name={icon} size={15} color={tab === key ? (isLight ? "#000000" : "#FFFFFF") : inactiveIcon} />}<Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>{key === "MY_CLAIMS" && claims.length > 0 ? <Text style={styles.badge}>{claims.length}</Text> : null}</TouchableOpacity>)}</View></View>
    <ScrollView style={styles.body} contentContainerStyle={[styles.content, { flexGrow: 1 }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor="#62A0EA" />}>
      <View style={styles.searchRow}><View style={styles.searchBox}><Ionicons name="search-outline" size={17} color={colors.textMuted} /><TextInput value={search} onChangeText={(value) => { requestId.current += 1; setSearch(value); setPage(1); }} placeholder={tab === "MY_CLAIMS" ? "Search claims" : "Item, plate, driver, conductor"} placeholderTextColor={inputPlaceholder} style={styles.searchInput} />{search ? <TouchableOpacity onPress={() => { requestId.current += 1; setSearch(""); }}><Ionicons name="close-circle" size={17} color={inactiveIcon} /></TouchableOpacity> : null}</View><TouchableOpacity accessibilityRole="button" accessibilityLabel="Filters" accessibilityState={{ expanded: filtersOpen }} onPress={() => setFiltersOpen((value) => !value)} style={[styles.filterButton, (filtersOpen || filterCount > 0) && styles.filterButtonActive]}><Ionicons name="options-outline" size={16} color={filterActionColor} /><Text style={[styles.filterText, { color: filterActionColor }]}>Filters</Text>{filterCount > 0 ? <Text style={styles.filterBadge}>{filterCount}</Text> : null}<Animated.View style={{ transform: [{ rotate: filterChevronRotation }] }}><Ionicons name="chevron-down" size={15} color={filterActionColor} /></Animated.View></TouchableOpacity></View>
      {filterPanelMounted ? <Animated.View pointerEvents={filtersOpen ? "auto" : "none"} style={[styles.filterPanel, { opacity: filterProgress, transform: [{ translateX: filterProgress.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }]}><Text style={styles.filterLabel}>{tab === "MY_CLAIMS" ? "Date and status" : "Posted date"}</Text><View style={styles.dateRow}><TextInput value={dateFrom} onChangeText={(value) => { setDateFrom(value); setPage(1); }} placeholder="From (YYYY-MM-DD)" placeholderTextColor={inputPlaceholder} style={styles.dateInput} /><TextInput value={dateTo} onChangeText={(value) => { setDateTo(value); setPage(1); }} placeholder="To (YYYY-MM-DD)" placeholderTextColor={inputPlaceholder} style={styles.dateInput} /></View>{tab === "MY_CLAIMS" ? <Segments items={STATUS_FILTERS} value={claimFilter} onChange={(value) => { setClaimFilter(value); setPage(1); }} /> : null}<Text style={styles.filterLabel}>Posted within</Text><Segments items={RANGES} value={range} onChange={(value) => { setRange(value); setPage(1); }} /><Text style={styles.filterLabel}>Category</Text><View style={styles.categoryGrid}><CategoryOption label="All categories" selected={categories.length === 0} onPress={() => { setCategories([]); setPage(1); }} />{CATEGORIES.map((item) => <CategoryOption key={item.value} label={item.label} selected={categories.includes(item.value)} onPress={() => toggleCategory(item.value)} />)}</View></Animated.View> : null}
      {loading ? <LostFoundSkeleton claims={tab === "MY_CLAIMS"} /> : error ? <Empty icon="cloud-offline-outline" title="Unable to load Lost & Found" body={error} action="Try again" onAction={() => void load()} /> : tab === "MY_CLAIMS" ? claims.length === 0 ? <Empty icon="clipboard-outline" title="No claims found" body="When you submit a claim, its review status and handover instructions appear here." mascot /> : claims.map((claim) => <ClaimCard key={claim.claimId} claim={claim} expanded={expanded.has(claim.claimId)} onToggle={() => setExpanded((current) => { const next = new Set(current); next.has(claim.claimId) ? next.delete(claim.claimId) : next.add(claim.claimId); return next; })} onDetails={() => claim.item && setDetail(claim.item)} onCancel={() => setCancelTarget(claim)} onAgain={() => claim.item && openClaim(claim.item)} />) : items.length === 0 ? <Empty icon="cube-outline" title="No matching items" body={tab === "WATCHLIST" ? "You have not bookmarked any items yet." : "Try another keyword, category, or date range. New found items appear here as soon as staff reports them."} mascot /> : groups.map((day) => <View key={day.key} style={styles.day}><View style={styles.dayHeader}><View style={styles.dayTitleRow}><Text style={styles.dayTitle}>{day.label}</Text>{day.date ? <Text style={styles.dayDate}>{day.date}</Text> : null}</View><Text style={styles.dayCount}>{day.count} item{day.count === 1 ? "" : "s"}</Text></View>{day.trips.map((trip) => <View key={trip.key} style={styles.trip}><View style={styles.tripMeta}><View><Text style={styles.foundOn}>FOUND ON</Text><Text style={styles.plate}>{trip.plate}</Text><Text style={styles.crew}>{trip.crew}</Text></View></View><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.cards}>{trip.items.map((item) => <ItemCard key={item.id} item={item} claim={claimByItem.get(item.id)} watched={watchlist.has(item.id) || Boolean(item.is_watched)} onOpen={() => setDetail(item)} onClaim={() => openClaim(item)} onCancel={() => { const claim = claimByItem.get(item.id); if (claim) setCancelTarget(claim); }} onWatch={() => void toggleWatch(item)} />)}</ScrollView></View>)}</View>)}
      {!loading && !error && lastPage > 1 ? <View style={styles.pagination}><TouchableOpacity disabled={page === 1} onPress={() => setPage(Math.max(1, page - 1))} style={[styles.pageButton, page === 1 && styles.disabled]}><Text style={styles.pageButtonText}>‹ Prev</Text></TouchableOpacity><Text style={styles.pageCount}>{page} / {lastPage}</Text><TouchableOpacity disabled={page === lastPage} onPress={() => setPage(Math.min(lastPage, page + 1))} style={[styles.pageButton, page === lastPage && styles.disabled]}><Text style={styles.pageButtonText}>Next ›</Text></TouchableOpacity></View> : null}
    </ScrollView>
    <DetailModal key={detail?.id ?? "closed"} item={detail} claim={detail ? claimByItem.get(detail.id) : undefined} onClose={() => setDetail(null)} onClaim={() => { if (detail) { const item = detail; setDetail(null); openClaim(item); } }} />
    <ClaimModal item={claimTarget} proof={proof} contact={contact} photos={proofPhotos} busy={submitting} onClose={() => setClaimTarget(null)} onProof={setProof} onContact={setContact} onAddPhotos={() => void addProofPhotos()} onRemovePhoto={(index) => setProofPhotos(current => current.filter((_, photoIndex) => photoIndex !== index))} onSubmit={() => void submitClaim()} />
    <CancelModal claim={cancelTarget} busy={cancelling} onClose={() => !cancelling && setCancelTarget(null)} onConfirm={() => void cancelClaim()} />
  </View>;
};

function Segments<T extends string>({ items, value, onChange }: { items: { label: string; value: T }[]; value: T; onChange: (value: T) => void }) { const styles = useLostFoundStyles(); return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.segments}>{items.map((item) => <TouchableOpacity key={item.value} onPress={() => onChange(item.value)} style={[styles.segment, value === item.value && styles.segmentActive]}><Text style={[styles.segmentText, value === item.value && styles.segmentTextActive]}>{item.label}</Text></TouchableOpacity>)}</ScrollView>; }
function SelectionMark({ selected, kind }: { selected: boolean; kind: "check" | "bookmark" }) {
  const reducedMotion = useReducedMotion();
  const value = React.useRef(new Animated.Value(selected ? 1 : 0)).current;
  useEffect(() => {
    if (reducedMotion) { value.setValue(selected ? 1 : 0); return; }
    const animation = Animated.timing(value, { toValue: selected ? 1 : 0, duration: 200, easing: Easing.out(Easing.ease), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [selected, reducedMotion, value]);
  const scale = value.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] });
  if (kind === "check") return <Animated.View style={{ opacity: value, transform: [{ scale }] }}><Ionicons name="checkmark" size={12} color="#FFFFFF" /></Animated.View>;
  return <Animated.View style={{ transform: [{ scale: value.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }] }}><Ionicons name={selected ? "bookmark" : "bookmark-outline"} size={17} color={selected ? "#8CB9F0" : "#94A3B8"} /></Animated.View>;
}
function CategoryOption({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) { const styles = useLostFoundStyles(); return <TouchableOpacity onPress={onPress} style={[styles.categoryOption, selected && styles.categorySelected]}><View style={[styles.checkbox, selected && styles.checkboxSelected]}><SelectionMark selected={selected} kind="check" /></View><Text style={styles.categoryText} numberOfLines={1}>{label}</Text></TouchableOpacity>; }

function ItemCard({ item, claim, watched, onOpen, onClaim, onCancel, onWatch }: { item: LostItem; claim?: ClaimData; watched: boolean; onOpen: () => void; onClaim: () => void; onCancel: () => void; onWatch: () => void }) {
  const styles = useLostFoundStyles();
  const { isLight } = useCommuterTheme();
  const status = claim?.status || "NONE" as ClaimStatus;
  const deadline = status === "NONE" && item.claimableUntil ? `Claim by ${new Date(item.claimableUntil).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}` : "";
  const completionColor = status === "RELEASED" ? (isLight ? "#1A5FB4" : "#62A0EA") : (isLight ? "#047857" : "#34D399");
  return <View style={styles.itemCard}><TouchableOpacity accessibilityRole="button" accessibilityLabel={`View details of ${item.itemName || item.title}`} onPress={onOpen} style={styles.itemBody}><View style={styles.itemTop}><ItemKindIcon category={item.category} size={32} />{deadline ? <Text style={[styles.deadline, { color: isLight ? "#1A5FB4" : "#C4D9F2", backgroundColor: isLight ? "#EAF2FC" : "#122A44", borderColor: isLight ? "#B9D3F2" : "#2A4D72", borderWidth: 1, borderRadius: 999, paddingHorizontal: 7, paddingVertical: 3 }]}>{deadline}</Text> : claim ? <Text style={[styles.status, { color: statusColor(status, isLight) }]}>{statusText(status)}</Text> : null}</View><Text style={styles.itemCategory} numberOfLines={1}>{itemKindLabel(item.category)}</Text><Text style={styles.itemTitle} numberOfLines={2}>{item.itemName || item.title}</Text></TouchableOpacity><View style={styles.tear} /><View style={styles.itemActions}>{status === "PENDING" ? <TouchableOpacity onPress={onCancel} style={styles.outlineAction}><Text style={styles.outlineText}>Cancel Claim</Text></TouchableOpacity> : status === "NONE" || status === "REJECTED" ? <TouchableOpacity onPress={onClaim} style={styles.claimAction}><Text style={styles.claimText}>{status === "REJECTED" ? "Claim Again" : "Claim Item"}</Text></TouchableOpacity> : <View style={styles.complete}><Ionicons name="shield-checkmark-outline" size={14} color={completionColor} /><Text style={{ color: completionColor, fontSize: 10, fontWeight: "700" }}>{status === "RELEASED" ? "Claim completed" : "Ready for release"}</Text></View>}<TouchableOpacity accessibilityLabel={watched ? "Remove bookmark" : "Bookmark item"} onPress={onWatch} style={[styles.bookmark, watched && styles.bookmarkActive]}><SelectionMark selected={watched} kind="bookmark" /></TouchableOpacity></View></View>;
}

function ClaimCard({ claim, expanded, onToggle, onDetails, onCancel, onAgain }: { claim: ClaimData; expanded: boolean; onToggle: () => void; onDetails: () => void; onCancel: () => void; onAgain: () => void }) {
  const styles = useLostFoundStyles();
  const { colors, isLight } = useCommuterTheme();
  const item = claim.item; const color = statusColor(claim.status, isLight); const title = claim.status === "PENDING" ? "Claim Submitted" : claim.status === "VALIDATED" ? "Ready for Release" : claim.status === "RELEASED" ? "Released" : "Rejected";
  const summary = claim.status === "PENDING" ? "Waiting for staff review" : claim.status === "VALIDATED" ? claim.pickupLocation ? `Collect the item at ${claim.pickupLocation}.` : "Bring a valid ID for handover." : claim.status === "RELEASED" ? "The item has been released by staff." : claim.rejectionReason || "Staff rejected this claim.";
  return <View style={styles.claimCard}>
    <View style={styles.claimHeader}><TouchableOpacity onPress={onDetails} disabled={!item} style={styles.claimThumb}><ItemKindIcon category={item?.category} size={32} /></TouchableOpacity><View style={{ flex: 1 }}><Text style={styles.claimName} numberOfLines={1}>{item?.itemName || item?.title || "Deleted item"}</Text><Text style={styles.claimMeta}>{item ? `${itemKindLabel(item.category)} · ${item.plateNumber || "Plate unavailable"}` : "This item record is no longer available"}</Text><Text style={[styles.claimStatus, { color }]}>{title}</Text></View></View>
    <View style={styles.claimState}><Ionicons name={claim.status === "VALIDATED" ? "checkmark-circle-outline" : claim.status === "RELEASED" ? "shield-checkmark-outline" : claim.status === "REJECTED" ? "close-circle-outline" : "time-outline"} size={17} color={color} /><View style={{ flex: 1 }}><Text style={[styles.claimStateTitle, { color }]}>{title}</Text><Text style={styles.claimSummary}>{summary}</Text></View><Text style={styles.claimDate}>{new Date(claim.approvedAt || claim.releasedAt || claim.rejectedAt || claim.claimDate).toLocaleDateString("en-PH", { month: "short", day: "numeric" })}</Text></View>
    <View style={styles.claimFooter}><TouchableOpacity onPress={onToggle} style={styles.history}><Text style={styles.historyText}>Claim history</Text><Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={14} color={colors.textSecondary} /></TouchableOpacity><View style={styles.footerActions}>{item ? <TouchableOpacity onPress={onDetails} style={styles.smallOutline}><Text style={styles.smallText}>View Details</Text></TouchableOpacity> : null}{claim.status === "PENDING" && item ? <TouchableOpacity onPress={onCancel} style={styles.smallOutline}><Text style={styles.smallText}>Cancel Claim</Text></TouchableOpacity> : null}{claim.status === "REJECTED" && item ? <TouchableOpacity onPress={onAgain} style={styles.smallClaim}><Text style={styles.claimText}>Claim Again</Text></TouchableOpacity> : null}</View></View>
    {expanded ? <View style={styles.historyBox}><Text style={styles.historyLabel}>PROOF OF OWNERSHIP</Text><Text style={styles.historyProof}>{claim.proof || "No proof text"}</Text><Text style={styles.historyDate}>Submitted {claim.claimDate}</Text></View> : null}
  </View>;
}

function Empty({ icon, title, body, action, onAction, mascot = false }: { icon: React.ComponentProps<typeof Ionicons>["name"]; title: string; body: string; action?: string; onAction?: () => void; mascot?: boolean }) { const styles = useLostFoundStyles(); const { colors } = useCommuterTheme(); return <View style={mascot ? [styles.empty, { flexGrow: 1, justifyContent: "center", paddingHorizontal: 24, paddingVertical: 24 }] : styles.empty}>{mascot ? <Mascot pose="vault-action" size={204} responsive={false} accessibilityLabel="E-CHATCO mascot looking for recovered belongings" /> : <View style={styles.emptyIcon}><Ionicons name={icon} size={28} color={colors.textMuted} /></View>}<Text style={styles.emptyTitle}>{title}</Text><Text style={styles.emptyBody}>{body}</Text>{action && onAction ? <TouchableOpacity onPress={onAction} style={styles.retry}><Text style={styles.retryText}>{action}</Text></TouchableOpacity> : null}</View>; }

function DetailModal({ item, claim, onClose, onClaim }: { item: LostItem | null; claim?: ClaimData; onClose: () => void; onClaim: () => void }) {
  const styles = useLostFoundStyles();
  if (!item) return null;

  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.backdrop}><View style={styles.modal}>
      <View style={styles.modalTop}><View style={styles.detailKind}><ItemKindIcon category={item.category} size={36} /><Text style={styles.detailKindText}>{itemKindLabel(item.category)}</Text></View><TouchableOpacity accessibilityRole="button" accessibilityLabel="Close item details" onPress={onClose} style={styles.close}><Ionicons name="close" size={19} color="#FFFFFF" /></TouchableOpacity></View>
      <ScrollView contentContainerStyle={styles.modalBody}>
        <Text style={styles.detailTitle}>{item.itemName || item.title}</Text><Text style={styles.detailDescription}>{item.description || "No description available."}</Text>
        <View style={styles.detailGrid}><DetailValue label="PLATE NUMBER" value={item.plateNumber || "Unavailable"} /><DetailValue label="DRIVER" value={item.driverName || "Unavailable"} /><DetailValue label="CONDUCTOR" value={item.conductorName || "Unavailable"} /></View>
      </ScrollView>
      {(!claim || claim.status === "REJECTED") ? <View style={styles.modalFooter}><TouchableOpacity onPress={onClaim} style={styles.primary}><Text style={styles.primaryText}>{claim ? "Claim This Item Again" : "Claim This Item"}</Text></TouchableOpacity></View> : null}
    </View></View>
  </Modal>;
}
function DetailValue({ label, value }: { label: string; value: string }) { const styles = useLostFoundStyles(); return <View style={styles.detailValue}><Text style={styles.detailLabel}>{label}</Text><Text style={styles.detailText}>{value}</Text></View>; }
function ClaimModal({ item, proof, photos, busy, onClose, onProof, onAddPhotos, onRemovePhoto, onSubmit }: { item: LostItem | null; proof: string; contact: string; photos: ClaimProofImage[]; busy: boolean; onClose: () => void; onProof: (value: string) => void; onContact: (value: string) => void; onAddPhotos: () => void; onRemovePhoto: (index: number) => void; onSubmit: () => void }) {
  const styles = useLostFoundStyles();
  const { colors, isLight } = useCommuterTheme();
  if (!item) return null;
  return <Modal visible transparent animationType="fade" onRequestClose={() => { if (!busy) onClose(); }}><View style={styles.backdrop}><View style={[styles.modal, { height: "88%", maxHeight: 720 }]}>
    <View style={styles.modalTop}><View style={{ flex: 1 }}><View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}><Ionicons name="document-text-outline" size={14} color="#FF9A73" /><Text style={styles.claimRequest}>CLAIM REQUEST</Text></View><Text style={styles.formTitle}>Proof of ownership</Text><Text style={styles.formSubtitle} numberOfLines={1}>{item.itemName || item.title} on {item.plateNumber || "assigned vehicle"}</Text></View><TouchableOpacity accessibilityRole="button" accessibilityLabel="Close claim modal" disabled={busy} onPress={onClose} style={[styles.close, { borderRadius: 12, borderWidth: 1, borderColor: colors.border }]}><Ionicons name="close" size={16} color={colors.textSecondary} /></TouchableOpacity></View>
    <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.modalBody, { gap: 16 }]} keyboardShouldPersistTaps="handled">
      <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, backgroundColor: colors.surfaceSecondary, gap: 8 }}><Text style={{ color: colors.textMuted, fontSize: 11 }}>Category</Text><Text style={{ color: colors.textPrimary, fontSize: 13, fontWeight: "600" }}>{itemKindLabel(item.category)}</Text></View>
      <View><Text style={styles.formLabel}>Proof of Ownership <Text style={{ color: "#F87171" }}>*</Text></Text>
      <TextInput value={proof} onChangeText={onProof} multiline style={[styles.proofInput, { minHeight: 144 }]} placeholder="Describe a specific detail, where you sat, unique marks, contents, or anything staff can verify." placeholderTextColor={colors.textMuted} /><Text style={{ color: colors.textMuted, fontSize: 11, marginTop: 8 }}>This proof is visible to the admin reviewer.</Text></View>
      <View style={{ gap: 8 }}><Text style={styles.formLabel}>Photos <Text style={{ color: colors.textMuted }}>(optional)</Text></Text>
        <View style={{ flexDirection: "row", gap: 8 }}>{Array.from({ length: 3 }, (_, index) => { const photo = photos[index]; return photo ? <View key={index} style={{ flex: 1, aspectRatio: 1, borderRadius: 8, overflow: "hidden", borderWidth: 1, borderColor: colors.border }}><Image source={{ uri: photo.uri }} style={{ width: "100%", height: "100%" }} /><TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove proof photo ${index + 1}`} disabled={busy} onPress={() => onRemovePhoto(index)} style={{ position: "absolute", top: 4, right: 4, width: 28, height: 28, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.72)" }}><Ionicons name="close" size={15} color="#FFFFFF" /></TouchableOpacity></View> : <TouchableOpacity key={index} accessibilityRole="button" accessibilityLabel={`Add photo ${index + 1}`} disabled={busy} onPress={onAddPhotos} style={{ flex: 1, aspectRatio: 1, borderRadius: 8, borderWidth: 1, borderStyle: "dashed", borderColor: colors.border, backgroundColor: colors.surfaceSecondary, alignItems: "center", justifyContent: "center", gap: 6 }}><Ionicons name="image-outline" size={20} color={colors.textMuted} /><Text style={{ color: colors.textMuted, fontSize: 10, fontWeight: "600" }}>Add photo</Text></TouchableOpacity>; })}</View>
        <Text style={{ color: colors.textMuted, fontSize: 11, lineHeight: 17 }}>Up to 3 photos, such as a receipt or a picture of you with the item. JPG, PNG, or WEBP, 5 MB each.</Text>
      </View>
      <View style={{ flexDirection: "row", gap: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceSecondary, borderRadius: 12, padding: 12 }}><Ionicons name="information-circle-outline" size={16} color={isLight ? "#1A5FB4" : "#99C1F1"} /><View style={{ flex: 1, gap: 4 }}><Text style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}>Reminder</Text><Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 20 }}>Bring a valid ID during handover. Staff may reject claims that do not match the item details.</Text></View></View>
    </ScrollView>
    <View style={styles.modalFooter}><TouchableOpacity onPress={onClose} disabled={busy} style={[styles.secondary, { backgroundColor: colors.surfaceHover }]}><Text style={styles.secondaryText}>Cancel</Text></TouchableOpacity><TouchableOpacity disabled={!proof.trim() || busy} onPress={onSubmit} style={[styles.primary, { backgroundColor: !proof.trim() || busy ? colors.surfaceHover : "#FF6D3A" }]}>{busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={[styles.primaryText, (!proof.trim() || busy) && { color: colors.textMuted }]}>Submit Claim</Text>}</TouchableOpacity></View>
  </View></View></Modal>;
}
function CancelModal({ claim, busy, onClose, onConfirm }: { claim: ClaimData | null; busy: boolean; onClose: () => void; onConfirm: () => void }) { const styles = useLostFoundStyles(); if (!claim) return null; return <Modal visible transparent animationType="fade" onRequestClose={onClose}><View style={styles.backdrop}><View style={styles.cancelModal}><Ionicons name="alert-circle-outline" size={42} color="#FBBF24" /><Text style={styles.formTitle}>Cancel this claim?</Text><Text style={styles.cancelBody}>Your pending claim will be withdrawn. You can submit a new claim later if the item is still available.</Text><View style={styles.modalFooter}><TouchableOpacity onPress={onClose} disabled={busy} style={styles.secondary}><Text style={styles.secondaryText}>Keep Claim</Text></TouchableOpacity><TouchableOpacity onPress={onConfirm} disabled={busy} style={styles.cancelButton}>{busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.primaryText}>Yes, Cancel</Text>}</TouchableOpacity></View></View></View></Modal>; }

function useLostFoundStyles() {
  const { colors, isLight } = useCommuterTheme();
  return useMemo(() => {
    const themed = themedStyles(baseStyles, colors, isLight);
    return {
      ...themed,
      tabText: { ...themed.tabText, color: colors.textSecondary },
      tabTextActive: { ...themed.tabTextActive, color: isLight ? "#000000" : "#FFFFFF" },
      tabActive: {
        ...themed.tabActive,
        ...(isLight ? { borderBottomColor: colors.primary } : {}),
      },
    };
  }, [colors, isLight]);
}

const baseStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#050F1A" }, header: { backgroundColor: "#071A2E", borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.1)", paddingHorizontal: 16, paddingTop: 18 }, title: { color: "#FFFFFF", fontSize: 23, fontWeight: "800" }, subtitle: { color: "rgba(255,255,255,0.55)", fontSize: 12, marginTop: 4 }, tabs: { flexDirection: "row", marginTop: 16 }, tab: { flex: 1, minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderBottomWidth: 2, borderBottomColor: "transparent" }, tabActive: { borderBottomColor: "#62A0EA" }, tabText: { color: "rgba(255,255,255,0.55)", fontSize: 12, fontWeight: "600" }, tabTextActive: { color: "#FFFFFF" }, badge: { color: "#FF9A73", fontSize: 10, fontWeight: "800" }, body: { flex: 1 }, content: { padding: 16, paddingBottom: 120 }, searchRow: { flexDirection: "row", gap: 8, marginBottom: 12 }, searchBox: { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, borderRadius: 9, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#0E1628" }, searchInput: { flex: 1, color: "#FFFFFF", fontSize: 13 }, filterButton: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#0E1628" }, filterButtonActive: { borderColor: "#62A0EA", backgroundColor: "rgba(26,95,180,0.25)" }, filterText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700" }, filterBadge: { minWidth: 17, textAlign: "center", color: "#FFFFFF", backgroundColor: "#1A5FB4", borderRadius: 9, fontSize: 10, fontWeight: "800", paddingVertical: 2 }, filterPanel: { padding: 13, marginBottom: 16, borderRadius: 12, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#071A2E" }, filterLabel: { color: "rgba(255,255,255,0.55)", fontSize: 10, fontWeight: "800", letterSpacing: 0.7, marginTop: 13, marginBottom: 8, textTransform: "uppercase" }, dateRow: { flexDirection: "row", gap: 8 }, dateInput: { flex: 1, minHeight: 42, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", color: "#FFFFFF", fontSize: 12 }, segments: { gap: 6 }, segment: { minHeight: 34, justifyContent: "center", paddingHorizontal: 11, borderRadius: 8, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#0E1628" }, segmentActive: { borderColor: "#1A5FB4", backgroundColor: "#1A5FB4" }, segmentText: { color: "rgba(255,255,255,0.6)", fontSize: 11, fontWeight: "600" }, segmentTextActive: { color: "#FFFFFF" }, categoryGrid: { flexDirection: "row", flexWrap: "wrap", gap: 5 }, categoryOption: { width: "49%", minHeight: 35, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 7, borderRadius: 7 }, categorySelected: { backgroundColor: "rgba(26,95,180,0.18)" }, checkbox: { width: 16, height: 16, justifyContent: "center", alignItems: "center", borderRadius: 4, borderWidth: 1, borderColor: "rgba(255,255,255,0.25)" }, checkboxSelected: { borderColor: "#1A5FB4", backgroundColor: "#1A5FB4" }, categoryText: { flex: 1, color: "rgba(255,255,255,0.68)", fontSize: 11 }, day: { marginBottom: 20 }, dayHeader: { minHeight: 40, flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.1)" }, dayTitleRow: { flexDirection: "row", gap: 9, alignItems: "baseline" }, dayTitle: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" }, dayDate: { color: "rgba(255,255,255,0.5)", fontSize: 11 }, dayCount: { color: "rgba(255,255,255,0.5)", fontSize: 11 }, trip: { paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.06)" }, tripMeta: { marginBottom: 10 }, foundOn: { color: "rgba(255,255,255,0.4)", fontSize: 10, fontWeight: "800", letterSpacing: 1 }, plate: { color: "#8CB9F0", fontSize: 17, fontWeight: "800", marginTop: 2 }, crew: { color: "rgba(255,255,255,0.55)", fontSize: 11, marginTop: 3 }, cards: { gap: 10, paddingRight: 12 }, itemCard: { width: 232, overflow: "hidden", borderRadius: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#0B1E33" }, itemBody: { flexGrow: 1, minHeight: 119, padding: 12 }, itemTop: { minHeight: 32, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 5 }, itemCategory: { color: "rgba(255,255,255,0.6)", fontSize: 12, fontWeight: "500", marginTop: 12 }, deadline: { color: "rgba(255,255,255,0.6)", fontSize: 10, fontWeight: "700" }, status: { fontSize: 9, fontWeight: "800", textTransform: "uppercase" }, itemTitle: { color: "rgba(255,255,255,0.92)", fontSize: 14, fontWeight: "700", lineHeight: 19, marginTop: 2 }, tear: { marginHorizontal: 12, borderTopWidth: 1, borderStyle: "dashed", borderTopColor: "rgba(255,255,255,0.16)" }, itemActions: { flexDirection: "row", alignItems: "center", gap: 8, padding: 12 }, claimAction: { flex: 1, minHeight: 36, justifyContent: "center", alignItems: "center", borderRadius: 7, borderWidth: 1, borderColor: "rgba(255,109,58,0.4)", backgroundColor: "rgba(255,109,58,0.12)" }, claimText: { color: "#FF9A73", fontSize: 11, fontWeight: "800" }, outlineAction: { flex: 1, minHeight: 36, justifyContent: "center", alignItems: "center", borderRadius: 7, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "rgba(255,255,255,0.04)" }, outlineText: { color: "rgba(255,255,255,0.72)", fontSize: 11, fontWeight: "700" }, complete: { flex: 1, minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderRadius: 7, backgroundColor: "rgba(52,211,153,0.1)" }, bookmark: { width: 36, height: 36, justifyContent: "center", alignItems: "center", borderRadius: 7, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" }, bookmarkActive: { borderColor: "rgba(98,160,234,0.45)", backgroundColor: "rgba(26,95,180,0.2)" }, claimCard: { padding: 14, marginBottom: 12, borderRadius: 12, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#071A2E" }, claimHeader: { flexDirection: "row", gap: 12 }, claimThumb: { width: 40, minHeight: 44, alignItems: "center" }, claimName: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" }, claimMeta: { color: "rgba(255,255,255,0.5)", fontSize: 11, marginTop: 4 }, claimStatus: { fontSize: 12, fontWeight: "800", marginTop: 9 }, claimState: { flexDirection: "row", gap: 9, marginTop: 14, paddingTop: 13, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.06)" }, claimStateTitle: { fontSize: 12, fontWeight: "800" }, claimSummary: { color: "rgba(255,255,255,0.68)", fontSize: 11, lineHeight: 17, marginTop: 3 }, claimDate: { color: "rgba(255,255,255,0.42)", fontSize: 10 }, claimFooter: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 13, paddingTop: 10, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.06)" }, history: { flexDirection: "row", alignItems: "center", gap: 5 }, historyText: { color: "rgba(255,255,255,0.65)", fontSize: 11, fontWeight: "700" }, footerActions: { flexDirection: "row", gap: 5, flexShrink: 1 }, smallOutline: { paddingHorizontal: 8, paddingVertical: 7, borderRadius: 7, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" }, smallText: { color: "rgba(255,255,255,0.75)", fontSize: 10, fontWeight: "700" }, smallClaim: { paddingHorizontal: 8, paddingVertical: 7, borderRadius: 7, backgroundColor: "#FF6D3A" }, historyBox: { marginTop: 11, paddingTop: 11, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.06)" }, historyLabel: { color: "rgba(255,255,255,0.45)", fontSize: 10, fontWeight: "800", letterSpacing: 0.7 }, historyProof: { color: "rgba(255,255,255,0.8)", fontSize: 12, lineHeight: 19, marginTop: 5 }, historyDate: { color: "rgba(255,255,255,0.45)", fontSize: 10, marginTop: 8 }, empty: { justifyContent: "center", alignItems: "center", padding: 60 }, emptyIcon: { width: 62, height: 62, justifyContent: "center", alignItems: "center", marginBottom: 14, borderRadius: 12, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "rgba(255,255,255,0.04)" }, emptyTitle: { color: "rgba(255,255,255,0.76)", fontSize: 15, fontWeight: "800", textAlign: "center" }, emptyBody: { color: "rgba(255,255,255,0.55)", fontSize: 12, lineHeight: 19, textAlign: "center", marginTop: 7 }, retry: { marginTop: 15, paddingHorizontal: 18, minHeight: 40, justifyContent: "center", borderRadius: 7, backgroundColor: "#1A5FB4" }, retryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" }, pagination: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 15, paddingVertical: 22 }, pageButton: { paddingHorizontal: 10, paddingVertical: 10, borderRadius: 7, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)" }, disabled: { opacity: 0.35 }, pageButtonText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" }, pageCount: { color: "rgba(255,255,255,0.55)", fontSize: 11 }, backdrop: { flex: 1, justifyContent: "center", padding: 16, backgroundColor: "rgba(0,0,0,0.72)" }, modal: { maxHeight: "90%", overflow: "hidden", borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#071A2E" }, cancelModal: { padding: 20, alignItems: "center", borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: "#071A2E" }, modalTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", padding: 16, borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.08)" }, close: { width: 34, height: 34, justifyContent: "center", alignItems: "center", borderRadius: 17, backgroundColor: "rgba(255,255,255,0.08)" }, detailKind: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12 }, detailKindText: { flexShrink: 1, color: "rgba(255,255,255,0.6)", fontSize: 14, fontWeight: "500" }, modalBody: { padding: 16 }, detailTitle: { color: "#FFFFFF", fontSize: 20, fontWeight: "800" }, detailDescription: { color: "rgba(255,255,255,0.68)", fontSize: 13, lineHeight: 20, marginTop: 8 }, detailGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 17 }, detailValue: { width: "48%", padding: 10, borderRadius: 8, backgroundColor: "#0E2238" }, detailLabel: { color: "rgba(255,255,255,0.42)", fontSize: 9, fontWeight: "800", letterSpacing: 0.6 }, detailText: { color: "#FFFFFF", fontSize: 12, fontWeight: "700", marginTop: 4 }, modalFooter: { flexDirection: "row", gap: 8, padding: 14, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.08)" }, primary: { flex: 1, minHeight: 45, justifyContent: "center", alignItems: "center", borderRadius: 8, backgroundColor: "#1A5FB4" }, primaryText: { color: "#FFFFFF", fontSize: 12, fontWeight: "800" }, secondary: { flex: 1, minHeight: 45, justifyContent: "center", alignItems: "center", borderRadius: 8, borderWidth: 1, borderColor: "rgba(255,255,255,0.14)" }, secondaryText: { color: "rgba(255,255,255,0.75)", fontSize: 12, fontWeight: "700" }, claimRequest: { color: "#FF9A73", fontSize: 10, fontWeight: "800", letterSpacing: 0.9 }, formTitle: { color: "#FFFFFF", fontSize: 18, fontWeight: "800", marginTop: 8 }, formSubtitle: { color: "rgba(255,255,255,0.55)", fontSize: 12, marginTop: 4 }, formLabel: { color: "#FFFFFF", fontSize: 12, fontWeight: "700", marginTop: 5, marginBottom: 8 }, proofInput: { minHeight: 120, padding: 11, color: "#FFFFFF", fontSize: 13, lineHeight: 19, textAlignVertical: "top", borderRadius: 9, borderWidth: 1, borderColor: "rgba(255,255,255,0.13)", backgroundColor: "#0E1628" }, contactInput: { minHeight: 45, paddingHorizontal: 11, color: "#FFFFFF", fontSize: 13, borderRadius: 9, borderWidth: 1, borderColor: "rgba(255,255,255,0.13)", backgroundColor: "#0E1628" }, cancelBody: { color: "rgba(255,255,255,0.65)", fontSize: 13, lineHeight: 20, textAlign: "center", marginTop: 9 }, cancelButton: { flex: 1, minHeight: 45, justifyContent: "center", alignItems: "center", borderRadius: 8, backgroundColor: "#D94F2B" },
});
