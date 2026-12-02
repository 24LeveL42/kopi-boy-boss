import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { Cell, DataTable, type TableRow } from "@/components/ops/DataTable";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { audienceLabel, formatDay, formatWhen, loadAnnouncementsWith, STATUS_LABEL, type AnnouncementStatus } from "@/lib/rider-announcements";

const TONE: Record<AnnouncementStatus, "amber" | "green" | "grey"> = { draft: "amber", published: "green", archived: "grey" };

const COLUMNS = [
  { label: "Announcement" },
  { label: "Status" },
  { label: "Audience" },
  { label: "Send on" },
  { label: "Acknowledged", align: "right" as const },
];

export default async function RiderAnnouncementsPage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadAnnouncementsWith(supabase);
  const rows: TableRow[] = (loaded.ok ? loaded.data : []).map((a) => ({
    id: a.id,
    rowHref: `/rider-announcements/${a.id}`,
    muted: a.status === "archived",
    search: [a.title, a.test_area, STATUS_LABEL[a.status], audienceLabel(a)],
    cells: [
      <Link key="t" href={`/rider-announcements/${a.id}`} className="block min-w-0">
        <Cell
          main={a.title}
          sub={`${a.test_area ?? "No test area"} · test ${formatDay(a.test_start)} to ${formatDay(a.test_end)}`}
        />
      </Link>,
      <div key="s">
        <StatusPill tone={TONE[a.status]}>{STATUS_LABEL[a.status]}</StatusPill>
        {a.published_at && (
          <p className="mt-1 text-xs" style={{ color: "var(--oc-text-soft)" }}>
            {formatWhen(a.published_at)}
          </p>
        )}
      </div>,
      <span key="a" className="text-sm">{audienceLabel(a)}</span>,
      <span key="d" className="text-sm">{formatDay(a.send_on)}</span>,
      <span key="k" className="text-sm">{a.status === "draft" ? "—" : a.ackCount}</span>,
    ],
  }));

  return (
    <AdminShell
      title="Rider Announcements"
      subtitle="Write an announcement, publish it to riders in the Partner app, then send each rider the WhatsApp message by hand. Nothing is ever sent automatically."
      actions={
        <Link href="/rider-announcements/new" className="rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: "var(--oc-accent)" }}>
          New announcement
        </Link>
      }
    >
      {!loaded.ok && <LoadError what="rider announcements" message={loaded.message} />}
      <Card className="overflow-hidden">
        <DataTable
          columns={COLUMNS}
          rows={rows}
          noun="announcements"
          searchPlaceholder="Search title, area, status or audience…"
          empty={<EmptyState title="No announcements yet">Use New announcement to start from the approved launch-testing texts.</EmptyState>}
        />
      </Card>
    </AdminShell>
  );
}
