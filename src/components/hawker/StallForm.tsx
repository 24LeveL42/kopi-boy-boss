"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveHawkerStall } from "@/lib/hawker-actions";
import { hoursToForm, validateStallInput, type HawkerStall, type HoursForm } from "@/lib/hawker";
import { HoursEditor } from "./HoursEditor";
import { field, fieldStyle, FormMessage, Label, SaveButton, Switch } from "./ui";

interface Values {
  name: string;
  unit_no: string;
  is_active: boolean;
  opening_hours: HoursForm;
}

const blank = (): Values => ({ name: "", unit_no: "", is_active: true, opening_hours: hoursToForm(null) });

/**
 * Add a stall to a centre (stall null: the form clears after each add, so
 * several stalls go in quickly) or edit one. Stalls are switched off, never deleted.
 */
export function StallForm({ centreId, stall }: { centreId: string; stall: HawkerStall | null }) {
  const router = useRouter();
  const [v, setV] = useState<Values>(() =>
    stall
      ? { name: stall.name, unit_no: stall.unit_no ?? "", is_active: stall.is_active, opening_hours: hoursToForm(stall.opening_hours) }
      : blank(),
  );
  const [loadedAt, setLoadedAt] = useState(stall?.updated_at ?? null);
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
    const checked = validateStallInput(v);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    setError(null);
    startTransition(async () => {
      try {
        const result = await saveHawkerStall(centreId, stall?.id ?? null, loadedAt, v);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        if (stall) {
          setLoadedAt(result.updatedAt ?? loadedAt);
          setNotice("Stall saved.");
        } else {
          setNotice(`Added ${checked.value.name}.`);
          setV(blank());
        }
        router.refresh();
      } catch {
        setError("Not saved: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <label className="block">
          <Label>Stall name</Label>
          <input value={v.name} onChange={(e) => set("name", e.target.value)} className={field} style={fieldStyle} required maxLength={120} />
        </label>
        <label className="block">
          <Label hint="(optional)">Unit number</Label>
          <input value={v.unit_no} onChange={(e) => set("unit_no", e.target.value)} placeholder="#01-23" className={field} style={fieldStyle} maxLength={20} />
        </label>
      </div>
      <HoursEditor value={v.opening_hours} onChange={(h) => set("opening_hours", h)} unknownLabel="Same hours as the centre" />
      <Switch checked={v.is_active} onChange={(on) => set("is_active", on)} label="Active (customers can see this stall when the centre is live)" />
      <FormMessage error={error} notice={notice} />
      <SaveButton pending={pending}>{stall ? "Save stall" : "Add stall"}</SaveButton>
    </form>
  );
}
