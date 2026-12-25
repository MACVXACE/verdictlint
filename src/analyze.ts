// Entry point: file text in, report out. No I/O, so the same code runs in Node and in the browser.

import { classify, ignoresBuild, type Kind } from "./commands.ts";
import { onlyAfterFailure, osCondition } from "./expr.ts";
import { changes, applyFix, posixFixes, pwshFixes, type Candidate } from "./fixes.ts";
import { gateFindings, quote } from "./gates.ts";
import { readWorkflow, type Job, type Shell, type Step } from "./model.ts";
import { analyzePwsh, lastBuildUserPwsh } from "./pwsh.ts";
import { ruleById } from "./registry.ts";
import { maskExpressions, parseShell, walk, type List, type Simple } from "./shell/parse.ts";
import { argvOf, simulate, type Cause } from "./shell/sim.ts";
import type { Coverage, Finding, InputFile, Options, Report, Severity } from "./types.ts";
import { VERSION } from "./version.ts";
import { Source, type Scalar } from "./yaml.ts";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_VERDICTS_PER_SCRIPT = 300;
/** Work spent on checking fixes, per file, in characters times commands. Past this, findings are reported without a fix. */
const MAX_RESCAN = 50_000_000;
const CAUSE_RULE: Record<Cause, string> = { pipe: "VL101", "and-list": "VL102", overwritten: "VL103", fallback: "VL104" };
const IGNORE = /#\s{0,8}verdictlint:\s{0,8}ignore\s{1,8}(VL\d{3}(?:\s?,\s?VL\d{3}){0,20})\s{1,8}--\s{1,8}\S/;

interface Located { rule: string; start: number; end: number; job: Job; step: Step | null; command: string | null; message: string; trace: string[]; fixes: Candidate[]; severity?: Severity | undefined }

/** Where the last command starts that could fail because an earlier build did, or -1. */
function lastBuildUser(ast: List): number {
  let last = -1;
  walk(ast, (c) => { if (c.type === "test" || (c.type === "simple" && !ignoresBuild(argvOf(c)))) last = Math.max(last, c.start); });
  return last;
}

class FileAnalysis {
  readonly found: Located[] = [];
  constructor(private readonly path: string, private readonly src: Source, private readonly report: Report, private readonly propose: boolean) {}

  private residual(offset: number, reason: string): void {
    this.report.residual.push({ file: this.path, line: this.src.position(offset).line, reason });
  }

  job(job: Job): void {
    this.report.coverage.jobs++;
    if (job.uses !== null) {
      this.report.coverage.reusableCalls++;
      this.residual(job.keyOffset, "calls a reusable workflow, which is analysed only if its file is in the input");
    }
    job.steps.forEach((step, i) => {
      if (step.run === null) return;
      if (step.assumedShell) this.report.coverage.assumedShell++;
      const seen = new Set<string>();
      const os = step.shells.length > 1 ? osCondition(step.ifText) : "any";
      for (const shell of step.shells) {
        if ((os === "posix" && shell.kind === "pwsh") || (os === "windows" && shell.kind === "posix")) continue;
        const before = this.found.length;
        this.script(job, step, i, step.run, shell, os === "unknown");
        // A matrix can analyse one script under two shells; keep one finding per rule and place.
        for (const f of this.found.splice(before)) {
          const key = `${f.rule}:${f.start}`;
          if (!seen.has(key)) { seen.add(key); this.found.push(f); }
        }
      }
    });
    this.constantConclusions(job);
  }

  private script(job: Job, step: Step, index: number, run: Scalar, shell: Shell, uncertainOs: boolean): void {
    const c = this.report.coverage;
    const start = run.range?.[0] ?? 0;
    c.scripts++;
    if (shell.kind === "unsupported") {
      c.unsupportedShell++;
      this.residual(start, `\`shell: ${shell.name.replace(/`/g, "'")}\` is not analysed`);
      return;
    }
    const value = String(run.value);
    const map = this.src.offsetMap(run) ?? (() => start);
    const text = maskExpressions(value);
    const alreadyRed = onlyAfterFailure(step.ifText);
    const firstFound = this.found.length;
    const tolerated: { start: number; end: number; command: string; logs: string[] }[] = [];
    let undecided = 0;
    const count = (kind: "reachesStep" | "handled" | "undecided" | "masked") => { c.verdictCommands++; c[kind]++; if (kind === "undecided") undecided++; };
    const snippet = (from: number, to: number) => value.slice(from, to).replace(/(?:\\?\s)+/g, " ").trim().slice(0, 200);

    if (shell.kind === "pwsh") {
      const result = analyzePwsh(text);
      if (!result.ok) { c.unparsed++; this.residual(start, `PowerShell script not parsed: ${result.message}`); return; }
      const lastUser = lastBuildUserPwsh(text);
      for (const v of result.verdicts) {
        const at = { start: map(v.start), end: map(v.end), command: snippet(v.start, v.end), logs: [] as string[] };
        if (alreadyRed) { count("handled"); continue; }
        if (v.outcome === "masked" && uncertainOs) {
          count("undecided");
          this.residual(at.start, `${quote(v.verdict.label)}: masked under PowerShell, but the step's \`if:\` may exclude Windows`);
        } else if (v.outcome === "masked") {
          count("masked");
          const lost = this.lostBuild(v.verdict.kind, job, index, v.end <= lastUser);
          this.found.push({
            rule: "VL105", ...at, job, step, severity: lost.severity,
            message: `If ${quote(v.verdict.label)} fails, the step still passes: ${v.detail}.${lost.note}`,
            trace: [`${quote(v.verdict.label)} fails and sets \`$LASTEXITCODE\``, v.detail, "the step is green"],
            fixes: !this.propose ? [] : pwshFixes(this.src, step, run, v.end),
          });
        } else {
          count(v.outcome === "reaches" ? "reachesStep" : v.outcome);
          if (v.outcome === "undecided") this.residual(at.start, `${quote(v.verdict.label)}: ${v.detail}`);
          if (v.outcome === "reaches") tolerated.push(at);
        }
      }
    } else {
      const parsed = parseShell(text);
      if (!parsed.ok) { c.unparsed++; this.residual(map(parsed.offset), `shell script not parsed: ${parsed.message}`); return; }
      const lastUser = lastBuildUser(parsed.ast);
      const targets: Simple[] = [];
      walk(parsed.ast, (x) => { if (x.type === "simple" && classify(argvOf(x)) !== null) targets.push(x); });
      targets.forEach((target, n) => {
        const { label = "", kind = "test" } = classify(argvOf(target)) ?? {};
        const at = { start: map(target.start), end: map(target.end), command: snippet(target.start, target.end), logs: [] as string[] };
        if (alreadyRed) { count("handled"); return; }
        if (n >= MAX_VERDICTS_PER_SCRIPT) {
          count("undecided");
          if (n === MAX_VERDICTS_PER_SCRIPT) this.residual(at.start, `only the first ${MAX_VERDICTS_PER_SCRIPT} commands of this script were simulated`);
          return;
        }
        const outcome = simulate(parsed.ast, target, shell.mode);
        at.logs = [...outcome.logs, ...reportFiles(target)];
        if (outcome.kind === "undecided") { count("undecided"); this.residual(at.start, `${quote(label)}: ${outcome.reason}`); return; }
        if (outcome.kind === "handled" || (outcome.kind === "masked" && this.readLater(job, index, at.logs))) { count("handled"); return; }
        if (outcome.kind === "reaches") { count("reachesStep"); tolerated.push(at); return; }
        count("masked");
        const rule = CAUSE_RULE[outcome.cause];
        const lost = rule === "VL104" ? { severity: undefined, note: "" } : this.lostBuild(kind, job, index, target.end <= lastUser);
        this.found.push({
          rule, start: at.start, end: at.end, command: at.command, job, step, severity: lost.severity,
          message: `If ${quote(label)} fails, the step still passes: ${outcome.detail}.${lost.note}`,
          trace: [`${quote(label)} fails`, ...(rule === "VL101" ? [shell.why] : []), outcome.detail, "the step is green"],
          fixes: !this.propose ? [] : posixFixes(this.src, step, run, shell, rule, parsed.ast, target),
        });
      });
    }
    if (undecided > 0) c.inconclusive++; else c.analyzed++;
    if (!step.toleratesFailure || this.readsOutcome(job, step)) return;
    // The author accepts that this step fails, so a status lost inside it is part of the same choice.
    const lost = this.found.splice(firstFound).map((f) => ({ start: f.start, end: f.end, command: f.command ?? "" }));
    const first = [...tolerated.filter((t) => !this.readLater(job, index, t.logs)), ...lost].sort((a, b) => a.start - b.start)[0];
    if (first) this.found.push({
      rule: "VL106", start: first.start, end: first.end, command: first.command, job, step,
      message: `This step runs ${quote(first.command)} with \`continue-on-error: true\`, and nothing in the job reads its \`outcome\`, so a failure is only visible in the log.`,
      trace: [`${quote(first.command)} fails`, "`continue-on-error` turns the step's conclusion into `success`", "nothing reads `outcome`", "the job is green"],
      fixes: [],
    });
  }

  /** A lost build is only a warning if a later command could fail because of it. */
  private lostBuild(kind: Kind, job: Job, index: number, usedInScript: boolean): { severity: Severity; note: string } {
    if (kind !== "build" || !(usedInScript || job.steps.slice(index + 1).some((s) => this.usesBuild(s)))) return { severity: "error", note: "" };
    return { severity: "warning", note: " A later command may still fail because of it." };
  }

  private readonly buildUsers = new Map<Step, boolean>();
  private usesBuild(step: Step): boolean {
    const known = this.buildUsers.get(step);
    if (known !== undefined) return known;
    const text = maskExpressions(String(step.run?.value ?? ""));
    const users = (shell: Shell) => {
      if (shell.kind === "pwsh") return lastBuildUserPwsh(text) >= 0 || !analyzePwsh(text).ok;
      const parsed = shell.kind === "posix" ? parseShell(text) : null;
      return !parsed?.ok || lastBuildUser(parsed.ast) >= 0;
    };
    const out = !onlyAfterFailure(step.ifText) && (step.run ? step.shells.some(users) : step.uses !== null && !/^actions\/(upload-artifact|cache)\b/.test(step.uses));
    this.buildUsers.set(step, out);
    return out;
  }

  private readsOutcome(job: Job, step: Step): boolean {
    const texts = this.src.scalars(job.node);
    if (texts.some((t) => /toJSON\(\s?steps\s?\)/i.test(t))) return true;
    const { id } = step;
    return id !== null && texts.some((t) => t.includes(`steps.${id}.outcome`) || t.includes(`steps['${id}'].outcome`));
  }

  /** A later step inspects the file this command wrote. Uploading or printing it is not inspecting it. */
  private readLater(job: Job, index: number, logs: string[]): boolean {
    const files = logs.map((l) => l.replace(/^\.\//, "")).filter((l) => l.length >= 5 && !l.startsWith("$"));
    if (files.length === 0) return false;
    return job.steps.slice(index + 1).some((s) => {
      if (s.uses !== null) return !/upload-artifact|\/cache/.test(s.uses) && this.src.scalars(this.src.get(s.node, "with")).some((t) => files.some((f) => t.includes(f)));
      if (s.run === null) return false;
      return String(s.run.value).split("\n").some((line) => files.some((f) => line.includes(f)) && !/^\s*(cat|echo|tail|head|ls|rm|mv|cp|printf)\b[^|;&]*$/.test(line.slice(0, 2000)));
    });
  }

  private constantConclusions(job: Job): void {
    const range = job.node.range;
    if (!range) return;
    const tolerant = new Map(job.steps.filter((s) => s.id !== null && s.toleratesFailure).map((s) => [s.id, s]));
    if (tolerant.size === 0) return;
    const text = this.src.text.slice(range[0], range[1]);
    for (const m of text.matchAll(/\bsteps\.([\w-]{1,100})\.(conclusion)\s{0,8}(?:\}\}["']?\s{0,8})?(?:==|=|-eq)\s{0,8}["']?failure\b/g)) {
      const step = tolerant.get(m[1] ?? "");
      if (!step) continue;
      const start = range[0] + m.index;
      const lineStart = this.src.text.lastIndexOf("\n", start) + 1;
      if (/^\s*#/.test(this.src.text.slice(lineStart, start))) continue;
      // `conclusion == 'success' || conclusion == 'failure'` still works: the first half covers both cases.
      const eol = this.src.text.indexOf("\n", start);
      if (/\.conclusion\s{0,8}==\s{0,8}'success'/.test(this.src.text.slice(lineStart, eol < 0 ? undefined : eol).slice(0, 4000))) continue;
      const word = start + m[0].indexOf(".conclusion") + 1;
      this.found.push({
        rule: "VL201", start, end: start + m[0].length, command: null, job, step,
        message: `Step ${quote(step.label)} has \`continue-on-error: true\`, so its \`conclusion\` is \`success\` even when it fails, and this comparison is never true.`,
        trace: [`step ${quote(step.label)} fails`, "GitHub sets `outcome: failure` but `conclusion: success`", "the comparison is false"],
        fixes: [{ description: "Compare `outcome`, which is not affected by `continue-on-error`.", edits: [{ start: word, end: word + "conclusion".length, text: "outcome" }], requires: null }],
      });
    }
  }
}

/** Report files named in the arguments, such as `--junitxml=report.xml`. */
function reportFiles(c: Simple): string[] {
  return c.words.slice(1).flatMap((w) => {
    const v = (w.lit ?? "").split("=").pop() ?? "";
    return /\.(xml|json|sarif|txt|log|html)$/.test(v) ? [v] : [];
  });
}

function emptyCoverage(): Coverage {
  return {
    files: 0, unparsedFiles: 0, jobs: 0, scripts: 0, analyzed: 0, inconclusive: 0, unsupportedShell: 0, unparsed: 0, verdictCommands: 0,
    reachesStep: 0, handled: 0, masked: 0, undecided: 0, assumedShell: 0, reusableCalls: 0, unmatchedRequired: [], suppressed: 0,
  };
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const identity = (f: { rule: string; job: string | null; step: string | null; command: string | null }) => JSON.stringify([f.rule, f.job, f.step, f.command]);
function tally(findings: Finding[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of findings) out.set(identity(f), (out.get(identity(f)) ?? 0) + 1);
  return out;
}

/** Keeps the first candidate that works for each finding of one file, judged by scanning the patched text. */
function chooseFixes(file: InputFile, before: Report, candidates: Map<Finding, Candidate[]>, required: string[] | null): void {
  let budget = MAX_RESCAN;
  const rescans = new Map<string, Report | null>();
  const rescan = (c: Candidate): Report | null => {
    const key = JSON.stringify(c.edits);
    const known = rescans.get(key);
    if (known !== undefined) return known;
    const allowed = budget > 0;
    budget -= file.text.length * (1 + before.coverage.verdictCommands);
    const after = !allowed ? null : scan([{ path: file.path, text: applyFix(file.text, c) }], required && c.requires ? [...required, c.requires] : required, false);
    rescans.set(key, after);
    return after;
  };
  const had = tally(before.findings);
  const open = (r: Report) => r.coverage.undecided + r.coverage.unparsed + r.coverage.unsupportedShell;
  for (const [finding, options] of candidates) {
    const id = identity(finding);
    const good = options.find((c) => {
      const after = rescan(c);
      if (after === null || after.errors.length > 0 || open(after) > open(before)) return false;
      const has = tally(after.findings);
      return (has.get(id) ?? 0) < (had.get(id) ?? 0) && [...has].every(([k, n]) => n <= (had.get(k) ?? 0));
    });
    if (good) finding.fix = { description: good.description, edits: good.edits, changes: changes(file.text, good.edits), requires: good.requires };
  }
}

export function analyze(files: InputFile[], options: Options = {}): Report {
  return scan(files, options.required ?? null, true);
}

function scan(files: InputFile[], required: string[] | null, propose: boolean): Report {
  const report: Report = { tool: "verdictlint", version: VERSION, schema: 1, findings: [], errors: [], residual: [], coverage: emptyCoverage() };
  const c = report.coverage;
  const matched = new Set<string>();
  for (const { path, text } of [...files].sort((a, b) => compare(a.path, b.path) || compare(a.text, b.text))) {
    c.files++;
    const fail = (message: string, line: number | null = null) => { c.unparsedFiles++; report.errors.push({ file: path, line, message }); };
    if (text.length > MAX_FILE_BYTES) { fail(`larger than ${MAX_FILE_BYTES} characters`); continue; }
    let src: Source;
    let workflow: ReturnType<typeof readWorkflow>;
    try {
      src = new Source(text);
      const error = src.doc.errors[0];
      if (error) { fail(`invalid YAML (${error.code})`, src.position(error.pos[0]).line); continue; }
      workflow = readWorkflow(src);
    } catch (e) {
      // The YAML library throws on some hostile documents (for example very deep nesting).
      fail(`the YAML could not be read (${e instanceof Error ? e.name : "error"})`);
      continue;
    }
    if (typeof workflow === "string") { fail(workflow); continue; }
    const analysis = new FileAnalysis(path, src, report, propose);
    for (const job of workflow.jobs) analysis.job(job);
    const gates = gateFindings(src, workflow, required, path);
    for (const m of gates.matched) matched.add(m);
    if (gates.skipped) report.residual.push({ file: path, line: 1, reason: gates.skipped });
    for (const g of gates.findings) analysis.found.push({ ...g, start: g.job.keyOffset, end: g.job.keyOffset + g.job.id.length, step: null, command: null });

    const lines = text.split("\n");
    const own = new Map<Finding, Candidate[]>();
    for (const f of analysis.found) {
      const from = src.position(f.start);
      const to = src.position(Math.max(f.end, f.start));
      const ignored = [lines[from.line - 1], /^\s*#/.test(lines[from.line - 2] ?? "") ? lines[from.line - 2] : ""].some((l) => IGNORE.exec((l ?? "").slice(0, 2000))?.[1]?.includes(f.rule));
      if (ignored) { c.suppressed++; continue; }
      const finding: Finding = {
        rule: f.rule, severity: f.severity ?? ruleById(f.rule).severity, file: path, line: from.line, column: from.column, endLine: to.line, endColumn: to.column,
        job: f.job.id, step: f.step?.label ?? null, command: f.command, message: f.message, trace: f.trace, fix: null,
      };
      report.findings.push(finding);
      if (f.fixes.length > 0) own.set(finding, f.fixes);
    }
    if (propose && own.size > 0) chooseFixes({ path, text }, files.length === 1 ? report : scan([{ path, text }], required, false), own, required);
  }
  c.unmatchedRequired = [...new Set(required ?? [])].filter((r) => !matched.has(r)).sort(compare);
  report.findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line || a.column - b.column || compare(a.rule, b.rule));
  report.residual.sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.reason, b.reason));
  return report;
}
