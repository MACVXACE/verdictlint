// Renderers. Human text, JSON and SARIF 2.1.0, plus redaction for logs that others can read.

import { RULES } from "./registry.ts";
import type { Report } from "./types.ts";

/** Backtick-quoted text the tool writes itself. Everything else in backticks comes from the input. */
const FIXED = new Set([
  "-e", "&&", "||", "set +e", "$?", "$LASTEXITCODE", "exit 0", "outcome", "conclusion", "success", "continue-on-error", "continue-on-error: true",
  "outcome: failure", "conclusion: success", "if:", "bash -e", "sh -e", "shell: bash", "shell: sh", "shell: pwsh", "shell: powershell", "-e -o pipefail",
  "head", "verdict-gate", "tee", "cat", "tail", "sed", "pwsh", "-o pipefail",
]);

/** FNV-1a, 64 bit. Used for stable ids, not for security. */
export function fingerprint(...parts: (string | null)[]): string {
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(parts.map((p) => p ?? "").join("\0"))) h = ((h ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
  return h.toString(16).padStart(16, "0");
}

/** Removes everything copied from the input except file paths and positions. */
export function redact(report: Report): Report {
  const text = (s: string) => s.replace(/`([^`]*)`/g, (whole, inner: string) => (FIXED.has(inner) ? whole : "`[redacted]`"));
  const value = (s: string | null) => (s === null ? null : "[redacted]");
  return {
    ...report,
    findings: report.findings.map((f) => ({
      ...f, job: value(f.job), step: value(f.step), command: value(f.command), message: text(f.message), trace: f.trace.map(text),
      fix: f.fix && { ...f.fix, description: text(f.fix.description), edits: [], changes: [] },
    })),
    errors: report.errors.map((e) => ({ ...e, message: text(e.message) })),
    residual: report.residual.map((r) => ({ ...r, reason: text(r.reason) })),
    coverage: { ...report.coverage, unmatchedRequired: report.coverage.unmatchedRequired.map(() => "[redacted]") },
  };
}

export const toJson = (report: Report): string => `${JSON.stringify(report, null, 2)}\n`;

// Terminal control characters from a workflow must not reach the reader's terminal.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "\uFFFD");

export function toHuman(report: Report): string {
  const out: string[] = [];
  for (const e of report.errors) out.push(`${e.file}${e.line === null ? "" : `:${e.line}`}  input error  ${e.message}`);
  const shown = new Map<string, number>();
  for (const f of report.findings) {
    out.push(`${f.file}:${f.line}:${f.column}  ${f.severity}  ${f.rule}  ${f.message}`);
    if (f.command !== null) out.push(`    ${f.command}`);
    if (!f.fix) continue;
    // One change can clear several findings, such as every job a gate forgot.
    const key = `${f.file}\0${JSON.stringify(f.fix.edits)}`;
    const earlier = f.fix.edits.length > 0 ? shown.get(key) : undefined;
    if (earlier !== undefined) { out.push(`    fix: the same change as for line ${earlier}`); continue; }
    shown.set(key, f.line);
    out.push(`    fix: ${f.fix.description}`);
    for (const { line, remove, add } of f.fix.changes) {
      const last = line + remove.length - 1;
      out.push(remove.length === 0 ? `    insert ${line === 1 ? "before line 1" : `after line ${line - 1}`}:` : `    replace ${last > line ? `lines ${line}-${last}` : `line ${line}`} with:`, "", ...add, "");
    }
  }
  if (out.length > 0 && out[out.length - 1] !== "") out.push("");
  const c = report.coverage;
  const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const errors = report.findings.filter((f) => f.severity === "error").length;
  out.push(`${n(errors, "error")}, ${n(report.findings.length - errors, "warning")}${c.suppressed > 0 ? `, ${c.suppressed} suppressed` : ""}`);
  out.push(`Inspected ${n(c.files, "file")}, ${n(c.jobs, "job")}, ${n(c.scripts, "script")}. ${n(c.verdictCommands, "test, lint or build command")}: ${c.reachesStep} fail the step, ${c.handled} read by the script, ${c.masked} masked, ${c.undecided} undecided.`);
  const gaps = [
    c.unparsedFiles > 0 ? n(c.unparsedFiles, "unreadable file") : "",
    c.unparsed > 0 ? n(c.unparsed, "unparsed script") : "",
    c.unsupportedShell > 0 ? `${n(c.unsupportedShell, "script")} in unsupported shells` : "",
    c.inconclusive > 0 ? n(c.inconclusive, "inconclusive script") : "",
    c.assumedShell > 0 ? `${n(c.assumedShell, "script")} with an assumed Linux runner` : "",
    c.reusableCalls > 0 ? n(c.reusableCalls, "reusable workflow call") : "",
    c.unmatchedRequired.length > 0 ? `required checks not found: ${c.unmatchedRequired.join(", ")}` : "",
  ].filter((g) => g !== "");
  if (gaps.length > 0) out.push(`Not decided: ${gaps.join("; ")}. Use --json for the list.`);
  return `${out.map(clean).join("\n")}\n`;
}

export function toSarif(report: Report): string {
  const uri = (path: string) => path.split(/[\\/]/).map(encodeURIComponent).join("/");
  const sarif = {
    $schema: "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: {
        name: "verdictlint", version: report.version, semanticVersion: report.version,
        rules: RULES.map((r) => ({
          id: r.id, name: r.name, shortDescription: { text: r.summary }, fullDescription: { text: r.summary },
          help: { text: r.help, markdown: r.help }, defaultConfiguration: { level: r.severity }, properties: { tags: ["reliability", "ci"] },
        })),
      } },
      columnKind: "utf16CodeUnits",
      invocations: [{
        executionSuccessful: report.errors.length === 0,
        toolExecutionNotifications: [
          ...report.errors.map((e) => ({
            level: "error", message: { text: e.message },
            locations: [{ physicalLocation: { artifactLocation: { uri: uri(e.file) }, ...(e.line === null ? {} : { region: { startLine: e.line } }) } }],
          })),
          ...report.residual.map((r) => ({
            level: "note", message: { text: r.reason },
            locations: [{ physicalLocation: { artifactLocation: { uri: uri(r.file) }, region: { startLine: r.line } } }],
          })),
        ],
      }],
      results: report.findings.map((f) => ({
        ruleId: f.rule, ruleIndex: RULES.findIndex((r) => r.id === f.rule), level: f.severity,
        message: { text: f.fix ? `${f.message} Fix: ${f.fix.description}` : f.message },
        locations: [{
          physicalLocation: {
            artifactLocation: { uri: uri(f.file) },
            region: { startLine: f.line, startColumn: f.column, endLine: f.endLine, endColumn: Math.max(f.endColumn, f.endLine === f.line ? f.column + 1 : 1) },
          },
        }],
        partialFingerprints: { "verdictlint/v1": fingerprint(f.rule, f.file, f.job, f.step, f.command) },
      })),
      properties: { coverage: report.coverage },
    }],
  };
  return `${JSON.stringify(sarif, null, 2)}\n`;
}
