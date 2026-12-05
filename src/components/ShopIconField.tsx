"use client";

import { useId, useState, useTransition } from "react";
import { saveKitchenLogo } from "@/lib/actions";
import { useKitchenPhotoUpload } from "./KitchenPhotoField";
import { Spinner } from "./Spinner";

/**
 * The shop icon (kitchens.logo_image): a small square picture the Customer
 * app shows instead of the banner. Unlike the banner it saves straight away,
 * on its own (saveKitchenLogo: that one column, stale-edit check, read back
 * after saving). Upload/Change uploads to kitchen-photos at <kitchenId>/hq/
 * exactly like the banner; Remove saves null (the app falls back to the banner).
 */
export function ShopIconField({
  kitchenId,
  initialLogo,
  loadedUpdatedAt,
  onSaved,
  disabled,
}: {
  kitchenId: string;
  initialLogo: string | null;
  /** The kitchen's updated_at as the edit form holds it, shared with the profile Save. */
  loadedUpdatedAt: string;
  /** Called with the kitchen's new updated_at, so the profile Save doesn't go stale. */
  onSaved: (updatedAt: string) => void;
  disabled?: boolean;
}) {
  const inputId = useId();
  const [logo, setLogo] = useState(initialLogo);
  const [saving, startSaving] = useTransition();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { upload, uploading, error: uploadError, setError: setUploadError } = useKitchenPhotoUpload(kitchenId, save);

  function save(next: string | null) {
    setUploadError(null);
    setSaveError(null);
    setNotice(null);
    startSaving(async () => {
      try {
        const result = await saveKitchenLogo(kitchenId, loadedUpdatedAt, next);
        if (result.ok) {
          setLogo(result.logoImage);
          setStale(false);
          onSaved(result.updatedAt);
          setNotice(result.logoImage ? "Shop icon saved." : "Shop icon removed. The Customer app shows the kitchen photo instead.");
        } else {
          setSaveError(result.message);
          setStale(result.stale === true);
        }
      } catch {
        setSaveError("Not saved: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  const busy = disabled || uploading || saving;
  const error = uploadError ?? saveError;

  return (
    <div className="space-y-2">
      <span className="block text-xs font-medium" style={{ color: "var(--oc-text-soft)" }}>
        Shop icon
      </span>
      <div className="flex items-center gap-3">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- user-uploaded Supabase Storage URL, not a static asset
          <img src={logo} alt="Shop icon" className="size-16 shrink-0 rounded-lg border object-cover" style={{ borderColor: "var(--oc-line)" }} />
        ) : (
          <span
            className="flex size-16 shrink-0 items-center justify-center rounded-lg border text-center text-[11px]"
            style={{ borderColor: "var(--oc-line)", color: "var(--oc-text-soft)" }}
          >
            No icon
          </span>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label
            htmlFor={inputId}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium ${busy ? "pointer-events-none opacity-50" : ""}`}
            style={{ borderColor: "var(--oc-line)", color: "var(--oc-text)" }}
          >
            {(uploading || saving) && <Spinner className="size-3.5" />}
            {uploading ? "Uploading…" : saving ? "Saving…" : logo ? "Change" : "Upload"}
          </label>
          <input
            id={inputId}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            disabled={busy}
            onChange={upload}
          />
          {logo && (
            <button
              type="button"
              disabled={busy}
              onClick={() => save(null)}
              className="text-sm underline disabled:opacity-50"
              style={{ color: "var(--oc-text-soft)" }}
            >
              Remove
            </button>
          )}
        </div>
      </div>
      <p className="text-xs" style={{ color: "var(--oc-text-soft)" }}>
        Square picture, saved straight away. Without one, the Customer app shows the kitchen photo.
      </p>
      {error && (
        <div role="alert" className="text-sm" style={{ color: "var(--oc-red-fg)" }}>
          <p>{error}</p>
          {stale && (
            <button type="button" onClick={() => window.location.reload()} className="font-semibold underline">
              Reload the page
            </button>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="text-sm" style={{ color: "var(--oc-green-fg)" }}>
          {notice}
        </p>
      )}
    </div>
  );
}
