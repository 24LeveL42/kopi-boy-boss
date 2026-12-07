"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveHawkerFood } from "@/lib/hawker-actions";
import { hawkerFoodPhotoPath, nameKey, SUGGESTED_FOODS, validateFoodInput, type HawkerFood } from "@/lib/hawker";
import { KitchenPhotoField } from "../KitchenPhotoField";
import { field, fieldStyle, FormMessage, Label, SaveButton, soft, Switch } from "./ui";

interface Values {
  name: string;
  image_url: string;
  sort_order: string;
  is_active: boolean;
}

const toValues = (f: HawkerFood | null, nextSort = 0): Values => ({
  name: f?.name ?? "",
  image_url: f?.image_url ?? "",
  sort_order: String(f?.sort_order ?? nextSort),
  is_active: f?.is_active ?? true,
});

/** One food: add (food null) or edit. Pictures upload to kitchen-photos/hawker-foods/ (public, so customers see them). */
function FoodForm({ food, nextSort }: { food: HawkerFood | null; nextSort: number }) {
  const router = useRouter();
  const [v, setV] = useState<Values>(() => toValues(food, nextSort));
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
    const checked = validateFoodInput(v);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    startTransition(async () => {
      try {
        const result = await saveHawkerFood(food?.id ?? null, v);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        if (food) {
          setNotice("Saved.");
        } else {
          setNotice(`Added ${checked.value.name}.`);
          setV(toValues(null, nextSort + 10));
        }
        router.refresh();
      } catch {
        setError("Not saved: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  return (
    <form onSubmit={save} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <label className="block">
          <Label>Name</Label>
          <input value={v.name} onChange={(e) => set("name", e.target.value)} className={field} style={fieldStyle} required maxLength={60} />
        </label>
        <label className="block">
          <Label hint="(low first)">Sort order</Label>
          <input type="number" step={1} value={v.sort_order} onChange={(e) => set("sort_order", e.target.value)} className={field} style={fieldStyle} />
        </label>
      </div>
      <KitchenPhotoField kitchenId="" label="Picture" value={v.image_url} onChange={(url) => set("image_url", url)} uploadPath={hawkerFoodPhotoPath} disabled={pending} />
      <Switch checked={v.is_active} onChange={(on) => set("is_active", on)} label="Active (shown to customers)" />
      <FormMessage error={error} notice={notice} />
      <SaveButton pending={pending}>{food ? "Save food" : "Add food"}</SaveButton>
    </form>
  );
}

export function FoodsEditor({ foods }: { foods: (HawkerFood & { itemCount: number })[] }) {
  const nextSort = foods.length ? Math.max(...foods.map((f) => f.sort_order)) + 10 : 10;
  const have = new Set(foods.map((f) => nameKey(f.name)));
  const missing = SUGGESTED_FOODS.filter((n) => !have.has(nameKey(n)));

  return (
    <div className="space-y-6">
      <section className="rounded-[14px] border p-4" style={{ background: "var(--oc-card)", borderColor: "var(--oc-line)" }}>
        <h2 className="mb-3 text-base font-semibold">Add a food</h2>
        {missing.length > 0 && (
          <p className="mb-3 text-xs" style={soft}>
            Suggested (not added): {missing.join(", ")}.
          </p>
        )}
        <FoodForm food={null} nextSort={nextSort} />
      </section>

      {foods.length === 0 ? (
        <p className="rounded-[14px] border px-4 py-8 text-center text-sm" style={{ ...soft, background: "var(--oc-card)", borderColor: "var(--oc-line)" }}>
          No foods yet. Customers pick a food first, so add a few before making a centre live.
        </p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {foods.map((f) => (
            <li
              key={`${f.id}:${f.name}:${f.image_url}:${f.sort_order}:${f.is_active}`}
              className="rounded-[14px] border p-4"
              style={{ background: "var(--oc-card)", borderColor: "var(--oc-line)", opacity: f.is_active ? 1 : 0.8 }}
            >
              <p className="mb-2 text-xs" style={soft}>
                {f.is_active ? "Active" : "Off"} · used by {f.itemCount} item{f.itemCount === 1 ? "" : "s"}
              </p>
              <FoodForm food={f} nextSort={nextSort} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
