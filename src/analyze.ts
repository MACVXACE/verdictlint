// Entry point: file text in, report out. No I/O, so the same code runs in Node and in the browser.

import { classify } from "./commands.ts";
import { onlyAfterFailure, osCondition } from "./expr.ts";
import { gateFindings, quote } from "./gates.ts";
import { readWorkflow, type Job, type Shell, type Step } from "./model.ts";
import { analyzePwsh } from "./pwsh.ts";
import { ruleById } from "./registry.ts";
import { maskExpressions, parseShell, walk, type AndOr, type List, type Simple } from "./shell/parse.ts";
import { argvOf, simulate, type Cause } from "./shell/sim.ts";
import type { Coverage, Fix, InputFile, Options, Report } from "./types.ts";
import { VERSION } from "./version.ts";
import { Source, type Scalar } from "./yaml.ts";

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_VERDICTS_PER_SCRIPT = 300;
const CAUSE_RULE: Record<Cause, string> = { pipe: "VL101", "and-list": "VL102", overwritten: "VL103", fallback: "VL104" };
const IGNORE = /#\s{0,8}verdictlint:\s{0,8}ignore\s{1,8}(VL\d{3}(?:\s?,\s?VL\d{3}){0,20})\s{1,8}--\s{1,8}\S/;

interface Located { rule: string; start: number; end: number; job: Job; step: Step | null; command: string | null; message: string; trace: string[]; fix: Fix | null }

class FileAnalysis {
  readonly found: Located[] = [];
  constructor(private readonly path: string, private readonly src: Source, private readonly report: Report) {}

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
    const exact = this.src.offsetMap(run) !== null;
    const text = maskExpressions(value);
    const alreadyRed = onlyAfterFailure(step.ifText);
    const tolerated: { start: number; end: number; command: string; logs: string[] }[] = [];
    let undecided = 0;
    const count = (kind: "reachesStep" | "handled" | "undecided" | "masked") => { c.verdictCommands++; c[kind]++; if (kind === "undecided") undecided++; };
    const snippet = (from: number, to: number) => value.slice(from, to).replace(/\\?\s+/g, " ").trim().slice(0, 200);

    if (shell.kind === "pwsh") {
      const result = analyzePwsh(text);
      if (!result.ok) { c.unparsed++; this.residual(start, `PowerShell script not parsed: ${result.message}`); return; }
      for (const v of result.verdicts) {
        const at = { start: map(v.start), end: map(v.end), command: snippet(v.start, v.end), logs: [] as string[] };
        if (alreadyRed) { count("handled"); continue; }
        if (v.outcome === "masked" && uncertainOs) {
          count("undecided");
          this.residual(at.start, `${quote(v.verdict.label)}: masked under PowerShell, but the step's \`if:\` may exclude Windows`);
        } else if (v.outcome === "masked") {
          count("masked");
          this.found.push({
            rule: "VL105", ...at, job, step,
            message: `If ${quote(v.verdict.label)} fails, the step still passes: ${v.detail}.`,
            trace: [`${quote(v.verdict.label)} fails and sets \`$LASTEXITCODE\``, v.detail, "the step is green"],
            fix: exact && run.type === "BLOCK_LITERAL" ? {
              description: "Stop when the command fails.",
              edits: [{ start: at.end, end: at.end, text: `\n${this.indentAt(at.start)}if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` }],
            } : null,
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
      const targets: Simple[] = [];
      walk(parsed.ast, (x) => { if (x.type === "simple" && classify(argvOf(x)) !== null) targets.push(x); });
      targets.forEach((target, n) => {
        const label = classify(argvOf(target))?.label ?? "";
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
        this.found.push({
          rule, start: at.start, end: at.end, command: at.command, job, step,
          message: `If ${quote(label)} fails, the step still passes: ${outcome.detail}.`,
          trace: [`${quote(label)} fails`, ...(rule === "VL101" ? [shell.why] : []), outcome.detail, "the step is green"],
          fix: this.fix(rule, step, shell, run, exact, parsed.ast, target, map),
        });
      });
    }
    if (undecided > 0) c.inconclusive++; else c.analyzed++;
    const first = tolerated.find((t) => !this.readLater(job, index, t.logs));
    if (step.toleratesFailure && first && !this.readsOutcome(job, step)) this.found.push({
      rule: "VL106", start: first.start, end: first.end, command: first.command, job, step,
      message: `This step runs ${quote(first.command)} with \`continue-on-error: true\`, and nothing in the job reads its \`outcome\`, so a failure is only visible in the log.`,
      trace: [`${quote(first.command)} fails`, "`continue-on-error` turns the step's conclusion into `success`", "nothing reads `outcome`", "the job is green"],
      fix: null,
    });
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

  private indentAt(offset: number): string {
    const lineStart = this.src.text.lastIndexOf("\n", offset - 1) + 1;
    return /^[ ]*/.exec(this.src.text.slice(lineStart, offset))?.[0] ?? "";
  }

  private fix(rule: string, step: Step, shell: Shell, run: Scalar, exact: boolean, ast: List, target: Simple, map: (o: number) => number): Fix | null {
    if (rule === "VL101" && shell.kind === "posix" && !shell.explicit && !shell.mode.substitutionInheritsErrexit) {
      const key = this.src.entries(step.node).find((e) => e.key === "run")?.keyNode.range?.[0];
      if (key === undefined || this.src.text[this.src.text.indexOf(":", key) + 1] === undefined || this.src.text[step.node.range?.[0] ?? 0] === "{") return null;
      const { column } = this.src.position(key);
      return {
        description: "Run the step with `shell: bash`, which adds `-o pipefail`. This applies to every pipeline in the step.",
        edits: [{ start: key, end: key, text: `shell: bash\n${" ".repeat(column - 1)}` }],
      };
    }
    if (rule === "VL102" && exact && run.type === "BLOCK_LITERAL") {
      let edit: Fix | null = null;
      const visitItem = (item: AndOr) => {
        const parts = [item.first, ...item.rest.map((r) => r.pipeline)];
        const i = parts.findIndex((p) => p.commands.length === 1 && p.commands[0] === target);
        const next = item.rest[i];
        if (i < 0 || !next || item.rest.some((r) => r.op !== "&&")) return;
        const start = map(parts[i]?.end ?? 0);
        edit = {
          description: "Put the command on its own line, so that `-e` stops the script when it fails.",
          edits: [{ start, end: map(next.pipeline.start), text: `\n${this.indentAt(map(item.start))}` }],
        };
      };
      const visitList = (l: List) => l.items.forEach(visitItem);
      visitList(ast);
      walk(ast, (x) => {
        if (x.type === "subshell" || x.type === "brace" || x.type === "while" || x.type === "for") visitList(x.body);
        if (x.type === "if") { x.clauses.forEach((k) => { visitList(k.body); }); if (x.otherwise) visitList(x.otherwise); }
        if (x.type === "case") x.bodies.forEach(visitList);
      });
      return edit;
    }
    return null;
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
        fix: { description: "Compare `outcome`, which is not affected by `continue-on-error`.", edits: [{ start: word, end: word + "conclusion".length, text: "outcome" }] },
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

export function analyze(files: InputFile[], options: Options = {}): Report {
  const report: Report = { tool: "verdictlint", version: VERSION, schema: 1, findings: [], errors: [], residual: [], coverage: emptyCoverage() };
  const c = report.coverage;
  const required = options.required ?? null;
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
    const analysis = new FileAnalysis(path, src, report);
    for (const job of workflow.jobs) analysis.job(job);
    const gates = gateFindings(src, workflow, required);
    for (const m of gates.matched) matched.add(m);
    if (gates.skipped) report.residual.push({ file: path, line: 1, reason: gates.skipped });
    for (const g of gates.findings) analysis.found.push({ ...g, start: g.job.keyOffset, end: g.job.keyOffset + g.job.id.length, step: null, command: null, fix: null });

    const lines = text.split("\n");
    for (const f of analysis.found) {
      const from = src.position(f.start);
      const to = src.position(Math.max(f.end, f.start));
      const ignored = [lines[from.line - 1], /^\s*#/.test(lines[from.line - 2] ?? "") ? lines[from.line - 2] : ""].some((l) => IGNORE.exec((l ?? "").slice(0, 2000))?.[1]?.includes(f.rule));
      if (ignored) { c.suppressed++; continue; }
      report.findings.push({
        rule: f.rule, severity: ruleById(f.rule).severity, file: path, line: from.line, column: from.column, endLine: to.line, endColumn: to.column,
        job: f.job.id, step: f.step?.label ?? null, command: f.command, message: f.message, trace: f.trace, fix: f.fix,
      });
    }
  }
  c.unmatchedRequired = [...new Set(required ?? [])].filter((r) => !matched.has(r)).sort(compare);
  report.findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line || a.column - b.column || compare(a.rule, b.rule));
  report.residual.sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.reason, b.reason));
  return report;
}

export function applyFix(text: string, fix: Fix): string {
  return [...fix.edits].sort((a, b) => b.start - a.start).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);
}
