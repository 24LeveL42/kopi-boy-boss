/**
 * Hawker data: reads for the Boss pages and the writes behind the server
 * actions in hawker-actions.ts. Every write here runs AFTER assertAdmin(),
 * with the admin's own session; the database checks admin again through the
 * policies in docs/supabase-hawker-admin.sql.
 *
 * Pure module (type-only imports plus pure helpers) so `node --test` can
 * load it with a fake client.
 */
import type { AnyClient } from "./admin-guard.ts";
import {
  FEATURE_KEY,
  friendlyHawkerError,
  isBlankItemRow,
  isUuid,
  nameKey,
  QUICK_ADD_ROWS,
  validateCentreInput,
  validateFoodInput,
  validateImportCentre,
  validateItemInput,
  validateStallInput,
  CSV_MAX_ROWS,
  type HawkerCentre,
  type HawkerFood,
  type HawkerItem,
  type HawkerStall,
  type ItemInput,
  type WaitlistRow,
} from "./hawker.ts";

export type LoadResult<T> = { ok: true; data: T } | { ok: false; message: string };
export type SimpleResult = { ok: true } | { ok: false; message: string };
export type SaveResult = { ok: true; id: string; updatedAt?: string } | { ok: false; message: string };
export type AddItemsResult = { ok: true; added: number } | { ok: false; message: string };
export type ImportCentresResult = { ok: true; added: number; skipped: number } | { ok: false; message: string };

const OFFLINE = "Couldn't reach the database. Please check your connection and try again.";

export const CENTRE_COLUMNS =
  "id, name, address, postal_code, lat, lng, centre_type, opening_hours, delivery_limit_m, cooked_food_stalls, is_live, source, created_at, updated_at";
const STALL_COLUMNS = "id, centre_id, name, unit_no, opening_hours, is_active, updated_at";
const ITEM_COLUMNS = "id, stall_id, food_id, name, price_cents, price_type, price_checked_on, is_available";
const FOOD_COLUMNS = "id, name, image_url, sort_order, is_active";

function caught(e: unknown): string {
  return e instanceof Error && e.message ? `Couldn't load: ${e.message}` : OFFLINE;
}

// --- Reads -------------------------------------------------------------------

export interface CentreListRow extends HawkerCentre {
  stallCount: number;
  activeStallCount: number;
}

/** Every centre (hidden ones too, for admins), with how many stalls Boss has entered. */
export async function loadCentresWith(client: AnyClient): Promise<LoadResult<CentreListRow[]>> {
  try {
    const [centres, stalls] = await Promise.all([
      client.from("hawker_centres").select(CENTRE_COLUMNS).order("name"),
      client.from("hawker_stalls").select("centre_id, is_active"),
    ]);
    if (centres.error) return { ok: false, message: friendlyHawkerError(centres.error, "Couldn't load") };
    if (stalls.error) return { ok: false, message: friendlyHawkerError(stalls.error, "Couldn't load stalls") };
    const total = new Map<string, number>();
    const active = new Map<string, number>();
    for (const s of (stalls.data ?? []) as { centre_id: string; is_active: boolean }[]) {
      total.set(s.centre_id, (total.get(s.centre_id) ?? 0) + 1);
      if (s.is_active) active.set(s.centre_id, (active.get(s.centre_id) ?? 0) + 1);
    }
    return {
      ok: true,
      data: ((centres.data ?? []) as HawkerCentre[]).map((c) => ({
        ...c,
        stallCount: total.get(c.id) ?? 0,
        activeStallCount: active.get(c.id) ?? 0,
      })),
    };
  } catch (e) {
    return { ok: false, message: caught(e) };
  }
}

export interface StallListRow extends HawkerStall {
  itemCount: number;
}

export async function loadCentreWith(
  client: AnyClient,
  id: string,
): Promise<LoadResult<{ centre: HawkerCentre; stalls: StallListRow[] } | null>> {
  if (!isUuid(id)) return { ok: true, data: null };
  try {
    const [centre, stalls] = await Promise.all([
      client.from("hawker_centres").select(CENTRE_COLUMNS).eq("id", id).maybeSingle(),
      client.from("hawker_stalls").select(STALL_COLUMNS).eq("centre_id", id).order("name"),
    ]);
    if (centre.error) return { ok: false, message: friendlyHawkerError(centre.error, "Couldn't load") };
    if (!centre.data) return { ok: true, data: null };
    if (stalls.error) return { ok: false, message: friendlyHawkerError(stalls.error, "Couldn't load stalls") };
    const stallRows = (stalls.data ?? []) as HawkerStall[];
    const counts = new Map<string, number>();
    if (stallRows.length) {
      const items = await client.from("hawker_stall_items").select("stall_id").in("stall_id", stallRows.map((s) => s.id));
      if (items.error) return { ok: false, message: friendlyHawkerError(items.error, "Couldn't load items") };
      for (const i of (items.data ?? []) as { stall_id: string }[]) counts.set(i.stall_id, (counts.get(i.stall_id) ?? 0) + 1);
    }
    return {
      ok: true,
      data: { centre: centre.data as HawkerCentre, stalls: stallRows.map((s) => ({ ...s, itemCount: counts.get(s.id) ?? 0 })) },
    };
  } catch (e) {
    return { ok: false, message: caught(e) };
  }
}

export async function loadStallWith(
  client: AnyClient,
  id: string,
): Promise<LoadResult<{ stall: HawkerStall; centre: HawkerCentre; items: HawkerItem[]; foods: HawkerFood[] } | null>> {
  if (!isUuid(id)) return { ok: true, data: null };
  try {
    const [stall, items, foods] = await Promise.all([
      client.from("hawker_stalls").select(STALL_COLUMNS).eq("id", id).maybeSingle(),
      client.from("hawker_stall_items").select(ITEM_COLUMNS).eq("stall_id", id).order("created_at"),
      client.from("hawker_foods").select(FOOD_COLUMNS).order("sort_order").order("name"),
    ]);
    if (stall.error) return { ok: false, message: friendlyHawkerError(stall.error, "Couldn't load") };
    if (!stall.data) return { ok: true, data: null };
    if (items.error) return { ok: false, message: friendlyHawkerError(items.error, "Couldn't load items") };
    if (foods.error) return { ok: false, message: friendlyHawkerError(foods.error, "Couldn't load foods") };
    const s = stall.data as HawkerStall;
    const centre = await client.from("hawker_centres").select(CENTRE_COLUMNS).eq("id", s.centre_id).maybeSingle();
    if (centre.error || !centre.data) return { ok: false, message: friendlyHawkerError(centre.error, "Couldn't load the centre") };
    return {
      ok: true,
      data: { stall: s, centre: centre.data as HawkerCentre, items: (items.data ?? []) as HawkerItem[], foods: (foods.data ?? []) as HawkerFood[] },
    };
  } catch (e) {
    return { ok: false, message: caught(e) };
  }
}

export interface FoodListRow extends HawkerFood {
  itemCount: number;
}

export async function loadFoodsWith(client: AnyClient): Promise<LoadResult<FoodListRow[]>> {
  try {
    const [foods, items] = await Promise.all([
      client.from("hawker_foods").select(FOOD_COLUMNS).order("sort_order").order("name"),
      client.from("hawker_stall_items").select("food_id"),
    ]);
    if (foods.error) return { ok: false, message: friendlyHawkerError(foods.error, "Couldn't load") };
    const counts = new Map<string, number>();
    for (const i of (items.data ?? []) as { food_id: string | null }[]) {
      if (i.food_id) counts.set(i.food_id, (counts.get(i.food_id) ?? 0) + 1);
    }
    return { ok: true, data: ((foods.data ?? []) as HawkerFood[]).map((f) => ({ ...f, itemCount: counts.get(f.id) ?? 0 })) };
  } catch (e) {
    return { ok: false, message: caught(e) };
  }
}

export async function loadWaitlistWith(client: AnyClient): Promise<LoadResult<WaitlistRow[]>> {
  try {
    const { data, error } = await client
      .from("hawker_waitlist")
      .select("id, postal_code, note, created_at")
      .order("created_at", { ascending: false })
      .limit(2000);
    if (error) return { ok: false, message: friendlyHawkerError(error, "Couldn't load") };
    return { ok: true, data: (data ?? []) as WaitlistRow[] };
  } catch (e) {
    return { ok: false, message: caught(e) };
  }
}

/** The "hawker" feature switch. null = the row is missing (the schema file inserts it). */
export async function loadHawkerFlagWith(client: AnyClient): Promise<LoadResult<{ enabled: boolean; updated_at: string | null } | null>> {
  try {
    const { data, error } = await client.from("app_feature_flags").select("enabled, updated_at").eq("key", FEATURE_KEY).maybeSingle();
    if (error) return { ok: false, message: friendlyHawkerError(error, "Couldn't load") };
    return { ok: true, data: (data as { enabled: boolean; updated_at: string | null } | null) ?? null };
  } catch (e) {
    return { ok: false, message: caught(e) };
  }
}

/** Names of every centre, for the import preview's "already exists" check. */
export async function loadCentreNamesWith(client: AnyClient): Promise<LoadResult<string[]>> {
  try {
    const { data, error } = await client.from("hawker_centres").select("name");
    if (error) return { ok: false, message: friendlyHawkerError(error, "Couldn't load") };
    return { ok: true, data: ((data ?? []) as { name: string }[]).map((r) => r.name) };
  } catch (e) {
    return { ok: false, message: caught(e) };
  }
}

// --- Writes (caller has passed assertAdmin()) ----------------------------------

const STALE = "Not saved: someone changed this since you opened it. Reload the page and try again.";

function stamp(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length < 64 ? value : null;
}

/**
 * New centre (id null) or changes to one. An edit carries the updated_at the
 * admin loaded and only lands if nobody saved in between.
 */
export async function saveCentreWith(client: AnyClient, id: unknown, loadedUpdatedAt: unknown, input: unknown): Promise<SaveResult> {
  const checked = validateCentreInput(input);
  if (!checked.ok) return checked;
  const now = new Date().toISOString();
  try {
    if (id === null || id === undefined || id === "") {
      const { data, error } = await client
        .from("hawker_centres")
        .insert({ ...checked.value, source: "manual" })
        .select("id, updated_at")
        .single();
      if (error || !data) return { ok: false, message: friendlyHawkerError(error) };
      const row = data as { id: string; updated_at: string };
      return { ok: true, id: row.id, updatedAt: row.updated_at };
    }
    const loaded = stamp(loadedUpdatedAt);
    if (!isUuid(id) || !loaded) return { ok: false, message: "No centre was chosen. Reload the page." };
    const { data, error } = await client
      .from("hawker_centres")
      .update({ ...checked.value, updated_at: now })
      .eq("id", id)
      .eq("updated_at", loaded)
      .select("id, updated_at");
    if (error) return { ok: false, message: friendlyHawkerError(error) };
    const rows = (data ?? []) as { id: string; updated_at: string }[];
    if (rows.length === 0) return { ok: false, message: STALE };
    return { ok: true, id, updatedAt: rows[0].updated_at };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/** New stall in a centre (id null), or changes to one (with the stale-edit check). */
export async function saveStallWith(
  client: AnyClient,
  centreId: unknown,
  id: unknown,
  loadedUpdatedAt: unknown,
  input: unknown,
): Promise<SaveResult> {
  const checked = validateStallInput(input);
  if (!checked.ok) return checked;
  try {
    if (id === null || id === undefined || id === "") {
      if (!isUuid(centreId)) return { ok: false, message: "No centre was chosen. Reload the page." };
      const { data, error } = await client
        .from("hawker_stalls")
        .insert({ ...checked.value, centre_id: centreId })
        .select("id, updated_at")
        .single();
      if (error || !data) return { ok: false, message: friendlyHawkerError(error) };
      const row = data as { id: string; updated_at: string };
      return { ok: true, id: row.id, updatedAt: row.updated_at };
    }
    const loaded = stamp(loadedUpdatedAt);
    if (!isUuid(id) || !loaded) return { ok: false, message: "No stall was chosen. Reload the page." };
    const { data, error } = await client
      .from("hawker_stalls")
      .update({ ...checked.value, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("updated_at", loaded)
      .select("id, updated_at");
    if (error) return { ok: false, message: friendlyHawkerError(error) };
    const rows = (data ?? []) as { id: string; updated_at: string }[];
    if (rows.length === 0) return { ok: false, message: STALE };
    return { ok: true, id, updatedAt: rows[0].updated_at };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

function itemRow(v: ItemInput) {
  return {
    name: v.name,
    food_id: v.food_id,
    price_cents: v.price_cents,
    price_type: v.price_type,
    price_checked_on: v.price_checked_on,
    is_available: v.is_available,
  };
}

/** Changes to one stall item. */
export async function updateItemWith(client: AnyClient, stallId: unknown, itemId: unknown, input: unknown): Promise<SimpleResult> {
  if (!isUuid(stallId) || !isUuid(itemId)) return { ok: false, message: "No item was chosen. Reload the page." };
  const checked = validateItemInput(input);
  if (!checked.ok) return checked;
  try {
    const { data, error } = await client
      .from("hawker_stall_items")
      .update({ ...itemRow(checked.value), updated_at: new Date().toISOString() })
      .eq("id", itemId)
      .eq("stall_id", stallId)
      .select("id");
    if (error) return { ok: false, message: friendlyHawkerError(error) };
    if (!data || (data as unknown[]).length === 0) return { ok: false, message: "Not saved: that item is gone. Reload the page." };
    return { ok: true };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/**
 * The quick-add grid: every filled row is checked first; one bad row stops
 * the whole batch (nothing half-saved), naming the row. Blank rows are skipped.
 */
export async function addItemsWith(client: AnyClient, stallId: unknown, rows: unknown): Promise<AddItemsResult> {
  if (!isUuid(stallId)) return { ok: false, message: "No stall was chosen. Reload the page." };
  if (!Array.isArray(rows) || rows.length > QUICK_ADD_ROWS * 10) return { ok: false, message: "Nothing to add." };
  const values: ItemInput[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (isBlankItemRow(rows[i])) continue;
    const checked = validateItemInput(rows[i]);
    if (!checked.ok) return { ok: false, message: `Row ${i + 1}: ${checked.message}` };
    values.push(checked.value);
  }
  if (values.length === 0) return { ok: false, message: "Type at least one item name and price." };
  try {
    const { error } = await client.from("hawker_stall_items").insert(values.map((v) => ({ ...itemRow(v), stall_id: stallId })));
    if (error) return { ok: false, message: friendlyHawkerError(error) };
    return { ok: true, added: values.length };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/** Stall items are the only hawker rows that can be deleted. */
export async function deleteItemWith(client: AnyClient, stallId: unknown, itemId: unknown): Promise<SimpleResult> {
  if (!isUuid(stallId) || !isUuid(itemId)) return { ok: false, message: "No item was chosen. Reload the page." };
  try {
    const { data, error } = await client.from("hawker_stall_items").delete().eq("id", itemId).eq("stall_id", stallId).select("id");
    if (error) return { ok: false, message: friendlyHawkerError(error, "Not deleted") };
    if (!data || (data as unknown[]).length === 0) return { ok: false, message: "Not deleted: that item is already gone. Reload the page." };
    return { ok: true };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/** New food (id null) or changes to one. Foods are switched off, never deleted. */
export async function saveFoodWith(client: AnyClient, id: unknown, input: unknown): Promise<SaveResult> {
  const checked = validateFoodInput(input);
  if (!checked.ok) return checked;
  try {
    if (id === null || id === undefined || id === "") {
      const { data, error } = await client.from("hawker_foods").insert(checked.value).select("id").single();
      if (error || !data) return { ok: false, message: friendlyHawkerError(error) };
      return { ok: true, id: (data as { id: string }).id };
    }
    if (!isUuid(id)) return { ok: false, message: "No food was chosen. Reload the page." };
    const { data, error } = await client.from("hawker_foods").update(checked.value).eq("id", id).select("id");
    if (error) return { ok: false, message: friendlyHawkerError(error) };
    if (!data || (data as unknown[]).length === 0) return { ok: false, message: "Not saved: that food is gone. Reload the page." };
    return { ok: true, id };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/**
 * Bulk import: re-checks every row, re-reads the names already in the
 * database and skips those (case-insensitive) and repeats within the batch,
 * then adds the rest in one insert, all hidden (is_live false).
 */
export async function importCentresWith(
  client: AnyClient,
  rows: unknown,
): Promise<ImportCentresResult> {
  if (!Array.isArray(rows) || rows.length === 0) return { ok: false, message: "Nothing to import." };
  if (rows.length > CSV_MAX_ROWS) return { ok: false, message: `Import at most ${CSV_MAX_ROWS} centres at a time.` };
  const values = [];
  for (const r of rows) {
    const checked = validateImportCentre(r);
    if (!checked.ok) return { ok: false, message: `Nothing imported. ${checked.message}` };
    values.push(checked.value);
  }
  try {
    const names = await loadCentreNamesWith(client);
    if (!names.ok) return names;
    const taken = new Set(names.data.map(nameKey));
    const fresh = values.filter((v) => {
      const key = nameKey(v.name);
      if (taken.has(key)) return false;
      taken.add(key);
      return true;
    });
    const skipped = values.length - fresh.length;
    if (fresh.length === 0) return { ok: true, added: 0, skipped };
    const { error } = await client
      .from("hawker_centres")
      .insert(fresh.map((v) => ({ ...v, is_live: false, source: "Boss import" })));
    if (error) {
      return {
        ok: false,
        message:
          error.code === "23505"
            ? "Nothing imported: a centre with one of these names was added meanwhile. Preview again."
            : friendlyHawkerError(error, "Nothing imported"),
      };
    }
    return { ok: true, added: fresh.length, skipped };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}

/** Switches the "hawker" feature flag. The row must exist (the schema file inserts it). */
export async function setHawkerFlagWith(client: AnyClient, enabled: unknown): Promise<SimpleResult> {
  if (typeof enabled !== "boolean") return { ok: false, message: "Choose on or off." };
  try {
    const { data, error } = await client
      .from("app_feature_flags")
      .update({ enabled, updated_at: new Date().toISOString() })
      .eq("key", FEATURE_KEY)
      .select("key");
    if (error) return { ok: false, message: friendlyHawkerError(error, "Not switched") };
    if (!data || (data as unknown[]).length === 0) {
      return { ok: false, message: "Not switched: the hawker switch row is missing (docs/supabase-hawker-schema.sql adds it)." };
    }
    return { ok: true };
  } catch {
    return { ok: false, message: OFFLINE };
  }
}
