import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fakeSupabase, fail, ok } from "./testing/fake-supabase.ts";
import {
  daysLabel,
  daysSinceSg,
  isPlaceholderEmail,
  kitchenCategoryLabel,
  loadOnboardingPipeline,
  PIPELINE_KITCHEN_COLUMNS,
  whatsappChatUrl,
} from "./onboarding-pipeline.ts";

const src = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

// Ids
const APPROVED_ONLY = "11111111-1111-4111-8111-111111111111"; // approved, no kitchen
const NOT_LIVE = "22222222-2222-4222-8222-222222222222"; // kitchen, nothing set up
const READY = "33333333-3333-4333-8333-333333333333"; // kitchen with everything, not live
const ASSISTED = "44444444-4444-4444-8444-444444444444"; // claimed assisted shop
const LIVE = "55555555-5555-4555-8555-555555555555";

// Values that must never come out of the loader.
const PAYNOW_SECRET = "T99LL9999Z";
const LAT_SECRET = 1.398765;

const NOW = new Date("2026-11-29T04:00:00Z"); // 29 Nov, 12:00 SGT

function world(overrides: Record<string, ReturnType<typeof ok>> = {}) {
  return fakeSupabase({
    "cook_applications.select": ok([
      { id: "a1", user_id: APPROVED_ONLY, business_name: "Ah Seng Noodles", business_type: "Hawker", created_at: "2026-11-01T02:00:00Z", reviewed_at: "2026-11-26T03:00:00Z" },
      { id: "a2", user_id: NOT_LIVE, business_name: "Old name", business_type: "Home Cook", created_at: "2026-11-02T02:00:00Z", reviewed_at: "2026-11-20T03:00:00Z" },
      { id: "a2b", user_id: NOT_LIVE, business_name: "Older approval", business_type: "Home Cook", created_at: "2026-10-01T02:00:00Z", reviewed_at: "2026-10-02T03:00:00Z" },
      { id: "a3", user_id: READY, business_name: "Ready", business_type: "Bakery", created_at: "2026-11-03T02:00:00Z", reviewed_at: "2026-11-28T15:30:00Z" },
      { id: "a4", user_id: ASSISTED, business_name: "Rojak", business_type: "Hawker", created_at: "2026-11-10T02:00:00Z", reviewed_at: "2026-11-27T05:00:00Z" },
      { id: "a5", user_id: LIVE, business_name: "Live one", business_type: "Hawker", created_at: "2026-10-10T02:00:00Z", reviewed_at: "2026-10-11T05:00:00Z" },
    ]),
    "kitchens.select": ok([
      { id: NOT_LIVE, business_name: "Mutton Burger", category: "drinks-desserts", is_live: false, hero_image: null },
      { id: READY, business_name: "Ready Bakes", category: "bakery", is_live: false, hero_image: "https://x/p.jpg" },
      { id: ASSISTED, business_name: "One Punggol Rojak and Prata", category: "hawker", is_live: false, hero_image: "  " },
      { id: LIVE, business_name: "Live one", category: "hawker", is_live: true, hero_image: null },
    ]),
    "assisted_shops.select": ok([
      { status: "claimed", claimed_user_id: ASSISTED, owner_mobile: "87654321" },
      { status: "draft", claimed_user_id: null, owner_mobile: "81111111" },
      { status: "draft", claimed_user_id: null, owner_mobile: "82222222" },
    ]),
    "rpc.admin_get_kitchen_private": ok([
      { kitchen_id: NOT_LIVE, paynow_type: null, paynow_value: null, latitude: null, longitude: null, acknowledged_terms_at: null },
      { kitchen_id: READY, paynow_type: "uen", paynow_value: PAYNOW_SECRET, latitude: LAT_SECRET, longitude: 103.9, acknowledged_terms_at: "2026-11-28T00:00:00Z" },
      { kitchen_id: ASSISTED, paynow_type: "mobile", paynow_value: " ", latitude: null, longitude: null, acknowledged_terms_at: "2026-11-27T05:00:00Z" },
      { kitchen_id: LIVE, paynow_type: "mobile", paynow_value: "90000000", latitude: null, longitude: null, acknowledged_terms_at: "2026-10-11T00:00:00Z" },
    ]),
    "profiles.select": ok([
      { id: APPROVED_ONLY, full_name: "Tan Ah Seng", phone: "+65 9123 4567", is_active: true },
      { id: NOT_LIVE, full_name: "Siti", phone: "6123 4567", is_active: false },
      { id: READY, full_name: "Ready Owner", phone: "6598765432", is_active: true },
      { id: ASSISTED, full_name: "Mr Lim", phone: null, is_active: true },
    ]),
    "rpc.admin_user_emails": ok([
      { id: APPROVED_ONLY, email: "ahseng@example.com" },
      { id: NOT_LIVE, email: "siti@example.com" },
      { id: ASSISTED, email: `owner-${ASSISTED}@assisted.invalid` },
    ]),
    "kitchen_addresses.select": ok([
      { kitchen_id: READY, business_address: "1 Bake St", postal_code: "520001" },
      { kitchen_id: ASSISTED, business_address: "Blk 1 Punggol", postal_code: null },
    ]),
    "menu_items.select": ok([{ kitchen_id: READY }]),
    ...overrides,
  });
}

test("placeholder emails: anything at assisted.invalid, any case; real ones are not", () => {
  assert.equal(isPlaceholderEmail(`owner-${ASSISTED}@assisted.invalid`), true);
  assert.equal(isPlaceholderEmail("OWNER-X@ASSISTED.INVALID "), true);
  for (const e of ["owner@gmail.com", "x@assisted.invalid.example.com", "", null, undefined]) assert.equal(isPlaceholderEmail(e), false);
});

test("WhatsApp: +65 handled, 8-digit Singapore mobiles only", () => {
  assert.equal(whatsappChatUrl("+65 9123 4567"), "https://wa.me/6591234567");
  assert.equal(whatsappChatUrl("6591234567"), "https://wa.me/6591234567");
  assert.equal(whatsappChatUrl("9123-4567"), "https://wa.me/6591234567");
  assert.equal(whatsappChatUrl("81234567"), "https://wa.me/6581234567");
  for (const p of ["61234567", "+6561234567", "1234", "", null, undefined, "+44 7700 900123"]) assert.equal(whatsappChatUrl(p), null);
});

test("days since approval count Singapore calendar days", () => {
  // 28 Nov 23:59 SGT -> 29 Nov 00:01 SGT: a new day already.
  assert.equal(daysSinceSg("2026-11-28T15:59:00Z", new Date("2026-11-28T16:01:00Z")), 1);
  // 29 Nov 00:30 SGT -> 29 Nov 23:00 SGT: same day (in UTC these are different days).
  assert.equal(daysSinceSg("2026-11-28T16:30:00Z", new Date("2026-11-29T15:00:00Z")), 0);
  assert.equal(daysSinceSg("2026-11-01T00:00:00Z", NOW), 28);
  assert.equal(daysSinceSg("2026-12-05T00:00:00Z", NOW), 0, "never negative");
  assert.equal(daysSinceSg(null, NOW), null);
  assert.equal(daysSinceSg("not a date", NOW), null);
  assert.deepEqual([daysLabel(null), daysLabel(0), daysLabel(1), daysLabel(5)], ["—", "0 days", "1 day", "5 days"]);
});

test("category labels from the kitchen slug", () => {
  assert.equal(kitchenCategoryLabel("hawker"), "Hawker");
  assert.equal(kitchenCategoryLabel("drinks-desserts"), "Drinks & Desserts");
  assert.equal(kitchenCategoryLabel("restaurant"), "Restaurant");
  assert.equal(kitchenCategoryLabel("bakery"), "Bakery", "retired, still labelled");
  assert.equal(kitchenCategoryLabel("bulk-orders"), "bulk-orders");
  assert.equal(kitchenCategoryLabel(null), null);
});

test("the four stages: approved without a kitchen, not live with what's missing, live count, open drafts", async () => {
  const { client } = world();
  const p = await loadOnboardingPipeline(client, NOW);
  assert.deepEqual(p.errors, []);
  assert.equal(p.liveCount, 1);
  assert.equal(p.openDrafts, 2);

  assert.deepEqual(p.approvedNoKitchen.map((r) => r.userId), [APPROVED_ONLY]);
  const a = p.approvedNoKitchen[0];
  assert.equal(a.businessName, "Ah Seng Noodles");
  assert.equal(a.category, "Hawker");
  assert.equal(a.ownerName, "Tan Ah Seng");
  assert.equal(a.phone, "+65 9123 4567");
  assert.equal(a.whatsapp, "https://wa.me/6591234567");
  assert.equal(a.email, "ahseng@example.com");
  assert.equal(a.placeholderEmail, false);
  assert.equal(a.assisted, false);
  assert.equal(a.appliedAt, "2026-11-01T02:00:00Z");
  assert.equal(a.approvedAt, "2026-11-26T03:00:00Z");
  assert.equal(a.daysSinceApproval, 3);

  // Oldest approval first.
  assert.deepEqual(p.notLive.map((r) => r.userId), [NOT_LIVE, ASSISTED, READY]);
  const [bare, assisted, ready] = p.notLive;

  // Kitchen name and category, not the application's; the latest approval counts.
  assert.equal(bare.businessName, "Mutton Burger");
  assert.equal(bare.category, "Drinks & Desserts");
  assert.equal(bare.approvedAt, "2026-11-20T03:00:00Z");
  assert.equal(bare.daysSinceApproval, 9);
  assert.deepEqual(bare.missing, ["terms", "address", "paynow", "photo", "menu"]);
  assert.deepEqual(bare.unchecked, []);
  assert.equal(bare.active, false);
  assert.equal(bare.whatsapp, null, "a landline gets no WhatsApp button");

  // Assisted: placeholder email hidden, draft mobile used, blank PayNow and postal code count as missing.
  assert.equal(assisted.assisted, true);
  assert.equal(assisted.email, null);
  assert.equal(assisted.placeholderEmail, true);
  assert.equal(assisted.phone, "87654321");
  assert.equal(assisted.whatsapp, "https://wa.me/6587654321");
  assert.equal(assisted.appliedAt, "2026-11-10T02:00:00Z");
  assert.equal(assisted.approvedAt, "2026-11-27T05:00:00Z");
  assert.deepEqual(assisted.missing, ["address", "paynow", "photo", "menu"]);

  // Everything in place (approved 28 Nov 23:30 SGT -> 1 day on 29 Nov).
  assert.deepEqual(ready.missing, []);
  assert.equal(ready.daysSinceApproval, 1);
  assert.equal(ready.whatsapp, "https://wa.me/6598765432");
  assert.equal(ready.email, null, "no email on file");
  assert.equal(ready.placeholderEmail, false);
});

test("no private value leaves the loader: PayNow and coordinates become yes/no only", async () => {
  const p = await loadOnboardingPipeline(world().client, NOW);
  const out = JSON.stringify(p);
  assert.doesNotMatch(out, new RegExp(PAYNOW_SECRET));
  assert.doesNotMatch(out, new RegExp(String(LAT_SECRET)));
  assert.doesNotMatch(out, /90000000|103\.9|assisted\.invalid|paynow_|acknowledged_terms_at|latitude|hero_image/);
});

test("reads only: selects and the two admin read functions, nothing else", async () => {
  const { client, calls } = world();
  await loadOnboardingPipeline(client, NOW);
  for (const c of calls) {
    if (c.kind === "table") assert.equal(c.op, "select", `${c.name} must only be read`);
  }
  assert.deepEqual([...new Set(calls.filter((c) => c.kind === "rpc").map((c) => c.name))].sort(), ["admin_get_kitchen_private", "admin_user_emails"]);
  assert.deepEqual(calls.find((c) => c.name === "admin_get_kitchen_private")!.args, { p_kitchen_id: null });
  // Public kitchens columns only (a private one would fail with permission denied).
  assert.equal(calls.find((c) => c.name === "kitchens")!.columns, PIPELINE_KITCHEN_COLUMNS);
  for (const col of PIPELINE_KITCHEN_COLUMNS.split(", ")) {
    assert.ok(/^(id|business_name|category|is_live|hero_image)$/.test(col), col);
  }
  // Only approved applications; only visible menu items.
  assert.deepEqual(calls.find((c) => c.name === "cook_applications")!.filters, [["status", "approved"]]);
  assert.deepEqual(calls.find((c) => c.name === "menu_items")!.filters.at(-1), ["is_hidden", false]);
});

test("a failed private read marks PayNow and terms as unchecked, never as missing", async () => {
  const p = await loadOnboardingPipeline(world({ "rpc.admin_get_kitchen_private": fail("Only admins can read kitchen private details.") }).client, NOW);
  assert.deepEqual(p.errors.map((e) => e.what), ["PayNow and partner terms"]);
  for (const r of p.notLive) {
    assert.ok(!r.missing.includes("paynow") && !r.missing.includes("terms"));
    assert.deepEqual(r.unchecked, ["terms", "paynow"]);
  }
});

test("a failed kitchens read shows nobody in stages 2 and 3 rather than everybody in stage 2", async () => {
  const p = await loadOnboardingPipeline(world({ "kitchens.select": fail("boom") }).client, NOW);
  assert.deepEqual(p.approvedNoKitchen, []);
  assert.deepEqual(p.notLive, []);
  assert.equal(p.liveCount, null);
  assert.deepEqual(p.errors.map((e) => e.what), ["kitchens"]);
});

test("failed address / menu / assisted reads: unchecked tags, unknown draft count", async () => {
  const p = await loadOnboardingPipeline(
    world({ "kitchen_addresses.select": fail("x"), "menu_items.select": fail("y"), "assisted_shops.select": fail("z") }).client,
    NOW
  );
  assert.equal(p.openDrafts, null);
  const ready = p.notLive.find((r) => r.userId === READY)!;
  assert.deepEqual(ready.unchecked, ["address", "menu"]);
  assert.deepEqual(ready.missing, []);
  // Without the assisted list the shop can't be told apart: its placeholder email is still hidden.
  const assisted = p.notLive.find((r) => r.userId === ASSISTED)!;
  assert.equal(assisted.assisted, false);
  assert.equal(assisted.email, null);
  assert.equal(assisted.placeholderEmail, true);
});

test("the page: admin-only like every Boss page, server-rendered, no writes except stage 1's Approve / Reject", () => {
  const page = src("../app/merchants/pipeline/page.tsx");
  assert.doesNotMatch(page, /^\s*["']use client["']/m);
  assert.match(page, /const \{ supabase, user \} = await getViewer\(\);\s*if \(!user\) return <LoginForm \/>;\s*if \(!\(await hasAdminRole\(supabase\)\)\) return <NotAuthorized \/>;/);
  const gate = page.indexOf("hasAdminRole(supabase)");
  assert.ok(gate > 0 && gate < page.indexOf("loadOnboardingPipeline(supabase)") && gate < page.indexOf("loadPendingApplications<"));
  assert.match(page, /<PendingCookApplications loaded=\{pending\} \/>/);
  // No other writes and no server actions of its own.
  assert.doesNotMatch(page, /\.(insert|update|upsert|delete)\(|from "@\/lib\/actions"|["']use server["']|\.rpc\(/);
  assert.match(page, /No email \(assisted shop\)/);
  assert.match(page, /No mobile/);
  assert.match(page, /"Set up by HQ" : "Applied"/);
  assert.match(page, /"Claimed" : "Approved"/);
  assert.match(page, /href="\/merchants\/assisted"/);
  assert.match(page, /href="\/merchants"/);
});

test("the sidebar links to the pipeline, and Approve / Reject refresh it", () => {
  assert.match(src("../components/ops/OpsSidebar.tsx"), /\{ label: "Onboarding pipeline", href: "\/merchants\/pipeline" \}/);
  const actions = src("./actions.ts");
  for (const fn of ["approveCookApplication", "rejectCookApplication"]) {
    const start = actions.indexOf(`export async function ${fn}(`);
    const body = actions.slice(start, actions.indexOf("\n}\n", start));
    assert.match(body, /revalidatePath\("\/merchants\/pipeline"\);/, fn);
  }
});
