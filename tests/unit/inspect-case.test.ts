import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyReply } from "@/lib/ai/governing-layer";
import {
  buildHandoffJson,
  buildHandoffMarkdown,
  buildHandoffSummary,
  CHECK_COMMITMENT_LABEL,
  inspectCase,
  parseImportedCase,
  REDACTED_CASE_IMPORT,
  WORKED_EXAMPLES,
} from "@/lib/check/inspect-case";
import { createLocalCommitment } from "@/lib/person-gate";

const FIXED_TIME = "2026-12-21T19:00:00.000Z";
const QUESTION =
  "Was a human member of the team able to personally review the specific facts of my specific situation?";

function example(id: string) {
  const found = WORKED_EXAMPLES.find((item) => item.id === id);
  if (!found) {
    throw new Error(`missing worked example ${id}`);
  }
  return found;
}

describe("inspect-case worked examples", () => {
  it("ships two redacted worked examples", () => {
    assert.equal(WORKED_EXAMPLES.length, 2);
    for (const item of WORKED_EXAMPLES) {
      assert.match(item.text, /\[Name redacted\]/);
    }
  });

  it("locks NULL for the automated refusal example", async () => {
    const item = example("automated-refusal");
    const result = await inspectCase(item.text, {
      inspectedAt: FIXED_TIME,
      replyDate: item.replyDate,
    });
    assert.equal(result.finding.classification, "NULL");
    assert.equal(result.finding.locked, true);
    assert.equal(result.namedAuthority.named, false);
    assert.ok(result.namedAuthority.gap);
    assert.ok(result.finding.noticed.includes("Automated message"));
  });

  it("locks SOVEREIGN for the named caseworker example", async () => {
    const item = example("named-caseworker");
    const result = await inspectCase(item.text, { inspectedAt: FIXED_TIME });
    assert.equal(result.finding.classification, "SOVEREIGN");
    assert.equal(result.namedAuthority.named, true);
    assert.equal(result.namedAuthority.name, "Alex Example");
    assert.equal(result.namedAuthority.role, "caseworker");
    assert.equal(result.namedAuthority.personalReviewStated, true);
    assert.equal(result.namedAuthority.gap, null);
    assert.equal(result.timestamps.replyDate, "9 December 2026");
    assert.equal(result.timestamps.replyDateSource, "found in text");
  });
});

describe("inspect-case redacted import", () => {
  it("reads the sample JSON import and locks AMBIGUOUS", async () => {
    const parsed = parseImportedCase(
      REDACTED_CASE_IMPORT.contents,
      REDACTED_CASE_IMPORT.filename
    );
    assert.equal(parsed.replyDate, "2 December 2026");
    const result = await inspectCase(parsed.text, {
      replyDate: parsed.replyDate,
      inspectedAt: FIXED_TIME,
      source: "import",
    });
    assert.equal(result.finding.classification, "AMBIGUOUS");
    assert.equal(result.timestamps.replyDateSource, "provided");
    assert.equal(result.evidence.source, "import");
  });

  it("reads plain text imports as they are", () => {
    const parsed = parseImportedCase("Dear [Name redacted],\r\nHello", "a.txt");
    assert.equal(parsed.text, "Dear [Name redacted],\r\nHello");
    assert.equal(parsed.replyDate, null);
  });

  it("accepts alternative JSON field names", () => {
    const parsed = parseImportedCase(
      JSON.stringify({ reply: "Some reply", date: "1 May 2026" }),
      "case.json"
    );
    assert.deepEqual(parsed, { text: "Some reply", replyDate: "1 May 2026" });
  });

  it("rejects broken JSON files and JSON without reply text", () => {
    assert.throws(() => parseImportedCase("{not json", "case.json"));
    assert.throws(() => parseImportedCase('{"other": 1}', "case.json"));
  });
});

describe("inspect-case deterministic finding", () => {
  const samples = [
    ...WORKED_EXAMPLES.map((item) => item.text),
    parseImportedCase(REDACTED_CASE_IMPORT.contents).text,
    "We cannot help with this.",
    "Hello there",
    "I personally reviewed it.",
  ];

  it("always matches classifyReply in the governing layer", async () => {
    for (const text of samples) {
      const result = await inspectCase(text, { inspectedAt: FIXED_TIME });
      const direct = classifyReply(text.trim());
      assert.equal(result.finding.classification, direct.classification);
      assert.deepEqual(result.finding.noticed, direct.noticed);
    }
  });

  it("gives the same finding and fingerprint every time", async () => {
    const text = example("automated-refusal").text;
    const a = await inspectCase(text, { inspectedAt: FIXED_TIME });
    const b = await inspectCase(text, { inspectedAt: FIXED_TIME });
    assert.deepEqual(a, b);
  });

  it("uses the same local SHA-256 commitment as person-gate", async () => {
    const text = example("named-caseworker").text.trim();
    const result = await inspectCase(text, { inspectedAt: FIXED_TIME });
    assert.equal(
      result.evidence.sha256,
      createLocalCommitment(CHECK_COMMITMENT_LABEL, text)
    );
    assert.equal(
      result.timestamps.receiptId,
      `iris-check-${result.evidence.sha256.slice(0, 16)}`
    );
  });

  it("highlights exactly the matched evidence text", async () => {
    const result = await inspectCase(example("automated-refusal").text, {
      inspectedAt: FIXED_TIME,
    });
    const joined = result.evidence.segments.map((s) => s.text).join("");
    assert.equal(joined, result.evidence.text);
    const highlighted = result.evidence.segments
      .filter((s) => s.highlighted)
      .map((s) => s.text.toLowerCase());
    assert.ok(highlighted.some((t) => t.includes("automated message")));
  });

  it("records the UTC inspection time", async () => {
    const result = await inspectCase("We cannot help.", {
      inspectedAt: "2026-12-21T19:00:00Z",
    });
    assert.equal(result.timestamps.inspectedAtUtc, FIXED_TIME);
  });
});

describe("inspect-case written handoff", () => {
  it("exports Markdown with the question, finding, panels and hash", async () => {
    const result = await inspectCase(example("named-caseworker").text, {
      inspectedAt: FIXED_TIME,
    });
    const md = buildHandoffMarkdown(result);
    assert.ok(md.includes(QUESTION));
    assert.ok(md.includes("**SOVEREIGN**"));
    for (const heading of [
      "## 1. Evidence",
      "## 2. Named authority",
      "## 3. Reasoning",
      "## 4. Timestamps",
    ]) {
      assert.ok(md.includes(heading), heading);
    }
    assert.ok(md.includes(result.evidence.sha256));
    assert.ok(md.includes(result.timestamps.receiptId));
    assert.match(md, /Not legal advice/);
  });

  it("exports JSON that round-trips the inspection", async () => {
    const result = await inspectCase(example("automated-refusal").text, {
      inspectedAt: FIXED_TIME,
    });
    const parsed = JSON.parse(buildHandoffJson(result));
    assert.equal(parsed.question, QUESTION);
    assert.equal(parsed.finding.classification, "NULL");
    assert.equal(parsed.evidence.sha256, result.evidence.sha256);
    assert.equal(parsed.verification.algorithm, "SHA-256");
    assert.match(parsed.disclaimer, /Not legal advice/);
  });

  it("builds a short copyable summary", async () => {
    const result = await inspectCase(example("automated-refusal").text, {
      inspectedAt: FIXED_TIME,
    });
    const summary = buildHandoffSummary(result);
    assert.ok(summary.includes("NULL"));
    assert.ok(summary.includes(QUESTION));
    assert.match(summary, /Not legal advice/);
  });

  it("uses no em dashes or en dashes in exports or examples", async () => {
    for (const item of WORKED_EXAMPLES) {
      const result = await inspectCase(item.text, { inspectedAt: FIXED_TIME });
      const all =
        buildHandoffMarkdown(result) +
        buildHandoffJson(result) +
        buildHandoffSummary(result);
      assert.doesNotMatch(all, /[\u2013\u2014]/);
    }
  });
});
