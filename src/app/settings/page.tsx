import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Card, LoadError } from "@/components/ops/EmptyState";
import { HawkerFeatureToggle } from "@/components/hawker/HawkerFeatureToggle";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { formatWhen } from "@/lib/hawker";
import { loadHawkerFlagWith } from "@/lib/hawker-data";

export default async function SettingsPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const flag = await loadHawkerFlagWith(supabase);
  const enabled = flag.ok && flag.data?.enabled === true;

  return (
    <AdminShell title="Platform Settings" subtitle="Global toggles and configuration for Kopi Boy.">
      {!flag.ok && <LoadError what="the hawker switch" message={flag.message} />}
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-xl">
            <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
              Hawker category visible to customers
              {flag.ok && flag.data && (
                <span
                  className="rounded-full px-3 py-1 text-sm font-bold tracking-wide"
                  style={enabled ? { background: "var(--oc-green-bg)", color: "var(--oc-green-fg)" } : { background: "var(--oc-grey-bg)", color: "var(--oc-grey-fg)" }}
                  aria-label={`Hawker category is ${enabled ? "on" : "off"}`}
                >
                  {enabled ? "ON" : "OFF"}
                </span>
              )}
            </h2>
            <p className="mt-1 text-sm" style={{ color: "var(--oc-text-soft)" }}>
              {enabled
                ? "Customers can open the Hawker category and browse live centres."
                : "Customers don't see the hawker centres. Turn it on once some centres are live with stalls and prices."}
            </p>
            {flag.ok && flag.data?.updated_at && (
              <p className="mt-1 text-xs" style={{ color: "var(--oc-text-soft)" }}>
                Last changed {formatWhen(flag.data.updated_at)}
              </p>
            )}
            {flag.ok && !flag.data && (
              <p className="mt-2 text-sm" style={{ color: "var(--oc-red-fg)" }}>
                The switch row is missing. docs/supabase-hawker-schema.sql adds it.
              </p>
            )}
          </div>
          {flag.ok && flag.data && <HawkerFeatureToggle enabled={enabled} />}
        </div>
      </Card>
    </AdminShell>
  );
}
