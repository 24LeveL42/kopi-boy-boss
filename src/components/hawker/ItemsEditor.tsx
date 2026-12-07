"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addHawkerItems, deleteHawkerItem, updateHawkerItem } from "@/lib/hawker-actions";
import {
  centsToInput,
  formatPrice,
  isBlankItemRow,
  PRICE_TYPE_LABEL,
  PRICE_TYPES,
  QUICK_ADD_ROWS,
  validateItemInput,
  type HawkerFood,
  type HawkerItem,
  type PriceType,
} from "@/lib/hawker";
import { Spinner } from "../Spinner";
import { field, fieldStyle, FormMessage, soft, Switch } from "./ui";

interface Row {
  name: string;
  food_id: string;
  price: string;
  price_type: PriceType;
  price_checked_on: string;
  is_available: boolean;
}

const blankRow = (today: string): Row => ({ name: "", food_id: "", price: "", price_type: "listed", price_checked_on: today, is_available: true });

function FoodSelect({ foods, value, onChange, label }: { foods: HawkerFood[]; value: string; onChange: (id: string) => void; label: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={field} style={fieldStyle}>
      <option value="">No food picked</option>
      {foods.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
          {f.is_active ? "" : " (off)"}
        </option>
      ))}
    </select>
  );
}

/** The fields of one item, laid out as a wrapping grid (one card per item on a phone). */
function RowFields({
  row,
  onChange,
  foods,
  n,
}: {
  row: Row;
  onChange: (patch: Partial<Row>) => void;
  foods: HawkerFood[];
  n: string;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-[minmax(10rem,2fr)_minmax(8rem,1.3fr)_6rem_7.5rem_9.5rem_auto]">
      <input
        value={row.name}
        onChange={(e) => onChange({ name: e.target.value })}
        placeholder="Item name"
        aria-label={`${n} item name`}
        maxLength={120}
        className={`${field} col-span-2 lg:col-span-1`}
        style={fieldStyle}
      />
      <FoodSelect foods={foods} value={row.food_id} onChange={(food_id) => onChange({ food_id })} label={`${n} food`} />
      <div className="relative">
        <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm" style={soft}>
          S$
        </span>
        <input
          value={row.price}
          onChange={(e) => onChange({ price: e.target.value })}
          inputMode="decimal"
          placeholder="0.00"
          aria-label={`${n} price in dollars`}
          className={`${field} pl-8`}
          style={fieldStyle}
        />
      </div>
      <select
        value={row.price_type}
        onChange={(e) => onChange({ price_type: e.target.value as PriceType })}
        aria-label={`${n} price type`}
        className={field}
        style={fieldStyle}
      >
        {PRICE_TYPES.map((t) => (
          <option key={t} value={t}>
            {PRICE_TYPE_LABEL[t]}
          </option>
        ))}
      </select>
      <input
        type="date"
        value={row.price_checked_on}
        onChange={(e) => onChange({ price_checked_on: e.target.value })}
        aria-label={`${n} price checked on`}
        className={field}
        style={fieldStyle}
      />
      <div className="col-span-2 flex items-center lg:col-span-1">
        <Switch checked={row.is_available} onChange={(is_available) => onChange({ is_available })} label="Available" />
      </div>
    </div>
  );
}

function toRow(item: HawkerItem): Row {
  return {
    name: item.name,
    food_id: item.food_id ?? "",
    price: centsToInput(item.price_cents),
    price_type: item.price_type,
    price_checked_on: item.price_checked_on ?? "",
    is_available: item.is_available,
  };
}

function ExistingItem({ stallId, item, foods }: { stallId: string; item: HawkerItem; foods: HawkerFood[] }) {
  const router = useRouter();
  const [row, setRow] = useState<Row>(() => toRow(item));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const dirty = JSON.stringify(row) !== JSON.stringify(toRow(item));

  function run(fn: () => Promise<{ ok: boolean; message?: string }>, done: string) {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      try {
        const result = await fn();
        if (!result.ok) {
          setError(result.message ?? "Not saved.");
          return;
        }
        setNotice(done);
        router.refresh();
      } catch {
        setError("Your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  function save() {
    const checked = validateItemInput(row);
    if (!checked.ok) {
      setError(checked.message);
      return;
    }
    run(() => updateHawkerItem(stallId, item.id, row), "Saved.");
  }

  function remove() {
    if (!window.confirm(`Delete "${item.name}"? This can't be undone. (To hide it for now, untick Available instead.)`)) return;
    run(() => deleteHawkerItem(stallId, item.id), "Deleted.");
  }

  return (
    <li className="space-y-2 border-b px-4 py-3 last:border-b-0" style={{ borderColor: "var(--oc-line)", opacity: item.is_available ? 1 : 0.75 }}>
      <RowFields row={row} onChange={(patch) => setRow((cur) => ({ ...cur, ...patch }))} foods={foods} n={item.name} />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={pending || !dirty}
          className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
          style={{ background: "var(--oc-accent)" }}
        >
          {pending && <Spinner className="size-3.5" />}
          Save
        </button>
        <button type="button" onClick={remove} disabled={pending} className="text-sm underline disabled:opacity-50" style={{ color: "var(--oc-red-fg)" }}>
          Delete
        </button>
        <span className="text-xs" style={soft}>
          {formatPrice(item.price_cents)}
          {item.price_type === "estimate" ? " (estimate)" : ""}
          {item.is_available ? "" : " · sold out / unavailable"}
        </span>
        {error && (
          <span role="alert" className="text-sm" style={{ color: "var(--oc-red-fg)" }}>
            {error}
          </span>
        )}
        {notice && !dirty && (
          <span role="status" className="text-sm" style={{ color: "var(--oc-green-fg)" }}>
            {notice}
          </span>
        )}
      </div>
    </li>
  );
}

export function ItemsList({ stallId, items, foods }: { stallId: string; items: HawkerItem[]; foods: HawkerFood[] }) {
  if (items.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm" style={soft}>
        No items yet. Use the quick-add rows below.
      </p>
    );
  }
  return (
    <ul>
      {items.map((item) => (
        // key includes the saved values, so a refresh after saving resets the row to what the database holds
        <ExistingItem key={`${item.id}:${item.name}:${item.price_cents}:${item.price_type}:${item.price_checked_on}:${item.is_available}:${item.food_id}`} stallId={stallId} item={item} foods={foods} />
      ))}
    </ul>
  );
}

/** Ten blank rows (more on request); every filled row is saved in one go, blank rows are skipped. */
export function QuickAddItems({ stallId, foods, today }: { stallId: string; foods: HawkerFood[]; today: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(() => Array.from({ length: QUICK_ADD_ROWS }, () => blankRow(today)));
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const filled = rows.filter((r) => !isBlankItemRow(r)).length;

  function update(i: number, patch: Partial<Row>) {
    setError(null);
    setNotice(null);
    setRows((cur) => cur.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    for (let i = 0; i < rows.length; i++) {
      if (isBlankItemRow(rows[i])) continue;
      const checked = validateItemInput(rows[i]);
      if (!checked.ok) {
        setError(`Row ${i + 1}: ${checked.message}`);
        return;
      }
    }
    if (filled === 0) {
      setError("Type at least one item name and price.");
      return;
    }
    startTransition(async () => {
      try {
        const result = await addHawkerItems(stallId, rows);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setNotice(`Added ${result.added} item${result.added === 1 ? "" : "s"}.`);
        setRows(Array.from({ length: QUICK_ADD_ROWS }, () => blankRow(today)));
        router.refresh();
      } catch {
        setError("Not saved: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  return (
    <form onSubmit={save}>
      <ol>
        {rows.map((row, i) => (
          <li key={i} className="flex gap-2 border-b px-4 py-2.5" style={{ borderColor: "var(--oc-line)" }}>
            <span className="w-5 shrink-0 pt-2 text-right text-xs" style={soft}>
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <RowFields row={row} onChange={(patch) => update(i, patch)} foods={foods} n={`Row ${i + 1}`} />
            </div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <button
          type="submit"
          disabled={pending || filled === 0}
          className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          style={{ background: "var(--oc-accent)" }}
        >
          {pending && <Spinner className="size-4" />}
          {pending ? "Saving…" : `Save ${filled} item${filled === 1 ? "" : "s"}`}
        </button>
        <button
          type="button"
          onClick={() => setRows((cur) => [...cur, ...Array.from({ length: QUICK_ADD_ROWS }, () => blankRow(today))])}
          disabled={pending || rows.length >= QUICK_ADD_ROWS * 5}
          className="rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50"
          style={{ borderColor: "var(--oc-line)" }}
        >
          Add {QUICK_ADD_ROWS} more rows
        </button>
        <span className="text-xs" style={soft}>
          Blank rows are skipped. Price in dollars, like 4.50.
        </span>
      </div>
      <div className="px-4 pb-3">
        <FormMessage error={error} notice={notice} />
      </div>
    </form>
  );
}
