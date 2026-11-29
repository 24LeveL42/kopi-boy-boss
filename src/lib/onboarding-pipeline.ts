/**
 * Onboarding pipeline (Boss page /merchants/pipeline): where every merchant
 * is between "approved" and "live". Read-only: only selects and the two
 * admin-only read functions (admin_get_kitchen_private, admin_user_emails).
 * Nothing here writes. Stage 1 (waiting for approval) is loaded by the page
 * with loadPendingApplications, the same as the Merchants page.
 *
 * Privacy: admin_get_kitchen_private returns PayNow details and exact
 * coordinates. They are turned into yes/no flags here, on the server, and
 * dropped. PipelineRow holds no private value, so nothing private can reach
 * the browser through the page's table.
 *
 * Pure module (type-only imports plus pure helpers) so `node --test` can load
 * it with a fake client.
 */
import type { AnyClient } from "./admin-guard.ts";
import { CATEGORY_LABEL, normalizeOwnerMobile } from "./assisted-onboarding.ts";

export type MissingKey = "terms" | "address" | "paynow" | "photo" | "menu";

/** Tag order on the page. Only PayNow actually blocks Live (database trigger); the rest are reminders. */
export const MISSING_KEYS: readonly MissingKey[] = ["terms", "address", "paynow", "photo", "menu"];

export const MISSING_LABEL: Record<MissingKey, string> = {
  terms: "Partner terms not accepted",
  address: "No pickup address",
  paynow: "No PayNow",
  photo: "No photo",
  menu: "No visible menu item",
};

export interface PipelineRow {
  /** The owner's user id (= kitchens.id once a kitchen exists). */
  userId: string;
  businessName: string;
  category: string | null;
  ownerName: string | null;
  /** As stored on the profile (or the draft's mobile for an assisted shop with none). */
  phone: string | null;
  /** https://wa.me/65XXXXXXXX, or null when there is no Singapore mobile. */
  whatsapp: string | null;
  /** A real email only. Null for none and for an assisted placeholder. */
  email: string | null;
  placeholderEmail: boolean;
  /** Set up by HQ in Assisted onboarding and claimed by the owner. */
  assisted: boolean;
  /** cook_applications.created_at (assisted: when HQ set up the draft). */
  appliedAt: string | null;
  /** cook_applications.reviewed_at of the approved application (assisted: the claim). */
  approvedAt: string | null;
  daysSinceApproval: number | null;
  /** profiles.is_active; a missing profile counts as blocked, as on the Merchants list. */
  active: boolean;
  /** Stage 3 only: what is missing. */
  missing: MissingKey[];
  /** Stage 3 only: what couldn't be checked (a read failed). Never shown as missing. */
  unchecked: MissingKey[];
}

export interface Pipeline {
  approvedNoKitchen: PipelineRow[];
  notLive: PipelineRow[];
  /** Null when kitchens couldn't be read. */
  liveCount: number | null;
  /** Assisted drafts not claimed yet; null when they couldn't be read. */
  openDrafts: number | null;
  /** "what: message" for each read that failed. */
  errors: { what: string; message: string }[];
}

// --- Pure helpers ----------------------------------------------------------

/**
 * True for an assisted owner's made-up address (owner-<id>@assisted.invalid).
 * Any address at assisted.invalid counts: .invalid can never be a real
 * mailbox, so there is nothing to show or mail.
 */
export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return typeof email === "string" && /@assisted\.invalid$/i.test(email.trim());
}

/** WhatsApp chat link for a Singapore mobile (+65 handled), or null when it isn't one. */
export function whatsappChatUrl(phone: unknown): string | null {
  const mobile = normalizeOwnerMobile(phone);
  return mobile ? `https://wa.me/65${mobile}` : null;
}

const SG_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit", day: "2-digit" });

/** Day number of a moment's Singapore calendar date. */
function sgDayNumber(at: Date): number {
  const [y, m, d] = SG_DAY.format(at).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

/**
 * Whole Singapore calendar days from the approval to now: approved today
 * (SGT) = 0, yesterday = 1. Null without a valid date; never negative.
 */
export function daysSinceSg(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return Math.max(0, sgDayNumber(now) - sgDayNumber(at));
}

export function daysLabel(days: number | null): string {
  if (days === null) return "—";
  return days === 1 ? "1 day" : `${days} days`;
}

const blank = (v: string | null | undefined) => !v || v.trim() === "";

/** Category label for a kitchens.category slug; unknown slugs are shown as they are. */
export function kitchenCategoryLabel(slug: string | null | undefined): string | null {
  if (!slug) return null;
  return CATEGORY_LABEL[slug] ?? slug;
}

/** Oldest approval first; no approval date last; then by name. Returns a new array. */
export function sortByWaiting(rows: readonly PipelineRow[]): PipelineRow[] {
  return [...rows].sort((a, b) => {
    const da = a.daysSinceApproval ?? -1;
    const db = b.daysSinceApproval ?? -1;
    return db - da || a.businessName.localeCompare(b.businessName, "en", { sensitivity: "base" });
  });
}

// --- Loader ------------------------------------------------------------------

type AppRow = { id: string; user_id: string; business_name: string; business_type: string | null; created_at: string; reviewed_at: string | null };
type KitchenRow = { id: string; business_name: string; category: string | null; is_live: boolean; hero_image: string | null };
type ProfileRow = { id: string; full_name: string | null; phone: string | null; is_active: boolean };
type AddressRow = { kitchen_id: string; business_address: string | null; postal_code: string | null };
type AssistedRow = { status: string; claimed_user_id: string | null; owner_mobile: string | null };
type PrivateRow = { kitchen_id: string; paynow_type: string | null; paynow_value: string | null; acknowledged_terms_at: string | null };

export const PIPELINE_APPLICATION_COLUMNS = "id, user_id, business_name, business_type, created_at, reviewed_at";
/** Public kitchens columns only (a private one would make the select fail). */
export const PIPELINE_KITCHEN_COLUMNS = "id, business_name, category, is_live, hero_image";
export const PIPELINE_ASSISTED_COLUMNS = "status, claimed_user_id, owner_mobile";

/** Long `in (…)` lists go in the URL, so ids are sent in batches (as ops-data.ts does). */
const ID_BATCH = 150;

async function selectIn<T>(supabase: AnyClient, table: string, columns: string, column: string, ids: readonly string[], visibleOnly = false) {
  const unique = [...new Set(ids)];
  const out: T[] = [];
  for (let i = 0; i < unique.length; i += ID_BATCH) {
    let q = supabase.from(table).select(columns).in(column, unique.slice(i, i + ID_BATCH));
    if (visibleOnly) q = q.eq("is_hidden", false);
    const { data, error } = await q;
    if (error) return { data: out, error: error.message as string };
    out.push(...((data ?? []) as T[]));
  }
  return { data: out, error: null };
}

/** The newest approval per user: what "approved date" means for someone who applied more than once. */
function latestApprovalByUser(apps: readonly AppRow[]): Map<string, AppRow> {
  const out = new Map<string, AppRow>();
  for (const a of apps) {
    const prev = out.get(a.user_id);
    const key = (r: AppRow) => r.reviewed_at ?? r.created_at;
    if (!prev || key(a) > key(prev)) out.set(a.user_id, a);
  }
  return out;
}

export async function loadOnboardingPipeline(supabase: AnyClient, now: Date = new Date()): Promise<Pipeline> {
  const errors: Pipeline["errors"] = [];

  const [apps, kitchens, assisted, privateRead] = await Promise.all([
    supabase.from("cook_applications").select(PIPELINE_APPLICATION_COLUMNS).eq("status", "approved").order("created_at"),
    supabase.from("kitchens").select(PIPELINE_KITCHEN_COLUMNS),
    supabase.from("assisted_shops").select(PIPELINE_ASSISTED_COLUMNS).in("status", ["draft", "claimed"]),
    supabase.rpc("admin_get_kitchen_private", { p_kitchen_id: null }),
  ]);
  if (apps.error) errors.push({ what: "approved applications", message: apps.error.message });
  if (kitchens.error) errors.push({ what: "kitchens", message: kitchens.error.message });
  if (assisted.error) errors.push({ what: "assisted shops", message: assisted.error.message });
  if (privateRead.error) errors.push({ what: "PayNow and partner terms", message: privateRead.error.message });

  // Private columns -> yes/no, right here. The values go no further.
  const hasPaynow = new Map<string, boolean>();
  const hasTerms = new Map<string, boolean>();
  if (!privateRead.error) {
    for (const p of (privateRead.data ?? []) as PrivateRow[]) {
      hasPaynow.set(p.kitchen_id, !blank(p.paynow_type) && !blank(p.paynow_value));
      hasTerms.set(p.kitchen_id, p.acknowledged_terms_at !== null && p.acknowledged_terms_at !== undefined);
    }
  }

  const kitchenRows = kitchens.error ? [] : ((kitchens.data ?? []) as KitchenRow[]);
  const kitchenIds = new Set(kitchenRows.map((k) => k.id));
  const notLiveKitchens = kitchenRows.filter((k) => !k.is_live);
  const approvalByUser = latestApprovalByUser(apps.error ? [] : ((apps.data ?? []) as AppRow[]));
  // Without the kitchens list, "no kitchen yet" can't be told apart: show nobody rather than everybody.
  const noKitchenApps = kitchens.error ? [] : [...approvalByUser.values()].filter((a) => !kitchenIds.has(a.user_id));

  const assistedRows = assisted.error ? [] : ((assisted.data ?? []) as AssistedRow[]);
  const openDrafts = assisted.error ? null : assistedRows.filter((s) => s.status === "draft").length;
  const draftMobileByOwner = new Map(
    assistedRows.filter((s) => s.status === "claimed" && s.claimed_user_id).map((s) => [s.claimed_user_id as string, s.owner_mobile])
  );

  const notLiveIds = notLiveKitchens.map((k) => k.id);
  const peopleIds = [...new Set([...noKitchenApps.map((a) => a.user_id), ...notLiveIds])];

  const [profiles, emails, addresses, menu] = await Promise.all([
    selectIn<ProfileRow>(supabase, "profiles", "id, full_name, phone, is_active", "id", peopleIds),
    peopleIds.length ? supabase.rpc("admin_user_emails", { user_ids: peopleIds }) : Promise.resolve({ data: [], error: null }),
    selectIn<AddressRow>(supabase, "kitchen_addresses", "kitchen_id, business_address, postal_code", "kitchen_id", notLiveIds),
    selectIn<{ kitchen_id: string }>(supabase, "menu_items", "kitchen_id", "kitchen_id", notLiveIds, true),
  ]);
  if (profiles.error) errors.push({ what: "owner profiles", message: profiles.error });
  if (emails.error) errors.push({ what: "owner emails", message: emails.error.message });
  if (addresses.error) errors.push({ what: "pickup addresses", message: addresses.error });
  if (menu.error) errors.push({ what: "menu items", message: menu.error });

  const profileById = new Map(profiles.data.map((p) => [p.id, p]));
  const emailById = new Map(
    ((emails.error ? [] : emails.data ?? []) as { id: string; email: string | null }[]).map((r) => [r.id, r.email])
  );
  const addressById = new Map(addresses.data.map((a) => [a.kitchen_id, a]));
  const withVisibleItem = new Set(menu.data.map((m) => m.kitchen_id));

  const person = (userId: string, businessName: string, category: string | null): PipelineRow => {
    const profile = profileById.get(userId);
    const assistedOwner = draftMobileByOwner.has(userId);
    const draftMobile = draftMobileByOwner.get(userId) ?? null;
    const rawEmail = emailById.get(userId) ?? null;
    const placeholder = isPlaceholderEmail(rawEmail);
    const app = approvalByUser.get(userId);
    const approvedAt = app?.reviewed_at ?? null;
    return {
      userId,
      businessName,
      category,
      ownerName: profile?.full_name ?? null,
      phone: profile && !blank(profile.phone) ? profile.phone : draftMobile,
      whatsapp: whatsappChatUrl(profile?.phone) ?? (assistedOwner ? whatsappChatUrl(draftMobile) : null),
      email: placeholder || blank(rawEmail) ? null : rawEmail,
      placeholderEmail: placeholder,
      assisted: assistedOwner,
      appliedAt: app?.created_at ?? null,
      approvedAt,
      daysSinceApproval: daysSinceSg(approvedAt, now),
      active: profile?.is_active ?? false,
      missing: [],
      unchecked: [],
    };
  };

  const approvedNoKitchen = noKitchenApps.map((a) => person(a.user_id, a.business_name, a.business_type));

  const notLive = notLiveKitchens.map((k) => {
    const row = person(k.id, k.business_name, kitchenCategoryLabel(k.category));
    const address = addressById.get(k.id);
    const checks: Record<MissingKey, boolean | null> = {
      terms: privateRead.error ? null : !(hasTerms.get(k.id) ?? false),
      address: addresses.error ? null : !address || blank(address.business_address) || blank(address.postal_code),
      paynow: privateRead.error ? null : !(hasPaynow.get(k.id) ?? false),
      photo: blank(k.hero_image),
      menu: menu.error ? null : !withVisibleItem.has(k.id),
    };
    row.missing = MISSING_KEYS.filter((key) => checks[key] === true);
    row.unchecked = MISSING_KEYS.filter((key) => checks[key] === null);
    return row;
  });

  return {
    approvedNoKitchen: sortByWaiting(approvedNoKitchen),
    notLive: sortByWaiting(notLive),
    liveCount: kitchens.error ? null : kitchenRows.length - notLiveKitchens.length,
    openDrafts,
    errors,
  };
}
