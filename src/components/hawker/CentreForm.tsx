"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveHawkerCentre } from "@/lib/hawker-actions";
import {
  CENTRE_TYPE_LABEL,
  CENTRE_TYPES,
  hoursToForm,
  LIMIT_DEFAULT_M,
  LIMIT_MAX_M,
  LIMIT_MIN_M,
  validateCentreInput,
  type CentreType,
  type HawkerCentre,
  type HoursForm,
} from "@/lib/hawker";
import { HoursEditor } from "./HoursEditor";
import { field, fieldStyle, FormMessage, Label, SaveButton, soft, Switch } from "./ui";

interface Values {
  name: string;
  address: string;
  postal_code: string;
  lat: string;
  lng: string;
  centre_type: CentreType;
  delivery_limit_m: string;
  is_live: boolean;
  opening_hours: HoursForm;
}

function initialValues(c: HawkerCentre | null): Values {
  return {
    name: c?.name ?? "",
    address: c?.address ?? "",
    postal_code: c?.postal_code ?? "",
    lat: c ? String(c.lat) : "",
    lng: c ? String(c.lng) : "",
    centre_type: c?.centre_type ?? "nea",
    delivery_limit_m: String(c?.delivery_limit_m ?? LIMIT_DEFAULT_M),
    is_live: c?.is_live ?? false,
    opening_hours: hoursToForm(c?.opening_hours ?? null),
  };
}

/** Add (centre null) or edit a hawker centre. New centres start hidden (live switch OFF). */
export function CentreForm({ centre, hasStalls }: { centre: HawkerCentre | null; hasStalls: boolean }) {
  const router = useRouter();
  const [v, setV] = useState<Values>(() => initialValues(centre));
  const [loadedAt, setLoadedAt] = useState(centre?.updated_at ?? null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function set<K extends keyof Values>(key: K, value: Values[K]) {
    setError(null);
    setNotice(null);
    setV((cur) => ({ ...cur, [key]: value }));
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    const checked = validateCentreInput(v);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    if (checked.value.is_live && !centre?.is_live && !hasStalls) {
      if (!window.confirm("This centre has no stalls yet. Customers would see an empty centre. Make it live anyway?")) return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await saveHawkerCentre(centre?.id ?? null, loadedAt, v);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        if (centre) {
          setLoadedAt(result.updatedAt ?? loadedAt);
          setNotice("Centre saved.");
          router.refresh();
        } else {
          router.push(`/hawker/centres/${result.id}`);
        }
      } catch {
        setError("Not saved: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <Label>Name</Label>
          <input value={v.name} onChange={(e) => set("name", e.target.value)} className={field} style={fieldStyle} required maxLength={120} />
        </label>
        <label className="block sm:col-span-2">
          <Label hint="(optional)">Address</Label>
          <input value={v.address} onChange={(e) => set("address", e.target.value)} className={field} style={fieldStyle} maxLength={200} />
        </label>
        <label className="block">
          <Label hint="(6 digits, optional)">Postal code</Label>
          <input
            value={v.postal_code}
            onChange={(e) => set("postal_code", e.target.value)}
            inputMode="numeric"
            maxLength={6}
            className={field}
            style={fieldStyle}
          />
        </label>
        <label className="block">
          <Label>Centre type</Label>
          <select value={v.centre_type} onChange={(e) => set("centre_type", e.target.value as CentreType)} className={field} style={fieldStyle}>
            {CENTRE_TYPES.map((t) => (
              <option key={t} value={t}>
                {CENTRE_TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <Label hint="(e.g. 1.3069)">Latitude</Label>
          <input value={v.lat} onChange={(e) => set("lat", e.target.value)} inputMode="decimal" className={field} style={fieldStyle} required />
        </label>
        <label className="block">
          <Label hint="(e.g. 103.8004)">Longitude</Label>
          <input value={v.lng} onChange={(e) => set("lng", e.target.value)} inputMode="decimal" className={field} style={fieldStyle} required />
        </label>
        <label className="block">
          <Label hint={`(${LIMIT_MIN_M} to ${LIMIT_MAX_M} m)`}>Delivery limit in metres</Label>
          <input
            type="number"
            min={LIMIT_MIN_M}
            max={LIMIT_MAX_M}
            step={50}
            value={v.delivery_limit_m}
            onChange={(e) => set("delivery_limit_m", e.target.value)}
            className={field}
            style={fieldStyle}
            required
          />
        </label>
        {centre?.cooked_food_stalls != null && (
          <div className="block">
            <Label>NEA cooked food stalls</Label>
            <p className="py-2 text-sm" style={soft}>
              {centre.cooked_food_stalls} (from NEA data, read only)
            </p>
          </div>
        )}
      </div>

      <HoursEditor value={v.opening_hours} onChange={(h) => set("opening_hours", h)} unknownLabel="Hours unknown" />

      <div className="rounded-lg border p-3" style={{ borderColor: "var(--oc-line)" }}>
        <Switch checked={v.is_live} onChange={(on) => set("is_live", on)} label={<strong>Live: customers can see this centre</strong>} />
        <p className="mt-1 text-xs" style={soft}>
          Customers only see live centres, and only when the Hawker category switch in Platform settings is ON.
        </p>
      </div>

      <FormMessage error={error} notice={notice} />
      <SaveButton pending={pending}>{centre ? "Save centre" : "Add centre"}</SaveButton>
    </form>
  );
}
