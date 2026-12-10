/**
 * Merchant Announcements (Boss page /merchant-announcements).
 *
 * The same flow as Rider Announcements: HQ writes an announcement as a
 * draft, publishes it, sends the WhatsApp message BY HAND to each target
 * merchant (Boss only builds wa.me links; nothing opens until HQ clicks,
 * nothing is sent automatically, no WhatsApp API), ticks "Sent", and sees who
 * has dismissed it in the Partner app.
 *
 * Database: docs/supabase-merchant-announcements.sql (independent of the
 * rider announcement tables). Admin access is checked there too (RLS +
 * grants); every write here runs behind assertAdmin().
 *
 * Targeting mirrors public.merchant_announcement_is_for_me(): an approved,
 * active merchant (profiles.role 'cook', is_active) is in the audience of
 * 'all'; of 'live' when their kitchen is live; of 'not_live' when they have
 * no kitchen yet or it isn't live. Applicants who aren't approved are never
 * in an audience.
 *
 * Pure module (type-only imports plus pure helpers) so `node --test` can load
 * it with a fake client.
 */
import type { AnyClient } from "./admin-guard.ts";
import { normalizeOwnerMobile, whatsappUrl } from "./assisted-onboarding.ts";
import { countLinkPlaceholders, countUrls, type AnnouncementStatus } from "./rider-announcements.ts";
import { LINK_PLACEHOLDER } from "./rider-announcement-texts.ts";
import { MERCHANT_CONTACT, MERCHANT_SIGNATURE, WRITE_HERE_LINE } from "./merchant-announcement-texts.ts";

export type MerchantAudience = "all" | "live" | "not_live";

export const MERCHANT_AUDIENCES: readonly MerchantAudience[] = ["all", "live", "not_live"];

export const AUDIENCE_LABEL: Record<MerchantAudience, string> = {
  all: "All merchants",
  live: "Live merchants only",
  not_live: "Registered, not live yet",
};

export interface MerchantAnnouncement {
  id: string;
  title: string;
  body: string;
  whatsapp_message: string;
  audience: MerchantAudience;
  send_on: string | null;
  status: AnnouncementStatus;
  created_by: string | null;
  created_at: string;
  published_at: string | null;
}

export interface MerchantAnnouncementInput {
  title: string;
  body: string;
  whatsapp_message: string;
  audience: MerchantAudience;
  send_on: string | null;
}

export const MERCHANT_ANNOUNCEMENT_COLUMNS =
  "id, title, body, whatsapp_message, audience, send_on, status, created_by, created_at, published_at";

export const MERCHANT_ANNOUNCEMENT_LINK_BASE = "https://partners.kopi-boy.com/merchant-announcements/";
export const TITLE_MAX = 200;
export const BODY_MAX = 20000;
export const WHATSAPP_MAX = 4000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// --- Links and the WhatsApp message ---------------------------------------

/** The Partner app page for one merchant announcement. */
export function merchantAnnouncementLink(id: string): string {
  return `${MERCHANT_ANNOUNCEMENT_LINK_BASE}${id}`;
}

/**
 * The message HQ sends: the template with its one {LINK} replaced by the
 * announcement's link, then **bold** turned into WhatsApp's *bold*.
 */
export function merchantWhatsappMessageFor(template: string, announcementId: string): string {
  return template.replace(LINK_PLACEHOLDER, merchantAnnouncementLink(announcementId)).replace(/\*\*(.+?)\*\*/g, "*$1*");
}

// --- Writing rules -----------------------------------------------------------

/**
 * The 15% commission figure in any spelling: 15%, 15 %, 15 percent,
 * 15 per cent, fifteen percent. Same rule as the database's
 * merchant_announcements_no_commission_figure_check.
 */
const COMMISSION_FIGURE = /(15|fifteen)\s*(%|per\s*cent)/i;

export function hasCommissionFigure(text: string): boolean {
  return COMMISSION_FIGURE.test(text);
}

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Soft reminders of the house rules: shown in Boss, never block a save
 * (HQ decides). "15%" is not here: it is refused outright.
 */
export function writingWarnings(v: Pick<MerchantAnnouncementInput, "body" | "whatsapp_message">): string[] {
  const warnings: string[] = [];
  const all = `${v.body}\n${v.whatsapp_message}`;
  if (/kopi\s*boy\s*management/i.test(all)) {
    warnings.push(`Merchant messages are signed "${MERCHANT_SIGNATURE}", not "Kopi Boy Management".`);
  }
  if (!v.body.includes(MERCHANT_SIGNATURE)) warnings.push(`The Partner app text isn't signed "${MERCHANT_SIGNATURE}".`);
  if (!v.whatsapp_message.includes(MERCHANT_SIGNATURE)) warnings.push(`The WhatsApp message isn't signed "${MERCHANT_SIGNATURE}".`);
  if (!digits(all).includes(digits(MERCHANT_CONTACT))) {
    warnings.push(`Neither text gives the WhatsApp contact ${MERCHANT_CONTACT}.`);
  }
  if (v.body.includes(WRITE_HERE_LINE)) warnings.push(`The Partner app text still has the line "${WRITE_HERE_LINE}".`);
  return warnings;
}

// --- Validation (a direct POST can send anything) ---------------------------

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Keeps the text exactly, apart from Windows line endings. */
function exact(value: unknown): string {
  return text(value).replace(/\r\n?/g, "\n");
}

function dateOrNull(value: unknown): string | null | "bad" {
  const v = text(value).trim();
  if (v === "") return null;
  if (!DATE.test(v)) return "bad";
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : "bad";
}

export const COMMISSION_FIGURE_MESSAGE =
  "Remove the commission figure (15%): merchant messages never state it. Nothing was saved.";

export function validateMerchantAnnouncementInput(
  input: unknown,
): { ok: true; value: MerchantAnnouncementInput } | { ok: false; message: string } {
  const p = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

  const title = text(p.title).trim();
  if (!title) return { ok: false, message: "Give the announcement a title." };
  if (title.length > TITLE_MAX) return { ok: false, message: `Keep the title to ${TITLE_MAX} characters.` };

  const body = exact(p.body);
  if (!body.trim()) return { ok: false, message: "Write the announcement text merchants will read." };
  if (body.length > BODY_MAX) return { ok: false, message: `Keep the announcement text to ${BODY_MAX} characters.` };

  const whatsapp_message = exact(p.whatsapp_message);
  if (!whatsapp_message.trim()) return { ok: false, message: "Write the WhatsApp message." };
  if (whatsapp_message.length > WHATSAPP_MAX) return { ok: false, message: `Keep the WhatsApp message to ${WHATSAPP_MAX} characters.` };
  const placeholders = countLinkPlaceholders(whatsapp_message);
  if (placeholders !== 1) {
    return {
      ok: false,
      message: `The WhatsApp message must contain ${LINK_PLACEHOLDER} exactly once (found ${placeholders}). Boss puts the announcement link there.`,
    };
  }
  if (countUrls(whatsapp_message) > 0) {
    return { ok: false, message: `Remove the web address from the WhatsApp message: its only link is ${LINK_PLACEHOLDER}.` };
  }

  // Joined the way the database checks it, so the two always agree.
  if (hasCommissionFigure(`${title} ${body} ${whatsapp_message}`)) return { ok: false, message: COMMISSION_FIGURE_MESSAGE };

  const audience = MERCHANT_AUDIENCES.find((a) => a === p.audience);
  if (!audience) return { ok: false, message: "Choose who it is for: all merchants, live merchants, or merchants not live yet." };

  const send_on = dateOrNull(p.send_on);
  if (send_on === "bad") return { ok: false, message: "The send-on date isn't a valid date." };

  return { ok: true, value: { title, body, whatsapp_message, audience, send_on } };
}

// --- Targeting -------------------------------------------------------------

export interface MerchantRow {
  id: string;
  full_name: string | null;
  phone: string | null;
  is_active: boolean;
}

export interface KitchenRow {
  id: string;
  business_name: string | null;
  is_live: boolean;
}

/** Same rule as public.merchant_announcement_is_for_me(). The merchant is already an approved one (role 'cook'). */
export function isInMerchantAudience(
  audience: MerchantAudience,
  merchant: Pick<MerchantRow, "is_active">,
  kitchen: Pick<KitchenRow, "is_live"> | null | undefined,
): boolean {
  if (!merchant.is_active) return false;
  const live = kitchen?.is_live === true;
  if (audience === "all") return true;
  if (audience === "live") return live;
  if (audience === "not_live") return !live;
  return false;
}

export function merchantAudienceLabel(a: Pick<MerchantAnnouncement, "audience">): string {
  return AUDIENCE_LABEL[a.audience] ?? "Unknown audience";
}

export type ShopState = "live" | "not-live" | "no-kitchen";

export const SHOP_STATE_LABEL: Record<ShopState, string> = {
  live: "Live",
  "not-live": "Not live",
  "no-kitchen": "No kitchen yet",
};

export interface AudienceMerchant {
  id: string;
  /** The kitchen's name, or the owner's when there is no kitchen. */
  shop: string;
  owner: string;
  shopState: ShopState;
  phone: string | null;
  /** 8-digit Singapore mobile, or null when the phone isn't one. */
  mobile: string | null;
  /** wa.me link with the message filled in; null without a valid mobile or before publishing. */
  whatsapp: string | null;
  sentAt: string | null;
  dismissedAt: string | null;
}

export interface DismissRow {
  merchant_id: string;
  dismissed_at: string;
}
export interface MerchantSendRow {
  merchant_id: string;
  sent_at: string;
}

export interface MerchantAudienceView {
  sendable: AudienceMerchant[];
  /** In the audience but no valid Singapore mobile: listed, never skipped silently. */
  noMobile: AudienceMerchant[];
  dismissed: (AudienceMerchant & { inAudience: boolean })[];
  notDismissed: AudienceMerchant[];
  /** Left out, and why. */
  blocked: string[];
  otherAudience: number;
  counts: { audience: number; dismissed: number; notDismissed: number; sent: number; noMobile: number };
}

const byShop = (a: { shop: string }, b: { shop: string }) => a.shop.localeCompare(b.shop, "en", { sensitivity: "base" });

/** Who the announcement goes to, built on the server. wa.me links only once it is published. */
export function buildMerchantAudience(
  announcement: Pick<MerchantAnnouncement, "id" | "audience" | "status" | "whatsapp_message">,
  merchants: readonly MerchantRow[],
  kitchens: readonly KitchenRow[],
  dismissals: readonly DismissRow[],
  sends: readonly MerchantSendRow[],
): MerchantAudienceView {
  const kitchenBy = new Map(kitchens.map((k) => [k.id, k]));
  const dismissedBy = new Map(dismissals.map((d) => [d.merchant_id, d.dismissed_at]));
  const sentBy = new Map(sends.map((s) => [s.merchant_id, s.sent_at]));
  const message = merchantWhatsappMessageFor(announcement.whatsapp_message, announcement.id);
  const canSend = announcement.status === "published";

  const sendable: AudienceMerchant[] = [];
  const noMobile: AudienceMerchant[] = [];
  const blocked: string[] = [];
  let otherAudience = 0;
  const all = new Map<string, AudienceMerchant & { inAudience: boolean }>();

  for (const m of merchants) {
    const kitchen = kitchenBy.get(m.id);
    const owner = (m.full_name ?? "").trim() || "(no name on file)";
    const shop = (kitchen?.business_name ?? "").trim() || owner;
    const mobile = normalizeOwnerMobile(m.phone);
    const row: AudienceMerchant = {
      id: m.id,
      shop,
      owner,
      shopState: !kitchen ? "no-kitchen" : kitchen.is_live ? "live" : "not-live",
      phone: m.phone,
      mobile,
      whatsapp: canSend && mobile ? whatsappUrl(mobile, message) : null,
      sentAt: sentBy.get(m.id) ?? null,
      dismissedAt: dismissedBy.get(m.id) ?? null,
    };
    const inAudience = isInMerchantAudience(announcement.audience, m, kitchen);
    all.set(m.id, { ...row, inAudience });
    if (!inAudience) {
      if (!m.is_active) blocked.push(shop);
      else otherAudience += 1;
      continue;
    }
    (mobile ? sendable : noMobile).push(row);
  }

  const audience = [...sendable, ...noMobile].sort(byShop);
  const dismissed = dismissals
    .map(
      (d) =>
        all.get(d.merchant_id) ?? {
          id: d.merchant_id,
          shop: "(no longer a merchant)",
          owner: "",
          shopState: "no-kitchen" as const,
          phone: null,
          mobile: null,
          whatsapp: null,
          sentAt: sentBy.get(d.merchant_id) ?? null,
          dismissedAt: d.dismissed_at,
          inAudience: false,
        },
    )
    .sort((a, b) => (a.dismissedAt ?? "").localeCompare(b.dismissedAt ?? ""));
  const notDismissed = audience.filter((m) => !m.dismissedAt);

  return {
    sendable: sendable.sort(byShop),
    noMobile: noMobile.sort(byShop),
    dismissed,
    notDismissed,
    blocked: blocked.sort(),
    otherAudience,
    counts: {
      audience: audience.length,
      dismissed: audience.length - notDismissed.length,
      notDismissed: notDismissed.length,
      sent: audience.filter((m) => m.sentAt).length,
      noMobile: noMobile.length,
    },
  };
}

// --- Database --------------------------------------------------------------

type ErrorLike = { code?: string; message?: string } | null | undefined;

export const NOT_INSTALLED_MESSAGE =
  "Merchant announcements aren't installed in the database yet (docs/supabase-merchant-announcements.sql).";

export function friendlyMerchantAnnouncementError(error: ErrorLike, prefix = "Not saved"): string {
  const message = error?.message ?? "";
  if (error?.code === "42P01" || error?.code === "PGRST205" || /merchant_announcement\w* (does not exist|not find)/i.test(message)) {
    return NOT_INSTALLED_MESSAGE;
  }
  if (/Only a draft can be edited/.test(message)) return `${prefix}: only a draft can be edited. Reload the page.`;
  if (/can't go from/.test(message)) return `${prefix}: ${message} Reload the page.`;
  if (/no_commission_figure_check/.test(message)) return COMMISSION_FIGURE_MESSAGE;
  if (/whatsapp_check/.test(message)) return `${prefix}: the WhatsApp message must contain ${LINK_PLACEHOLDER} once and no other web address.`;
  if (/row-level security|permission denied/i.test(message)) return `${prefix}: only admins can do this.`;
  return message ? `${prefix}: ${message}` : `${prefix}. Please try again.`;
}

export type LoadResult<T> = { ok: true; data: T } | { ok: false; message: string };

export interface MerchantAnnouncementListRow extends MerchantAnnouncement {
  dismissCount: number;
}

export async function loadMerchantAnnouncementsWith(client: AnyClient): Promise<LoadResult<MerchantAnnouncementListRow[]>> {
  try {
    const [list, dismissals] = await Promise.all([
      client.from("merchant_announcements").select(MERCHANT_ANNOUNCEMENT_COLUMNS).order("created_at", { ascending: false }),
      client.from("merchant_announcement_dismissals").select("announcement_id"),
    ]);
    if (list.error) return { ok: false, message: friendlyMerchantAnnouncementError(list.error, "Couldn't load") };
    const counts = new Map<string, number>();
    for (const d of (dismissals.data ?? []) as { announcement_id: string }[]) counts.set(d.announcement_id, (counts.get(d.announcement_id) ?? 0) + 1);
    return {
      ok: true,
      data: ((list.data ?? []) as MerchantAnnouncement[]).map((a) => ({ ...a, dismissCount: counts.get(a.id) ?? 0 })),
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "unknown error" };
  }
}

export async function loadMerchantAnnouncementWith(client: AnyClient, id: string): Promise<LoadResult<MerchantAnnouncement | null>> {
  if (!UUID.test(id)) return { ok: true, data: null };
  try {
    const { data, error } = await client.from("merchant_announcements").select(MERCHANT_ANNOUNCEMENT_COLUMNS).eq("id", id).maybeSingle();
    if (error) return { ok: false, message: friendlyMerchantAnnouncementError(error, "Couldn't load") };
    return { ok: true, data: (data as MerchantAnnouncement | null) ?? null };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "unknown error" };
  }
}

/** Every approved merchant, their kitchen, and this announcement's dismissals and sent ticks. Read only. */
export async function loadMerchantAudienceWith(
  client: AnyClient,
  announcement: MerchantAnnouncement,
): Promise<{ ok: true; view: MerchantAudienceView } | { ok: false; errors: string[] }> {
  const errors: string[] = [];
  try {
    const [merchants, kitchens, dismissals, sends] = await Promise.all([
      client.from("profiles").select("id, full_name, phone, is_active").eq("role", "cook"),
      client.from("kitchens").select("id, business_name, is_live"),
      client.from("merchant_announcement_dismissals").select("merchant_id, dismissed_at").eq("announcement_id", announcement.id),
      client.from("merchant_announcement_sends").select("merchant_id, sent_at").eq("announcement_id", announcement.id),
    ]);
    if (merchants.error) errors.push(`merchants: ${merchants.error.message}`);
    if (kitchens.error) errors.push(`kitchens: ${kitchens.error.message}`);
    if (dismissals.error) errors.push(`dismissals: ${dismissals.error.message}`);
    if (sends.error) errors.push(`sent ticks: ${sends.error.message}`);
    // A failed read is an error on the page, never "nobody": no list is shown from partial data.
    if (errors.length) return { ok: false, errors };
    return {
      ok: true,
      view: buildMerchantAudience(
        announcement,
        (merchants.data ?? []) as MerchantRow[],
        (kitchens.data ?? []) as KitchenRow[],
        (dismissals.data ?? []) as DismissRow[],
        (sends.data ?? []) as MerchantSendRow[],
      ),
    };
  } catch (e) {
    return { ok: false, errors: [e instanceof Error ? e.message : "unknown error"] };
  }
}

export type SaveResult = { ok: true; id: string } | { ok: false; message: string };
export type SimpleResult = { ok: true } | { ok: false; message: string };

const ROW = (v: MerchantAnnouncementInput) => ({
  title: v.title,
  body: v.body,
  whatsapp_message: v.whatsapp_message,
  audience: v.audience,
  send_on: v.send_on,
});

const OFFLINE = "Couldn't reach the database. Please check your connection and try again.";

/** New draft (id null) or changes to a draft. The caller must already have passed assertAdmin(). */
export async function saveMerchantDraftWith(client: AnyClient, id: unknown, input: unknown): Promise<SaveResult> {
  const checked = validateMerchantAnnouncementInput(input);
  if (!checked.ok) return checked;
  try {
    if (id === null || id === undefined || id === "") {
      const { data, error } = await client
        .from("merchant_announcements")
        .insert({ ...ROW(checked.value), status: "draft" })
        .select("id")
        .single();
      if (error || !data) return { ok: false, message: friendlyMerchantAnnouncementError(error) };
      return { ok: true, id: (data as { id: string }).id };
    }
    if (typeof id !== "string" || !UUID.test(id)) return { ok: false, message: "No announcement was chosen." };
    const { data, error } = await client
      .from("merchant_announcements")
      .update(ROW(checked.value))
      .eq("id", id)
      .eq("status", "draft")
      .select("id");
    if (error) return { ok: false, message: friendlyMerchantAnnouncementError(error) };
    if (!data || (data as unknown[]).length === 0) return { ok: false, message: "Not saved: only a draft can be edited. Reload the page." };
    return { ok: true, id };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

async function moveStatus(client: AnyClient, id: unknown, to: "published" | "archived", from: AnnouncementStatus[]): Promise<SimpleResult> {
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, message: "No announcement was chosen." };
  const prefix = to === "published" ? "Not published" : "Not archived";
  try {
    const { data, error } = await client.from("merchant_announcements").update({ status: to }).eq("id", id).in("status", from).select("id");
    if (error) return { ok: false, message: friendlyMerchantAnnouncementError(error, prefix) };
    if (!data || (data as unknown[]).length === 0) {
      return { ok: false, message: `${prefix}: the announcement has changed since you opened it. Reload the page.` };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/** Draft -> published. The database stamps published_at. */
export function publishMerchantWith(client: AnyClient, id: unknown): Promise<SimpleResult> {
  return moveStatus(client, id, "published", ["draft"]);
}

/** Draft or published -> archived. Merchants no longer see it. */
export function archiveMerchantWith(client: AnyClient, id: unknown): Promise<SimpleResult> {
  return moveStatus(client, id, "archived", ["draft", "published"]);
}

/** HQ's own "Sent on WhatsApp" tick. Ticking twice is fine. */
export async function setMerchantSentWith(client: AnyClient, announcementId: unknown, merchantId: unknown, sent: unknown): Promise<SimpleResult> {
  if (typeof announcementId !== "string" || !UUID.test(announcementId) || typeof merchantId !== "string" || !UUID.test(merchantId)) {
    return { ok: false, message: "No merchant was chosen." };
  }
  try {
    if (sent === true) {
      const { error } = await client.from("merchant_announcement_sends").insert({ announcement_id: announcementId, merchant_id: merchantId });
      if (error && error.code !== "23505") return { ok: false, message: friendlyMerchantAnnouncementError(error, "Not ticked") };
      return { ok: true };
    }
    const { error } = await client.from("merchant_announcement_sends").delete().eq("announcement_id", announcementId).eq("merchant_id", merchantId);
    if (error) return { ok: false, message: friendlyMerchantAnnouncementError(error, "Not unticked") };
    return { ok: true };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}
