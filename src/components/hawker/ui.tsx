import Link from "next/link";
import { Spinner } from "../Spinner";

/** Form styles shared by the hawker screens (same look as the other Boss forms). */
export const field = "w-full rounded-lg border px-3 py-2 text-sm outline-none focus:border-[var(--oc-accent)] disabled:opacity-60";
export const fieldStyle = { borderColor: "var(--oc-line)", background: "var(--oc-bg)", color: "var(--oc-text)" };
export const soft = { color: "var(--oc-text-soft)" };

export function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <span className="mb-1 block text-sm font-medium" style={{ color: "var(--oc-text)" }}>
      {children}
      {hint && (
        <span className="ml-1 font-normal" style={soft}>
          {hint}
        </span>
      )}
    </span>
  );
}

/** A labelled on/off checkbox, big enough to tap on a phone. */
export function Switch({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className={`inline-flex cursor-pointer items-center gap-2 text-sm ${disabled ? "opacity-60" : ""}`}>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-5 accent-[var(--oc-accent)]"
      />
      <span>{label}</span>
    </label>
  );
}

export function SaveButton({ pending, children, pendingLabel = "Saving…" }: { pending: boolean; children: React.ReactNode; pendingLabel?: string }) {
  return (
    <button
      type="submit"
      disabled={pending}
      className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      style={{ background: "var(--oc-accent)" }}
    >
      {pending && <Spinner className="size-4" />}
      {pending ? pendingLabel : children}
    </button>
  );
}

export function FormMessage({ error, notice }: { error?: string | null; notice?: string | null }) {
  if (error) {
    return (
      <p role="alert" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--oc-red-bg)", color: "var(--oc-red-fg)" }}>
        {error}
      </p>
    );
  }
  if (notice) {
    return (
      <p role="status" className="rounded-lg px-3 py-2 text-sm" style={{ background: "var(--oc-green-bg)", color: "var(--oc-green-fg)" }}>
        {notice}
      </p>
    );
  }
  return null;
}

export function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-[14px] px-4 py-3 text-sm" style={{ background: "var(--oc-amber-bg)", color: "var(--oc-amber-fg)" }}>
      {children}
    </p>
  );
}

export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="text-sm font-medium underline" style={{ color: "var(--oc-accent)" }}>
      {children}
    </Link>
  );
}

const TABS = [
  { href: "/hawker", label: "Centres" },
  { href: "/hawker/foods", label: "Foods" },
  { href: "/hawker/waitlist", label: "Waitlist" },
  { href: "/hawker/import", label: "Bulk import" },
];

/** Tabs across the hawker screens. */
export function HawkerTabs({ current }: { current: string }) {
  return (
    <nav className="mb-4 flex flex-wrap gap-2" aria-label="Hawker screens">
      {TABS.map((t) => {
        const active = t.href === current;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className="rounded-full border px-3 py-1.5 text-sm font-medium"
            style={
              active
                ? { background: "var(--oc-accent)", borderColor: "var(--oc-accent)", color: "white" }
                : { background: "var(--oc-card)", borderColor: "var(--oc-line)", color: "var(--oc-text)" }
            }
          >
            {t.label}
          </Link>
        );
      })}
      <Link href="/settings" className="ml-auto self-center text-sm underline" style={soft}>
        Customer switch: Platform settings
      </Link>
    </nav>
  );
}
