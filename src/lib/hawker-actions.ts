"use server";

/*
 * Hawker data (Boss pages under /hawker; docs/supabase-hawker-admin.sql).
 * Same safe path as every other Boss write: assertAdmin() first, then the
 * admin's own session, checked again by the database's admin-only policies.
 * Centres, stalls and foods are switched off, never deleted; only stall
 * items can be deleted. Nothing here touches orders, shops, riders or
 * payments.
 */
import { revalidatePath } from "next/cache";
import { assertAdmin } from "@/lib/require-admin";
import {
  addItemsWith,
  deleteItemWith,
  importCentresWith,
  saveCentreWith,
  saveFoodWith,
  saveStallWith,
  setHawkerFlagWith,
  updateItemWith,
  type AddItemsResult,
  type ImportCentresResult,
  type SaveResult,
  type SimpleResult,
} from "@/lib/hawker-data";

function revalidateHawker(...paths: string[]) {
  revalidatePath("/hawker");
  for (const p of paths) revalidatePath(p);
}

export async function saveHawkerCentre(id: string | null, loadedUpdatedAt: string | null, input: unknown): Promise<SaveResult> {
  const { supabase } = await assertAdmin();
  const result = await saveCentreWith(supabase, id, loadedUpdatedAt, input);
  if (result.ok) revalidateHawker(`/hawker/centres/${result.id}`);
  return result;
}

export async function saveHawkerStall(centreId: string, id: string | null, loadedUpdatedAt: string | null, input: unknown): Promise<SaveResult> {
  const { supabase } = await assertAdmin();
  const result = await saveStallWith(supabase, centreId, id, loadedUpdatedAt, input);
  if (result.ok) revalidateHawker(`/hawker/centres/${centreId}`, `/hawker/stalls/${result.id}`);
  return result;
}

export async function updateHawkerItem(stallId: string, itemId: string, input: unknown): Promise<SimpleResult> {
  const { supabase } = await assertAdmin();
  const result = await updateItemWith(supabase, stallId, itemId, input);
  if (result.ok) revalidatePath(`/hawker/stalls/${stallId}`);
  return result;
}

export async function addHawkerItems(stallId: string, rows: unknown): Promise<AddItemsResult> {
  const { supabase } = await assertAdmin();
  const result = await addItemsWith(supabase, stallId, rows);
  if (result.ok) revalidatePath(`/hawker/stalls/${stallId}`);
  return result;
}

export async function deleteHawkerItem(stallId: string, itemId: string): Promise<SimpleResult> {
  const { supabase } = await assertAdmin();
  const result = await deleteItemWith(supabase, stallId, itemId);
  if (result.ok) revalidatePath(`/hawker/stalls/${stallId}`);
  return result;
}

export async function saveHawkerFood(id: string | null, input: unknown): Promise<SaveResult> {
  const { supabase } = await assertAdmin();
  const result = await saveFoodWith(supabase, id, input);
  if (result.ok) revalidatePath("/hawker/foods");
  return result;
}

export async function importHawkerCentres(rows: unknown): Promise<ImportCentresResult> {
  const { supabase } = await assertAdmin();
  const result = await importCentresWith(supabase, rows);
  if (result.ok) revalidateHawker("/hawker/import");
  return result;
}

export async function setHawkerFeature(enabled: boolean): Promise<SimpleResult> {
  const { supabase } = await assertAdmin();
  const result = await setHawkerFlagWith(supabase, enabled);
  if (result.ok) revalidateHawker("/settings");
  return result;
}
