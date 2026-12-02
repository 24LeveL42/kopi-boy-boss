"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveRiderAnnouncement } from "@/lib/actions";
import { REGION_CODES, REGION_COLOURS, REGION_LABEL, normalizeRegions, type RegionCode } from "@/lib/regions";
import { announcementLink, validateAnnouncementInput, whatsappMessageFor, type Audience } from "@/lib/rider-announcements";
import { LINK_PLACEHOLDER } from "@/lib/rider-announcement-texts";
import { PartnerPagePreview, WhatsAppPreview } from "./RiderAnnouncementPreview";
import { Spinner } from "./Spinner";

export interface AnnouncementFormValues {
  title: string;
  body: string;
  whatsapp_message: string;
  audience: Audience;
  regions: string[];
  test_area: string | null;
  test_start: string | null;
  test_end: string | null;
  send_on: string | null;
}

const field = "w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--oc-accent)]";
const fieldStyle = { borderColor: "var(--oc-line)", background: "var(--oc-bg)", color: "var(--oc-text)" };
const labelCls = "mb-1 block text-sm font-medium";

/**
 * Create (id null) or edit a DRAFT. Saving never publishes and never sends:
 * publishing is a separate, confirmed step on the announcement's page.
 */
export function RiderAnnouncementForm({ id, initial }: { id: string | null; initial: AnnouncementFormValues }) {
  const router = useRouter();
  const [v, setV] = useState({
    ...initial,
    regions: normalizeRegions(initial.regions) as RegionCode[],
    test_area: initial.test_area ?? "",
    test_start: initial.test_start ?? "",
    test_end: initial.test_end ?? "",
    send_on: initial.send_on ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function set<K extends keyof typeof v>(key: K, value: (typeof v)[K]) {
    setNotice(null);
    setError(null);
    setV((cur) => ({ ...cur, [key]: value }));
  }

  function toggleRegion(code: RegionCode, on: boolean) {
    set("regions", normalizeRegions(on ? [...v.regions, code] : v.regions.filter((c) => c !== code)) as RegionCode[]);
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const checked = validateAnnouncementInput(v);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await saveRiderAnnouncement(id, checked.value);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        if (id) {
          setNotice("Draft saved.");
          router.refresh();
        } else {
          router.push(`/rider-announcements/${result.id}`);
        }
      } catch {
        setError("Not saved: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  const preview = id
    ? whatsappMessageFor(v.whatsapp_message, id)
    : v.whatsapp_message;
  const previewNote = id
    ? `The link is ${announcementLink(id)}`
    : `${LINK_PLACEHOLDER} becomes this announcement's link once the draft is saved.`;

  return (
    <form onSubmit={save} className="grid gap-6 xl:grid-cols-2">
      <div className="space-y-4">
        <div>
          <label className={labelCls} htmlFor="ra-title">Title (for HQ; riders see the text below)</label>
          <input id="ra-title" className={field} style={fieldStyle} value={v.title} maxLength={200} disabled={pending}
            onChange={(e) => set("title", e.target.value)} />
        </div>

        <fieldset>
          <legend className={labelCls}>Who is it for?</legend>
          <div className="flex flex-wrap gap-4 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="audience" checked={v.audience === "all"} disabled={pending} onChange={() => set("audience", "all")} />
              All riders
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="audience" checked={v.audience === "regions"} disabled={pending} onChange={() => set("audience", "regions")} />
              Riders in these regions
            </label>
          </div>
          {v.audience === "regions" && (
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {REGION_CODES.map((code) => {
                const on = v.regions.includes(code);
                return (
                  <label key={code} className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium"
                    style={{
                      borderColor: on ? REGION_COLOURS[code].text : "var(--oc-line)",
                      background: on ? REGION_COLOURS[code].background : "var(--oc-card)",
                      color: on ? REGION_COLOURS[code].text : "var(--oc-text)",
                    }}>
                    <input type="checkbox" checked={on} disabled={pending} onChange={(e) => toggleRegion(code, e.target.checked)}
                      className="size-4" style={{ accentColor: REGION_COLOURS[code].text }} />
                    {REGION_LABEL[code]}
                  </label>
                );
              })}
            </div>
          )}
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className={labelCls} htmlFor="ra-area">Test area</label>
            <input id="ra-area" className={field} style={fieldStyle} value={v.test_area} maxLength={200} disabled={pending}
              onChange={(e) => set("test_area", e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ra-start">Test start</label>
            <input id="ra-start" type="date" className={field} style={fieldStyle} value={v.test_start} disabled={pending}
              onChange={(e) => set("test_start", e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ra-end">Test end</label>
            <input id="ra-end" type="date" className={field} style={fieldStyle} value={v.test_end} disabled={pending}
              onChange={(e) => set("test_end", e.target.value)} />
          </div>
          <div>
            <label className={labelCls} htmlFor="ra-send">Send on (reminder only)</label>
            <input id="ra-send" type="date" className={field} style={fieldStyle} value={v.send_on} disabled={pending}
              onChange={(e) => set("send_on", e.target.value)} />
            <p className="mt-1 text-xs" style={{ color: "var(--oc-text-soft)" }}>Nothing is sent automatically.</p>
          </div>
        </div>

        <div>
          <label className={labelCls} htmlFor="ra-body">Announcement text (the Partner app page)</label>
          <textarea id="ra-body" className={`${field} font-mono`} style={fieldStyle} rows={16} value={v.body} disabled={pending}
            onChange={(e) => set("body", e.target.value)} />
          <p className="mt-1 text-xs" style={{ color: "var(--oc-text-soft)" }}># heading, ### small heading, **bold**.</p>
        </div>

        <div>
          <label className={labelCls} htmlFor="ra-wa">WhatsApp message</label>
          <textarea id="ra-wa" className={`${field} font-mono`} style={fieldStyle} rows={12} value={v.whatsapp_message} disabled={pending}
            onChange={(e) => set("whatsapp_message", e.target.value)} />
          <p className="mt-1 text-xs" style={{ color: "var(--oc-text-soft)" }}>
            Keep {LINK_PLACEHOLDER} exactly once and no other web address: Boss puts the announcement link there.
          </p>
        </div>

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
        <PartnerPagePreview body={v.body} />
        <WhatsAppPreview message={preview} note={previewNote} />
      </div>
    </form>
  );
}
