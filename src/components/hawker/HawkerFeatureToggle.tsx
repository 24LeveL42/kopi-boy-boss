"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setHawkerFeature } from "@/lib/hawker-actions";
import { Spinner } from "../Spinner";

/** The one switch for the customer app's Hawker category (app_feature_flags, key 'hawker'). */
export function HawkerFeatureToggle({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function flip() {
    const next = !enabled;
    const question = next
      ? "Turn the Hawker category ON? Customers will see live hawker centres in the customer app."
      : "Turn the Hawker category OFF? Customers will no longer see hawker centres.";
    if (!window.confirm(question)) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await setHawkerFeature(next);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        router.refresh();
      } catch {
        setError("Not switched: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={flip}
        disabled={pending}
        className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-60"
        style={enabled ? { background: "var(--oc-red-bg)", color: "var(--oc-red-fg)" } : { background: "var(--oc-accent)", color: "white" }}
      >
        {pending && <Spinner className="size-4" />}
        {pending ? "Switching…" : enabled ? "Turn OFF" : "Turn ON"}
      </button>
      {error && (
        <p role="alert" className="text-sm" style={{ color: "var(--oc-red-fg)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
