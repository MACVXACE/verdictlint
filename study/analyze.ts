// Runs the engine over study/raw and writes one anonymous record per repository to results/census-records.json.
// Repository names stay in study/raw, which is not committed.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { classify, isPassThrough } from "../src/commands.ts";
import { analyze, RULES, VERSION } from "../src/index.ts";
import { readWorkflow } from "../src/model.ts";
import { maskExpressions, parseShell, walk, type Simple } from "../src/shell/parse.ts";
import { argvOf } from "../src/shell/sim.ts";
import { Source } from "../src/yaml.ts";

interface Repo { nameWithOwner: string; object: { entries: { name: string; object: { text?: string | null; isTruncated?: boolean } }[] } | null }
const RAW = "study/raw/";
const json = <T>(name: string): T => JSON.parse(readFileSync(RAW + name, "utf8")) as T;
const required = json<Record<string, string[] | null>>("required.json");
// A random salt, kept with the raw data, so that ids cannot be recomputed from repository names.
if (!existsSync(`${RAW}salt`)) writeFileSync(`${RAW}salt`, randomBytes(32).toString("hex"));
const salt = readFileSync(`${RAW}salt`, "utf8");
const opaque = (s: string) => createHash("sha256").update(salt + s).digest("hex").slice(0, 12);

/** Verdict commands piped only into pass-through sinks: what a text search for `| tee` would report. */
function piped(text: string): number {
  let n = 0;
  try {
    const wf = readWorkflow(new Source(text));
    if (typeof wf === "string") return 0;
    for (const step of wf.jobs.flatMap((j) => j.steps)) {
      if (step.run === null || !step.shells.some((s) => s.kind === "posix")) continue;
      const parsed = parseShell(maskExpressions(String(step.run.value)));
      if (!parsed.ok) continue;
      const pipelines = (l: typeof parsed.ast): void => {
        for (const item of l.items) for (const p of [item.first, ...item.rest.map((r) => r.pipeline)]) {
          const i = p.commands.findIndex((c) => c.type === "simple" && classify(argvOf(c)) !== null);
          const rest = p.commands.slice(i + 1);
          if (i >= 0 && rest.length > 0 && rest.every((c) => c.type === "simple" && isPassThrough(argvOf(c as Simple)))) n++;
        }
      };
      pipelines(parsed.ast);
      walk(parsed.ast, (c) => {
        if (c.type === "subshell" || c.type === "brace" || c.type === "while" || c.type === "for") pipelines(c.body);
        if (c.type === "if") { for (const k of c.clauses) { pipelines(k.cond); pipelines(k.body); } if (c.otherwise) pipelines(c.otherwise); }
        if (c.type === "case") c.bodies.forEach(pipelines);
        if (c.type === "simple") for (const w of [...c.assigns, ...c.words]) w.subs.forEach(pipelines);
      });
    }
  } catch { return n; }
  return n;
}

const sample = process.argv[2]; // "confirm", "unseen" or "holdout"; the census if absent
const strata = sample ? new RegExp(`^${sample}-.*\\.json$`) : /^(popular|mid)-.*\.json$/;
const records = [];
const findings = [];
const seen = new Set<string>();
let truncated = 0;
for (const file of readdirSync(RAW).filter((f) => strata.test(f)).sort()) {
  const [stratum = "", language = ""] = file.replace(".json", "").split("-");
  for (const repo of json<Repo[]>(file)) {
    // Search pages can shift while they are read.
    if (seen.has(repo.nameWithOwner)) continue;
    seen.add(repo.nameWithOwner);
    const entries = (repo.object?.entries ?? []).filter((e) => /\.ya?ml$/.test(e.name));
    truncated += entries.filter((e) => e.object.isTruncated).length;
    const files = entries.flatMap((e) => (e.object.text && !e.object.isTruncated ? [{ path: `${repo.nameWithOwner}/.github/workflows/${e.name}`, text: e.object.text }] : []));
    const id = opaque(repo.nameWithOwner);
    if (files.length === 0) { records.push({ id, stratum, language, files: 0 }); continue; }
    const r = analyze(files);
    const checks = required[repo.nameWithOwner] ?? [];
    const gated = checks.length > 0 ? analyze(files, { required: checks }) : null;
    const rules = Object.fromEntries(RULES.filter((x) => x.id !== "VL205").map((x) => [x.id, r.findings.filter((f) => f.rule === x.id).length]));
    const coverage = Object.fromEntries(Object.entries(r.coverage).filter(([k]) => k !== "unmatchedRequired" && k !== "suppressed"));
    records.push({
      id, stratum, language, files: files.length, coverage, rules, errors: r.findings.filter((f) => f.severity === "error").length, piped: files.reduce((n, f) => n + piped(f.text), 0),
      requiredChecks: checks.length, requiredMatched: gated ? checks.length - gated.coverage.unmatchedRequired.length : 0,
      holes: gated ? gated.findings.filter((f) => f.rule === "VL205").length : 0,
    });
    for (const f of [...r.findings, ...(gated?.findings.filter((x) => x.rule === "VL205") ?? [])]) findings.push({ id: opaque(`${f.file}:${f.line}:${f.column}:${f.rule}`), repo: id, stratum, ...f });
  }
}
records.sort((a, b) => (a.id < b.id ? -1 : 1));
if (sample) writeFileSync(`${RAW}findings-${sample}.json`, JSON.stringify({ repositories: records.filter((r) => r.files > 0).length, files: records.reduce((n, r) => n + r.files, 0), findings }, null, 1));
else writeFileSync("results/census-records.json", `${JSON.stringify({ engine: VERSION, fetched: json<{ date: string }>("fetched.json").date, truncatedFiles: truncated, records }, null, 0).replaceAll('{"id"', '\n{"id"')}\n`);
if (!sample) writeFileSync(`${RAW}findings.json`, JSON.stringify(findings, null, 1));
console.log(records.length, "repositories,", findings.length, "findings");
