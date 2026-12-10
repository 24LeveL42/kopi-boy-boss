import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Cell, DataTable, type TableRow } from "@/components/ops/DataTable";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { formatDay, formatWhen, STATUS_LABEL, type AnnouncementStatus } from "@/lib/rider-announcements";
import { loadMerchantAnnouncementsWith, merchantAudienceLabel } from "@/lib/merchant-announcements";

const TONE: Record<AnnouncementStatus, "amber" | "green" | "grey"> = { draft: "amber", published: "green", archived: "grey" };

const COLUMNS = [
  { label: "Announcement" },
  { label: "Status" },
  { label: "Audience" },
  { label: "Send on" },
  { label: "Dismissed", align: "right" as const },
];

export default async function MerchantAnnouncementsPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadMerchantAnnouncementsWith(supabase);
  const rows: TableRow[] = (loaded.ok ? loaded.data : []).map((a) => ({
    id: a.id,
    rowHref: `/merchant-announcements/${a.id}`,
    muted: a.status === "archived",
    search: [a.title, STATUS_LABEL[a.status], merchantAudienceLabel(a)],
    cells: [
      <Link key="t" href={`/merchant-announcements/${a.id}`} className="block min-w-0">
        <Cell main={a.title} sub={`Created ${formatWhen(a.created_at)}`} />
      </Link>,
      <div key="s">
        <StatusPill tone={TONE[a.status]}>{STATUS_LABEL[a.status]}</StatusPill>
        {a.published_at && (
          <p className="mt-1 text-xs" style={{ color: "var(--oc-text-soft)" }}>
            {formatWhen(a.published_at)}
          </p>
        )}
      </div>,
      <span key="a" className="text-sm">{merchantAudienceLabel(a)}</span>,
      <span key="d" className="text-sm">{formatDay(a.send_on)}</span>,
      <span key="k" className="text-sm">{a.status === "draft" ? "—" : a.dismissCount}</span>,
    ],
  }));

  return (
    <AdminShell
      title="Merchant Announcements"
      subtitle="Write an announcement, publish it to merchants in the Partner app, then send each merchant the WhatsApp message by hand. Nothing is ever sent automatically."
      actions={
        <Link href="/merchant-announcements/new" className="rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: "var(--oc-accent)" }}>
          New announcement
        </Link>
      }
    >
      {!loaded.ok && <LoadError what="merchant announcements" message={loaded.message} />}
      <Card className="overflow-hidden">
        <DataTable
          columns={COLUMNS}
          rows={rows}
          noun="announcements"
          searchPlaceholder="Search title, status or audience…"
          empty={<EmptyState title="No announcements yet">Use New announcement to start from the merchant template, signed Kumar.</EmptyState>}
        />
      </Card>
    </AdminShell>
  );
}
