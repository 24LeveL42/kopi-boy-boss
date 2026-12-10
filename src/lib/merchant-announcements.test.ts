import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AnyClient } from "./admin-guard.ts";
import {
  buildMerchantAudience,
  COMMISSION_FIGURE_MESSAGE,
  friendlyMerchantAnnouncementError,
  hasCommissionFigure,
  isInMerchantAudience,
  merchantAnnouncementLink,
  merchantWhatsappMessageFor,
  saveMerchantDraftWith,
  setMerchantSentWith,
  validateMerchantAnnouncementInput,
  writingWarnings,
  type MerchantAnnouncement,
} from "./merchant-announcements.ts";
import {
  MERCHANT_CONTACT,
  MERCHANT_TEMPLATE,
  MERCHANT_TEMPLATE_BODY,
  MERCHANT_TEMPLATE_WHATSAPP,
  WRITE_HERE_LINE,
} from "./merchant-announcement-texts.ts";

const ID = "11111111-2222-4333-8444-555555555555";
const M = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const good = { title: "Hello", body: "Text\n\nKumar", whatsapp_message: "Hi {LINK}\nKumar 8951 2323", audience: "all", send_on: "" };

describe("merchant announcements: template", () => {
  it("is signed Kumar, gives 8951 2323, carries {LINK} once and no figure or offer", () => {
    assert.match(MERCHANT_TEMPLATE_WHATSAPP, /Kumar/);
    assert.match(MERCHANT_TEMPLATE_BODY, /Kumar/);
    assert.ok(MERCHANT_TEMPLATE_WHATSAPP.includes(MERCHANT_CONTACT));
    assert.ok(MERCHANT_TEMPLATE_BODY.includes(MERCHANT_CONTACT));
    assert.equal(MERCHANT_TEMPLATE_WHATSAPP.split("{LINK}").length - 1, 1);
    const both = `${MERCHANT_TEMPLATE_BODY}\n${MERCHANT_TEMPLATE_WHATSAPP}`;
    assert.doesNotMatch(both, /Kopi Boy Management/i);
    assert.doesNotMatch(both, /%|commission|free|month|22 Dec/i);
  });

  it("passes validation as it is, and only warns about the line HQ must replace", () => {
    const r = validateMerchantAnnouncementInput(MERCHANT_TEMPLATE);
    assert.equal(r.ok, true);
    assert.deepEqual(writingWarnings(MERCHANT_TEMPLATE), [`The Partner app text still has the line "${WRITE_HERE_LINE}".`]);
  });
});

describe("merchant announcements: the 15% figure", () => {
  it("is found in every spelling, and other numbers are not", () => {
    for (const s of ["15%", "15 %", "15  %", "15percent", "15 percent", "15 per cent", "Fifteen Percent", "FIFTEEN PER CENT", "fifteen%"]) {
      assert.equal(hasCommissionFigure(`about ${s} later`), true, s);
    }
    for (const s of ["15 Dec", "10% off", "8951 2323", "22 Dec 2026", "15 items", "fifteen days"]) {
      assert.equal(hasCommissionFigure(s), false, s);
    }
  });

  it("is refused in the title, the text and the WhatsApp message, before the database is called", async () => {
    for (const patch of [{ title: "Pay 15%" }, { body: "Commission 15 percent" }, { whatsapp_message: "{LINK} fifteen per cent" }]) {
      const r = validateMerchantAnnouncementInput({ ...good, ...patch });
      assert.deepEqual(r, { ok: false, message: COMMISSION_FIGURE_MESSAGE }, JSON.stringify(patch));
      let called = false;
      const client = { from: () => ((called = true), {}) } as unknown as AnyClient;
      assert.deepEqual(await saveMerchantDraftWith(client, null, { ...good, ...patch }), { ok: false, message: COMMISSION_FIGURE_MESSAGE });
      assert.equal(called, false);
    }
  });

  it("the database's refusal reads the same", () => {
    assert.equal(
      friendlyMerchantAnnouncementError({ message: 'new row for relation "merchant_announcements" violates check constraint "merchant_announcements_no_commission_figure_check"' }),
      COMMISSION_FIGURE_MESSAGE,
    );
  });
});

describe("merchant announcements: validation", () => {
  it("keeps the texts exactly (bar Windows line endings) and accepts the three audiences", () => {
    for (const audience of ["all", "live", "not_live"]) {
      const r = validateMerchantAnnouncementInput({ ...good, audience, body: "a\r\nb  ", send_on: "2026-12-20" });
      assert.ok(r.ok);
      if (r.ok) {
        assert.equal(r.value.body, "a\nb  ");
        assert.equal(r.value.audience, audience);
        assert.equal(r.value.send_on, "2026-12-20");
      }
    }
  });

  it("refuses an unknown audience, a bad date, a missing or second {LINK} and any web address", () => {
    const bad = [
      { audience: "regions" },
      { audience: undefined },
      { send_on: "2026-02-30" },
      { whatsapp_message: "no link" },
      { whatsapp_message: "{LINK} {LINK}" },
      { whatsapp_message: "{LINK} https://kopi-boy.com" },
      { whatsapp_message: "{LINK} wa.me/6589512323" },
      { title: "  " },
      { body: "" },
    ];
    for (const patch of bad) assert.equal(validateMerchantAnnouncementInput({ ...good, ...patch }).ok, false, JSON.stringify(patch));
  });
});

describe("merchant announcements: writing warnings", () => {
  it("flags Kopi Boy Management, a missing Kumar and a missing 8951 2323", () => {
    const w = writingWarnings({ body: "Hello\nKopi Boy Management", whatsapp_message: "{LINK}" });
    assert.ok(w.some((x) => /not "Kopi Boy Management"/.test(x)));
    assert.ok(w.some((x) => /Partner app text isn't signed "Kumar"/.test(x)));
    assert.ok(w.some((x) => /WhatsApp message isn't signed "Kumar"/.test(x)));
    assert.ok(w.some((x) => /8951 2323/.test(x)));
    assert.deepEqual(writingWarnings({ body: "Hi\nKumar", whatsapp_message: "{LINK} Kumar, WhatsApp +65 89512323" }), []);
  });
});

describe("merchant announcements: link and message", () => {
  it("puts the Partner app link in place of {LINK} and turns **bold** into WhatsApp bold", () => {
    assert.equal(merchantAnnouncementLink(ID), `https://partners.kopi-boy.com/merchant-announcements/${ID}`);
    assert.equal(merchantWhatsappMessageFor("**Hi** {LINK}", ID), `*Hi* https://partners.kopi-boy.com/merchant-announcements/${ID}`);
  });
});

describe("merchant announcements: audience", () => {
  it("matches the database rule", () => {
    const on = { is_active: true };
    const off = { is_active: false };
    const live = { is_live: true };
    const hidden = { is_live: false };
    assert.equal(isInMerchantAudience("all", on, null), true);
    assert.equal(isInMerchantAudience("live", on, live), true);
    assert.equal(isInMerchantAudience("live", on, hidden), false);
    assert.equal(isInMerchantAudience("live", on, null), false);
    assert.equal(isInMerchantAudience("not_live", on, hidden), true);
    assert.equal(isInMerchantAudience("not_live", on, null), true);
    assert.equal(isInMerchantAudience("not_live", on, live), false);
    for (const a of ["all", "live", "not_live"] as const) assert.equal(isInMerchantAudience(a, off, live), false);
  });

  it("lists who to send to, who has no mobile, who is blocked, and who dismissed", () => {
    const a: Pick<MerchantAnnouncement, "id" | "audience" | "status" | "whatsapp_message"> = {
      id: ID,
      audience: "not_live",
      status: "published",
      whatsapp_message: "Hi {LINK}",
    };
    const merchants = [
      { id: M(1), full_name: "Ann", phone: "91234567", is_active: true }, // live: not in audience
      { id: M(2), full_name: "Bob", phone: "+65 8123 4567", is_active: true }, // hidden kitchen
      { id: M(3), full_name: "Cat", phone: null, is_active: true }, // no kitchen, no mobile
      { id: M(4), full_name: "Dan", phone: "92345678", is_active: false }, // blocked
    ];
    const kitchens = [
      { id: M(1), business_name: "Ann's Live Shop", is_live: true },
      { id: M(2), business_name: "Bob's Hidden Shop", is_live: false },
      { id: M(4), business_name: "Dan's Shop", is_live: false },
    ];
    const v = buildMerchantAudience(a, merchants, kitchens, [{ merchant_id: M(2), dismissed_at: "2026-12-10T01:00:00Z" }], [{ merchant_id: M(2), sent_at: "2026-12-10T00:00:00Z" }]);
    assert.deepEqual(v.sendable.map((m) => m.shop), ["Bob's Hidden Shop"]);
    assert.match(v.sendable[0].whatsapp ?? "", /^https:\/\/wa\.me\/6581234567\?text=/);
    assert.deepEqual(v.noMobile.map((m) => [m.shop, m.shopState]), [["Cat", "no-kitchen"]]);
    assert.deepEqual(v.blocked, ["Dan's Shop"]);
    assert.equal(v.otherAudience, 1);
    assert.deepEqual(v.dismissed.map((m) => m.shop), ["Bob's Hidden Shop"]);
    assert.deepEqual(v.notDismissed.map((m) => m.shop), ["Cat"]);
    assert.deepEqual(v.counts, { audience: 2, dismissed: 1, notDismissed: 1, sent: 1, noMobile: 1 });
  });

  it("builds no WhatsApp link for a draft", () => {
    const v = buildMerchantAudience(
      { id: ID, audience: "all", status: "draft", whatsapp_message: "{LINK}" },
      [{ id: M(1), full_name: "Ann", phone: "91234567", is_active: true }],
      [],
      [],
      [],
    );
    assert.equal(v.sendable[0].whatsapp, null);
  });
});

describe("merchant announcements: sent tick", () => {
  it("refuses ids that aren't uuids without calling the database", async () => {
    let called = false;
    const client = { from: () => ((called = true), {}) } as unknown as AnyClient;
    assert.equal((await setMerchantSentWith(client, "x", M(1), true)).ok, false);
    assert.equal((await setMerchantSentWith(client, ID, "'; drop", true)).ok, false);
    assert.equal(called, false);
  });
});
