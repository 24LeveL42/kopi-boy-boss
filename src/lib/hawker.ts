/**
 * Hawker data (Boss pages under /hawker): the rules shared by the forms (to
 * explain a problem before saving) and the server actions (which re-check,
 * because a direct POST can send anything).
 *
 * Database: docs/supabase-hawker-schema.sql (tables) and
 * docs/supabase-hawker-admin.sql (admin access). Customers read the same
 * rows in the customer app, so the formats here (opening_hours, price_cents)
 * are a contract with it.
 *
 * Pure module (only pure imports) so `node --test` can load it.
 */
import { parseCsv } from "./menu-csv.ts";

// --- Shared constants --------------------------------------------------------

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export const DAY_LABEL: Record<Day, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export const CENTRE_TYPES = ["nea", "town_council", "operator", "food_court"] as const;
export type CentreType = (typeof CENTRE_TYPES)[number];
export const CENTRE_TYPE_LABEL: Record<CentreType, string> = {
  nea: "NEA",
  town_council: "Town council",
  operator: "Operator",
  food_court: "Food court",
};

export const PRICE_TYPES = ["listed", "estimate"] as const;
export type PriceType = (typeof PRICE_TYPES)[number];
export const PRICE_TYPE_LABEL: Record<PriceType, string> = { listed: "Listed", estimate: "Estimate" };

export const LIMIT_MIN_M = 200;
export const LIMIT_MAX_M = 2000;
export const LIMIT_DEFAULT_M = 1000;

/** Singapore, with a little margin (Tuas to Changi, Woodlands to Sentosa). */
export const SG_BOUNDS = { latMin: 1.15, latMax: 1.48, lngMin: 103.6, lngMax: 104.1 } as const;

export const PRICE_MAX_CENTS = 100_000; // S$1,000: anything above is a typo
export const NAME_MAX = 120;
export const ADDRESS_MAX = 200;
export const UNIT_MAX = 20;
export const FOOD_NAME_MAX = 60;
export const QUICK_ADD_ROWS = 10;
export const CSV_MAX_ROWS = 500;

export const FEATURE_KEY = "hawker";

/** Suggested foods. Shown as a hint only; never inserted by the app. */
export const SUGGESTED_FOODS = ["Chicken rice", "Nasi lemak", "Mee goreng", "Laksa", "Char kway teow", "Wanton mee", "Prata", "Drinks"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

// --- Rows as stored ----------------------------------------------------------

/** {"mon": ["06:00","22:00"] | null, ...}. Null or {} = unknown (centre) / follow the centre (stall). */
export type OpeningHours = Partial<Record<Day, [string, string] | null>>;

export interface HawkerCentre {
  id: string;
  name: string;
  address: string | null;
  postal_code: string | null;
  lat: number;
  lng: number;
  centre_type: CentreType;
  opening_hours: OpeningHours | null;
  delivery_limit_m: number;
  cooked_food_stalls: number | null;
  is_live: boolean;
  source: string | null;
  created_at: string;
  updated_at: string;
}

export interface HawkerFood {
  id: string;
  name: string;
  image_url: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface HawkerStall {
  id: string;
  centre_id: string;
  name: string;
  unit_no: string | null;
  opening_hours: OpeningHours | null;
  is_active: boolean;
  updated_at: string;
}

export interface HawkerItem {
  id: string;
  stall_id: string;
  food_id: string | null;
  name: string;
  price_cents: number | null;
  price_type: PriceType;
  price_checked_on: string | null;
  is_available: boolean;
}

export interface WaitlistRow {
  id: string;
  postal_code: string;
  note: string | null;
  created_at: string;
}

// --- Small helpers -----------------------------------------------------------

function text(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

/** Trim and collapse inner spaces. */
export function clean(value: unknown): string {
  return text(value).trim().replace(/\s+/g, " ");
}

function cleanOrNull(value: unknown): string | null {
  const v = clean(value);
  return v === "" ? null : v;
}

/** "S$4.50". Null (no price) shows as a dash. */
export function formatPrice(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return "—";
  return `S$${(cents / 100).toFixed(2)}`;
}

/** "4.50" for an input box; "" for no price. */
export function centsToInput(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? "" : (cents / 100).toFixed(2);
}

/**
 * Dollars as typed ("4.5", "$4.50", "S$ 4", "4.") to whole cents. Null when
 * empty. Never through floats: "4.35" is 435, not 434.99999.
 */
export function parsePriceToCents(value: unknown): { ok: true; cents: number | null } | { ok: false; message: string } {
  const v = text(value).trim().replace(/^s?\$\s*/i, "");
  if (v === "") return { ok: true, cents: null };
  const m = v.match(/^(\d{1,4})(?:\.(\d{0,2}))?$/);
  if (!m) {
    return /^-/.test(v)
      ? { ok: false, message: "A price can't be negative." }
      : { ok: false, message: `"${text(value).trim()}" isn't a price. Type it like 4.50.` };
  }
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  if (cents > PRICE_MAX_CENTS) return { ok: false, message: "That price is over S$1,000. Check it." };
  return { ok: true, cents };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDate(v: string): boolean {
  if (!DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** Today in Singapore as YYYY-MM-DD (the server runs in UTC). */
export function sgToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 8 * 3600_000).toISOString().slice(0, 10);
}

/** "8 Dec 2026" for a YYYY-MM-DD date. */
export function formatDate(day: string | null | undefined): string {
  if (!day || !isRealDate(day.slice(0, 10))) return "—";
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** "8 Dec 2026, 3:05 pm" in Singapore time for a timestamp. */
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-SG", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Singapore",
  });
}

// --- Opening hours -----------------------------------------------------------

export interface DayForm {
  closed: boolean;
  open: string;
  close: string;
}

/** What the per-day form edits. unknown = store null (centre: hours unknown; stall: follow the centre). */
export interface HoursForm {
  unknown: boolean;
  days: Record<Day, DayForm>;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function blankDays(): Record<Day, DayForm> {
  return Object.fromEntries(DAYS.map((d) => [d, { closed: false, open: "", close: "" }])) as Record<Day, DayForm>;
}

/** True when nothing is set: null, {} or not an object. */
export function hoursAreEmpty(hours: unknown): boolean {
  return !hours || typeof hours !== "object" || Array.isArray(hours) || Object.keys(hours).length === 0;
}

/** Stored opening_hours to the form. Empty means "unknown" (all rows blank). */
export function hoursToForm(hours: unknown): HoursForm {
  if (hoursAreEmpty(hours)) return { unknown: true, days: blankDays() };
  const h = hours as Record<string, unknown>;
  const days = blankDays();
  for (const d of DAYS) {
    const v = h[d];
    if (v === null) days[d] = { closed: true, open: "", close: "" };
    else if (Array.isArray(v) && v.length === 2) days[d] = { closed: false, open: text(v[0]), close: text(v[1]) };
  }
  return { unknown: false, days };
}

/**
 * The form back to opening_hours. Each day is ["HH:MM","HH:MM"] (24h,
 * Singapore time) or null (closed). Close earlier than open means it closes
 * after midnight, so that is allowed; open == close is not.
 */
export function formToHours(form: unknown): { ok: true; value: OpeningHours | null } | { ok: false; message: string } {
  const f = (form && typeof form === "object" ? form : {}) as Partial<HoursForm>;
  if (f.unknown === true) return { ok: true, value: null };
  const days = (f.days && typeof f.days === "object" ? f.days : {}) as Partial<Record<Day, Partial<DayForm>>>;
  const out: OpeningHours = {};
  for (const d of DAYS) {
    const day = days[d] ?? {};
    if (day.closed === true) {
      out[d] = null;
      continue;
    }
    const open = text(day.open).trim();
    const close = text(day.close).trim();
    if (!open || !close) return { ok: false, message: `${DAY_LABEL[d]}: set the open and close times, or tick Closed.` };
    if (!TIME.test(open) || !TIME.test(close)) return { ok: false, message: `${DAY_LABEL[d]}: times must be 24-hour, like 06:00 or 22:30.` };
    if (open === close) return { ok: false, message: `${DAY_LABEL[d]}: open and close can't be the same time.` };
    out[d] = [open, close];
  }
  return { ok: true, value: out };
}

/** "Mon–Fri 06:00–22:00 · Sat closed …" style one-liner for lists. */
export function hoursSummary(hours: unknown, emptyLabel = "Hours unknown"): string {
  if (hoursAreEmpty(hours)) return emptyLabel;
  const form = hoursToForm(hours);
  const label = (d: Day) => {
    const v = form.days[d];
    if (v.closed) return "closed";
    if (!v.open || !v.close) return "?";
    return `${v.open}–${v.close}${v.close < v.open ? " (next day)" : ""}`;
  };
  const parts: string[] = [];
  let start = 0;
  for (let i = 1; i <= DAYS.length; i++) {
    if (i === DAYS.length || label(DAYS[i]) !== label(DAYS[start])) {
      const name = (d: Day) => d.charAt(0).toUpperCase() + d.slice(1);
      const range = i - 1 === start ? name(DAYS[start]) : `${name(DAYS[start])}–${name(DAYS[i - 1])}`;
      parts.push(`${range} ${label(DAYS[start])}`);
      start = i;
    }
  }
  return parts.join(" · ");
}

// --- Validation --------------------------------------------------------------

type Checked<T> = { ok: true; value: T } | { ok: false; message: string };

function record(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

function number(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const v = text(value).trim();
  if (v === "" || !/^-?\d+(\.\d+)?$/.test(v)) return null;
  return Number(v);
}

export function checkLatLng(latIn: unknown, lngIn: unknown): Checked<{ lat: number; lng: number }> {
  const lat = number(latIn);
  const lng = number(lngIn);
  if (lat === null || lng === null) return { ok: false, message: "Latitude and longitude must be numbers, like 1.3069 and 103.8004." };
  if (lat < SG_BOUNDS.latMin || lat > SG_BOUNDS.latMax || lng < SG_BOUNDS.lngMin || lng > SG_BOUNDS.lngMax) {
    return {
      ok: false,
      message: `That point isn't in Singapore. Latitude must be ${SG_BOUNDS.latMin} to ${SG_BOUNDS.latMax}, longitude ${SG_BOUNDS.lngMin} to ${SG_BOUNDS.lngMax} (did you swap them?).`,
    };
  }
  return { ok: true, value: { lat, lng } };
}

export function checkPostalCode(value: unknown): Checked<string | null> {
  const v = clean(value);
  if (v === "") return { ok: true, value: null };
  if (!/^\d{6}$/.test(v)) return { ok: false, message: "A postal code is 6 digits." };
  return { ok: true, value: v };
}

/** Centre type from a form value or a CSV cell ("NEA", "Town council", "food_court"). Empty = nea. */
export function parseCentreType(value: unknown): CentreType | null {
  const v = clean(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (v === "") return "nea";
  return (CENTRE_TYPES as readonly string[]).includes(v) ? (v as CentreType) : null;
}

export interface CentreInput {
  name: string;
  address: string | null;
  postal_code: string | null;
  lat: number;
  lng: number;
  centre_type: CentreType;
  opening_hours: OpeningHours | null;
  delivery_limit_m: number;
  is_live: boolean;
}

export function validateCentreInput(input: unknown): Checked<CentreInput> {
  const p = record(input);
  const name = clean(p.name);
  if (!name) return { ok: false, message: "Give the centre a name." };
  if (name.length > NAME_MAX) return { ok: false, message: `Keep the name to ${NAME_MAX} characters.` };
  const address = cleanOrNull(p.address);
  if (address && address.length > ADDRESS_MAX) return { ok: false, message: `Keep the address to ${ADDRESS_MAX} characters.` };
  const postal = checkPostalCode(p.postal_code);
  if (!postal.ok) return postal;
  const point = checkLatLng(p.lat, p.lng);
  if (!point.ok) return point;
  const centre_type = typeof p.centre_type === "string" && (CENTRE_TYPES as readonly string[]).includes(p.centre_type) ? (p.centre_type as CentreType) : null;
  if (!centre_type) return { ok: false, message: "Choose a centre type." };
  const limit = number(p.delivery_limit_m);
  if (limit === null || !Number.isInteger(limit) || limit < LIMIT_MIN_M || limit > LIMIT_MAX_M) {
    return { ok: false, message: `The delivery limit must be a whole number of metres from ${LIMIT_MIN_M} to ${LIMIT_MAX_M}.` };
  }
  const hours = formToHours(p.opening_hours);
  if (!hours.ok) return hours;
  return {
    ok: true,
    value: {
      name,
      address,
      postal_code: postal.value,
      lat: point.value.lat,
      lng: point.value.lng,
      centre_type,
      opening_hours: hours.value,
      delivery_limit_m: limit,
      is_live: p.is_live === true,
    },
  };
}

export interface StallInput {
  name: string;
  unit_no: string | null;
  opening_hours: OpeningHours | null;
  is_active: boolean;
}

export function validateStallInput(input: unknown): Checked<StallInput> {
  const p = record(input);
  const name = clean(p.name);
  if (!name) return { ok: false, message: "Give the stall a name." };
  if (name.length > NAME_MAX) return { ok: false, message: `Keep the stall name to ${NAME_MAX} characters.` };
  const unit_no = cleanOrNull(p.unit_no);
  if (unit_no && unit_no.length > UNIT_MAX) return { ok: false, message: `Keep the unit number to ${UNIT_MAX} characters, like #01-23.` };
  const hours = formToHours(p.opening_hours);
  if (!hours.ok) return hours;
  return { ok: true, value: { name, unit_no, opening_hours: hours.value, is_active: p.is_active !== false } };
}

export interface ItemInput {
  name: string;
  food_id: string | null;
  price_cents: number;
  price_type: PriceType;
  price_checked_on: string | null;
  is_available: boolean;
}

/** price is the dollars text as typed ("4.50"). A price is required. */
export function validateItemInput(input: unknown): Checked<ItemInput> {
  const p = record(input);
  const name = clean(p.name);
  if (!name) return { ok: false, message: "Give the item a name." };
  if (name.length > NAME_MAX) return { ok: false, message: `Keep the item name to ${NAME_MAX} characters.` };
  const foodRaw = text(p.food_id).trim();
  if (foodRaw !== "" && !isUuid(foodRaw)) return { ok: false, message: "Pick the food from the list." };
  const price = parsePriceToCents(p.price);
  if (!price.ok) return { ok: false, message: `${name}: ${price.message}` };
  if (price.cents === null) return { ok: false, message: `${name}: add a price.` };
  const price_type = typeof p.price_type === "string" && (PRICE_TYPES as readonly string[]).includes(p.price_type) ? (p.price_type as PriceType) : null;
  if (!price_type) return { ok: false, message: "Choose Listed or Estimate." };
  const checked = text(p.price_checked_on).trim();
  if (checked !== "" && !isRealDate(checked)) return { ok: false, message: "The price-checked date isn't a real date." };
  if (checked !== "" && checked > sgToday()) return { ok: false, message: "The price-checked date can't be in the future." };
  return {
    ok: true,
    value: {
      name,
      food_id: foodRaw === "" ? null : foodRaw,
      price_cents: price.cents,
      price_type,
      price_checked_on: checked === "" ? null : checked,
      is_available: p.is_available !== false,
    },
  };
}

/** True when a quick-add row has nothing typed in it (it is skipped, not an error). */
export function isBlankItemRow(input: unknown): boolean {
  const p = record(input);
  return clean(p.name) === "" && text(p.price).trim() === "";
}

export interface FoodInput {
  name: string;
  image_url: string | null;
  sort_order: number;
  is_active: boolean;
}

export function validateFoodInput(input: unknown): Checked<FoodInput> {
  const p = record(input);
  const name = clean(p.name);
  if (!name) return { ok: false, message: "Give the food a name." };
  if (name.length > FOOD_NAME_MAX) return { ok: false, message: `Keep the food name to ${FOOD_NAME_MAX} characters.` };
  const url = text(p.image_url).trim();
  if (url !== "") {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.protocol !== "https:") return { ok: false, message: "The picture link must start with https://." };
  }
  const sort = number(p.sort_order ?? 0);
  if (sort === null || !Number.isInteger(sort) || sort < -9999 || sort > 9999) return { ok: false, message: "Sort order must be a whole number." };
  return { ok: true, value: { name, image_url: url === "" ? null : url, sort_order: sort, is_active: p.is_active !== false } };
}

/** kitchen-photos/hawker-foods/<uuid>.<ext>: the only path the admin storage policy allows. */
export function hawkerFoodPhotoPath(file: { type: string; size: number }, uuid: string): { ok: true; path: string } | { ok: false; message: string } {
  const ext = ({ "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as Record<string, string>)[file.type];
  if (!ext) return { ok: false, message: "Use a JPG, PNG or WebP picture." };
  if (file.size > 5 * 1024 * 1024) return { ok: false, message: "That picture is over 5 MB. Pick a smaller one." };
  if (!isUuid(uuid)) return { ok: false, message: "Couldn't name the file. Try again." };
  return { ok: true, path: `hawker-foods/${uuid}.${ext}` };
}

// --- Bulk import of centres (CSV read in the browser only) ---------------------

export type ImportRowStatus = "ok" | "exists" | "duplicate" | "error";

export interface ImportCentre {
  name: string;
  address: string | null;
  postal_code: string | null;
  lat: number;
  lng: number;
  centre_type: CentreType;
}

export interface ImportRow {
  line: number;
  status: ImportRowStatus;
  name: string;
  message: string | null;
  value: ImportCentre | null;
}

export interface ImportPreview {
  ok: boolean;
  /** A problem with the whole file (no header, too many rows). */
  message: string | null;
  rows: ImportRow[];
  counts: Record<ImportRowStatus, number>;
}

const HEADER_ALIASES: Record<string, keyof ImportCentre> = {
  name: "name",
  address: "address",
  postal: "postal_code",
  postal_code: "postal_code",
  postcode: "postal_code",
  lat: "lat",
  latitude: "lat",
  lng: "lng",
  lon: "lng",
  long: "lng",
  longitude: "lng",
  type: "centre_type",
  centre_type: "centre_type",
  center_type: "centre_type",
};

export const IMPORT_TEMPLATE = "name,address,postal,lat,lng,type\nTiong Bahru Market,30 Seng Poh Road,168898,1.284786,103.832182,nea\n";

/** Lower-case, trimmed, single-spaced: how "already exists" is decided (same as the lower(name) index). */
export function nameKey(name: string): string {
  return clean(name).toLowerCase();
}

/**
 * Reads the CSV and marks each row: ok (will be added), exists (a centre with
 * that name is already in Boss, case-insensitive), duplicate (an earlier row
 * in this file has the same name) or error (with the reason).
 */
export function previewCentresCsv(csvText: string, existingNames: readonly string[]): ImportPreview {
  const counts: Record<ImportRowStatus, number> = { ok: 0, exists: 0, duplicate: 0, error: 0 };
  const fail = (message: string): ImportPreview => ({ ok: false, message, rows: [], counts });
  let table: string[][];
  try {
    table = parseCsv(csvText);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "The file couldn't be read as CSV.");
  }
  table = table.filter((r) => r.some((c) => c.trim() !== ""));
  if (table.length === 0) return fail("The file is empty.");

  const header = table[0].map((h) => HEADER_ALIASES[h.trim().toLowerCase().replace(/\s+/g, "_")]);
  const col = (key: keyof ImportCentre) => header.indexOf(key);
  const missing = (["name", "lat", "lng"] as const).filter((k) => col(k) < 0);
  if (missing.length) {
    return fail(`The first row must be the column names: name, address, postal, lat, lng, type. Missing: ${missing.join(", ")}.`);
  }
  const body = table.slice(1);
  if (body.length === 0) return fail("There are column names but no centres.");
  if (body.length > CSV_MAX_ROWS) return fail(`That's ${body.length} centres. Import at most ${CSV_MAX_ROWS} at a time.`);

  const existing = new Set(existingNames.map(nameKey));
  const seen = new Set<string>();
  const cell = (r: string[], key: keyof ImportCentre) => (col(key) >= 0 ? (r[col(key)] ?? "") : "");

  const rows = body.map((r, i): ImportRow => {
    const line = i + 2;
    const name = clean(cell(r, "name"));
    const error = (message: string): ImportRow => ({ line, status: "error", name, message, value: null });
    if (!name) return error("No name.");
    if (name.length > NAME_MAX) return error(`Name is over ${NAME_MAX} characters.`);
    const key = nameKey(name);
    if (existing.has(key)) return { line, status: "exists", name, message: "Already in Boss: skipped.", value: null };
    if (seen.has(key)) return { line, status: "duplicate", name, message: "Same name as an earlier row: skipped.", value: null };
    seen.add(key);
    const address = cleanOrNull(cell(r, "address"));
    if (address && address.length > ADDRESS_MAX) return error(`Address is over ${ADDRESS_MAX} characters.`);
    const postal = checkPostalCode(cell(r, "postal_code"));
    if (!postal.ok) return error(postal.message);
    const point = checkLatLng(cell(r, "lat"), cell(r, "lng"));
    if (!point.ok) return error(point.message);
    const centre_type = parseCentreType(cell(r, "centre_type"));
    if (!centre_type) return error(`Type must be one of: ${CENTRE_TYPES.join(", ")}.`);
    return {
      line,
      status: "ok",
      name,
      message: null,
      value: { name, address, postal_code: postal.value, lat: point.value.lat, lng: point.value.lng, centre_type },
    };
  });
  for (const r of rows) counts[r.status]++;
  return { ok: true, message: null, rows, counts };
}

/** Re-checks one row sent to the import action (a direct POST can send anything). */
export function validateImportCentre(input: unknown): Checked<ImportCentre> {
  const p = record(input);
  const name = clean(p.name);
  if (!name || name.length > NAME_MAX) return { ok: false, message: "A row has no name or a name that is too long." };
  const address = cleanOrNull(p.address);
  if (address && address.length > ADDRESS_MAX) return { ok: false, message: `${name}: address too long.` };
  const postal = checkPostalCode(p.postal_code);
  if (!postal.ok) return { ok: false, message: `${name}: ${postal.message}` };
  const point = checkLatLng(p.lat, p.lng);
  if (!point.ok) return { ok: false, message: `${name}: ${point.message}` };
  const centre_type = typeof p.centre_type === "string" ? parseCentreType(p.centre_type) : null;
  if (!centre_type) return { ok: false, message: `${name}: unknown centre type.` };
  return { ok: true, value: { name, address, postal_code: postal.value, lat: point.value.lat, lng: point.value.lng, centre_type } };
}

// --- Errors --------------------------------------------------------------------

export type ErrorLike = { code?: string; message?: string } | null | undefined;

export const NOT_INSTALLED_MESSAGE =
  "Boss can't use the hawker tables yet. Ask the owner to run docs/supabase-hawker-admin.sql (after docs/supabase-hawker-schema.sql).";

export function friendlyHawkerError(error: ErrorLike, prefix = "Not saved"): string {
  const message = error?.message ?? "";
  if (error?.code === "42P01" || error?.code === "PGRST205" || /(hawker_\w+|app_feature_flags).*(does not exist|not find)/i.test(message)) {
    return "The hawker tables aren't in the database yet (docs/supabase-hawker-schema.sql).";
  }
  if (error?.code === "23505" || /duplicate key/i.test(message)) return `${prefix}: that name is already used. Names must be unique (capitals ignored).`;
  if (/row-level security|permission denied/i.test(message)) return `${prefix}: ${NOT_INSTALLED_MESSAGE}`;
  if (/check constraint/i.test(message)) return `${prefix}: a value is outside what the database allows (${message}).`;
  return message ? `${prefix}: ${message}` : `${prefix}. Please try again.`;
}
