"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveMerchantAnnouncement } from "@/lib/actions";
import {
  AUDIENCE_LABEL,
  MERCHANT_AUDIENCES,
  merchantAnnouncementLink,
  merchantWhatsappMessageFor,
  validateMerchantAnnouncementInput,
  writingWarnings,
  type MerchantAudience,
} from "@/lib/merchant-announcements";
import { DISMISS_BUTTON_LABEL, MERCHANT_CONTACT, MERCHANT_SIGNATURE } from "@/lib/merchant-announcement-texts";
import { LINK_PLACEHOLDER } from "@/lib/rider-announcement-texts";
import { PartnerPagePreview, WhatsAppPreview } from "./RiderAnnouncementPreview";
import { WritingWarnings } from "./MerchantAnnouncementActions";
import { Spinner } from "./Spinner";

export interface MerchantAnnouncementFormValues {
  title: string;
  body: string;
  whatsapp_message: string;
  audience: MerchantAudience;
  send_on: string | null;
}

const field = "w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--oc-accent)]";
const fieldStyle = { borderColor: "var(--oc-line)", background: "var(--oc-bg)", color: "var(--oc-text)" };
const labelCls = "mb-1 block text-sm font-medium";
const soft = { color: "var(--oc-text-soft)" };

const AUDIENCE_HINT: Record<MerchantAudience, string> = {
  all: "Every approved merchant who isn't blocked.",
  live: "Approved merchants whose shop is live for customers.",
  not_live: "Approved merchants with no kitchen yet or a kitchen that isn't live. Applicants not approved yet are never included.",
};

/**
 * Create (id null) or edit a DRAFT. Saving never publishes and never sends:
 * publishing is a separate, confirmed step on the announcement's page.
 */
export function MerchantAnnouncementForm({ id, initial }: { id: string | null; initial: MerchantAnnouncementFormValues }) {
  const router = useRouter();
  const [v, setV] = useState({ ...initial, send_on: initial.send_on ?? "" });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function set<K extends keyof typeof v>(key: K, value: (typeof v)[K]) {
    setNotice(null);
    setError(null);
    setV((cur) => ({ ...cur, [key]: value }));
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const checked = validateMerchantAnnouncementInput(v);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await saveMerchantAnnouncement(id, checked.value);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        if (id) {
          setNotice("Draft saved.");
          router.refresh();
        } else {
          router.push(`/merchant-announcements/${result.id}`);
        }
      } catch {
        setError("Not saved: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  const preview = id ? merchantWhatsappMessageFor(v.whatsapp_message, id) : v.whatsapp_message;
  const previewNote = id
    ? `The link is ${merchantAnnouncementLink(id)}`
    : `${LINK_PLACEHOLDER} becomes this announcement's link once the draft is saved.`;

  return (
    <form onSubmit={save} className="grid gap-6 xl:grid-cols-2">
      <div className="space-y-4">
        <div className="rounded-lg px-3 py-2 text-xs" style={{ background: "var(--oc-grey-bg)", color: "var(--oc-text)" }}>
          House rules: sign as <strong>{MERCHANT_SIGNATURE}</strong> (not Kopi Boy Management), give WhatsApp{" "}
          <strong>{MERCHANT_CONTACT}</strong>, and never write the commission figure (Boss refuses to save &ldquo;15%&rdquo;).
          Type any offer wording yourself.
        </div>

        <div>
          <label className={labelCls} htmlFor="ma-title">Title (for HQ; merchants see it in the banner and list)</label>
          <input id="ma-title" className={field} style={fieldStyle} value={v.title} maxLength={200} disabled={pending}
            onChange={(e) => set("title", e.target.value)} />
        </div>

        <fieldset>
          <legend className={labelCls}>Who is it for?</legend>
          <div className="space-y-2 text-sm">
            {MERCHANT_AUDIENCES.map((a) => (
              <label key={a} className="flex items-start gap-2">
                <input type="radio" name="audience" className="mt-1" checked={v.audience === a} disabled={pending} onChange={() => set("audience", a)} />
                <span>
                  <span className="font-medium">{AUDIENCE_LABEL[a]}</span>
                  <span className="block text-xs" style={soft}>{AUDIENCE_HINT[a]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="sm:w-1/2">
          <label className={labelCls} htmlFor="ma-send">Send on (reminder only)</label>
          <input id="ma-send" type="date" className={field} style={fieldStyle} value={v.send_on} disabled={pending}
            onChange={(e) => set("send_on", e.target.value)} />
          <p className="mt-1 text-xs" style={soft}>Nothing is sent automatically.</p>
        </div>

        <div>
          <label className={labelCls} htmlFor="ma-body">Announcement text (the Partner app page)</label>
          <textarea id="ma-body" className={`${field} font-mono`} style={fieldStyle} rows={16} value={v.body} disabled={pending}
            onChange={(e) => set("body", e.target.value)} />
          <p className="mt-1 text-xs" style={soft}># heading, ### small heading, **bold**.</p>
        </div>

        <div>
          <label className={labelCls} htmlFor="ma-wa">WhatsApp message</label>
          <textarea id="ma-wa" className={`${field} font-mono`} style={fieldStyle} rows={12} value={v.whatsapp_message} disabled={pending}
            onChange={(e) => set("whatsapp_message", e.target.value)} />
          <p className="mt-1 text-xs" style={soft}>
            Keep {LINK_PLACEHOLDER} exactly once and no other web address: Boss puts the announcement link there.
          </p>
        </div>

        <WritingWarnings warnings={writingWarnings(v)} />

        {error && (
          <p role="alert" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--oc-red-bg)", color: "var(--oc-red-fg)" }}>{error}</p>
        )}
        {notice && (
          <p role="status" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--oc-green-bg)", color: "var(--oc-green-fg)" }}>{notice}</p>
        )}

        <button type="submit" disabled={pending} aria-busy={pending}
          className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          style={{ background: "var(--oc-accent)" }}>
          {pending && <Spinner className="size-3.5" />}
          {pending ? "Saving…" : id ? "Save draft" : "Create draft"}
        </button>
      </div>

      <div className="space-y-4">
        <PartnerPagePreview body={v.body} buttonLabel={DISMISS_BUTTON_LABEL} />
        <WhatsAppPreview message={preview} note={previewNote} />
      </div>
    </form>
  );
}
