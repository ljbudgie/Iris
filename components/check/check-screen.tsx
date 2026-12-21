"use client";

import {
  ClipboardCopyIcon,
  DownloadIcon,
  FileJsonIcon,
  UploadIcon,
} from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { Classification } from "@/lib/ai/governing-layer";
import {
  buildHandoffJson,
  buildHandoffMarkdown,
  buildHandoffSummary,
  type CaseInspection,
  inspectCase,
  parseImportedCase,
  REDACTED_CASE_IMPORT,
  WORKED_EXAMPLES,
} from "@/lib/check/inspect-case";

const FINDING_STYLES: Record<
  Classification,
  { border: string; background: string; color: string }
> = {
  SOVEREIGN: {
    border: "rgba(94,234,212,0.55)",
    background: "rgba(15,118,110,0.16)",
    color: "#99f6e4",
  },
  NULL: {
    border: "rgba(251,146,60,0.55)",
    background: "rgba(154,52,18,0.16)",
    color: "#fed7aa",
  },
  AMBIGUOUS: {
    border: "rgba(250,204,21,0.5)",
    background: "rgba(133,77,14,0.16)",
    color: "#fef08a",
  },
};

const PANEL_STYLE = {
  borderColor: "#27272a",
  background: "var(--surface-1)",
} as const;

function download(filename: string, contents: string, type: string) {
  const blob = new Blob([contents], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function Panel({
  title,
  index,
  children,
}: {
  title: string;
  index: number;
  children: React.ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-w-0 flex-col gap-3 rounded-xl border p-4"
      style={PANEL_STYLE}
    >
      <h3
        className="text-[12px] tracking-[0.18em] uppercase text-[#5eead4]"
        id={headingId}
        style={{ fontFamily: "var(--font-geist-mono), monospace" }}
      >
        {index}. {title}
      </h3>
      <div className="flex flex-col gap-2 text-[14px] leading-relaxed text-[#d4d4d8]">
        {children}
      </div>
    </section>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <p className="break-words">
      <span className="text-[#a1a1aa]">{label}: </span>
      {value}
    </p>
  );
}

export function CheckScreen() {
  const [text, setText] = useState("");
  const [replyDate, setReplyDate] = useState<string | null>(null);
  const [source, setSource] = useState("pasted text");
  const [inspection, setInspection] = useState<CaseInspection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const textId = useId();
  const fileId = useId();

  const run = async (
    value: string,
    opts: { replyDate?: string | null; source: string }
  ) => {
    if (!value.trim()) {
      setError("Paste or import the reply you received first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await inspectCase(value, {
        replyDate: opts.replyDate ?? null,
        source: opts.source,
      });
      setInspection(result);
    } catch {
      setError(
        "The check could not run in this browser. Nothing was sent anywhere."
      );
    } finally {
      setBusy(false);
    }
  };

  const loadExample = (id: string) => {
    const example = WORKED_EXAMPLES.find((item) => item.id === id);
    if (!example) {
      return;
    }
    setText(example.text);
    setReplyDate(example.replyDate ?? null);
    setSource(example.title);
    run(example.text, {
      replyDate: example.replyDate ?? null,
      source: example.title,
    }).catch(() => undefined);
  };

  const loadImport = (raw: string, filename?: string, label?: string) => {
    try {
      const parsed = parseImportedCase(raw, filename);
      if (!parsed.text) {
        setError("That file had no reply text in it.");
        return;
      }
      const src = label ?? (filename ? `imported file ${filename}` : "import");
      setText(parsed.text);
      setReplyDate(parsed.replyDate);
      setSource(src);
      run(parsed.text, { replyDate: parsed.replyDate, source: src }).catch(
        () => undefined
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "That file could not be read."
      );
    }
  };

  const onFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    if (file.size > 1_000_000) {
      setError("That file is larger than 1 MB. Please import a shorter reply.");
      return;
    }
    const raw = await file.text();
    loadImport(raw, file.name);
  };

  const copySummary = async () => {
    if (!inspection) {
      return;
    }
    try {
      await navigator.clipboard.writeText(buildHandoffSummary(inspection));
      toast.success("Summary copied.");
    } catch {
      toast.error("Copy failed. Use Download Markdown instead.");
    }
  };

  const finding = inspection?.finding.classification;
  const findingStyle = finding ? FINDING_STYLES[finding] : null;

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 md:py-10">
      <header className="flex flex-col gap-3">
        <p
          className="text-[11px] tracking-[0.28em] uppercase text-[#5eead4]"
          style={{ fontFamily: "var(--font-geist-mono), monospace" }}
        >
          Iris named-human check
        </p>
        <h1 className="text-[26px] font-medium leading-snug text-[#f4f4f5] md:text-[32px]">
          Was a named human able to review your specific facts?
        </h1>
        <p className="max-w-3xl text-[15px] leading-relaxed text-[#a1a1aa]">
          Paste the reply an institution sent you, or try a worked example. Iris
          checks it with fixed rules and locks a finding of SOVEREIGN, NULL, or
          AMBIGUOUS before any AI model speaks. No sign-in, no API key, and no
          model is needed. The check runs in your browser, so your text stays on
          your device.
        </p>
        <blockquote
          className="max-w-3xl border-l-2 pl-3 text-[15px] text-[#e4e4e7]"
          style={{ borderColor: "rgba(94,234,212,0.5)" }}
        >
          Was a human member of the team able to personally review the specific
          facts of my specific situation?
        </blockquote>
      </header>

      <section
        aria-labelledby="check-input-heading"
        className="flex flex-col gap-4 rounded-xl border p-4"
        style={PANEL_STYLE}
      >
        <h2 className="sr-only" id="check-input-heading">
          Choose or add a reply to check
        </h2>
        <div className="flex flex-wrap gap-2">
          {WORKED_EXAMPLES.map((example) => (
            <Button
              aria-label={`${example.title}. ${example.description}`}
              key={example.id}
              onClick={() => loadExample(example.id)}
              type="button"
              variant="outline"
            >
              {example.title}
            </Button>
          ))}
          <Button
            onClick={() =>
              loadImport(
                REDACTED_CASE_IMPORT.contents,
                REDACTED_CASE_IMPORT.filename,
                "redacted case import (sample)"
              )
            }
            type="button"
            variant="outline"
          >
            Load redacted case import
          </Button>
        </div>

        <div className="flex flex-col gap-2">
          <label className="text-[14px] text-[#d4d4d8]" htmlFor={textId}>
            Paste the reply, or paste a redacted case as text or JSON
          </label>
          <Textarea
            className="min-h-40 text-[15px]"
            id={textId}
            onChange={(event) => {
              setText(event.target.value);
              setReplyDate(null);
              setSource("pasted text");
            }}
            placeholder="Dear ..."
            value={text}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={busy}
            onClick={() => {
              try {
                const parsed = parseImportedCase(text);
                run(parsed.text, {
                  replyDate: parsed.replyDate ?? replyDate,
                  source,
                }).catch(() => undefined);
              } catch (cause) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : "That text could not be read."
                );
              }
            }}
            type="button"
          >
            {busy ? "Checking..." : "Run the named-human check"}
          </Button>
          <input
            accept=".txt,.json,text/plain,application/json"
            className="sr-only"
            id={fileId}
            onChange={onFile}
            ref={fileRef}
            type="file"
          />
          <Button
            onClick={() => fileRef.current?.click()}
            type="button"
            variant="outline"
          >
            <UploadIcon aria-hidden="true" className="size-4" />
            Import redacted case (.txt or .json)
          </Button>
          <Button
            onClick={() =>
              download(
                REDACTED_CASE_IMPORT.filename,
                REDACTED_CASE_IMPORT.contents,
                "application/json"
              )
            }
            type="button"
            variant="ghost"
          >
            Download sample import
          </Button>
        </div>
        {error ? (
          <p className="text-[14px] text-[#fed7aa]" role="alert">
            {error}
          </p>
        ) : null}
      </section>

      {inspection && finding && findingStyle ? (
        <div className="flex flex-col gap-4">
          <output
            aria-labelledby="locked-finding-heading"
            aria-live="polite"
            className="flex flex-col gap-2 rounded-xl border p-4 md:p-5"
            style={{
              borderColor: findingStyle.border,
              background: findingStyle.background,
            }}
          >
            <h2
              className="text-[12px] tracking-[0.18em] uppercase text-[#d4d4d8]"
              id="locked-finding-heading"
              style={{ fontFamily: "var(--font-geist-mono), monospace" }}
            >
              Locked finding
            </h2>
            <p
              className="text-[30px] font-semibold tracking-[0.08em]"
              style={{
                color: findingStyle.color,
                fontFamily: "var(--font-geist-mono), monospace",
              }}
            >
              {finding}
            </p>
            <p className="text-[15px] text-[#e4e4e7]">
              {inspection.finding.meaning}
            </p>
            <p className="text-[13px] text-[#a1a1aa]">
              {inspection.finding.computedBy}
            </p>
          </output>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Panel index={1} title="Evidence">
              <p
                className="whitespace-pre-wrap break-words rounded-lg border p-3 text-[13px]"
                style={{
                  borderColor: "#27272a",
                  background: "var(--surface-2)",
                }}
              >
                {inspection.evidence.segments.map((segment, i) =>
                  segment.highlighted ? (
                    <mark
                      className="rounded-sm bg-[rgba(94,234,212,0.22)] px-0.5 text-[#f4f4f5]"
                      key={`${segment.text}-${i}`}
                      title={segment.labels.join("; ")}
                    >
                      {segment.text}
                    </mark>
                  ) : (
                    <span key={`${segment.text}-${i}`}>{segment.text}</span>
                  )
                )}
              </p>
              <Field label="Source" value={inspection.evidence.source} />
              <div>
                <p className="text-[#a1a1aa]">
                  Local SHA-256 commitment (computed on this device):
                </p>
                <code className="block break-all text-[12px] text-[#e4e4e7]">
                  {inspection.evidence.sha256}
                </code>
              </div>
              <details>
                <summary className="cursor-pointer text-[#a1a1aa]">
                  Matched signals ({inspection.evidence.signals.length})
                </summary>
                <ul className="mt-2 flex list-disc flex-col gap-1 pl-5 text-[13px]">
                  {inspection.evidence.signals.map((signal, i) => (
                    <li key={`${signal.label}-${signal.start}-${i}`}>
                      {signal.label}: "{signal.excerpt}"
                    </li>
                  ))}
                </ul>
              </details>
            </Panel>

            <Panel index={2} title="Named authority">
              <Field
                label="Named human"
                value={
                  inspection.namedAuthority.named
                    ? inspection.namedAuthority.name
                    : "Not found"
                }
              />
              <Field
                label="Role"
                value={inspection.namedAuthority.role ?? "Not found"}
              />
              <Field
                label="Personal review stated"
                value={
                  inspection.namedAuthority.personalReviewStated ? "Yes" : "No"
                }
              />
              {inspection.namedAuthority.excerpt ? (
                <Field
                  label="Matched text"
                  value={`"${inspection.namedAuthority.excerpt}"`}
                />
              ) : null}
              {inspection.namedAuthority.gap ? (
                <p
                  className="rounded-lg border p-3 text-[13px] text-[#fef08a]"
                  style={{ borderColor: "rgba(250,204,21,0.35)" }}
                >
                  Gap: {inspection.namedAuthority.gap}
                </p>
              ) : (
                <p className="text-[13px] text-[#a1a1aa]">
                  A named person and a statement of personal review are both
                  present. The human reading this still decides what it means
                  for them.
                </p>
              )}
            </Panel>

            <Panel index={3} title="Reasoning">
              <p>{inspection.reasoning.summary}</p>
              <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px]">
                {inspection.reasoning.rules.map((rule) => (
                  <li key={rule.rule}>
                    <span className="text-[#a1a1aa]">{rule.rule}: </span>
                    {rule.result}
                  </li>
                ))}
              </ul>
              <p className="text-[12px] text-[#a1a1aa]">
                Rules come from the governing layer in
                lib/ai/governing-layer.ts. A model cannot change this finding.
              </p>
            </Panel>

            <Panel index={4} title="Timestamps">
              <Field
                label="Date of reply or decision"
                value={`${inspection.timestamps.replyDate ?? "Not found"} (${inspection.timestamps.replyDateSource})`}
              />
              <Field
                label="Inspected at (UTC)"
                value={
                  <time dateTime={inspection.timestamps.inspectedAtUtc}>
                    {inspection.timestamps.inspectedAtUtc}
                  </time>
                }
              />
              <Field
                label="Receipt commitment ID"
                value={
                  <code className="break-all text-[12px]">
                    {inspection.timestamps.receiptId}
                  </code>
                }
              />
            </Panel>
          </div>

          <section
            aria-labelledby="handoff-heading"
            className="flex flex-col gap-3 rounded-xl border p-4"
            style={PANEL_STYLE}
          >
            <h2
              className="text-[16px] font-medium text-[#f4f4f5]"
              id="handoff-heading"
            >
              Export a written handoff
            </h2>
            <p className="text-[13px] text-[#a1a1aa]">
              The handoff carries the question word for word, the locked
              finding, the four records above, and the local SHA-256
              fingerprint. {inspection.disclaimer}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() =>
                  download(
                    `${inspection.timestamps.receiptId}.md`,
                    buildHandoffMarkdown(inspection),
                    "text/markdown"
                  )
                }
                type="button"
                variant="outline"
              >
                <DownloadIcon aria-hidden="true" className="size-4" />
                Download Markdown
              </Button>
              <Button
                onClick={() =>
                  download(
                    `${inspection.timestamps.receiptId}.json`,
                    buildHandoffJson(inspection),
                    "application/json"
                  )
                }
                type="button"
                variant="outline"
              >
                <FileJsonIcon aria-hidden="true" className="size-4" />
                Download JSON
              </Button>
              <Button onClick={copySummary} type="button" variant="outline">
                <ClipboardCopyIcon aria-hidden="true" className="size-4" />
                Copy summary
              </Button>
            </div>
            <p className="text-[13px] text-[#a1a1aa]">
              Want help understanding the gaps?{" "}
              <Link
                className="text-[#5eead4] underline underline-offset-4"
                href="/"
              >
                Ask Iris to explain gaps or draft a follow-up
              </Link>
              . The finding above stays as it is. You decide what to do next.
            </p>
          </section>
        </div>
      ) : null}

      <footer className="text-[12px] text-[#71717a]">
        Not legal advice. Certification mark UK00004343685, registered with the
        UK Intellectual Property Office.
      </footer>
    </div>
  );
}
