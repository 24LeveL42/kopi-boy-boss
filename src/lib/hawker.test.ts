import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  checkLatLng,
  formatPrice,
  formToHours,
  hawkerFoodPhotoPath,
  hoursSummary,
  hoursToForm,
  parsePriceToCents,
  previewCentresCsv,
  sgToday,
  validateCentreInput,
  validateFoodInput,
  validateItemInput,
  type HoursForm,
} from "./hawker.ts";
import { addItemsWith, importCentresWith, setHawkerFlagWith } from "./hawker-data.ts";
import type { AnyClient } from "./admin-guard.ts";

const allDays = (open: string, close: string): HoursForm => hoursToForm({ mon: [open, close], tue: [open, close], wed: [open, close], thu: [open, close], fri: [open, close], sat: [open, close], sun: [open, close] });

describe("prices", () => {
  it("shows cents as S$x.xx", () => {
    assert.equal(formatPrice(450), "S$4.50");
    assert.equal(formatPrice(0), "S$0.00");
    assert.equal(formatPrice(1205), "S$12.05");
    assert.equal(formatPrice(null), "—");
  });

  it("reads dollars as typed into whole cents, never through floats", () => {
    assert.deepEqual(parsePriceToCents("4.5"), { ok: true, cents: 450 });
    assert.deepEqual(parsePriceToCents("4.35"), { ok: true, cents: 435 });
    assert.deepEqual(parsePriceToCents("$4"), { ok: true, cents: 400 });
    assert.deepEqual(parsePriceToCents("S$ 12.05"), { ok: true, cents: 1205 });
    assert.deepEqual(parsePriceToCents("0"), { ok: true, cents: 0 });
    assert.deepEqual(parsePriceToCents(""), { ok: true, cents: null });
  });

  it("refuses negative, junk, too many decimals and absurd prices", () => {
    assert.equal(parsePriceToCents("-1").ok, false);
    assert.equal(parsePriceToCents("abc").ok, false);
    assert.equal(parsePriceToCents("4.555").ok, false);
    assert.equal(parsePriceToCents("1000.01").ok, false);
  });
});

describe("opening hours", () => {
  it("round-trips the stored format", () => {
    const stored = { mon: ["06:00", "22:00"], tue: null, wed: ["06:00", "22:00"], thu: ["06:00", "22:00"], fri: ["06:00", "22:00"], sat: ["18:00", "02:00"], sun: null };
    assert.deepEqual(formToHours(hoursToForm(stored)), { ok: true, value: stored });
  });

  it("null or {} is unknown, and unknown is stored as null", () => {
    assert.equal(hoursToForm(null).unknown, true);
    assert.equal(hoursToForm({}).unknown, true);
    assert.deepEqual(formToHours({ ...allDays("06:00", "22:00"), unknown: true }), { ok: true, value: null });
    assert.equal(hoursSummary(null), "Hours unknown");
  });

  it("allows closing after midnight but not open == close or a missing time", () => {
    assert.equal(formToHours(allDays("18:00", "02:00")).ok, true);
    assert.equal(formToHours(allDays("10:00", "10:00")).ok, false);
    const missing = allDays("06:00", "22:00");
    missing.days.wed = { closed: false, open: "06:00", close: "" };
    assert.match((formToHours(missing) as { message: string }).message, /Wednesday/);
    assert.equal(formToHours(allDays("6am", "22:00")).ok, false);
  });

  it("summarises runs of equal days", () => {
    const h = hoursToForm({ mon: ["06:00", "22:00"], tue: ["06:00", "22:00"], wed: ["06:00", "22:00"], thu: ["06:00", "22:00"], fri: ["06:00", "22:00"], sat: null, sun: null });
    const stored = formToHours(h);
    assert.ok(stored.ok);
    assert.equal(hoursSummary(stored.value), "Mon–Fri 06:00–22:00 · Sat–Sun closed");
  });
});

describe("centre validation", () => {
  const good = { name: " Tiong  Bahru Market ", address: "30 Seng Poh Road", postal_code: "168898", lat: "1.284786", lng: "103.832182", centre_type: "nea", delivery_limit_m: "1000", is_live: false, opening_hours: { unknown: true } };

  it("accepts a good centre and cleans the name", () => {
    const r = validateCentreInput(good);
    assert.ok(r.ok);
    assert.equal(r.value.name, "Tiong Bahru Market");
    assert.equal(r.value.lat, 1.284786);
    assert.equal(r.value.opening_hours, null);
  });

  it("keeps lat/lng inside Singapore and catches swapped values", () => {
    assert.equal(checkLatLng("1.35", "103.8").ok, true);
    assert.equal(checkLatLng("103.8", "1.35").ok, false);
    assert.equal(checkLatLng("0", "0").ok, false);
    assert.equal(checkLatLng("", "103.8").ok, false);
  });

  it("delivery limit 200 to 2000 whole metres; postal code 6 digits; type from the list", () => {
    assert.equal(validateCentreInput({ ...good, delivery_limit_m: "199" }).ok, false);
    assert.equal(validateCentreInput({ ...good, delivery_limit_m: "2001" }).ok, false);
    assert.equal(validateCentreInput({ ...good, delivery_limit_m: "500.5" }).ok, false);
    assert.equal(validateCentreInput({ ...good, delivery_limit_m: "200" }).ok, true);
    assert.equal(validateCentreInput({ ...good, delivery_limit_m: "2000" }).ok, true);
    assert.equal(validateCentreInput({ ...good, postal_code: "12345" }).ok, false);
    assert.equal(validateCentreInput({ ...good, postal_code: "" }).ok, true);
    assert.equal(validateCentreInput({ ...good, centre_type: "mall" }).ok, false);
  });

  it("is_live is only true when exactly true (a direct POST can send anything)", () => {
    const r = validateCentreInput({ ...good, is_live: "true" });
    assert.ok(r.ok);
    assert.equal(r.value.is_live, false);
  });
});

describe("item validation", () => {
  const good = { name: "Roasted chicken rice", food_id: "", price: "4.50", price_type: "listed", price_checked_on: "2026-12-01", is_available: true };

  it("stores cents and requires a price", () => {
    const r = validateItemInput(good);
    assert.ok(r.ok);
    assert.equal(r.value.price_cents, 450);
    assert.equal(r.value.food_id, null);
    assert.equal(validateItemInput({ ...good, price: "" }).ok, false);
    assert.equal(validateItemInput({ ...good, price: "-0.50" }).ok, false);
  });

  it("refuses a bad food id, price type, or a future / fake date", () => {
    assert.equal(validateItemInput({ ...good, food_id: "chicken" }).ok, false);
    assert.equal(validateItemInput({ ...good, price_type: "guess" }).ok, false);
    assert.equal(validateItemInput({ ...good, price_checked_on: "2026-02-30" }).ok, false);
    assert.equal(validateItemInput({ ...good, price_checked_on: "2999-01-01" }).ok, false);
  });

  it("today is Singapore's date", () => {
    assert.equal(sgToday(new Date("2026-12-07T16:30:00Z")), "2026-12-08");
    assert.equal(sgToday(new Date("2026-12-07T15:59:00Z")), "2026-12-07");
  });
});

describe("foods", () => {
  it("picture link must be https; uploads only go to hawker-foods/<uuid>.<ext>", () => {
    assert.equal(validateFoodInput({ name: "Laksa", image_url: "http://x.com/a.jpg" }).ok, false);
    assert.equal(validateFoodInput({ name: "Laksa", image_url: "https://x.com/a.jpg", sort_order: "10" }).ok, true);
    const uuid = "00000000-0000-4000-8000-000000000001";
    assert.deepEqual(hawkerFoodPhotoPath({ type: "image/png", size: 1000 }, uuid), { ok: true, path: `hawker-foods/${uuid}.png` });
    assert.equal(hawkerFoodPhotoPath({ type: "image/gif", size: 1000 }, uuid).ok, false);
    assert.equal(hawkerFoodPhotoPath({ type: "image/png", size: 6 * 1024 * 1024 }, uuid).ok, false);
  });
});

describe("bulk import preview", () => {
  const csv = [
    "Name,Address,Postal,Lat,Lng,Type",
    "Tiong Bahru Market,30 Seng Poh Road,168898,1.284786,103.832182,nea",
    "NEW market,1 Road,123456,1.30,103.85,Town council",
    "new Market,2 Road,123457,1.31,103.86,",
    "Bad Point,3 Road,123458,103.8,1.3,nea",
    "\"Quoted, Centre\",\"4 Road, Singapore\",,1.32,103.87,food_court",
    "",
  ].join("\r\n");

  it("marks each row ok / exists / duplicate / error", () => {
    const p = previewCentresCsv(csv, ["tiong bahru  market"]);
    assert.ok(p.ok);
    assert.deepEqual(
      p.rows.map((r) => [r.line, r.status]),
      [[2, "exists"], [3, "ok"], [4, "duplicate"], [5, "error"], [6, "ok"]],
    );
    assert.equal(p.rows[1].value?.centre_type, "town_council");
    assert.equal(p.rows[4].value?.name, "Quoted, Centre");
    assert.equal(p.rows[4].value?.postal_code, null);
    assert.deepEqual(p.counts, { ok: 2, exists: 1, duplicate: 1, error: 1 });
  });

  it("needs a header with name, lat and lng", () => {
    assert.equal(previewCentresCsv("Tiong Bahru,1.3,103.8", []).ok, false);
    assert.equal(previewCentresCsv("", []).ok, false);
    assert.equal(previewCentresCsv("name,lat,lng\n", []).ok, false);
  });
});

// --- Writes, with a fake client that records what was sent ---------------------

function fakeClient(opts: { names?: string[]; updateRows?: unknown[] } = {}) {
  const calls: { table: string; op: string; payload?: unknown }[] = [];
  const client = {
    from(table: string) {
      const chain = {
        _op: "select",
        select() {
          return chain;
        },
        insert(payload: unknown) {
          calls.push({ table, op: "insert", payload });
          chain._op = "insert";
          return chain;
        },
        update(payload: unknown) {
          calls.push({ table, op: "update", payload });
          chain._op = "update";
          return chain;
        },
        eq() {
          return chain;
        },
        then(resolve: (v: unknown) => void) {
          if (chain._op === "select") resolve({ data: (opts.names ?? []).map((name) => ({ name })), error: null });
          else if (chain._op === "update") resolve({ data: opts.updateRows ?? [{ key: "hawker" }], error: null });
          else resolve({ data: null, error: null });
        },
      };
      return chain;
    },
  };
  return { client: client as unknown as AnyClient, calls };
}

describe("writes", () => {
  it("quick add skips blank rows, stops on a bad row, and sends cents", async () => {
    const stall = "00000000-0000-4000-8000-000000000009";
    const blank = { name: "", price: "", price_type: "listed" };
    const ok = { name: "Chicken rice", price: "4.50", price_type: "listed", price_checked_on: "", food_id: "" };
    const bad = { name: "Drumstick", price: "-1", price_type: "listed" };

    const f1 = fakeClient();
    assert.deepEqual(await addItemsWith(f1.client, stall, [ok, blank, ok]), { ok: true, added: 2 });
    const sent = f1.calls[0].payload as { price_cents: number; stall_id: string }[];
    assert.equal(sent.length, 2);
    assert.equal(sent[0].price_cents, 450);
    assert.equal(sent[0].stall_id, stall);

    const f2 = fakeClient();
    const r = await addItemsWith(f2.client, stall, [ok, blank, bad]);
    assert.equal(r.ok, false);
    assert.match((r as { message: string }).message, /^Row 3:/);
    assert.equal(f2.calls.length, 0, "nothing half-saved");

    assert.equal((await addItemsWith(fakeClient().client, stall, [blank, blank])).ok, false);
  });

  it("import re-checks names in the database, skips existing and repeated ones, and adds them hidden", async () => {
    const f = fakeClient({ names: ["Tiong Bahru Market"] });
    const rows = [
      { name: "tiong bahru market", lat: 1.28, lng: 103.83, centre_type: "nea" },
      { name: "New Market", lat: 1.3, lng: 103.85, centre_type: "nea" },
      { name: "NEW MARKET", lat: 1.3, lng: 103.85, centre_type: "nea" },
    ];
    assert.deepEqual(await importCentresWith(f.client, rows), { ok: true, added: 1, skipped: 2 });
    const sent = f.calls.find((c) => c.op === "insert")!.payload as { name: string; is_live: boolean }[];
    assert.deepEqual(sent.map((s) => [s.name, s.is_live]), [["New Market", false]]);
  });

  it("import refuses the whole batch if one row is invalid", async () => {
    const f = fakeClient();
    const r = await importCentresWith(f.client, [{ name: "X", lat: 50, lng: 103.8, centre_type: "nea" }]);
    assert.equal(r.ok, false);
    assert.equal(f.calls.length, 0);
  });

  it("the feature switch takes a real boolean and reports a missing row", async () => {
    assert.equal((await setHawkerFlagWith(fakeClient().client, "true")).ok, false);
    assert.deepEqual(await setHawkerFlagWith(fakeClient().client, true), { ok: true });
    const missing = await setHawkerFlagWith(fakeClient({ updateRows: [] }).client, false);
    assert.match((missing as { message: string }).message, /row is missing/);
  });
});
