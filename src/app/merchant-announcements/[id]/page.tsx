import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { DataTable, type TableRow } from "@/components/ops/DataTable";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { MerchantAnnouncementForm } from "@/components/MerchantAnnouncementForm";
import { PartnerPagePreview, WhatsAppPreview } from "@/components/RiderAnnouncementPreview";
import { SendOnWhatsApp } from "@/components/RiderAnnouncementActions";
import { MerchantAnnouncementStatusActions, MerchantSentTick, WritingWarnings } from "@/components/MerchantAnnouncementActions";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { formatDay, formatWhen, STATUS_LABEL } from "@/lib/rider-announcements";
import { DISMISS_BUTTON_LABEL } from "@/lib/merchant-announcement-texts";
import {
  loadMerchantAnnouncementWith,
  loadMerchantAudienceWith,
  merchantAnnouncementLink,
  merchantAudienceLabel,
  merchantWhatsappMessageFor,
  SHOP_STATE_LABEL,
  writingWarnings,
  type AudienceMerchant,
  type MerchantAnnouncement,
  type MerchantAudienceView,
} from "@/lib/merchant-announcements";

const soft = { color: "var(--oc-text-soft)" };

function BackLink() {
  return (
    <Link href="/merchant-announcements" className="text-sm font-medium underline" style={{ color: "var(--oc-accent)" }}>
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

function Facts({ a }: { a: MerchantAnnouncement }) {
  const items: [string, string][] = [
    ["Status", STATUS_LABEL[a.status]],
    ["Audience", merchantAudienceLabel(a)],
    ["Send on (reminder)", formatDay(a.send_on)],
    ["Created", formatWhen(a.created_at)],
    ["Published", formatWhen(a.published_at)],
  ];
  return (
    <Card className="mb-6 px-4 py-3">
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-5">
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

function Counts({ view }: { view: MerchantAudienceView }) {
  const items: [string, number][] = [
    ["In the audience", view.counts.audience],
    ["Dismissed", view.counts.dismissed],
    ["Not dismissed yet", view.counts.notDismissed],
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

function LeftOut({ view }: { view: MerchantAudienceView }) {
  if (view.blocked.length === 0 && view.otherAudience === 0) return null;
  return (
    <Card className="mt-3 px-4 py-3 text-sm">
      <p className="font-medium">Not in this audience</p>
      <ul className="mt-1 list-disc pl-5" style={soft}>
        {view.otherAudience > 0 && (
          <li>
            {view.otherAudience} approved merchant{view.otherAudience === 1 ? " is" : "s are"} in the other group (live / not live).
          </li>
        )}
        {view.blocked.length > 0 && <li>Blocked: {view.blocked.join(", ")}.</li>}
        <li>Applicants who aren&apos;t approved yet are never included.</li>
      </ul>
    </Card>
  );
}

const SEND_COLUMNS = [
  { label: "Shop" },
  { label: "Shop status" },
  { label: "Mobile" },
  { label: "Dismissed" },
  { label: "Send", align: "right" as const },
];

function sendRows(a: MerchantAnnouncement, merchants: AudienceMerchant[]): TableRow[] {
  return merchants.map((m) => ({
    id: m.id,
    search: [m.shop, m.owner, m.mobile, SHOP_STATE_LABEL[m.shopState]],
    cells: [
      <div key="n" className="min-w-0">
        <p className="font-medium">{m.shop}</p>
        {m.owner !== m.shop && <p className="text-xs" style={soft}>{m.owner}</p>}
      </div>,
      <span key="st" className="text-sm">{SHOP_STATE_LABEL[m.shopState]}</span>,
      <span key="m" className="text-sm tabular-nums">+65 {m.mobile}</span>,
      <span key="k" className="text-sm">{m.dismissedAt ? formatWhen(m.dismissedAt) : <StatusPill tone="amber">Not yet</StatusPill>}</span>,
      <div key="s" className="flex items-center justify-end gap-3">
        {m.whatsapp && <SendOnWhatsApp url={m.whatsapp} />}
        <MerchantSentTick announcementId={a.id} merchantId={m.id} sentAt={m.sentAt} />
      </div>,
    ],
  }));
}

function Tracking({ view }: { view: MerchantAudienceView }) {
  const dismissedRows: TableRow[] = view.dismissed.map((m) => ({
    id: m.id,
    search: [m.shop, m.owner],
    cells: [
      <div key="n" className="min-w-0">
        <p className="font-medium">{m.shop}</p>
        {m.owner && m.owner !== m.shop && <p className="text-xs" style={soft}>{m.owner}</p>}
      </div>,
      <span key="st" className="text-sm">{SHOP_STATE_LABEL[m.shopState]}</span>,
      <span key="t" className="text-sm">
        {formatWhen(m.dismissedAt)}
        {!m.inAudience && <span className="ml-2"><StatusPill tone="grey" title="Dismissed, but not in the audience today">No longer in audience</StatusPill></span>}
      </span>,
    ],
  }));
  const pendingRows: TableRow[] = view.notDismissed.map((m) => ({
    id: m.id,
    search: [m.shop, m.owner, m.mobile],
    cells: [
      <span key="n" className="font-medium">{m.shop}</span>,
      <span key="st" className="text-sm">{SHOP_STATE_LABEL[m.shopState]}</span>,
      <span key="s" className="text-sm">{m.sentAt ? `Sent ${formatWhen(m.sentAt)}` : m.mobile ? "Not sent yet" : "No valid mobile"}</span>,
    ],
  }));
  return (
    <>
      <Heading count={view.dismissed.length}>Dismissed</Heading>
      <Card className="overflow-hidden">
        <DataTable
          columns={[{ label: "Shop" }, { label: "Shop status" }, { label: "Dismissed at (SGT)" }]}
          rows={dismissedRows}
          noun="merchants"
          searchPlaceholder="Search shop or owner…"
          empty={<EmptyState title="Nobody yet">Merchants appear here when they press Dismiss in the Partner app.</EmptyState>}
        />
      </Card>
      <Heading count={view.notDismissed.length}>Not dismissed yet</Heading>
      <Card className="overflow-hidden">
        <DataTable
          columns={[{ label: "Shop" }, { label: "Shop status" }, { label: "WhatsApp" }]}
          rows={pendingRows}
          noun="merchants"
          searchPlaceholder="Search shop, owner or mobile…"
          empty={<EmptyState title="Nobody left">Everyone in the audience has dismissed it.</EmptyState>}
        />
      </Card>
    </>
  );
}

export default async function MerchantAnnouncementPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const loaded = await loadMerchantAnnouncementWith(supabase, id);
  if (!loaded.ok || !loaded.data) {
    return (
      <AdminShell title="Merchant announcement" subtitle={loaded.ok ? "This announcement doesn't exist." : "The announcement didn't load."}>
        {!loaded.ok && <LoadError what="this announcement" message={loaded.message} />}
        <BackLink />
      </AdminShell>
    );
  }
  const a = loaded.data;
  const audience = await loadMerchantAudienceWith(supabase, a);
  const message = merchantWhatsappMessageFor(a.whatsapp_message, a.id);

  return (
    <AdminShell title={a.title} subtitle={`${STATUS_LABEL[a.status]} · ${merchantAudienceLabel(a)}`} actions={<BackLink />}>
      <Facts a={a} />

      <div className="mb-6 space-y-3">
        {a.status === "draft" && <WritingWarnings warnings={writingWarnings(a)} />}
        <MerchantAnnouncementStatusActions id={a.id} status={a.status} audience={merchantAudienceLabel(a).toLowerCase()} />
      </div>

      {a.status === "draft" ? (
        <MerchantAnnouncementForm id={a.id} initial={a} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-2">
          <PartnerPagePreview body={a.body} buttonLabel={DISMISS_BUTTON_LABEL} />
          <WhatsAppPreview message={message} note={`The one link in the message: ${merchantAnnouncementLink(a.id)}`} />
        </div>
      )}

      {!audience.ok ? (
        <div className="mt-8">
          {audience.errors.map((e) => (
            <LoadError key={e} what="the merchant list" message={e} />
          ))}
        </div>
      ) : (
        <>
          <Heading>Merchants</Heading>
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
                  noun="merchants"
                  searchPlaceholder="Search shop, owner or mobile…"
                  empty={<EmptyState title="No merchants with a mobile">Nobody in this audience has a valid Singapore mobile.</EmptyState>}
                />
              </Card>

              <Heading count={audience.view.noMobile.length}>No valid mobile</Heading>
              {audience.view.noMobile.length === 0 ? (
                <Card className="px-4 py-3 text-sm">Every merchant in the audience has a valid Singapore mobile.</Card>
              ) : (
                <Card className="overflow-hidden">
                  <DataTable
                    columns={[{ label: "Shop" }, { label: "Shop status" }, { label: "Phone on file" }, { label: "Sent", align: "right" as const }]}
                    rows={audience.view.noMobile.map((m) => ({
                      id: m.id,
                      search: [m.shop, m.owner, m.phone],
                      cells: [
                        <span key="n" className="font-medium">{m.shop}</span>,
                        <span key="st" className="text-sm">{SHOP_STATE_LABEL[m.shopState]}</span>,
                        <span key="p" className="text-sm">{m.phone?.trim() || "None"}</span>,
                        <div key="s" className="flex justify-end">
                          <MerchantSentTick announcementId={a.id} merchantId={m.id} sentAt={m.sentAt} />
                        </div>,
                      ],
                    }))}
                    noun="merchants"
                    searchPlaceholder="Search shop or phone…"
                    empty={<EmptyState title="Nobody here">Every merchant in the audience has a valid Singapore mobile.</EmptyState>}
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
