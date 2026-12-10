import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { MerchantAnnouncementForm } from "@/components/MerchantAnnouncementForm";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { MERCHANT_TEMPLATE } from "@/lib/merchant-announcement-texts";

/** A new draft, pre-filled with the neutral merchant template. Saving creates a draft only. */
export default async function NewMerchantAnnouncementPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  return (
    <AdminShell
      title="New merchant announcement"
      subtitle="Pre-filled with the merchant template. Write your message over the [ ] line, then create the draft. Publishing is a separate step."
      actions={
        <Link href="/merchant-announcements" className="text-sm font-medium underline" style={{ color: "var(--oc-accent)" }}>
          Back to announcements
        </Link>
      }
    >
      <MerchantAnnouncementForm id={null} initial={MERCHANT_TEMPLATE} />
    </AdminShell>
  );
}
