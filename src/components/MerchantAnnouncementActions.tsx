"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { archiveMerchantAnnouncement, publishMerchantAnnouncement, setMerchantAnnouncementSent } from "@/lib/actions";
import type { AnnouncementStatus } from "@/lib/rider-announcements";
import { Spinner } from "./Spinner";

const SESSION_LOST = "Your admin session couldn't be confirmed. Please sign in again and retry.";

/** The house-rule reminders (never block a save; "15%" is refused separately). */
export function WritingWarnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;
  return (
    <div role="status" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--oc-amber-bg)", color: "var(--oc-text)" }}>
      <p className="font-medium">Check before publishing</p>
      <ul className="mt-1 list-disc pl-5">
        {warnings.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Publish (draft only) and Archive, each with a confirm step. Publishing
 * makes it visible in the Partner app to the merchants in its audience; it
 * sends nothing.
 */
export function MerchantAnnouncementStatusActions({ id, status, audience }: { id: string; status: AnnouncementStatus; audience: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState<"publish" | "archive" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (status === "archived") return null;

  function run(kind: "publish" | "archive") {
    setError(null);
    startTransition(async () => {
      try {
        const result = kind === "publish" ? await publishMerchantAnnouncement(id) : await archiveMerchantAnnouncement(id);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setConfirming(null);
        router.refresh();
      } catch {
        setError(SESSION_LOST);
      }
    });
  }

  const button = "inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50";

  return (
    <div className="space-y-3">
      {confirming === null && (
        <div className="flex flex-wrap gap-2">
          {status === "draft" && (
            <button type="button" className={`${button} text-white`} style={{ background: "var(--kb-green-deep)" }} onClick={() => setConfirming("publish")}>
              Publish…
            </button>
          )}
          <button type="button" className={button} style={{ background: "var(--oc-grey-bg)", color: "var(--oc-text)" }} onClick={() => setConfirming("archive")}>
            Archive…
          </button>
        </div>
      )}
      {confirming && (
        <div role="alertdialog" aria-label={confirming === "publish" ? "Confirm publish" : "Confirm archive"}
          className="rounded-xl border p-4 text-sm" style={{ borderColor: "var(--oc-line)", background: "var(--oc-amber-bg)", color: "var(--oc-text)" }}>
          <p className="font-semibold">
            {confirming === "publish" ? `Publish to ${audience}?` : "Archive this announcement?"}
          </p>
          <p className="mt-1">
            {confirming === "publish"
              ? "Merchants in the audience will see it in the Partner app and can dismiss it. It can't be edited after publishing. No WhatsApp message is sent: you send each one by hand."
              : "Merchants will no longer see it in the Partner app, not even under Past announcements. Dismissals are kept. An archived announcement can't be published again."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={pending} aria-busy={pending} className={`${button} text-white`}
              style={{ background: confirming === "publish" ? "var(--kb-green-deep)" : "var(--oc-red-fg)" }}
              onClick={() => run(confirming)}>
              {pending && <Spinner className="size-3.5" />}
              {confirming === "publish" ? "Yes, publish" : "Yes, archive"}
            </button>
            <button type="button" disabled={pending} className={button} style={{ background: "var(--oc-card)", color: "var(--oc-text)" }}
              onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--oc-red-bg)", color: "var(--oc-red-fg)" }}>{error}</p>
      )}
    </div>
  );
}

/** HQ's own record that they sent the WhatsApp message to this merchant. */
export function MerchantSentTick({ announcementId, merchantId, sentAt }: { announcementId: string; merchantId: string; sentAt: string | null }) {
  const router = useRouter();
  const [sent, setSent] = useState(sentAt !== null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function toggle(next: boolean) {
    setError(null);
    setSent(next);
    startTransition(async () => {
      try {
        const result = await setMerchantAnnouncementSent(announcementId, merchantId, next);
        if (!result.ok) {
          setSent(!next);
          setError(result.message);
          return;
        }
        router.refresh();
      } catch {
        setSent(!next);
        setError(SESSION_LOST);
      }
    });
  }

  return (
    <span className="inline-flex flex-col items-end">
      <label className="inline-flex items-center gap-1.5 text-xs font-medium">
        <input type="checkbox" checked={sent} disabled={pending} onChange={(e) => toggle(e.target.checked)} className="size-4" />
        Sent
      </label>
      {error && <span role="alert" className="mt-1 max-w-48 text-right text-xs" style={{ color: "var(--oc-red-fg)" }}>{error}</span>}
    </span>
  );
}
