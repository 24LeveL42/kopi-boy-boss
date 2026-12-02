import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { DataTable, type TableRow } from "@/components/ops/DataTable";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { RiderAnnouncementForm } from "@/components/RiderAnnouncementForm";
import { PartnerPagePreview, WhatsAppPreview } from "@/components/RiderAnnouncementPreview";
import { RiderAnnouncementStatusActions, SendOnWhatsApp, SentTick } from "@/components/RiderAnnouncementActions";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import {
  announcementLink,
  audienceLabel,
  formatDay,
  formatWhen,
  loadAnnouncementWith,
  loadAudienceWith,
  regionNames,
  STATUS_LABEL,
  whatsappMessageFor,
  type AudienceRider,
  type AudienceView,
  type RiderAnnouncement,
} from "@/lib/rider-announcements";

const soft = { color: "var(--oc-text-soft)" };

function BackLink() {
  return (
    <Link href="/rider-announcements" className="text-sm font-medium underline" style={{ color: "var(--oc-accent)" }}>
      Back to announcements
    </Link>
  );
}

function Heading({ children, count }: { children: React.ReactNode; count?: number }) {
  return (
    <h2 className="mb-3 mt-8 flex items-center gap-2 text-base font-semibold" style={{ color: "var(--oc-text)" }}>
      {children}
      {count !== undefined && <StatusPill tone="grey">{count}</StatusPill>}
    </h2>
  );
}

function Facts({ a }: { a: RiderAnnouncement }) {
  const items: [string, string][] = [
    ["Status", STATUS_LABEL[a.status]],
    ["Audience", audienceLabel(a)],
    ["Test area", a.test_area ?? "—"],
    ["Test dates", `${formatDay(a.test_start)} to ${formatDay(a.test_end)}`],
    ["Send on (reminder)", formatDay(a.send_on)],
    ["Created", formatWhen(a.created_at)],
    ["Published", formatWhen(a.published_at)],
  ];
  return (
    <Card className="mb-6 px-4 py-3">
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {items.map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs" style={soft}>{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

function Counts({ view }: { view: AudienceView }) {
  const items: [string, number][] = [
    ["In the audience", view.counts.audience],
    ["Acknowledged", view.counts.acknowledged],
    ["Still pending", view.counts.pending],
    ["Ticked as sent", view.counts.sent],
    ["No valid mobile", view.counts.noMobile],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {items.map(([k, n]) => (
        <Card key={k} className="px-4 py-3">
          <p className="text-xs" style={soft}>{k}</p>
          <p className="text-2xl font-semibold" style={{ color: "var(--oc-text)" }}>{n}</p>
        </Card>
      ))}
    </div>
  );
}

function LeftOut({ view }: { view: AudienceView }) {
  if (view.blocked.length === 0 && view.noRegions.length === 0 && view.otherRegions === 0) return null;
  return (
    <Card className="mt-3 px-4 py-3 text-sm">
      <p className="font-medium">Not in this audience</p>
      <ul className="mt-1 list-disc pl-5" style={soft}>
        {view.otherRegions > 0 && <li>{view.otherRegions} rider{view.otherRegions === 1 ? " rides" : "s ride"} only in other regions.</li>}
        {view.noRegions.length > 0 && <li>No regions set (never in a region announcement): {view.noRegions.join(", ")}.</li>}
        {view.blocked.length > 0 && <li>Blocked: {view.blocked.join(", ")}.</li>}
      </ul>
    </Card>
  );
}

const SEND_COLUMNS = [
  { label: "Rider" },
  { label: "Region" },
  { label: "Mobile" },
  { label: "Acknowledged" },
  { label: "Send", align: "right" as const },
];

function sendRows(a: RiderAnnouncement, riders: AudienceRider[]): TableRow[] {
  return riders.map((r) => ({
    id: r.id,
    search: [r.name, r.mobile, regionNames(r.regions)],
    cells: [
      <span key="n" className="font-medium">{r.name}</span>,
      <span key="r" className="text-sm">{regionNames(r.regions)}</span>,
      <span key="m" className="text-sm tabular-nums">+65 {r.mobile}</span>,
      <span key="k" className="text-sm">{r.acknowledgedAt ? formatWhen(r.acknowledgedAt) : <StatusPill tone="amber">Pending</StatusPill>}</span>,
      <div key="s" className="flex items-center justify-end gap-3">
        {r.whatsapp && <SendOnWhatsApp url={r.whatsapp} />}
        <SentTick announcementId={a.id} riderId={r.id} sentAt={r.sentAt} />
      </div>,
    ],
  }));
}

function Tracking({ view }: { view: AudienceView }) {
  const ackRows: TableRow[] = view.acknowledged.map((r) => ({
    id: r.id,
    search: [r.name, regionNames(r.regions)],
    cells: [
      <span key="n" className="font-medium">{r.name}</span>,
      <span key="r" className="text-sm">{regionNames(r.regions)}</span>,
      <span key="t" className="text-sm">
        {formatWhen(r.acknowledgedAt)}
        {!r.inAudience && <span className="ml-2"><StatusPill tone="grey" title="Acknowledged, but not in the audience today">No longer in audience</StatusPill></span>}
      </span>,
    ],
  }));
  const pendingRows: TableRow[] = view.pending.map((r) => ({
    id: r.id,
    search: [r.name, regionNames(r.regions), r.mobile],
    cells: [
      <span key="n" className="font-medium">{r.name}</span>,
      <span key="r" className="text-sm">{regionNames(r.regions)}</span>,
      <span key="s" className="text-sm">{r.sentAt ? `Sent ${formatWhen(r.sentAt)}` : r.mobile ? "Not sent yet" : "No valid mobile"}</span>,
    ],
  }));
  return (
    <>
      <Heading count={view.acknowledged.length}>Acknowledged</Heading>
      <Card className="overflow-hidden">
        <DataTable
          columns={[{ label: "Rider" }, { label: "Region" }, { label: "Acknowledged at (SGT)" }]}
          rows={ackRows}
          noun="riders"
          searchPlaceholder="Search name or region…"
          empty={<EmptyState title="Nobody yet">Riders appear here when they press the button in the Partner app.</EmptyState>}
        />
      </Card>
      <Heading count={view.pending.length}>Still pending</Heading>
      <Card className="overflow-hidden">
        <DataTable
          columns={[{ label: "Rider" }, { label: "Region" }, { label: "WhatsApp" }]}
          rows={pendingRows}
          noun="riders"
          searchPlaceholder="Search name, region or mobile…"
          empty={<EmptyState title="Nobody pending">Everyone in the audience has acknowledged.</EmptyState>}
        />
      </Card>
    </>
  );
}

export default async function RiderAnnouncementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadAnnouncementWith(supabase, id);
  if (!loaded.ok || !loaded.data) {
    return (
      <AdminShell title="Rider announcement" subtitle={loaded.ok ? "This announcement doesn't exist." : "The announcement didn't load."}>
        {!loaded.ok && <LoadError what="this announcement" message={loaded.message} />}
        <BackLink />
      </AdminShell>
    );
  }
  const a = loaded.data;
  const audience = await loadAudienceWith(supabase, a);
  const message = whatsappMessageFor(a.whatsapp_message, a.id);

  return (
    <AdminShell title={a.title} subtitle={`${STATUS_LABEL[a.status]} · ${audienceLabel(a)}`} actions={<BackLink />}>
      <Facts a={a} />

      <div className="mb-6">
        <RiderAnnouncementStatusActions id={a.id} status={a.status} audience={audienceLabel(a).toLowerCase()} />
      </div>

      {a.status === "draft" ? (
        <RiderAnnouncementForm id={a.id} initial={a} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <PartnerPagePreview body={a.body} />
          <WhatsAppPreview message={message} note={`The one link in the message: ${announcementLink(a.id)}`} />
        </div>
      )}

      {!audience.ok ? (
        <div className="mt-8">
          {audience.errors.map((e) => (
            <LoadError key={e} what="the rider list" message={e} />
          ))}
        </div>
      ) : (
        <>
          <Heading>Riders</Heading>
          <Counts view={audience.view} />
          <LeftOut view={audience.view} />

          {a.status === "draft" && (
            <Card className="mt-3 px-4 py-3 text-sm">
              <p>The WhatsApp buttons appear here once the announcement is published.</p>
            </Card>
          )}

          {a.status === "published" && (
            <>
              <Heading count={audience.view.sendable.length}>Send on WhatsApp</Heading>
              <p className="mb-3 text-sm" style={soft}>
                Each button opens WhatsApp with the message filled in. Nothing opens or sends until you click, and Boss never sends anything itself. Tick Sent once you have sent it.
              </p>
              <Card className="overflow-hidden">
                <DataTable
                  columns={SEND_COLUMNS}
                  rows={sendRows(a, audience.view.sendable)}
                  noun="riders"
                  searchPlaceholder="Search name, mobile or region…"
                  empty={<EmptyState title="No riders with a mobile">Nobody in this audience has a valid Singapore mobile.</EmptyState>}
                />
              </Card>

              <Heading count={audience.view.noMobile.length}>No valid mobile</Heading>
              {audience.view.noMobile.length === 0 ? (
                <Card className="px-4 py-3 text-sm">Every rider in the audience has a valid Singapore mobile.</Card>
              ) : (
                <Card className="overflow-hidden">
                  <DataTable
                    columns={[{ label: "Rider" }, { label: "Region" }, { label: "Phone on file" }, { label: "Sent", align: "right" as const }]}
                    rows={audience.view.noMobile.map((r) => ({
                      id: r.id,
                      search: [r.name, r.phone, regionNames(r.regions)],
                      cells: [
                        <span key="n" className="font-medium">{r.name}</span>,
                        <span key="r" className="text-sm">{regionNames(r.regions)}</span>,
                        <span key="p" className="text-sm">{r.phone?.trim() || "None"}</span>,
                        <div key="s" className="flex justify-end">
                          <SentTick announcementId={a.id} riderId={r.id} sentAt={r.sentAt} />
                        </div>,
                      ],
                    }))}
                    noun="riders"
                    searchPlaceholder="Search name or phone…"
                    empty={<EmptyState title="Nobody here">Every rider in the audience has a valid Singapore mobile.</EmptyState>}
                  />
                </Card>
              )}
            </>
          )}

          {a.status !== "draft" && <Tracking view={audience.view} />}
        </>
      )}
    </AdminShell>
  );
}
