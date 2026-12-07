"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { importHawkerCentres } from "@/lib/hawker-actions";
import { CENTRE_TYPE_LABEL, IMPORT_TEMPLATE, previewCentresCsv, type ImportPreview, type ImportRowStatus } from "@/lib/hawker";
import { StatusPill } from "../ops/StatusPill";
import { Spinner } from "../Spinner";
import { field, fieldStyle, FormMessage, soft } from "./ui";

const STATUS: Record<ImportRowStatus, { tone: "green" | "grey" | "amber" | "red"; label: string }> = {
  ok: { tone: "green", label: "Will add" },
  exists: { tone: "grey", label: "Already in Boss" },
  duplicate: { tone: "amber", label: "Repeat in file" },
  error: { tone: "red", label: "Error" },
};

/**
 * Paste CSV or pick a file. The file is read here in the browser (never
 * uploaded or stored); only the rows marked "Will add" are sent, and the
 * server checks every one again and skips names already in Boss.
 */
export function CentresImport({ existingNames }: { existingNames: string[] }) {
  const router = useRouter();
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function changeCsv(text: string) {
    setCsv(text);
    setPreview(null);
    setError(null);
    setNotice(null);
  }

  async function pickFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setError("That file is over 1 MB. Split it into smaller files.");
      return;
    }
    try {
      changeCsv(await file.text());
    } catch {
      setError("Couldn't read that file.");
    }
  }

  function runPreview() {
    setNotice(null);
    const p = previewCentresCsv(csv, existingNames);
    setPreview(p);
    setError(p.ok ? null : p.message);
  }

  function runImport() {
    if (!preview?.ok) return;
    const rows = preview.rows.filter((r) => r.status === "ok" && r.value).map((r) => r.value);
    if (rows.length === 0) return;
    startTransition(async () => {
      try {
        const result = await importHawkerCentres(rows);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setNotice(
          `Imported ${result.added} centre${result.added === 1 ? "" : "s"}, all hidden (live switch OFF).` +
            (result.skipped ? ` Skipped ${result.skipped} already in Boss.` : ""),
        );
        setPreview(null);
        setCsv("");
        router.refresh();
      } catch {
        setError("Nothing imported: your admin session couldn't be confirmed. Please sign in again and retry.");
      }
    });
  }

  const willAdd = preview?.counts.ok ?? 0;

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-[14px] border p-4" style={{ background: "var(--oc-card)", borderColor: "var(--oc-line)" }}>
        <p className="text-sm" style={soft}>
          Columns (first row): <code>name, address, postal, lat, lng, type</code>. Type is one of nea, town_council, operator, food_court (blank = nea).
          Names already in Boss are skipped (capitals ignored). Everything imported starts hidden.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center rounded-lg border px-3 py-1.5 text-sm font-medium" style={{ borderColor: "var(--oc-line)" }}>
            Choose CSV file
            <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={pickFile} />
          </label>
          <button type="button" onClick={() => changeCsv(IMPORT_TEMPLATE)} className="text-sm underline" style={{ color: "var(--oc-accent)" }}>
            Paste an example
          </button>
        </div>
        <textarea
          value={csv}
          onChange={(e) => changeCsv(e.target.value)}
          rows={8}
          placeholder={IMPORT_TEMPLATE}
          aria-label="CSV text"
          className={`${field} font-mono text-xs`}
          style={fieldStyle}
        />
        <button
          type="button"
          onClick={runPreview}
          disabled={!csv.trim() || pending}
          className="rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          style={{ background: "var(--oc-accent)" }}
        >
          Preview
        </button>
        <FormMessage error={error} notice={notice} />
      </section>

      {preview?.ok && (
        <section className="rounded-[14px] border" style={{ background: "var(--oc-card)", borderColor: "var(--oc-line)" }}>
          <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3" style={{ borderColor: "var(--oc-line)" }}>
            <p className="text-sm">
              <strong>{willAdd}</strong> to add · {preview.counts.exists} already in Boss · {preview.counts.duplicate} repeated · {preview.counts.error} with errors
            </p>
            <button
              type="button"
              onClick={runImport}
              disabled={pending || willAdd === 0}
              className="ml-auto inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              style={{ background: "var(--oc-accent)" }}
            >
              {pending && <Spinner className="size-4" />}
              {pending ? "Importing…" : `Import ${willAdd} centre${willAdd === 1 ? "" : "s"}`}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead style={soft}>
                <tr>
                  <th className="px-4 py-2 font-medium">Row</th>
                  <th className="px-4 py-2 font-medium">Status</th>
                  <th className="px-4 py-2 font-medium">Name</th>
                  <th className="px-4 py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((r) => (
                  <tr key={r.line} className="border-t" style={{ borderColor: "var(--oc-line)" }}>
                    <td className="px-4 py-2" style={soft}>
                      {r.line}
                    </td>
                    <td className="px-4 py-2">
                      <StatusPill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</StatusPill>
                    </td>
                    <td className="px-4 py-2">{r.name || "—"}</td>
                    <td className="px-4 py-2" style={soft}>
                      {r.value
                        ? [r.value.address, r.value.postal_code, `${r.value.lat}, ${r.value.lng}`, CENTRE_TYPE_LABEL[r.value.centre_type]].filter(Boolean).join(" · ")
                        : r.message}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
