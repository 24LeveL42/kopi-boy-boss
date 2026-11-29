import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { NotAuthorized } from "@/components/NotAuthorized";
import { AdminShell } from "@/components/AdminShell";
import { ContactLine } from "@/components/ContactLine";
import { Cell, DataTable, type TableRow } from "@/components/ops/DataTable";
import { Card, EmptyState, LoadError } from "@/components/ops/EmptyState";
import { StatusPill } from "@/components/ops/StatusPill";
import { loadPendingApplications, PendingCookApplications } from "@/components/ops/PendingApplications";
import { getViewer, hasAdminRole } from "@/lib/require-admin";
import { formatSgt } from "@/lib/assisted-onboarding";
import { daysLabel, loadOnboardingPipeline, MISSING_LABEL, type PipelineRow } from "@/lib/onboarding-pipeline";
import type { CookApplication } from "@/lib/types-auth";

/**
 * Onboarding pipeline: read-only. The only writes on this page are the
 * existing Approve / Reject buttons in stage 1 (PendingCookApplications).
 * Rows carry yes/no tags only: no PayNow value or other private column.
 */

const soft = { color: "var(--oc-text-soft)" };

function StageHeading({ n, title, count, children }: { n: number; title: string; count: number | null; children?: React.ReactNode }) {
  return (
    <div className="mb-3 mt-8 first:mt-0">
      <h2 className="flex items-center gap-2 text-base font-semibold" style={{ color: "var(--oc-text)" }}>
        <span>
          {n}. {title}
        </span>
        {count !== null && <StatusPill tone="grey">{count}</StatusPill>}
      </h2>
      {children && (
        <p className="mt-1 text-sm" style={soft}>
          {children}
        </p>
      )}
    </div>
  );
}

function Owner({ row }: { row: PipelineRow }) {
  return (
    <div className="min-w-0">
      <p className="font-medium">{row.ownerName || "(no name on file)"}</p>
      <ContactLine phone={row.phone} email={row.email} />
      {row.placeholderEmail && (
        <p className="text-xs" style={soft}>
          No email (assisted shop)
        </p>
      )}
    </div>
  );
}

function Dates({ row }: { row: PipelineRow }) {
  const applied = row.assisted ? "Set up by HQ" : "Applied";
  const approved = row.assisted ? "Claimed" : "Approved";
  return (
    <div className="text-xs" style={soft}>
      <p>
        {applied} {row.appliedAt ? formatSgt(row.appliedAt) : "—"}
      </p>
      <p>
        {approved} {row.approvedAt ? formatSgt(row.approvedAt) : "—"}
      </p>
    </div>
  );
}

function WhatsApp({ url }: { url: string | null }) {
  if (!url) {
    return (
      <span className="text-xs" style={soft}>
        No mobile
      </span>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="rounded-lg px-3 py-1.5 text-xs font-medium text-white"
      style={{ background: "var(--kb-green-deep)" }}
    >
      WhatsApp
    </a>
  );
}

function Merchant({ row }: { row: PipelineRow }) {
  return (
    <div className="min-w-0">
      <Cell main={row.businessName} sub={row.category || "No category"} />
      <div className="mt-1 flex flex-wrap gap-1">
        {row.assisted && <StatusPill tone="purple">Assisted</StatusPill>}
        {!row.active && <StatusPill tone="red">Blocked</StatusPill>}
      </div>
    </div>
  );
}

function Missing({ row }: { row: PipelineRow }) {
  if (row.missing.length === 0 && row.unchecked.length === 0) {
    return <StatusPill tone="green">Nothing missing</StatusPill>;
  }
  return (
    <div className="flex flex-wrap gap-1">
      {row.missing.map((key) => (
        <StatusPill key={key} tone={key === "paynow" ? "red" : "amber"} title={key === "paynow" ? "Required to go live" : "Reminder: doesn't block Live"}>
          {MISSING_LABEL[key]}
        </StatusPill>
      ))}
      {row.unchecked.map((key) => (
        <StatusPill key={`u-${key}`} tone="grey" title="Couldn't be checked: see the error above">
          {MISSING_LABEL[key]}?
        </StatusPill>
      ))}
    </div>
  );
}

const searchOf = (row: PipelineRow) => [row.businessName, row.category, row.ownerName, row.phone, row.email];

const NO_KITCHEN_COLUMNS = [
  { label: "Merchant" },
  { label: "Owner and contact" },
  { label: "Dates" },
  { label: "Since approval" },
  { label: "Contact", align: "right" as const },
];

const NOT_LIVE_COLUMNS = [
  { label: "Merchant" },
  { label: "Owner and contact" },
  { label: "Dates" },
  { label: "Since approval" },
  { label: "What's missing" },
  { label: "Contact", align: "right" as const },
];

export default async function OnboardingPipelinePage() {
  const { supabase, user } = await getViewer();
  if (!user) return <LoginForm />;
  if (!(await hasAdminRole(supabase))) return <NotAuthorized />;

  const [pending, pipeline] = await Promise.all([
    loadPendingApplications<CookApplication>(supabase, "cook_applications"),
    loadOnboardingPipeline(supabase),
  ]);

  const noKitchenRows: TableRow[] = pipeline.approvedNoKitchen.map((row) => ({
    id: row.userId,
    muted: !row.active,
    search: searchOf(row),
    cells: [
      <Merchant key="m" row={row} />,
      <Owner key="o" row={row} />,
      <Dates key="d" row={row} />,
      <span key="s" className="text-sm">{daysLabel(row.daysSinceApproval)}</span>,
      <div key="x" className="flex justify-end">
        <WhatsApp url={row.whatsapp} />
      </div>,
    ],
  }));

  const notLiveRows: TableRow[] = pipeline.notLive.map((row) => ({
    id: row.userId,
    muted: !row.active,
    search: [...searchOf(row), ...row.missing.map((key) => MISSING_LABEL[key])],
    cells: [
      <Merchant key="m" row={row} />,
      <Owner key="o" row={row} />,
      <Dates key="d" row={row} />,
      <span key="s" className="text-sm">{daysLabel(row.daysSinceApproval)}</span>,
      <Missing key="w" row={row} />,
      <div key="x" className="flex items-center justify-end gap-2">
        <WhatsApp url={row.whatsapp} />
        <Link
          href={`/merchants/${row.userId}/edit`}
          className="rounded-lg px-3 py-1.5 text-xs font-medium"
          style={{ background: "var(--oc-grey-bg)", color: "var(--oc-text)" }}
        >
          Open
        </Link>
      </div>,
    ],
  }));

  return (
    <AdminShell
      title="Onboarding pipeline"
      subtitle="Every merchant on the way to going live, oldest approval first. This page only reads: nothing here changes a shop."
    >
      {pending.error && <LoadError what="merchant applications" message={pending.error} />}
      {pipeline.errors.map((e) => (
        <LoadError key={e.what} what={e.what} message={e.message} />
      ))}

      <StageHeading n={1} title="Waiting for approval" count={pending.error ? null : pending.apps.length} />
      {pending.apps.length === 0 && !pending.error && (
        <Card className="mb-6">
          <EmptyState title="No applications waiting">New sign-ups from the Partner app appear here.</EmptyState>
        </Card>
      )}
      <PendingCookApplications loaded={pending} />

      <StageHeading n={2} title="Approved, no kitchen set up yet" count={pipeline.approvedNoKitchen.length}>
        Approved in Boss, but the owner hasn&apos;t saved Kitchen Setup in the Partner app yet.
      </StageHeading>
      <Card className="overflow-hidden">
        <DataTable
          columns={NO_KITCHEN_COLUMNS}
          rows={noKitchenRows}
          noun="merchants"
          searchPlaceholder="Search name, category, owner, phone or email…"
          empty={<EmptyState title="Nobody here">Every approved merchant has set up a kitchen.</EmptyState>}
        />
      </Card>

      <StageHeading n={3} title="Kitchen set up, not live" count={pipeline.notLive.length}>
        Only PayNow is required to go live; the other tags are reminders.
      </StageHeading>
      <Card className="overflow-hidden">
        <DataTable
          columns={NOT_LIVE_COLUMNS}
          rows={notLiveRows}
          noun="merchants"
          searchPlaceholder="Search name, category, owner, phone, email or what's missing…"
          empty={<EmptyState title="Nobody here">Every kitchen is live.</EmptyState>}
        />
      </Card>

      <StageHeading n={4} title="Live" count={pipeline.liveCount} />
      <Card className="mb-6 px-4 py-3 text-sm">
        <p>
          {pipeline.liveCount === null ? "Couldn't count live merchants." : `${pipeline.liveCount} ${pipeline.liveCount === 1 ? "merchant is" : "merchants are"} live.`}{" "}
          <Link href="/merchants" className="font-medium underline" style={{ color: "var(--oc-accent)" }}>
            Open Merchants
          </Link>
        </p>
      </Card>

      <Card className="px-4 py-3 text-sm">
        <p>
          {pipeline.openDrafts === null
            ? "Couldn't count assisted drafts."
            : `${pipeline.openDrafts} assisted ${pipeline.openDrafts === 1 ? "draft is" : "drafts are"} not claimed yet. They join stage 3 once the owner claims them.`}{" "}
          <Link href="/merchants/assisted" className="font-medium underline" style={{ color: "var(--oc-accent)" }}>
            Open Assisted onboarding
          </Link>
        </p>
      </Card>
    </AdminShell>
  );
}
