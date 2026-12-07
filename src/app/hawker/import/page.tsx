import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { LoadError } from "@/components/ops/EmptyState";
import { CentresImport } from "@/components/hawker/CentresImport";
import { HawkerTabs } from "@/components/hawker/ui";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { loadCentreNamesWith } from "@/lib/hawker-data";

export default async function HawkerImportPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const names = await loadCentreNamesWith(supabase);

  return (
    <AdminShell title="Bulk import centres" subtitle="Paste CSV or choose a file. It is read in this browser only and never stored as a file.">
      <HawkerTabs current="/hawker/import" />
      {names.ok ? <CentresImport existingNames={names.data} /> : <LoadError what="existing centre names" message={names.message} />}
    </AdminShell>
  );
}
