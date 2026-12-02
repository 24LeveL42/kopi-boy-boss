import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { RiderAnnouncementForm } from "@/components/RiderAnnouncementForm";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { FIRST_ANNOUNCEMENT } from "@/lib/rider-announcement-texts";

/** A new draft, pre-filled with the approved launch-testing texts. Saving creates a draft only. */
export default async function NewRiderAnnouncementPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  return (
    <AdminShell
      title="New rider announcement"
      subtitle="Pre-filled with the approved texts. Edit if needed, then create the draft. Publishing is a separate step."
      actions={
        <Link href="/rider-announcements" className="text-sm font-medium underline" style={{ color: "var(--oc-accent)" }}>
          Back to announcements
        </Link>
      }
    >
      <RiderAnnouncementForm id={null} initial={FIRST_ANNOUNCEMENT} />
    </AdminShell>
  );
}
