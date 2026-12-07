import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Card } from "@/components/ops/EmptyState";
import { CentreForm } from "@/components/hawker/CentreForm";
import { BackLink } from "@/components/hawker/ui";
import { getViewer, hasAdminRole } from "@/lib/require-admin";

export default async function NewHawkerCentrePage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  return (
    <AdminShell title="Add hawker centre" subtitle="It starts hidden. Add stalls and prices, then switch it live.">
      <div className="mb-4">
        <BackLink href="/hawker">Back to centres</BackLink>
      </div>
      <Card className="p-4 sm:p-6">
        <CentreForm centre={null} hasStalls={false} />
      </Card>
    </AdminShell>
  );
}
