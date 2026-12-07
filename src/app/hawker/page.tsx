import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Cell, DataTable, type TableRow } from "@/components/ops/DataTable";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { HawkerTabs } from "@/components/hawker/ui";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { CENTRE_TYPE_LABEL, hoursSummary } from "@/lib/hawker";
import { loadCentresWith, loadHawkerFlagWith } from "@/lib/hawker-data";

const COLUMNS = [
  { label: "Centre" },
  { label: "Type" },
  { label: "NEA stalls", align: "right" as const },
  { label: "Stalls in Boss" },
  { label: "Hours" },
  { label: "Customers" },
];

export default async function HawkerCentresPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const [loaded, flag] = await Promise.all([loadCentresWith(supabase), loadHawkerFlagWith(supabase)]);
  const centres = loaded.ok ? loaded.data : [];
  const live = centres.filter((c) => c.is_live).length;
  const liveWithoutStalls = centres.filter((c) => c.is_live && c.activeStallCount === 0).length;

  const rows: TableRow[] = centres.map((c) => ({
    id: c.id,
    rowHref: `/hawker/centres/${c.id}`,
    search: [c.name, c.address, c.postal_code, CENTRE_TYPE_LABEL[c.centre_type], c.is_live ? "live" : "hidden"],
    cells: [
      <Link key="n" href={`/hawker/centres/${c.id}`} className="block min-w-0">
        <Cell main={c.name} sub={[c.address, c.postal_code].filter(Boolean).join(" · ") || "No address"} />
      </Link>,
      <span key="t" className="text-sm">{CENTRE_TYPE_LABEL[c.centre_type]}</span>,
      <span key="nea" className="text-sm">{c.cooked_food_stalls ?? "—"}</span>,
      c.stallCount === 0 ? (
        <StatusPill key="s" tone="amber">No stalls yet</StatusPill>
      ) : (
        <span key="s" className="text-sm">
          {c.activeStallCount} active{c.stallCount > c.activeStallCount ? ` · ${c.stallCount - c.activeStallCount} off` : ""}
        </span>
      ),
      <span key="h" className="text-xs" style={{ color: "var(--oc-text-soft)" }}>{hoursSummary(c.opening_hours)}</span>,
      <StatusPill key="l" tone={c.is_live ? "green" : "grey"}>{c.is_live ? "Live" : "Hidden"}</StatusPill>,
    ],
  }));

  return (
    <AdminShell
      title="Hawker centres"
      subtitle="Centres, stalls and prices customers will browse in the Hawker category. New and imported centres start hidden."
      actions={
        <Link href="/hawker/centres/new" className="rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: "var(--oc-accent)" }}>
          Add centre
        </Link>
      }
    >
      <HawkerTabs current="/hawker" />
      {flag.ok && (
        <p className="mb-4 text-sm">
          Hawker category for customers:{" "}
          <StatusPill tone={flag.data?.enabled ? "green" : "grey"}>{flag.data?.enabled ? "ON" : "OFF"}</StatusPill>{" "}
          <span style={{ color: "var(--oc-text-soft)" }}>
            · {live} of {centres.length} centres live
          </span>
        </p>
      )}
      {liveWithoutStalls > 0 && (
        <p className="mb-4 rounded-[14px] px-4 py-3 text-sm" style={{ background: "var(--oc-amber-bg)", color: "var(--oc-amber-fg)" }}>
          {liveWithoutStalls} live centre{liveWithoutStalls === 1 ? " has" : "s have"} no active stalls, so customers would see nothing there.
        </p>
      )}
      {!loaded.ok && <LoadError what="hawker centres" message={loaded.message} />}
      {!flag.ok && <LoadError what="the hawker switch" message={flag.message} />}
      <Card className="overflow-hidden">
        <DataTable
          columns={COLUMNS}
          rows={rows}
          noun="centres"
          searchPlaceholder="Search name, address, postal code, live or hidden…"
          empty={
            <EmptyState title="No centres to show">
              Add one or use Bulk import. If you expected the 122 seeded centres, Boss can&apos;t see hidden centres yet: ask the owner to
              run docs/supabase-hawker-admin.sql.
            </EmptyState>
          }
        />
      </Card>
    </AdminShell>
  );
}
