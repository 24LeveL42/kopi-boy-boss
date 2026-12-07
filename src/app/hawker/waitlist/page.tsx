import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Cell, DataTable, type TableRow } from "@/components/ops/DataTable";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { HawkerTabs } from "@/components/hawker/ui";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { formatWhen } from "@/lib/hawker";
import { loadWaitlistWith } from "@/lib/hawker-data";

const COLUMNS = [{ label: "Postal code" }, { label: "Joined" }];

export default async function HawkerWaitlistPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadWaitlistWith(supabase);
  const rows: TableRow[] = (loaded.ok ? loaded.data : []).map((w) => ({
    id: w.id,
    search: [w.postal_code, w.postal_code.slice(0, 2), w.note],
    cells: [
      <Cell key="p" main={w.postal_code} sub={w.note ?? `Postal sector ${w.postal_code.slice(0, 2)}`} />,
      <span key="d" className="text-sm">{formatWhen(w.created_at)}</span>,
    ],
  }));

  return (
    <AdminShell title="Hawker waitlist" subtitle="Customers who asked to be told when hawker ordering reaches their area. Read only.">
      <HawkerTabs current="/hawker/waitlist" />
      {!loaded.ok && <LoadError what="the waitlist" message={loaded.message} />}
      <Card className="overflow-hidden">
        <DataTable
          columns={COLUMNS}
          rows={rows}
          noun="waitlist entries"
          searchPlaceholder="Search postal code or sector…"
          empty={<EmptyState title="Nobody on the waitlist yet" />}
        />
      </Card>
    </AdminShell>
  );
}
