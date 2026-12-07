import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { LoadError } from "@/components/ops/EmptyState";
import { FoodsEditor } from "@/components/hawker/FoodsEditor";
import { HawkerTabs } from "@/components/hawker/ui";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { loadFoodsWith } from "@/lib/hawker-data";

export default async function HawkerFoodsPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadFoodsWith(supabase);

  return (
    <AdminShell title="Hawker foods" subtitle="The food pictures customers tap first (chicken rice, laksa…). Switch a food off instead of deleting it.">
      <HawkerTabs current="/hawker/foods" />
      {loaded.ok ? <FoodsEditor foods={loaded.data} /> : <LoadError what="hawker foods" message={loaded.message} />}
    </AdminShell>
  );
}
