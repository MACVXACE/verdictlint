// results/census-records.json + review.json + comparison.json → results/census.json. Checked by study/verify_results.py.
import { readFileSync, writeFileSync } from "node:fs";
import { RULES } from "../src/index.ts";

interface Rec { id: string; stratum: "popular" | "mid"; files: number; coverage?: Record<string, number>; rules?: Record<string, number>; errors?: number; piped?: number; requiredChecks?: number; requiredMatched?: number; holes?: number }
const read = <T>(f: string): T => JSON.parse(readFileSync(f, "utf8")) as T;
const { records, engine, fetched, truncatedFiles } = read<{ engine: string; fetched: string; truncatedFiles: number; records: Rec[] }>("results/census-records.json");
const review = read<{ freshRepositories: number; unseenRepositories: number; holdoutRepositories: number; holdoutFiles: number; items: { sample: string; repo?: string; rule: string; severity: string; correct: boolean; worthFixing: boolean }[]; }>("results/review.json");
const comparison = read<object>("results/comparison.json");
const pct = (a: number, b: number) => (b === 0 ? 0 : Math.round((1000 * a) / b) / 10);

const group = (rs: Rec[]) => {
  const active = rs.filter((r) => r.files > 0);
  const sum = (f: (r: Rec) => number) => active.reduce((n, r) => n + f(r), 0);
  const hit = active.filter((r) => (r.errors ?? 0) > 0).length;
  const gated = active.filter((r) => (r.requiredMatched ?? 0) > 0);
  const holes = gated.filter((r) => (r.holes ?? 0) > 0);
  return {
    repositories: rs.length, withWorkflows: active.length, files: sum((r) => r.files),
    coverage: Object.fromEntries(Object.keys(active[0]?.coverage ?? {}).map((k) => [k, sum((r) => r.coverage?.[k] ?? 0)])),
    withErrorFinding: hit, withErrorFindingPct: pct(hit, active.length),
    rules: Object.fromEntries(RULES.filter((r) => r.id !== "VL205").map((r) => [r.id, { findings: sum((x) => x.rules?.[r.id] ?? 0), repositories: active.filter((x) => (x.rules?.[r.id] ?? 0) > 0).length }])),
    piped: { total: sum((r) => r.piped ?? 0), masked: sum((r) => r.rules?.VL101 ?? 0), maskedPct: pct(sum((r) => r.rules?.VL101 ?? 0), sum((r) => r.piped ?? 0)) },
    gates: {
      withRequiredChecks: active.filter((r) => (r.requiredChecks ?? 0) > 0).length, withMatchedJobs: gated.length,
      withHole: holes.length, withHolePct: pct(holes.length, gated.length), jobs: gated.reduce((n, r) => n + (r.holes ?? 0), 0),
    },
  };
};
const tally = (xs: typeof review.items) => ({
  reviewed: xs.length, correct: xs.filter((x) => x.correct).length, precisionPct: pct(xs.filter((x) => x.correct).length, xs.length),
  worthFixing: xs.filter((x) => x.worthFixing).length, worthFixingPct: pct(xs.filter((x) => x.worthFixing).length, xs.length),
});
/** One sample: the errors of the rules as they were before lost builds were split off, and the same findings now. */
const split = (sample: string) => {
  const items = review.items.filter((x) => x.sample === sample);
  const level = (...s: string[]) => tally(items.filter((x) => s.includes(x.severity)));
  return { before: tally(items), errors: level("error"), warnings: level("warning"), both: level("error", "warning") };
};
const holdoutErrors = Object.entries(Object.groupBy(review.items.filter((x) => x.sample === "holdout" && x.severity === "error"), (x) => x.repo ?? "")).map(([, v]) => v ?? []);
const out = {
  engine, date: fetched, truncatedFiles,
  all: group(records), popular: group(records.filter((r) => r.stratum === "popular")), mid: group(records.filter((r) => r.stratum === "mid")),
  review: {
    holdoutRepositories: review.holdoutRepositories, holdoutFiles: review.holdoutFiles, holdout: split("holdout"),
    holdoutByRepository: { withErrors: holdoutErrors.length, withOneWorthFixing: holdoutErrors.filter((v) => v.some((x) => x.worthFixing)).length, mostInOne: Math.max(...holdoutErrors.map((v) => v.length)) },
    unseenRepositories: review.unseenRepositories, unseen: split("unseen"),
    freshRepositories: review.freshRepositories, fresh: split("fresh"),
    firstRun: tally(review.items.filter((x) => x.sample === "census" && x.severity === "error")),
    firstRunWarnings: tally(review.items.filter((x) => x.sample === "census" && x.severity === "warning")),
  },
  comparison, gateOracle: read<object>("results/gate-oracle.json"), fixes: read<object>("results/fixes.json"),
};
writeFileSync("results/census.json", `${JSON.stringify(out, null, 1)}\n`);
console.log(JSON.stringify(out, null, 1));
