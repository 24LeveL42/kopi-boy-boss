import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ACKNOWLEDGE_BUTTON_LABEL,
  APPROVED_LINK_LINE,
  FIRST_ANNOUNCEMENT,
  FIRST_ANNOUNCEMENT_BODY,
  FIRST_ANNOUNCEMENT_WHATSAPP,
  LINK_PLACEHOLDER,
} from "./rider-announcement-texts.ts";
import {
  announcementLink,
  archiveWith,
  audienceLabel,
  buildAudience,
  countUrls,
  formatDay,
  isInAudience,
  parseAnnouncementBody,
  parseSpans,
  publishWith,
  saveDraftWith,
  setSentWith,
  validateAnnouncementInput,
  whatsappMessageFor,
  whatsappSendUrl,
  type RiderAnnouncement,
  type RiderRow,
} from "./rider-announcements.ts";
import type { RegionCode } from "./regions.ts";
import { fakeSupabase, ok, fail } from "./testing/fake-supabase.ts";

// --- The approved texts, exactly as approved (copied from the brief) -------

const APPROVED_WHATSAPP = `**📢 KOPI BOY – IMPORTANT RIDER ANNOUNCEMENT**

Dear Rider,

You have received an important announcement from the Kopi Boy Team regarding our upcoming system testing before our official launch on **22 December 2026**.

We sincerely request your support and cooperation as we prepare for this exciting milestone.

Please click the link below to open your Kopi Boy Partner Application, read the full announcement, and acknowledge that you have received it.

🔗 [Open Partner App – View Announcement]

Your participation and support are extremely valuable to us. Together, we can make Kopi Boy's launch a success!

Thank you for being part of our journey.

**Kopi Boy Team 🛵❤️**`;

const APPROVED_ANNOUNCEMENT = `# 📢 KOPI BOY – IMPORTANT RIDER ANNOUNCEMENT

**System Testing: 5 & 6 December 2026**

**Location: East Area, Singapore**

Dear Riders,

As we prepare for the official launch of Kopi Boy on **22 December 2026**, we will be conducting live system testing this Saturday and Sunday, 5 and 6 December.

We sincerely request your support and cooperation during this important testing period.

### How Will the Testing Work?

Selected customers will place actual food delivery orders through the Kopi Boy platform.

Available riders will receive delivery notifications through the Partner Application.

Riders may voluntarily accept these orders, collect food from the merchants, and deliver it to customers as usual.

**These are real, paid deliveries!**

Merchants will pay riders their normal delivery fees, just like regular deliveries.

### We Need Your Support! ❤️

We kindly encourage riders in the **East Area** to switch on their Partner Applications and remain available whenever possible during the testing period.

Your participation will help us identify technical issues, improve our delivery system, and prepare for a successful launch.

Every delivery you complete will make a meaningful difference.

**Together, we can make Kopi Boy a success!**

### Upcoming Testing Sessions

Before our official launch on 22 December 2026, we will also conduct testing sessions in other parts of Singapore, including the North, South, East and West regions.

We aim to notify you **2–3 days in advance** through WhatsApp whenever testing is scheduled.

When you receive a notification for your area, please switch on your Partner Application and participate whenever your schedule permits.

Participation is entirely voluntary. There are no compulsory shifts or penalties for declining orders.

Thank you for your valuable support and cooperation.

**Kopi Boy Team 🛵❤️**`;

const codePoints = (s: string) => [...s].map((c) => c.codePointAt(0)!.toString(16));

test("the Partner announcement text is the approved one, character for character", () => {
  assert.equal(FIRST_ANNOUNCEMENT_BODY, APPROVED_ANNOUNCEMENT);
  assert.deepEqual(codePoints(FIRST_ANNOUNCEMENT_BODY), codePoints(APPROVED_ANNOUNCEMENT));
  assert.equal(FIRST_ANNOUNCEMENT.body, APPROVED_ANNOUNCEMENT);
});

test("the WhatsApp message is the approved one with only the placeholder line swapped for {LINK}", () => {
  assert.equal(APPROVED_WHATSAPP.split(APPROVED_LINK_LINE).length, 2, "the approved text holds the placeholder once");
  assert.equal(FIRST_ANNOUNCEMENT_WHATSAPP, APPROVED_WHATSAPP.replace(APPROVED_LINK_LINE, LINK_PLACEHOLDER));
  assert.equal(FIRST_ANNOUNCEMENT_WHATSAPP.replace(LINK_PLACEHOLDER, APPROVED_LINK_LINE), APPROVED_WHATSAPP);
  assert.equal(FIRST_ANNOUNCEMENT.whatsapp_message, FIRST_ANNOUNCEMENT_WHATSAPP);
});

test("the approved texts keep their exact dashes, apostrophe and emoji (no extras)", () => {
  // En dashes (U+2013), never a hyphen or em dash, where the approved text has them.
  assert.equal(FIRST_ANNOUNCEMENT_WHATSAPP.match(/–/g)?.length, 1);
  assert.equal(FIRST_ANNOUNCEMENT_BODY.match(/–/g)?.length, 2); // title + "2–3 days"
  assert.doesNotMatch(FIRST_ANNOUNCEMENT_WHATSAPP + FIRST_ANNOUNCEMENT_BODY, /—|[‘’“”]/);
  const emoji = (s: string) => [...s].filter((c) => c.codePointAt(0)! > 0x2000 && c !== "–" && c !== "️");
  assert.deepEqual(emoji(FIRST_ANNOUNCEMENT_WHATSAPP), ["📢", "🔗", "🛵", "❤"]);
  assert.deepEqual(emoji(FIRST_ANNOUNCEMENT_BODY), ["📢", "❤", "🛵", "❤"]);
  assert.equal(ACKNOWLEDGE_BUTTON_LABEL, "I HAVE READ & ACKNOWLEDGED");
});

test("the first announcement's details: East test area, 5-6 Dec 2026, send-on reminder, every rider", () => {
  assert.deepEqual(
    { ...FIRST_ANNOUNCEMENT, body: undefined, whatsapp_message: undefined },
    {
      title: "System Testing: 5 & 6 December 2026 (East)",
      body: undefined,
      whatsapp_message: undefined,
      audience: "all",
      regions: [],
      test_area: "East Area, Singapore",
      test_start: "2026-12-05",
      test_end: "2026-12-06",
      send_on: "2026-12-03",
    },
  );
  assert.equal(validateAnnouncementInput(FIRST_ANNOUNCEMENT).ok, true);
});

// --- The link and the message ----------------------------------------------

const ANN_ID = "11111111-2222-4333-8444-555555555555";

test("the message HQ sends carries exactly ONE web address: the announcement link", () => {
  assert.equal(countUrls(FIRST_ANNOUNCEMENT_WHATSAPP), 0);
  const sent = whatsappMessageFor(FIRST_ANNOUNCEMENT_WHATSAPP, ANN_ID);
  assert.equal(countUrls(sent), 1);
  assert.equal(announcementLink(ANN_ID), `https://partners.kopi-boy.com/announcements/${ANN_ID}`);
  assert.ok(sent.includes(`🔗 https://partners.kopi-boy.com/announcements/${ANN_ID}\n`));
  assert.ok(!sent.includes(LINK_PLACEHOLDER) && !sent.includes("[Open Partner App"));
});

test("the sent message uses WhatsApp bold (*text*): no **, the same words, one URL; the template is unchanged", () => {
  const before = FIRST_ANNOUNCEMENT_WHATSAPP;
  const sent = whatsappMessageFor(FIRST_ANNOUNCEMENT_WHATSAPP, ANN_ID);
  assert.ok(!sent.includes("**"));
  assert.equal(countUrls(sent), 1);
  assert.ok(sent.startsWith("*📢 KOPI BOY – IMPORTANT RIDER ANNOUNCEMENT*\n"));
  assert.ok(sent.includes("launch on *22 December 2026*."));
  assert.ok(sent.endsWith("\n*Kopi Boy Team 🛵❤️*"));
  // Only the markers changed: drop every * and the texts match word for word.
  const words = (s: string) => s.replace(/\*/g, "");
  assert.equal(words(sent), words(APPROVED_WHATSAPP.replace(APPROVED_LINK_LINE, announcementLink(ANN_ID))));
  // Nothing stored or shown in the Partner app changes.
  assert.equal(FIRST_ANNOUNCEMENT_WHATSAPP, before);
  assert.equal(FIRST_ANNOUNCEMENT_WHATSAPP, APPROVED_WHATSAPP.replace(APPROVED_LINK_LINE, LINK_PLACEHOLDER));
  assert.equal(FIRST_ANNOUNCEMENT.whatsapp_message.match(/\*\*/g)?.length, 6);
  assert.equal(FIRST_ANNOUNCEMENT_BODY, APPROVED_ANNOUNCEMENT);
  // The wa.me link carries the converted message.
  const url = whatsappSendUrl("91234567", sent)!;
  assert.equal(new URL(url).searchParams.get("text"), sent);
  assert.ok(!new URL(url).searchParams.get("text")!.includes("**"));
});

test("Send on WhatsApp: wa.me/65XXXXXXXX?text=<url-encoded message>", () => {
  const message = whatsappMessageFor(FIRST_ANNOUNCEMENT_WHATSAPP, ANN_ID);
  const url = whatsappSendUrl("+65 9123-4567", message)!;
  assert.ok(url.startsWith("https://wa.me/6591234567?text="));
  assert.equal(decodeURIComponent(url.slice("https://wa.me/6591234567?text=".length)), message);
  assert.doesNotMatch(url.slice(url.indexOf("?")), /[\s#&]/, "the message is fully encoded");
  assert.equal(new URL(url).searchParams.get("text"), message);
});

test("mobile numbers: the existing Singapore rules (8 digits, 8 or 9 first, +65 / 65 dropped)", () => {
  for (const [phone, mobile] of [
    ["91234567", "91234567"],
    ["9123 4567", "91234567"],
    ["+65 8123-4567", "81234567"],
    ["6581234567", "81234567"],
    ["(+65) 9123 4567", "91234567"],
  ] as const) {
    const url = whatsappSendUrl(phone, "x");
    assert.equal(url, mobile ? `https://wa.me/65${mobile}?text=x` : null, phone);
  }
  for (const bad of [null, undefined, "", "61234567", "9123456", "912345678", "+60 91234567", "abc", 91234567]) {
    assert.equal(whatsappSendUrl(bad, "x"), null, String(bad));
  }
});

// --- Validation --------------------------------------------------------------

const valid = { ...FIRST_ANNOUNCEMENT };

test("validation: the WhatsApp message needs {LINK} exactly once and no other web address", () => {
  const msg = (whatsapp_message: string) => validateAnnouncementInput({ ...valid, whatsapp_message });
  assert.match((msg("no link") as { message: string }).message, /exactly once \(found 0\)/);
  assert.match((msg("{LINK} {LINK}") as { message: string }).message, /exactly once \(found 2\)/);
  assert.match((msg("{LINK} https://kopi-boy.com") as { message: string }).message, /Remove the web address/);
  assert.match((msg("{LINK} www.kopi-boy.com") as { message: string }).message, /Remove the web address/);
  assert.match((msg("{LINK} wa.me/6591234567") as { message: string }).message, /Remove the web address/);
});

test("validation: audience, regions, dates and text are checked; the text is kept exactly", () => {
  const r = (over: object) => validateAnnouncementInput({ ...valid, ...over });
  assert.match((r({ title: "  " }) as { message: string }).message, /title/);
  assert.match((r({ body: " \n " }) as { message: string }).message, /announcement text/);
  assert.match((r({ audience: "everyone" }) as { message: string }).message, /Choose who/);
  assert.match((r({ audience: "regions", regions: [] }) as { message: string }).message, /Tick at least one region/);
  assert.match((r({ audience: "regions", regions: ["central"] }) as { message: string }).message, /Tick at least one region/);
  assert.match((r({ test_start: "2026-12-06", test_end: "2026-12-05" }) as { message: string }).message, /before the start/);
  assert.match((r({ send_on: "2026-02-30" }) as { message: string }).message, /valid date/);

  const regions = r({ audience: "regions", regions: ["West", "east", "east", "north"] });
  assert.ok(regions.ok);
  assert.deepEqual(regions.value.regions, ["north", "east", "west"]);
  const all = r({ audience: "all", regions: ["east"] });
  assert.ok(all.ok);
  assert.deepEqual(all.value.regions, [], "All riders never keeps regions");

  const crlf = r({ body: "# A\r\n\r\n**b**", test_area: "  ", send_on: "" });
  assert.ok(crlf.ok);
  assert.equal(crlf.value.body, "# A\n\n**b**");
  assert.equal(crlf.value.test_area, null);
  assert.equal(crlf.value.send_on, null);
  const kept = r({});
  assert.ok(kept.ok);
  assert.equal(kept.value.body, FIRST_ANNOUNCEMENT_BODY);
  assert.equal(kept.value.whatsapp_message, FIRST_ANNOUNCEMENT_WHATSAPP);
});

// --- Region targeting --------------------------------------------------------

const rider = (id: string, name: string, phone: string | null, is_active = true): RiderRow => ({ id, full_name: name, phone, is_active });

test("region targeting: all riders, or riders with at least one ticked region; blocked never", () => {
  const east = { audience: "regions" as const, regions: ["east"] };
  const northWest = { audience: "regions" as const, regions: ["north", "west"] };
  const all = { audience: "all" as const, regions: [] };
  const active = { is_active: true };
  assert.equal(isInAudience(all, active, []), true);
  assert.equal(isInAudience(east, active, ["east"]), true);
  assert.equal(isInAudience(east, active, ["north", "east"]), true);
  assert.equal(isInAudience(east, active, ["west"]), false);
  assert.equal(isInAudience(east, active, []), false);
  assert.equal(isInAudience(northWest, active, ["west"]), true);
  assert.equal(isInAudience(all, { is_active: false }, ["east"]), false);
  assert.equal(isInAudience(east, { is_active: false }, ["east"]), false);
  assert.equal(audienceLabel(all), "All riders");
  assert.equal(audienceLabel({ audience: "regions", regions: ["west", "north"] }), "Riders in North, West");
});

const announcement = (over: Partial<RiderAnnouncement> = {}) =>
  ({ id: ANN_ID, audience: "regions", regions: ["east"], status: "published", whatsapp_message: FIRST_ANNOUNCEMENT_WHATSAPP, ...over }) as RiderAnnouncement;

const RIDERS = [
  rider("r1", "Ali", "91234567"),
  rider("r2", "Ben", "+65 8123 4567"),
  rider("r3", "Cai", null),
  rider("r4", "Dan", "12345"),
  rider("r5", "Eve", "92345678", false),
  rider("r6", "Fay", "93456789"),
  rider("r7", "Gus", "94567890"),
];
const REGIONS = new Map<string, RegionCode[]>([
  ["r1", ["east"]],
  ["r2", ["north", "east"]],
  ["r3", ["east"]],
  ["r4", ["east"]],
  ["r5", ["east"]],
  ["r6", ["west"]],
]);

test("the send list: riders with a valid mobile get a button; the rest are listed, never skipped", () => {
  const v = buildAudience(announcement(), RIDERS, REGIONS, [{ rider_id: "r1", acknowledged_at: "2026-12-04T02:00:00Z" }], [
    { rider_id: "r2", sent_at: "2026-12-03T03:00:00Z" },
  ]);
  assert.deepEqual(v.sendable.map((r) => [r.name, r.mobile]), [["Ali", "91234567"], ["Ben", "81234567"]]);
  assert.deepEqual(v.noMobile.map((r) => r.name), ["Cai", "Dan"]);
  assert.ok(v.noMobile.every((r) => r.whatsapp === null));
  assert.deepEqual(v.blocked, ["Eve"]);
  assert.deepEqual(v.noRegions, ["Gus"]);
  assert.equal(v.otherRegions, 1); // Fay, West
  assert.deepEqual(v.counts, { audience: 4, acknowledged: 1, pending: 3, sent: 1, noMobile: 2 });
  // Every active rider is in exactly one place.
  const placed = [...v.sendable, ...v.noMobile].length + v.noRegions.length + v.otherRegions;
  assert.equal(placed, RIDERS.filter((r) => r.is_active).length);

  const ali = v.sendable[0];
  const message = whatsappMessageFor(FIRST_ANNOUNCEMENT_WHATSAPP, ANN_ID);
  assert.equal(ali.whatsapp, `https://wa.me/6591234567?text=${encodeURIComponent(message)}`);
  assert.equal(v.sendable[1].sentAt, "2026-12-03T03:00:00Z");
});

test("tracking: acknowledged (with time, oldest first) and still pending", () => {
  const v = buildAudience(
    announcement({ audience: "all", regions: [] }),
    RIDERS,
    REGIONS,
    [
      { rider_id: "r6", acknowledged_at: "2026-12-04T05:00:00Z" },
      { rider_id: "r1", acknowledged_at: "2026-12-04T02:00:00Z" },
      { rider_id: "gone", acknowledged_at: "2026-12-04T03:00:00Z" },
    ],
    [],
  );
  assert.deepEqual(v.acknowledged.map((r) => [r.name, r.acknowledgedAt, r.inAudience]), [
    ["Ali", "2026-12-04T02:00:00Z", true],
    ["(no longer a rider)", "2026-12-04T03:00:00Z", false],
    ["Fay", "2026-12-04T05:00:00Z", true],
  ]);
  assert.deepEqual(v.pending.map((r) => r.name), ["Ben", "Cai", "Dan", "Gus"]);
  assert.deepEqual(v.counts, { audience: 6, acknowledged: 2, pending: 4, sent: 0, noMobile: 2 });
});

test("a draft has no WhatsApp buttons yet: nothing to send before publishing", () => {
  const v = buildAudience(announcement({ status: "draft" }), RIDERS, REGIONS, [], []);
  assert.ok(v.sendable.length > 0 && v.sendable.every((r) => r.whatsapp === null));
});

// --- Preview -------------------------------------------------------------------

test("the preview reads headings, paragraphs and bold, as text only", () => {
  const blocks = parseAnnouncementBody(FIRST_ANNOUNCEMENT_BODY);
  assert.equal(blocks[0].kind, "h1");
  assert.equal(blocks.filter((b) => b.kind === "h3").length, 3);
  assert.deepEqual(parseSpans("on **22 December 2026**, we"), [
    { text: "on ", bold: false },
    { text: "22 December 2026", bold: true },
    { text: ", we", bold: false },
  ]);
  assert.deepEqual(parseSpans("<b>x</b> **"), [{ text: "<b>x</b> **", bold: false }]);
  assert.equal(formatDay("2026-12-05"), "5 Dec 2026");
  assert.equal(formatDay(null), "—");
});

// --- Database calls (fake client) ------------------------------------------------

test("saving a new announcement inserts a draft; editing only touches a draft", async () => {
  const created = fakeSupabase({ "rider_announcements.insert": ok({ id: ANN_ID }) });
  assert.deepEqual(await saveDraftWith(created.client, null, FIRST_ANNOUNCEMENT), { ok: true, id: ANN_ID });
  const ins = created.calls.find((c) => c.op === "insert")!;
  assert.equal((ins.values as { status: string }).status, "draft");
  assert.equal((ins.values as { body: string }).body, FIRST_ANNOUNCEMENT_BODY);

  const edited = fakeSupabase({ "rider_announcements.update": ok([]) });
  const r = await saveDraftWith(edited.client, ANN_ID, FIRST_ANNOUNCEMENT);
  assert.deepEqual(r, { ok: false, message: "Not saved: only a draft can be edited. Reload the page." });
  assert.deepEqual(edited.calls.find((c) => c.op === "update")!.filters, [["id", ANN_ID], ["status", "draft"]]);
  assert.equal(((edited.calls.find((c) => c.op === "update")!.values) as Record<string, unknown>).status, undefined);

  const bad = fakeSupabase({});
  assert.equal((await saveDraftWith(bad.client, null, { ...FIRST_ANNOUNCEMENT, whatsapp_message: "x" })).ok, false);
  assert.equal(bad.calls.length, 0, "an invalid announcement never reaches the database");
});

test("publish moves draft -> published; archive moves draft/published -> archived", async () => {
  const p = fakeSupabase({ "rider_announcements.update": ok([{ id: ANN_ID }]) });
  assert.deepEqual(await publishWith(p.client, ANN_ID), { ok: true });
  const pc = p.calls.find((c) => c.op === "update")!;
  assert.deepEqual(pc.values, { status: "published" });
  assert.deepEqual(pc.filters[0], ["id", ANN_ID]);

  const a = fakeSupabase({ "rider_announcements.update": ok([]) });
  assert.match(((await archiveWith(a.client, ANN_ID)) as { message: string }).message, /changed since you opened it/);
  assert.deepEqual((await publishWith(p.client, "not-an-id")) as object, { ok: false, message: "No announcement was chosen." });

  const missing = fakeSupabase({ "rider_announcements.update": { data: null, error: { message: 'relation "public.rider_announcements" does not exist', code: "42P01" } as never } });
  assert.match(((await publishWith(missing.client, ANN_ID)) as { message: string }).message, /aren't installed/);
});

test("the Sent tick inserts or deletes HQ's own row; a double tick is fine", async () => {
  const RIDER = "22222222-2222-4333-8444-555555555555";
  const t = fakeSupabase({ "rider_announcement_sends.insert": { data: null, error: { message: "duplicate", code: "23505" } as never } });
  assert.deepEqual(await setSentWith(t.client, ANN_ID, RIDER, true), { ok: true });
  assert.deepEqual(t.calls[0].values, { announcement_id: ANN_ID, rider_id: RIDER });
  const u = fakeSupabase({});
  assert.deepEqual(await setSentWith(u.client, ANN_ID, RIDER, false), { ok: true });
  assert.equal(u.calls[0].op, "delete");
  const f = fakeSupabase({ "rider_announcement_sends.insert": fail("new row violates row-level security policy") });
  assert.match(((await setSentWith(f.client, ANN_ID, RIDER, true)) as { message: string }).message, /only admins/);
});

// --- Admin-only access -------------------------------------------------------------

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("admin-only: every Rider Announcements page gates on sign-in and the database admin check", () => {
  for (const page of ["app/rider-announcements/page.tsx", "app/rider-announcements/new/page.tsx", "app/rider-announcements/[id]/page.tsx"]) {
    const text = src(page);
    assert.match(text, /await getViewer\(\);\s*\n\s*if \(!user\) return <LoginForm \/>;\s*\n\s*if \(!\(await hasAdminRole\(supabase\)\)\) return <NotAuthorized \/>;/, page);
    // The gate comes before any data is read.
    assert.ok(text.indexOf("hasAdminRole(supabase)") < text.search(/load\w+With\(|FIRST_ANNOUNCEMENT\}/), page);
  }
});

test("admin-only: the four announcement actions start with assertAdmin() and send nothing", () => {
  const actions = src("lib/actions.ts");
  for (const name of ["saveRiderAnnouncement", "publishRiderAnnouncement", "archiveRiderAnnouncement", "setRiderAnnouncementSent"]) {
    const body = actions.slice(actions.indexOf(`export async function ${name}(`));
    assert.match(body, /^[^{]*\{\s*const \{ supabase \} = await assertAdmin\(\);/, name);
  }
  const lib = src("lib/rider-announcements.ts");
  assert.doesNotMatch(lib, /fetch\(|graph\.facebook|api\.whatsapp/i, "no WhatsApp API, nothing sent from the server");
});

test("the sidebar has Rider Announcements (the sidebar only appears inside admin pages)", () => {
  assert.match(src("components/ops/OpsSidebar.tsx"), /\{ label: "Rider Announcements", href: "\/rider-announcements" \}/);
});
