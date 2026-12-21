/**
 * Deterministic named-human check for the /check front door.
 *
 * Pure TypeScript. No model call, no network call, no database.
 * The finding comes only from classifyReply in lib/ai/governing-layer.ts.
 * The SHA-256 fingerprint matches createLocalCommitment in lib/person-gate/index.ts
 * (sha256 of `${label}\n${facts}`), computed with Web Crypto so it runs in the
 * browser and in Node without sending the reply anywhere.
 */

import {
  BURGESS_MARK,
  BURGESS_QUESTION,
  type Classification,
  classifyReply,
  collectReplySignals,
  findNamedReviewer,
  type ReplySignalMatch,
} from "../ai/governing-layer";

export const CHECK_COMMITMENT_LABEL = "iris-check";

export const NOT_LEGAL_ADVICE =
  "Not legal advice. A finding is advisory until a named human stands behind it.";

export const COMPUTED_NOTE =
  "Computed deterministically inside Iris before any AI model spoke. No model was asked to decide whether a review happened.";

export type EvidenceSegment = {
  text: string;
  highlighted: boolean;
  labels: string[];
};

export type CaseInspection = {
  schema: "iris-check/1";
  question: string;
  mark: string;
  finding: {
    classification: Classification;
    locked: true;
    noticed: string[];
    meaning: string;
    computedBy: string;
  };
  evidence: {
    text: string;
    segments: EvidenceSegment[];
    signals: ReplySignalMatch[];
    sha256: string;
    commitmentLabel: string;
    wordCount: number;
    source: string;
  };
  namedAuthority: {
    named: boolean;
    name: string | null;
    role: string | null;
    excerpt: string | null;
    personalReviewStated: boolean;
    personalReviewExcerpt: string | null;
    gap: string | null;
  };
  reasoning: {
    summary: string;
    rules: Array<{ rule: string; result: string }>;
  };
  timestamps: {
    replyDate: string | null;
    replyDateSource: "provided" | "found in text" | "not found";
    inspectedAtUtc: string;
    receiptId: string;
  };
  disclaimer: string;
};

export type InspectOptions = {
  replyDate?: string | null;
  inspectedAt?: Date | string;
  source?: string;
};

const MEANINGS: Record<Classification, string> = {
  SOVEREIGN:
    "A named human says they personally reviewed the specific facts of this situation.",
  NULL: "No individual human is shown to have reviewed the specific facts. The decision reads as processed, not considered.",
  AMBIGUOUS:
    "The reply uses process language, or leaves out a name, so it does not show whether a named human reviewed the specific facts.",
};

const ROLE_WORDS =
  /\b(caseworker|reviewing officer|decision maker|assessor|reviewer|officer|adviser|advisor)\b/i;

const MONTHS =
  "January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec";

const DATE_PATTERNS = [
  /\b\d{4}-\d{2}-\d{2}\b/,
  new RegExp(
    `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTHS})\\.?\\s+\\d{4}\\b`,
    "i"
  ),
  new RegExp(
    `\\b(?:${MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}\\b`,
    "i"
  ),
  /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{4}\b/,
];

export function findReplyDate(text: string): string | null {
  let best: { index: number; value: string } | null = null;
  for (const pattern of DATE_PATTERNS) {
    const match = pattern.exec(text);
    if (match && (best === null || match.index < best.index)) {
      best = { index: match.index, value: match[0] };
    }
  }
  return best?.value ?? null;
}

export async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** Same value as createLocalCommitment(label, facts) in lib/person-gate. */
export function localCommitment(label: string, facts: string): Promise<string> {
  return sha256Hex(`${label}\n${facts}`);
}

function buildSegments(
  text: string,
  signals: ReplySignalMatch[]
): EvidenceSegment[] {
  if (signals.length === 0) {
    return [{ text, highlighted: false, labels: [] }];
  }
  const segments: EvidenceSegment[] = [];
  let cursor = 0;
  const sorted = [...signals].sort(
    (a, b) => a.start - b.start || b.end - a.end
  );
  let index = 0;
  while (index < sorted.length) {
    const first = sorted[index];
    if (!first) {
      break;
    }
    let end = first.end;
    const labels = new Set<string>([first.label]);
    let next = index + 1;
    while (next < sorted.length) {
      const candidate = sorted[next];
      if (!candidate || candidate.start >= end) {
        break;
      }
      end = Math.max(end, candidate.end);
      labels.add(candidate.label);
      next += 1;
    }
    if (first.start > cursor) {
      segments.push({
        text: text.slice(cursor, first.start),
        highlighted: false,
        labels: [],
      });
    }
    if (first.start >= cursor) {
      segments.push({
        text: text.slice(first.start, end),
        highlighted: true,
        labels: [...labels],
      });
      cursor = end;
    }
    index = next;
  }
  if (cursor < text.length) {
    segments.push({
      text: text.slice(cursor),
      highlighted: false,
      labels: [],
    });
  }
  return segments;
}

function uniqueLabels(signals: ReplySignalMatch[], group: string): string[] {
  return [
    ...new Set(
      signals.filter((s) => s.group === group).map((s) => s.label.trim())
    ),
  ];
}

function listOrNone(labels: string[]): string {
  return labels.length > 0 ? labels.join("; ") : "none";
}

function explainFinding(
  classification: Classification,
  signals: ReplySignalMatch[],
  named: boolean,
  personal: boolean
): { summary: string; rules: Array<{ rule: string; result: string }> } {
  const automated = uniqueLabels(signals, "automated");
  const vague = uniqueLabels(signals, "vague");
  const evasions = uniqueLabels(signals, "evasion");
  const decision = signals.some((s) => s.group === "decision");

  const rules = [
    {
      rule: "Personal review stated in the first person",
      result: personal ? "yes" : "no",
    },
    { rule: "Named human reviewer found", result: named ? "yes" : "no" },
    {
      rule: "Automated or system signals",
      result: listOrNone(automated),
    },
    { rule: "Vague process language", result: listOrNone(vague) },
    { rule: "Evasion patterns", result: listOrNone(evasions) },
    { rule: "Decision language", result: decision ? "yes" : "no" },
  ];

  let summary: string;
  if (
    classification === "SOVEREIGN" &&
    personal &&
    named &&
    vague.length === 0 &&
    automated.length === 0 &&
    evasions.length === 0
  ) {
    summary =
      "Locked SOVEREIGN: the reply states a personal review of the specific facts, a named reviewer is identified, and there is no automated, vague, or evasive language.";
  } else if (
    classification === "AMBIGUOUS" &&
    (vague.length > 0 || evasions.length > 0 || (personal && !named))
  ) {
    const reasons: string[] = [];
    if (vague.length > 0) {
      reasons.push(`vague process language (${vague.join("; ")})`);
    }
    if (evasions.length > 0) {
      reasons.push(`evasion patterns (${evasions.join("; ")})`);
    }
    if (personal && !named) {
      reasons.push("a personal review is claimed but no reviewer is named");
    }
    summary = `Locked AMBIGUOUS: ${reasons.join(", ")}.`;
  } else if (
    classification === "NULL" &&
    (automated.length > 0 || (decision && !personal))
  ) {
    const reasons: string[] = [];
    if (automated.length > 0) {
      reasons.push(`automated or system signals (${automated.join("; ")})`);
    }
    if (decision && !personal) {
      reasons.push(
        "decision language with no statement that a person reviewed the specific facts"
      );
    }
    summary = `Locked NULL: ${reasons.join(", and ")}.`;
  } else if (classification === "AMBIGUOUS") {
    summary =
      "Locked AMBIGUOUS: the reply does not show a named personal review, and it does not clearly read as automated or as a decision made without one.";
  } else {
    summary = `Locked ${classification} by the deterministic classifier in Iris.`;
  }

  return { summary, rules };
}

function toUtcIso(value: Date | string | undefined): string {
  if (value === undefined) {
    return new Date().toISOString();
  }
  const date = typeof value === "string" ? new Date(value) : value;
  return Number.isNaN(date.getTime())
    ? new Date().toISOString()
    : date.toISOString();
}

export async function inspectCase(
  input: string,
  options: InspectOptions = {}
): Promise<CaseInspection> {
  const text = input.replace(/\r\n/g, "\n").trim();
  const { classification, noticed } = classifyReply(text);
  const signals = collectReplySignals(text);
  const reviewer = findNamedReviewer(text);
  const personalSignal = signals.find((s) => s.group === "personal-review");
  const personal = Boolean(personalSignal);
  const named = reviewer !== null;

  const sha256 = await localCommitment(CHECK_COMMITMENT_LABEL, text);

  const provided = options.replyDate?.trim() ? options.replyDate.trim() : null;
  const found = provided ? null : findReplyDate(text);
  const replyDate = provided ?? found;

  const roleMatch = reviewer ? ROLE_WORDS.exec(reviewer.excerpt) : null;
  const roleFromSignature = roleMatch
    ? null
    : reviewer
      ? ROLE_WORDS.exec(
          text.slice(reviewer.end, reviewer.end + 80).split("\n\n")[0] ?? ""
        )
      : null;

  let gap: string | null = null;
  if (!named && !personal) {
    gap =
      "No named human and no statement of personal review were found in this reply.";
  } else if (!named) {
    gap =
      "A personal review is mentioned, but no named human is identified. Ask for a name, a role, and a date.";
  } else if (!personal) {
    gap =
      "A name appears, but the reply does not say that person personally reviewed the specific facts.";
  }

  return {
    schema: "iris-check/1",
    question: BURGESS_QUESTION,
    mark: BURGESS_MARK,
    finding: {
      classification,
      locked: true,
      noticed,
      meaning: MEANINGS[classification],
      computedBy: COMPUTED_NOTE,
    },
    evidence: {
      text,
      segments: buildSegments(text, signals),
      signals,
      sha256,
      commitmentLabel: CHECK_COMMITMENT_LABEL,
      wordCount: text.split(/\s+/).filter(Boolean).length,
      source: options.source ?? "pasted text",
    },
    namedAuthority: {
      named,
      name: reviewer?.name ?? null,
      role: roleMatch?.[1] ?? roleFromSignature?.[1] ?? null,
      excerpt: reviewer?.excerpt ?? null,
      personalReviewStated: personal,
      personalReviewExcerpt: personalSignal?.excerpt ?? null,
      gap,
    },
    reasoning: explainFinding(classification, signals, named, personal),
    timestamps: {
      replyDate,
      replyDateSource: provided
        ? "provided"
        : found
          ? "found in text"
          : "not found",
      inspectedAtUtc: toUtcIso(options.inspectedAt),
      receiptId: `iris-check-${sha256.slice(0, 16)}`,
    },
    disclaimer: NOT_LEGAL_ADVICE,
  };
}

export type ParsedImport = {
  text: string;
  replyDate: string | null;
};

const TEXT_KEYS = [
  "text",
  "reply",
  "body",
  "content",
  "letter",
  "message",
  "institutionalReply",
];
const DATE_KEYS = ["replyDate", "date", "decidedAt", "reply_date"];

function pickString(
  record: Record<string, unknown>,
  keys: string[]
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }
  return null;
}

/**
 * Reads a pasted or uploaded redacted case. Plain text is used as is.
 * JSON may be a string, an object with a text field, or an array of those.
 */
export function parseImportedCase(
  raw: string,
  filename?: string
): ParsedImport {
  const trimmed = raw.replace(/^\uFEFF/, "").trim();
  const looksJson =
    (filename?.toLowerCase().endsWith(".json") ?? false) ||
    trimmed.startsWith("{") ||
    trimmed.startsWith("[");
  if (!looksJson) {
    return { text: trimmed, replyDate: null };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    if (filename?.toLowerCase().endsWith(".json")) {
      throw new Error(
        "That JSON file could not be read. Check it is valid JSON."
      );
    }
    return { text: trimmed, replyDate: null };
  }

  if (typeof parsed === "string") {
    return { text: parsed.trim(), replyDate: null };
  }
  const record = Array.isArray(parsed) ? parsed[0] : parsed;
  if (record && typeof record === "object") {
    const obj = record as Record<string, unknown>;
    const text = pickString(obj, TEXT_KEYS);
    if (text) {
      return { text: text.trim(), replyDate: pickString(obj, DATE_KEYS) };
    }
  }
  throw new Error(
    'No reply text found in that JSON. Use a field named "text" or "reply".'
  );
}

function quote(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

export function buildHandoffMarkdown(inspection: CaseInspection): string {
  const { finding, evidence, namedAuthority, reasoning, timestamps } =
    inspection;
  const lines = [
    "# Iris written handoff: named-human check",
    "",
    `_${inspection.disclaimer}_`,
    "",
    "## The question, word for word",
    "",
    `> ${inspection.question}`,
    "",
    "## Locked finding",
    "",
    `**${finding.classification}**`,
    "",
    finding.meaning,
    "",
    finding.computedBy,
    "",
    `Noticed: ${finding.noticed.length > 0 ? finding.noticed.join("; ") : "no named rule"}.`,
    "",
    "## 1. Evidence",
    "",
    quote(evidence.text),
    "",
    `- Source: ${evidence.source}`,
    `- Words: ${evidence.wordCount}`,
    `- Local SHA-256 commitment (${evidence.commitmentLabel}): \`${evidence.sha256}\``,
    "",
    "## 2. Named authority",
    "",
    `- Named human: ${namedAuthority.named ? namedAuthority.name : "not found"}`,
    `- Role: ${namedAuthority.role ?? "not found"}`,
    `- Personal review stated: ${namedAuthority.personalReviewStated ? "yes" : "no"}`,
  ];
  if (namedAuthority.excerpt) {
    lines.push(`- Matched text: "${namedAuthority.excerpt}"`);
  }
  if (namedAuthority.gap) {
    lines.push(`- Gap: ${namedAuthority.gap}`);
  }
  lines.push(
    "",
    "## 3. Reasoning",
    "",
    reasoning.summary,
    "",
    ...reasoning.rules.map((r) => `- ${r.rule}: ${r.result}`),
    "",
    "## 4. Timestamps",
    "",
    `- Date of reply or decision: ${timestamps.replyDate ?? "not found"} (${timestamps.replyDateSource})`,
    `- Inspected at (UTC): ${timestamps.inspectedAtUtc}`,
    `- Receipt commitment ID: ${timestamps.receiptId}`,
    "",
    "## Verification",
    "",
    `The fingerprint is the SHA-256 of "${evidence.commitmentLabel}", a line break, and the reply text above, computed locally on the device that ran the check. Anyone can recompute it from the quoted text to confirm the handoff matches what was inspected. It does not prove who wrote the reply.`,
    "",
    `Certification mark ${inspection.mark}. ${inspection.disclaimer}`,
    ""
  );
  return lines.join("\n");
}

export function buildHandoffJson(inspection: CaseInspection): string {
  return JSON.stringify(
    {
      ...inspection,
      verification: {
        algorithm: "SHA-256",
        input: `${inspection.evidence.commitmentLabel}\\n<reply text>`,
        note: "Computed locally. Recompute from the quoted text to confirm the handoff matches what was inspected. It does not prove who wrote the reply.",
      },
    },
    null,
    2
  );
}

export function buildHandoffSummary(inspection: CaseInspection): string {
  return [
    `Iris named-human check: ${inspection.finding.classification}`,
    `Question: ${inspection.question}`,
    `Receipt: ${inspection.timestamps.receiptId}`,
    `SHA-256: ${inspection.evidence.sha256}`,
    `Inspected at (UTC): ${inspection.timestamps.inspectedAtUtc}`,
    inspection.disclaimer,
  ].join("\n");
}

export type WorkedExample = {
  id: string;
  title: string;
  description: string;
  expected: Classification;
  text: string;
  replyDate?: string;
};

export const WORKED_EXAMPLES: WorkedExample[] = [
  {
    id: "automated-refusal",
    title: "Worked example: automated refusal",
    description:
      "A redacted council tax reply sent from a no-reply address. Expect NULL.",
    expected: "NULL",
    replyDate: "4 December 2026",
    text: [
      "From: no-reply@[council redacted]",
      "Date: 4 December 2026",
      "",
      "Dear [Name redacted],",
      "",
      "Thank you for contacting us about your council tax account [reference redacted]. This is an automated message. Your account has been processed by our system and your request has been refused.",
      "",
      "Please do not respond to this address.",
      "",
      "Council Tax Team",
    ].join("\n"),
  },
  {
    id: "named-caseworker",
    title: "Worked example: named caseworker review",
    description:
      "A redacted benefits reply from a caseworker who says they reviewed the specific facts. Expect SOVEREIGN.",
    expected: "SOVEREIGN",
    text: [
      "Date: 9 December 2026",
      "",
      "Dear [Name redacted],",
      "",
      "My name is Alex Example, benefits caseworker. I have personally reviewed the specific facts of your situation, including the evidence you sent on 1 December 2026. I decided to look at your award again and will write to you with the outcome.",
      "",
      "Yours sincerely,",
      "Alex Example",
      "Benefits caseworker",
    ].join("\n"),
  },
];

export const REDACTED_CASE_IMPORT = {
  filename: "redacted-case-import.json",
  contents: JSON.stringify(
    {
      title: "Redacted utility complaint reply (sample import)",
      replyDate: "2 December 2026",
      text: [
        "Dear [Name redacted],",
        "",
        "Thank you for your email about your energy bill [account redacted]. Your complaint was reviewed in line with our policy and a member of our team looked at it. Our processes include quality assured checks.",
        "",
        "Customer Care",
      ].join("\n"),
    },
    null,
    2
  ),
};
