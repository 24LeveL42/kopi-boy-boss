/**
 * Rider Announcements (Boss page /rider-announcements).
 *
 * HQ writes an announcement as a draft, publishes it, sends the WhatsApp
 * message BY HAND to each target rider (Boss only builds wa.me links; nothing
 * opens until HQ clicks, nothing is sent automatically, no WhatsApp API), ticks
 * "Sent", and follows who has acknowledged in the Partner app.
 *
 * Database: docs/supabase-rider-announcements.sql. Admin access is checked
 * there too (RLS + grants); every write here runs behind assertAdmin().
 *
 * Targeting mirrors public.rider_announcement_is_for_me(): an active rider
 * (profiles.role 'rider', is_active) is in the audience of an 'all'
 * announcement, or of a 'regions' one when at least one of their
 * rider_regions is ticked.
 *
 * Pure module (type-only imports plus pure helpers) so `node --test` can load
 * it with a fake client.
 */
import type { AnyClient } from "./admin-guard.ts";
import { formatSgt, normalizeOwnerMobile, whatsappUrl } from "./assisted-onboarding.ts";
import { loadRiderRegions, normalizeRegions, REGION_LABEL, type RegionCode } from "./regions.ts";
import { LINK_PLACEHOLDER } from "./rider-announcement-texts.ts";

export type AnnouncementStatus = "draft" | "published" | "archived";
export type Audience = "all" | "regions";

export interface RiderAnnouncement {
  id: string;
  title: string;
  body: string;
  whatsapp_message: string;
  audience: Audience;
  regions: string[];
  test_area: string | null;
  test_start: string | null;
  test_end: string | null;
  send_on: string | null;
  status: AnnouncementStatus;
  created_by: string | null;
  created_at: string;
  published_at: string | null;
}

export interface AnnouncementInput {
  title: string;
  body: string;
  whatsapp_message: string;
  audience: Audience;
  regions: RegionCode[];
  test_area: string | null;
  test_start: string | null;
  test_end: string | null;
  send_on: string | null;
}

export const ANNOUNCEMENT_COLUMNS =
  "id, title, body, whatsapp_message, audience, regions, test_area, test_start, test_end, send_on, status, created_by, created_at, published_at";

export const ANNOUNCEMENT_LINK_BASE = "https://partners.kopi-boy.com/announcements/";
export const TITLE_MAX = 200;
export const BODY_MAX = 20000;
export const WHATSAPP_MAX = 4000;
export const TEST_AREA_MAX = 200;

export const STATUS_LABEL: Record<AnnouncementStatus, string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// --- Links and the WhatsApp message ---------------------------------------

/** The Partner app page for one announcement. */
export function announcementLink(id: string): string {
  return `${ANNOUNCEMENT_LINK_BASE}${id}`;
}

/** Web addresses in a text (http(s)://…, www.…, wa.me/…). */
export function countUrls(text: string): number {
  return (text.match(/(https?:\/\/|www\.|wa\.me\/)[^\s]*/gi) ?? []).length;
}

/** How many times {LINK} appears. */
export function countLinkPlaceholders(text: string): number {
  return text.split(LINK_PLACEHOLDER).length - 1;
}

/**
 * The message HQ sends: the template with its one {LINK} replaced by the
 * announcement's link, then **bold** turned into WhatsApp's *bold*. Only the
 * markers change, never a word; the stored template keeps its ** as typed.
 */
export function whatsappMessageFor(template: string, announcementId: string): string {
  return template.replace(LINK_PLACEHOLDER, announcementLink(announcementId)).replace(/\*\*(.+?)\*\*/g, "*$1*");
}

/**
 * wa.me/65XXXXXXXX?text=<message> for a Singapore mobile (the existing
 * normalizeOwnerMobile rules: 8 digits starting 8 or 9, +65 / 65 dropped),
 * or null when the number isn't one.
 */
export function whatsappSendUrl(phone: unknown, message: string): string | null {
  const mobile = normalizeOwnerMobile(phone);
  return mobile ? whatsappUrl(mobile, message) : null;
}

// --- Validation (a direct POST can send anything) ---------------------------

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Keeps the text exactly, apart from Windows line endings. */
function exact(value: unknown): string {
  return text(value).replace(/\r\n?/g, "\n");
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function dateOrNull(value: unknown): string | null | "bad" {
  const v = text(value).trim();
  if (v === "") return null;
  if (!DATE.test(v)) return "bad";
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v ? v : "bad";
}

export function validateAnnouncementInput(
  input: unknown,
): { ok: true; value: AnnouncementInput } | { ok: false; message: string } {
  const p = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

  const title = text(p.title).trim();
  if (!title) return { ok: false, message: "Give the announcement a title." };
  if (title.length > TITLE_MAX) return { ok: false, message: `Keep the title to ${TITLE_MAX} characters.` };

  const body = exact(p.body);
  if (!body.trim()) return { ok: false, message: "Write the announcement text riders will read." };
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

  const audience = p.audience === "regions" ? "regions" : p.audience === "all" ? "all" : null;
  if (!audience) return { ok: false, message: "Choose who it is for: all riders, or some regions." };
  const rawRegions = Array.isArray(p.regions) ? p.regions : [];
  const regions = audience === "regions" ? normalizeRegions(rawRegions) : [];
  if (audience === "regions" && regions.length === 0) return { ok: false, message: "Tick at least one region." };

  const test_area = text(p.test_area).trim() || null;
  if (test_area && test_area.length > TEST_AREA_MAX) return { ok: false, message: `Keep the test area to ${TEST_AREA_MAX} characters.` };

  const test_start = dateOrNull(p.test_start);
  const test_end = dateOrNull(p.test_end);
  const send_on = dateOrNull(p.send_on);
  if (test_start === "bad" || test_end === "bad" || send_on === "bad") return { ok: false, message: "One of the dates isn't a valid date." };
  if (test_start && test_end && test_end < test_start) return { ok: false, message: "The test end date is before the start date." };

  return { ok: true, value: { title, body, whatsapp_message, audience, regions, test_area, test_start, test_end, send_on } };
}

// --- Targeting -------------------------------------------------------------

export interface RiderRow {
  id: string;
  full_name: string | null;
  phone: string | null;
  is_active: boolean;
}

/** Same rule as public.rider_announcement_is_for_me(). */
export function isInAudience(
  announcement: Pick<RiderAnnouncement, "audience" | "regions">,
  rider: Pick<RiderRow, "is_active">,
  riderRegions: readonly RegionCode[],
): boolean {
  if (!rider.is_active) return false;
  if (announcement.audience === "all") return true;
  if (announcement.audience !== "regions") return false;
  const wanted = normalizeRegions(announcement.regions ?? []);
  return riderRegions.some((r) => wanted.includes(r));
}

export function audienceLabel(announcement: Pick<RiderAnnouncement, "audience" | "regions">): string {
  if (announcement.audience === "all") return "All riders";
  const regions = normalizeRegions(announcement.regions ?? []);
  return regions.length ? `Riders in ${regions.map((r) => REGION_LABEL[r]).join(", ")}` : "No region ticked";
}

export interface AudienceRider {
  id: string;
  name: string;
  regions: RegionCode[];
  /** As stored on the profile. */
  phone: string | null;
  /** 8-digit Singapore mobile, or null when the phone isn't one. */
  mobile: string | null;
  /** wa.me link with the message filled in; null without a valid mobile. */
  whatsapp: string | null;
  sentAt: string | null;
  acknowledgedAt: string | null;
}

export interface AckRow {
  rider_id: string;
  acknowledged_at: string;
}
export interface SendRow {
  rider_id: string;
  sent_at: string;
}

export interface AudienceView {
  /** In the audience with a valid mobile: one "Send on WhatsApp" each. */
  sendable: AudienceRider[];
  /** In the audience but no valid Singapore mobile: listed, never skipped silently. */
  noMobile: AudienceRider[];
  acknowledged: (AudienceRider & { inAudience: boolean })[];
  pending: AudienceRider[];
  /** Riders left out, and why. */
  blocked: string[];
  noRegions: string[];
  otherRegions: number;
  counts: { audience: number; acknowledged: number; pending: number; sent: number; noMobile: number };
}

const nameOf = (r: Pick<RiderRow, "full_name">) => (r.full_name ?? "").trim() || "(no name on file)";
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

/**
 * Who the announcement goes to, built on the server. The message (with the
 * one link) is filled in only for a published announcement: a draft has
 * nothing to send yet.
 */
export function buildAudience(
  announcement: Pick<RiderAnnouncement, "id" | "audience" | "regions" | "status" | "whatsapp_message">,
  riders: readonly RiderRow[],
  regionsByRider: ReadonlyMap<string, RegionCode[]>,
  acks: readonly AckRow[],
  sends: readonly SendRow[],
): AudienceView {
  const ackBy = new Map(acks.map((a) => [a.rider_id, a.acknowledged_at]));
  const sentBy = new Map(sends.map((s) => [s.rider_id, s.sent_at]));
  const message = whatsappMessageFor(announcement.whatsapp_message, announcement.id);
  const canSend = announcement.status === "published";

  const sendable: AudienceRider[] = [];
  const noMobile: AudienceRider[] = [];
  const blocked: string[] = [];
  const noRegions: string[] = [];
  let otherRegions = 0;
  const all = new Map<string, AudienceRider & { inAudience: boolean }>();

  for (const rider of riders) {
    const regions = regionsByRider.get(rider.id) ?? [];
    const mobile = normalizeOwnerMobile(rider.phone);
    const row: AudienceRider = {
      id: rider.id,
      name: nameOf(rider),
      regions,
      phone: rider.phone,
      mobile,
      whatsapp: canSend && mobile ? whatsappUrl(mobile, message) : null,
      sentAt: sentBy.get(rider.id) ?? null,
      acknowledgedAt: ackBy.get(rider.id) ?? null,
    };
    const inAudience = isInAudience(announcement, rider, regions);
    all.set(rider.id, { ...row, inAudience });
    if (!inAudience) {
      if (!rider.is_active) blocked.push(row.name);
      else if (regions.length === 0) noRegions.push(row.name);
      else otherRegions += 1;
      continue;
    }
    (mobile ? sendable : noMobile).push(row);
  }

  const audience = [...sendable, ...noMobile].sort(byName);
  const acknowledged = acks
    .map(
      (a) =>
        all.get(a.rider_id) ?? {
          id: a.rider_id,
          name: "(no longer a rider)",
          regions: [],
          phone: null,
          mobile: null,
          whatsapp: null,
          sentAt: sentBy.get(a.rider_id) ?? null,
          acknowledgedAt: a.acknowledged_at,
          inAudience: false,
        },
    )
    .sort((a, b) => (a.acknowledgedAt ?? "").localeCompare(b.acknowledgedAt ?? ""));
  const pending = audience.filter((r) => !r.acknowledgedAt);

  return {
    sendable: sendable.sort(byName),
    noMobile: noMobile.sort(byName),
    acknowledged,
    pending,
    blocked: blocked.sort(),
    noRegions: noRegions.sort(),
    otherRegions,
    counts: {
      audience: audience.length,
      acknowledged: audience.length - pending.length,
      pending: pending.length,
      sent: audience.filter((r) => r.sentAt).length,
      noMobile: noMobile.length,
    },
  };
}

export function regionNames(regions: readonly RegionCode[]): string {
  return regions.length ? regions.map((r) => REGION_LABEL[r]).join(", ") : "Not set";
}

export function formatWhen(iso: string | null): string {
  return iso ? formatSgt(iso) : "—";
}

/** "5 Dec 2026" for a YYYY-MM-DD date (no time zone shift). */
export function formatDay(day: string | null): string {
  if (!day || !DATE.test(day)) return "—";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// --- Preview of the Partner page (a small Markdown subset) --------------------

export type Span = { text: string; bold: boolean };
export type Block = { kind: "h1" | "h2" | "h3" | "p"; lines: Span[][] };

/** "**bold**" inside a line. Unmatched ** stay as typed. */
export function parseSpans(line: string): Span[] {
  const spans: Span[] = [];
  const re = /\*\*(.+?)\*\*/g;
  let last = 0;
  for (const m of line.matchAll(re)) {
    if (m.index! > last) spans.push({ text: line.slice(last, m.index), bold: false });
    spans.push({ text: m[1], bold: true });
    last = m.index! + m[0].length;
  }
  if (last < line.length) spans.push({ text: line.slice(last), bold: false });
  return spans;
}

/** Headings (#, ##, ###) and paragraphs split on blank lines. Text only: never HTML. */
export function parseAnnouncementBody(body: string): Block[] {
  const blocks: Block[] = [];
  let para: Span[][] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", lines: para });
    para = [];
  };
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: (["h1", "h2", "h3"] as const)[heading[1].length - 1], lines: [parseSpans(heading[2])] });
    } else if (line.trim() === "") {
      flush();
    } else {
      para.push(parseSpans(line));
    }
  }
  flush();
  return blocks;
}

// --- Database --------------------------------------------------------------

type ErrorLike = { code?: string; message?: string } | null | undefined;

export const NOT_INSTALLED_MESSAGE =
  "Rider announcements aren't installed in the database yet (docs/supabase-rider-announcements.sql).";

export function friendlyAnnouncementError(error: ErrorLike, prefix = "Not saved"): string {
  const message = error?.message ?? "";
  if (error?.code === "42P01" || error?.code === "PGRST205" || /rider_announcement\w* (does not exist|not find)/i.test(message)) {
    return NOT_INSTALLED_MESSAGE;
  }
  if (/Only a draft can be edited/.test(message)) return `${prefix}: only a draft can be edited. Reload the page.`;
  if (/can't go from/.test(message)) return `${prefix}: ${message} Reload the page.`;
  if (/whatsapp_check/.test(message)) return `${prefix}: the WhatsApp message must contain ${LINK_PLACEHOLDER} once and no other web address.`;
  if (/row-level security|permission denied/i.test(message)) return `${prefix}: only admins can do this.`;
  return message ? `${prefix}: ${message}` : `${prefix}. Please try again.`;
}

export type LoadResult<T> = { ok: true; data: T } | { ok: false; message: string };

export interface AnnouncementListRow extends RiderAnnouncement {
  ackCount: number;
}

export async function loadAnnouncementsWith(client: AnyClient): Promise<LoadResult<AnnouncementListRow[]>> {
  try {
    const [list, acks] = await Promise.all([
      client.from("rider_announcements").select(ANNOUNCEMENT_COLUMNS).order("created_at", { ascending: false }),
      client.from("rider_announcement_acks").select("announcement_id"),
    ]);
    if (list.error) return { ok: false, message: friendlyAnnouncementError(list.error, "Couldn't load") };
    const counts = new Map<string, number>();
    for (const a of (acks.data ?? []) as { announcement_id: string }[]) counts.set(a.announcement_id, (counts.get(a.announcement_id) ?? 0) + 1);
    return {
      ok: true,
      data: ((list.data ?? []) as RiderAnnouncement[]).map((a) => ({ ...a, ackCount: counts.get(a.id) ?? 0 })),
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "unknown error" };
  }
}

export async function loadAnnouncementWith(client: AnyClient, id: string): Promise<LoadResult<RiderAnnouncement | null>> {
  if (!UUID.test(id)) return { ok: true, data: null };
  try {
    const { data, error } = await client.from("rider_announcements").select(ANNOUNCEMENT_COLUMNS).eq("id", id).maybeSingle();
    if (error) return { ok: false, message: friendlyAnnouncementError(error, "Couldn't load") };
    return { ok: true, data: (data as RiderAnnouncement | null) ?? null };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "unknown error" };
  }
}

/** Every rider, their regions, and this announcement's acknowledgements and sent ticks. Read only. */
export async function loadAudienceWith(
  client: AnyClient,
  announcement: RiderAnnouncement,
): Promise<{ ok: true; view: AudienceView } | { ok: false; errors: string[] }> {
  const errors: string[] = [];
  const [riders, acks, sends] = await Promise.all([
    client.from("profiles").select("id, full_name, phone, is_active").eq("role", "rider"),
    client.from("rider_announcement_acks").select("rider_id, acknowledged_at").eq("announcement_id", announcement.id),
    client.from("rider_announcement_sends").select("rider_id, sent_at").eq("announcement_id", announcement.id),
  ]);
  if (riders.error) errors.push(`riders: ${riders.error.message}`);
  if (acks.error) errors.push(`acknowledgements: ${acks.error.message}`);
  if (sends.error) errors.push(`sent ticks: ${sends.error.message}`);
  const riderRows = (riders.data ?? []) as RiderRow[];
  const regions = await loadRiderRegions(
    client,
    riderRows.map((r) => r.id),
  );
  if (!regions.ok) errors.push(`rider regions: ${regions.error}`);
  // A failed read is an error on the page, never "nobody": no list is shown from partial data.
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    view: buildAudience(
      announcement,
      riderRows,
      regions.ok ? regions.byRider : new Map(),
      (acks.data ?? []) as AckRow[],
      (sends.data ?? []) as SendRow[],
    ),
  };
}

export type SaveResult = { ok: true; id: string } | { ok: false; message: string };
export type SimpleResult = { ok: true } | { ok: false; message: string };

const ROW = (v: AnnouncementInput) => ({
  title: v.title,
  body: v.body,
  whatsapp_message: v.whatsapp_message,
  audience: v.audience,
  regions: v.regions,
  test_area: v.test_area,
  test_start: v.test_start,
  test_end: v.test_end,
  send_on: v.send_on,
});

/** New draft (id null) or changes to a draft. The caller must already have passed assertAdmin(). */
export async function saveDraftWith(client: AnyClient, id: unknown, input: unknown): Promise<SaveResult> {
  const checked = validateAnnouncementInput(input);
  if (!checked.ok) return checked;
  try {
    if (id === null || id === undefined || id === "") {
      const { data, error } = await client
        .from("rider_announcements")
        .insert({ ...ROW(checked.value), status: "draft" })
        .select("id")
        .single();
      if (error || !data) return { ok: false, message: friendlyAnnouncementError(error) };
      return { ok: true, id: (data as { id: string }).id };
    }
    if (typeof id !== "string" || !UUID.test(id)) return { ok: false, message: "No announcement was chosen." };
    const { data, error } = await client
      .from("rider_announcements")
      .update(ROW(checked.value))
      .eq("id", id)
      .eq("status", "draft")
      .select("id");
    if (error) return { ok: false, message: friendlyAnnouncementError(error) };
    if (!data || (data as unknown[]).length === 0) return { ok: false, message: "Not saved: only a draft can be edited. Reload the page." };
    return { ok: true, id };
  } catch {
    return { ok: false, message: "Couldn't reach the database. Please check your connection and try again." };
  }
}

async function moveStatus(
  client: AnyClient,
  id: unknown,
  to: "published" | "archived",
  from: AnnouncementStatus[],
): Promise<SimpleResult> {
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, message: "No announcement was chosen." };
  const prefix = to === "published" ? "Not published" : "Not archived";
  try {
    const { data, error } = await client.from("rider_announcements").update({ status: to }).eq("id", id).in("status", from).select("id");
    if (error) return { ok: false, message: friendlyAnnouncementError(error, prefix) };
    if (!data || (data as unknown[]).length === 0) {
      return { ok: false, message: `${prefix}: the announcement has changed since you opened it. Reload the page.` };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: "Couldn't reach the database. Please check your connection and try again." };
  }
}

/** Draft -> published. The database stamps published_at. */
export function publishWith(client: AnyClient, id: unknown): Promise<SimpleResult> {
  return moveStatus(client, id, "published", ["draft"]);
}

/** Draft or published -> archived. Riders no longer see it. */
export function archiveWith(client: AnyClient, id: unknown): Promise<SimpleResult> {
  return moveStatus(client, id, "archived", ["draft", "published"]);
}

/** HQ's own "Sent on WhatsApp" tick. Ticking twice is fine. */
export async function setSentWith(client: AnyClient, announcementId: unknown, riderId: unknown, sent: unknown): Promise<SimpleResult> {
  if (typeof announcementId !== "string" || !UUID.test(announcementId) || typeof riderId !== "string" || !UUID.test(riderId)) {
    return { ok: false, message: "No rider was chosen." };
  }
  try {
    if (sent === true) {
      const { error } = await client.from("rider_announcement_sends").insert({ announcement_id: announcementId, rider_id: riderId });
      if (error && error.code !== "23505") return { ok: false, message: friendlyAnnouncementError(error, "Not ticked") };
      return { ok: true };
    }
    const { error } = await client.from("rider_announcement_sends").delete().eq("announcement_id", announcementId).eq("rider_id", riderId);
    if (error) return { ok: false, message: friendlyAnnouncementError(error, "Not unticked") };
    return { ok: true };
  } catch {
    return { ok: false, message: "Couldn't reach the database. Please check your connection and try again." };
  }
}
