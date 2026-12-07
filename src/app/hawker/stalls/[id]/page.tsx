import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { StallForm } from "@/components/hawker/StallForm";
import { ItemsList, QuickAddItems } from "@/components/hawker/ItemsEditor";
import { BackLink, Warning } from "@/components/hawker/ui";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { sgToday } from "@/lib/hawker";
import { loadStallWith } from "@/lib/hawker-data";

export default async function HawkerStallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadStallWith(supabase, id);
  if (!loaded.ok || !loaded.data) {
    return (
      <AdminShell title="Stall">
        <div className="mb-4">
          <BackLink href="/hawker">Back to centres</BackLink>
        </div>
        {loaded.ok ? (
          <Card>
            <EmptyState title="Stall not found" />
          </Card>
        ) : (
          <LoadError what="this stall" message={loaded.message} />
        )}
      </AdminShell>
    );
  }

  const { stall, centre, items, foods } = loaded.data;
  const noFood = items.filter((i) => !i.food_id).length;

  return (
    <AdminShell
      title={stall.name}
      subtitle={`${centre.name}${stall.unit_no ? ` · ${stall.unit_no}` : ""}`}
      actions={<StatusPill tone={stall.is_active ? "green" : "grey"}>{stall.is_active ? "Active" : "Off"}</StatusPill>}
    >
      <div className="mb-4">
        <BackLink href={`/hawker/centres/${centre.id}`}>Back to {centre.name}</BackLink>
      </div>

      <div className="space-y-6">
        {foods.length === 0 && (
          <Warning>There are no foods yet. Add some on the Foods tab first, so each item can be linked to a food picture.</Warning>
        )}
        {noFood > 0 && (
          <Warning>
            {noFood} item{noFood === 1 ? " has" : "s have"} no food picked. Customers find items through a food, so those won&apos;t show up.
          </Warning>
        )}

        <Card className="overflow-hidden">
          <h2 className="border-b px-4 py-3 text-base font-semibold" style={{ borderColor: "var(--oc-line)" }}>
            Items and prices ({items.length})
          </h2>
          <ItemsList stallId={stall.id} items={items} foods={foods} />
        </Card>

        <Card className="overflow-hidden">
          <h2 className="border-b px-4 py-3 text-base font-semibold" style={{ borderColor: "var(--oc-line)" }}>
            Quick add
          </h2>
          <QuickAddItems stallId={stall.id} foods={foods} today={sgToday()} />
        </Card>

        <Card className="p-4 sm:p-6">
          <h2 className="mb-4 text-base font-semibold">Stall details</h2>
          <StallForm centreId={centre.id} stall={stall} />
        </Card>
      </div>
    </AdminShell>
  );
}
