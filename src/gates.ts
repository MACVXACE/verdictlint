// Job-level rules: can the check that guards the merge go red?

import { needsUse, onlyAfterFailure, runsAfterFailure, type NeedsUse } from "./expr.ts";
import { aggregator, strengthen, testAbandoned, type Candidate } from "./fixes.ts";
import type { Job, Workflow } from "./model.ts";
import { classify } from "./commands.ts";
import { maskExpressions, parseShell, walk } from "./shell/parse.ts";
import { argvOf } from "./shell/sim.ts";
import type { Source } from "./yaml.ts";

export interface GateFinding { rule: "VL202" | "VL203" | "VL204" | "VL205" | "VL206"; job: Job; message: string; trace: string[]; fixes: Candidate[] }

export const MAX_GRAPH_JOBS = 1000;
export const quote = (s: string) => `\`${s.replace(/[`\r\n]/g, "'").slice(0, 120)}\``;

/** Every step only prints or succeeds. */
function isNoop(job: Job): boolean {
  return job.uses === null && job.steps.length > 0 && job.steps.every((s) => {
    if (s.run === null || s.uses !== null) return false;
    const parsed = parseShell(maskExpressions(String(s.run.value)));
    return parsed.ok && parsed.ast.items.every((i) => !i.background && [i.first, ...i.rest.map((r) => r.pipeline)].every((p) => !p.negated && p.commands.every((c) => {
      if (c.type !== "simple" || c.assigns.length > 0 || c.redirs.some((r) => r.op !== ">&")) return false;
      if ([...c.words].some((w) => w.subs.length > 0)) return false;
      const name = c.words[0]?.lit;
      return name === "echo" || name === "printf" || name === "true" || name === ":" || (name === "exit" && c.words[1]?.lit === "0");
    })));
  });
}

/** Runs a known check itself, or calls a workflow that may. */
function hasVerdict(job: Job): boolean {
  if (job.uses !== null) return true;
  return job.steps.some((s) => {
    const parsed = s.run === null ? null : parseShell(maskExpressions(String(s.run.value)));
    let found = false;
    if (parsed?.ok) walk(parsed.ast, (c) => { if (c.type === "simple" && classify(argvOf(c)) !== null) found = true; });
    return found;
  });
}

const usesAction = (job: Job, action: string): boolean => job.steps.some((s) => s.uses?.startsWith(action) === true);

function ancestors(job: Job, byId: Map<string, Job>): Set<string> {
  const seen = new Set<string>();
  const stack = [...job.needs];
  while (stack.length > 0) {
    const id = stack.pop() ?? "";
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(byId.get(id)?.needs ?? []));
  }
  return seen;
}

/** Does a required check name refer to this job? Handles matrix suffixes, name templates and `caller / inner`. */
export function matchesCheck(check: string, job: Job): boolean {
  const own = job.uses !== null ? (check.split(" / ")[0] ?? check) : check;
  for (const name of [job.name, job.id]) {
    if (!name) continue;
    if (own === name || own.startsWith(`${name} (`)) return true;
    if (!name.includes("${{")) continue;
    const parts = name.split(/\$\{\{[^}]{0,500}\}\}/);
    if (parts.every((p) => p.trim() === "")) continue;
    let at = 0;
    const ok = parts.every((p, i) => {
      const found = i === 0 ? (own.startsWith(p) ? 0 : -1) : i === parts.length - 1 && p !== "" ? (own.endsWith(p) && own.length - p.length >= at ? own.length - p.length : -1) : own.indexOf(p, at);
      at = found + p.length;
      return found >= 0;
    });
    if (ok) return true;
  }
  return false;
}

/**
 * A skipped job reports one check under its plain name. Matrix legs (`test (ubuntu)`), name templates and inner
 * jobs of a called workflow are then never reported, so a check required under such a name stays pending and blocks.
 */
const reportedWhenSkipped = (check: string, job: Job): boolean => check === (job.name ?? job.id);

type Result = "success" | "failure" | "skipped";

/** Results of all jobs when `failing` fails and every other job's own work succeeds. A job that may go red counts as red. */
function propagate(order: Job[], failing: string, uses: Map<string, NeedsUse>, stepUses: Map<string, NeedsUse>): Map<string, Result> {
  const result = new Map<string, Result>();
  for (const job of order) {
    if (job.id === failing) { result.set(job.id, "failure"); continue; }
    const bad = job.needs.filter((n) => (result.get(n) ?? "success") !== "success");
    if (bad.length === 0) { result.set(job.id, "success"); continue; }
    if (!runsAfterFailure(job.ifText)) { result.set(job.id, "skipped"); continue; }
    const use = uses.get(job.id);
    const red = use !== undefined && bad.some((n) => (use.all || use.results.has(n)) && (result.get(n) === "failure" || use.strict));
    // It tests an output of the failed job, or needs an artifact that job did not upload.
    const downloads = usesAction(job, "actions/download-artifact");
    const mayBeRed = bad.some((n) => stepUses.get(job.id)?.outputs.has(n) || (downloads && order.some((j) => j.id === n && usesAction(j, "actions/upload-artifact"))));
    result.set(job.id, red || mayBeRed ? "failure" : "success");
  }
  return result;
}

function topological(jobs: Job[]): Job[] | null {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const waiting = new Map(jobs.map((j) => [j.id, new Set(j.needs.filter((n) => byId.has(n)))]));
  const dependents = new Map<string, string[]>();
  for (const [id, needs] of waiting) for (const n of needs) dependents.set(n, [...(dependents.get(n) ?? []), id]);
  const ready = jobs.filter((j) => waiting.get(j.id)?.size === 0);
  const order: Job[] = [];
  for (let job = ready.pop(); job !== undefined; job = ready.pop()) {
    order.push(job);
    for (const d of dependents.get(job.id) ?? []) {
      const w = waiting.get(d);
      w?.delete(job.id);
      const next = byId.get(d);
      if (w?.size === 0 && next) ready.push(next);
    }
  }
  return order.length === jobs.length ? order : null;
}

export function gateFindings(src: Source, wf: Workflow, required: string[] | null, path: string): { findings: GateFinding[]; matched: Set<string>; skipped: string | null } {
  const matched = new Set<string>();
  if (wf.kind !== "workflow") return { findings: [], matched, skipped: null };
  const byId = new Map(wf.jobs.map((j) => [j.id, j]));
  const out: GateFinding[] = [];
  const uses = new Map(wf.jobs.map((j) => [j.id, needsUse(src.scalars(j.node))]));

  const requiredIds = new Map<string, string[]>();
  if (wf.guardsMerges) for (const check of required ?? []) for (const job of wf.jobs) if (matchesCheck(check, job)) { requiredIds.set(job.id, [...(requiredIds.get(job.id) ?? []), check]); matched.add(check); }

  if (wf.guardsMerges) for (const job of wf.jobs) {
    if (job.needs.length === 0) continue;
    const use = uses.get(job.id);
    if (!use) continue;
    const always = runsAfterFailure(job.ifText);
    if (!job.hasEnvironment && !job.hasOutputs && use.outputs.size === 0 && isNoop(job)) {
      const needs = job.needs.map(quote).join(", ");
      if (job.ifText === null && required === null) out.push({
        rule: "VL202", job,
        message: `${quote(job.id)} only prints a message, so its purpose is to report on ${needs}; when one of them fails it is skipped, and a skipped check counts as passing if it is required.`,
        trace: [`a job in ${needs} fails`, `${quote(job.id)} has no status function in \`if:\`, so it is skipped`, "branch protection accepts skipped checks"],
        fixes: strengthen(src, job, [], null),
      });
      if (always && !onlyAfterFailure(job.ifText) && !use.all && use.results.size === 0) out.push({
        rule: "VL203", job,
        message: `${quote(job.id)} always runs, only prints a message and never reads the results of ${needs}, so it cannot fail.`,
        trace: [`a job in ${needs} fails`, `${quote(job.id)} runs anyway`, "none of its steps can fail"],
        fixes: strengthen(src, job, [], null),
      });
    }
    const inSteps = needsUse(job.steps.flatMap((s) => src.scalars(s.node)));
    const pure = job.steps.every((s) => s.uses === null) && !job.hasOutputs;
    const texts = src.scalars(job.node);
    const canFail = always && pure && texts.some((t) => /\bexit\s{1,4}["']?[1-9]|setFailed|process\.exit\(\s?1/.test(t));
    if (canFail && (required === null || requiredIds.has(job.id)) && (inSteps.all || inSteps.results.size > 0)
      && texts.some((t) => /["']failure["']/.test(t)) && !texts.some((t) => /success|abandoned|toJSON/i.test(t))) out.push({
      rule: "VL206", job,
      message: `${quote(job.id)} fails when a needed job has the result \`failure\`, but a job that never got a runner has the result \`abandoned\`, which it does not test.`,
      trace: ["GitHub finds no runner for a needed job and gives up", "`needs` reports `abandoned`", `${quote(job.id)} passes`],
      fixes: [...testAbandoned(src, job), ...strengthen(src, job, [], null)],
    });
    if (canFail && !use.all && inSteps.results.size > 0) {
      const covered = new Set<string>();
      if (use.strict) for (const r of use.results) { const j = byId.get(r); if (j) for (const a of ancestors(j, byId)) covered.add(a); }
      const missing = job.needs.filter((n) => byId.has(n) && !use.results.has(n) && !use.outputs.has(n) && !covered.has(n) && !byId.get(n)?.toleratesFailure);
      if (missing.length > 0) out.push({
        rule: "VL204", job,
        message: `${quote(job.id)} fails when some of its needed jobs fail, but it never checks ${missing.map(quote).join(", ")}.`,
        trace: [`${missing.map(quote).join(" or ")} fails`, `${quote(job.id)} runs and checks only ${[...use.results].map(quote).join(", ")}`, "the gate passes"],
        fixes: strengthen(src, job, [], missing),
      });
    }
  }

  if (requiredIds.size > 0) {
    const order = wf.jobs.length <= MAX_GRAPH_JOBS ? topological(wf.jobs) : null;
    if (order === null) return { findings: out, matched, skipped: "the job graph has a cycle or is too large, so required checks were not simulated" };
    const upstream = new Set<string>();
    for (const id of requiredIds.keys()) { const j = byId.get(id); if (j) for (const a of ancestors(j, byId)) upstream.add(a); }
    const stepUses = new Map(wf.jobs.map((j) => [j.id, needsUse(j.steps.flatMap((s) => src.scalars(s.node)))]));
    const holes: string[] = [];
    const fixes: Candidate[] = [];
    for (const job of wf.jobs) {
      if (!upstream.has(job.id) || requiredIds.has(job.id) || job.toleratesFailure) continue;
      const result = propagate(order, job.id, uses, stepUses);
      const blocks = ([id, checks]: [string, string[]]) => {
        const j = byId.get(id);
        return result.get(id) === "failure" || (result.get(id) === "skipped" && j !== undefined && !checks.every((c) => reportedWhenSkipped(c, j)));
      };
      if ([...requiredIds].some(blocks)) continue;
      // A job that only supplies data loses nothing if everything after it still runs.
      const skips = wf.jobs.some((j) => result.get(j.id) === "skipped" && (requiredIds.has(j.id) || upstream.has(j.id)));
      if (!skips && job.hasOutputs && !hasVerdict(job)) continue;
      const downstream = [...requiredIds.keys()].filter((id) => { const j = byId.get(id); return j !== undefined && ancestors(j, byId).has(job.id); });
      const effect = downstream.map((id) => `required ${quote(id)} is ${result.get(id) === "skipped" ? "skipped" : "green"}`);
      holes.push(job.id);
      out.push({
        rule: "VL205", job, fixes,
        message: `${quote(job.id)} can fail without blocking the merge: ${effect.join("; ")}, and ${quote(job.id)} is not a required check itself.`,
        trace: [`${quote(job.id)} fails`, ...effect, "no required check is red"],
      });
    }
    if (holes.length > 0) {
      // A required job that does no work of its own can test the results itself. Otherwise a new job has to.
      for (const id of requiredIds.keys()) {
        const j = byId.get(id);
        if (!j || hasVerdict(j) || j.steps.some((s) => s.uses !== null)) continue;
        const above = ancestors(j, byId);
        fixes.push(...strengthen(src, j, holes.filter((h) => above.has(h) && !j.needs.includes(h)), null));
      }
      fixes.push(...aggregator(src, wf.jobs, holes, path));
    }
  }
  return { findings: out, matched, skipped: null };
}
