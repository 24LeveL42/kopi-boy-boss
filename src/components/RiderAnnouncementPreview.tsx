import { parseAnnouncementBody, type Span } from "@/lib/rider-announcements";
import { ACKNOWLEDGE_BUTTON_LABEL } from "@/lib/rider-announcement-texts";

/**
 * How the Partner app page and the WhatsApp message will read. Text only:
 * the body is parsed into headings, paragraphs and **bold**, never rendered
 * as HTML.
 */

function Spans({ spans }: { spans: Span[] }) {
  return (
    <>
      {spans.map((s, i) => (s.bold ? <strong key={i}>{s.text}</strong> : <span key={i}>{s.text}</span>))}
    </>
  );
}

/** buttonLabel: the Partner app button under the text (riders: acknowledge; merchants: dismiss). */
export function PartnerPagePreview({ body, buttonLabel = ACKNOWLEDGE_BUTTON_LABEL }: { body: string; buttonLabel?: string }) {
  const blocks = parseAnnouncementBody(body);
  return (
    <div className="rounded-xl border p-4 text-sm leading-relaxed" style={{ borderColor: "var(--oc-line)", background: "var(--oc-card)", color: "var(--oc-text)" }}>
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--oc-text-soft)" }}>
        Partner app preview
      </p>
      <div className="space-y-3">
        {blocks.length === 0 && <p style={{ color: "var(--oc-text-soft)" }}>(No text yet)</p>}
        {blocks.map((b, i) => {
          const content = b.lines.map((line, j) => (
            <span key={j}>
              {j > 0 && <br />}
              <Spans spans={line} />
            </span>
          ));
          if (b.kind === "h1") return <h2 key={i} className="text-lg font-bold">{content}</h2>;
          if (b.kind === "h2") return <h3 key={i} className="text-base font-bold">{content}</h3>;
          if (b.kind === "h3") return <h4 key={i} className="pt-1 text-[15px] font-semibold">{content}</h4>;
          return <p key={i}>{content}</p>;
        })}
      </div>
      <button
        type="button"
        disabled
        className="mt-5 w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white"
        style={{ background: "var(--kb-green-deep)" }}
        title="Preview only: pressed in the Partner app"
      >
        {buttonLabel}
      </button>
    </div>
  );
}

export function WhatsAppPreview({ message, note }: { message: string; note?: string }) {
  return (
    <div className="rounded-xl border p-4 text-sm" style={{ borderColor: "var(--oc-line)", background: "var(--oc-card)", color: "var(--oc-text)" }}>
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--oc-text-soft)" }}>
        WhatsApp message preview
      </p>
      <p className="whitespace-pre-wrap break-words rounded-lg px-3 py-2" style={{ background: "var(--oc-green-bg)", color: "var(--oc-text)" }}>
        {message}
      </p>
      {note && (
        <p className="mt-2 text-xs" style={{ color: "var(--oc-text-soft)" }}>
          {note}
        </p>
      )}
    </div>
  );
}
