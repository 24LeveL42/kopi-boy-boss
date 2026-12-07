import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { CentreForm } from "@/components/hawker/CentreForm";
import { StallForm } from "@/components/hawker/StallForm";
import { BackLink, Warning } from "@/components/hawker/ui";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { CENTRE_TYPE_LABEL, formatWhen, hoursSummary } from "@/lib/hawker";
import { loadCentreWith } from "@/lib/hawker-data";

const soft = { color: "var(--oc-text-soft)" };

export default async function HawkerCentrePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadCentreWith(supabase, id);
  if (!loaded.ok || !loaded.data) {
    return (
      <AdminShell title="Hawker centre">
        <div className="mb-4">
          <BackLink href="/hawker">Back to centres</BackLink>
        </div>
        {loaded.ok ? (
          <Card>
            <EmptyState title="Centre not found">It may not exist, or Boss can&apos;t see hidden centres yet (docs/supabase-hawker-admin.sql).</EmptyState>
          </Card>
        ) : (
          <LoadError what="this centre" message={loaded.message} />
        )}
      </AdminShell>
    );
  }

  const { centre, stalls } = loaded.data;
  const activeStalls = stalls.filter((s) => s.is_active).length;

  return (
    <AdminShell
      title={centre.name}
      subtitle={`${CENTRE_TYPE_LABEL[centre.centre_type]} · ${centre.source ?? "manual"} · last saved ${formatWhen(centre.updated_at)}`}
      actions={<StatusPill tone={centre.is_live ? "green" : "grey"}>{centre.is_live ? "Live" : "Hidden"}</StatusPill>}
    >
      <div className="mb-4">
        <BackLink href="/hawker">Back to centres</BackLink>
      </div>
      {activeStalls === 0 && (
        <div className="mb-4">
          <Warning>
            {stalls.length === 0 ? "This centre has no stalls yet." : "Every stall here is switched off."} Customers would see nothing here even
            when it is live.
          </Warning>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card className="p-4 sm:p-6">
          <h2 className="mb-4 text-base font-semibold">Centre details</h2>
          <CentreForm centre={centre} hasStalls={activeStalls > 0} />
        </Card>

        <div className="space-y-6">
          <Card className="overflow-hidden">
            <h2 className="border-b px-4 py-3 text-base font-semibold" style={{ borderColor: "var(--oc-line)" }}>
              Stalls ({stalls.length})
            </h2>
            {stalls.length === 0 ? (
              <EmptyState title="No stalls yet">Add the first stall below.</EmptyState>
            ) : (
              <ul>
                {stalls.map((s) => (
                  <li key={s.id} className="border-b last:border-b-0" style={{ borderColor: "var(--oc-line)" }}>
                    <Link href={`/hawker/stalls/${s.id}`} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-[var(--oc-bg)]">
                      <span className="min-w-0">
                        <span className="block font-medium">
                          {s.name}
                          {s.unit_no && <span style={soft}> · {s.unit_no}</span>}
                        </span>
                        <span className="block text-xs" style={soft}>
                          {s.itemCount} item{s.itemCount === 1 ? "" : "s"} · {hoursSummary(s.opening_hours, "Centre hours")}
                        </span>
                      </span>
                      <span className="flex shrink-0 gap-1.5">
                        {s.itemCount === 0 && <StatusPill tone="amber">No items</StatusPill>}
                        <StatusPill tone={s.is_active ? "green" : "grey"}>{s.is_active ? "Active" : "Off"}</StatusPill>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="p-4 sm:p-6">
            <h2 className="mb-4 text-base font-semibold">Add a stall</h2>
            <StallForm centreId={centre.id} stall={null} />
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}
