import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { RULES } from "../src/index.ts";
// @ts-expect-error plain JavaScript module
import { END, resultsBlock, START } from "../scripts/results-block.mjs";

const read = (f: string) => readFileSync(f, "utf8");
const DOCS = ["README.md", "LAUNCH.md", "UPSTREAM.md", "SPEC.md", "web/index.html", "web/app.ts", "action.yml"].filter((f) => existsSync(f));
const start = START as string;
const end = END as string;

test("the README results block is exactly what results/*.json produce", async () => {
  const text = read("README.md");
  expect(text.slice(text.indexOf(start), text.indexOf(end) + end.length)).toBe(await (resultsBlock as () => Promise<string>)());
});

test("no measured-looking number is typed by hand", () => {
  const readme = read("README.md");
  const outside = readme.slice(0, readme.indexOf(start)) + readme.slice(readme.indexOf(end));
  const measured = /\b\d[\d,.]*\s?(%|ms\b|seconds?\b|[KMG]B\b|x faster|repositories|repos\b|findings|stars)/i;
  for (const [name, text] of [["README.md", outside], ["web/index.html", read("web/index.html")]] as const) expect(measured.exec(text)?.[0], name).toBeUndefined();
  // In the page script, numbers must be interpolated. Sample definitions are the only literals.
  const literals = read("web/app.ts").match(/["`][^"`$]*\b\d[\d,.]*\s?(%|ms\b|repositories|findings|stars)[^"`]*["`]/g) ?? [];
  expect(literals).toEqual(['"Over 5,000 stars"', '"100 to 1,000 stars"']);
});

test("results name the machine and the date", () => {
  const b = JSON.parse(read("results/benchmarks.json")) as Record<string, unknown>;
  for (const key of ["machine", "os", "node", "date"]) expect(b[key], key).toBeTruthy();
});

test("the census re-derives from its records in an independent implementation", () => {
  expect(execFileSync("python3", ["study/verify_results.py"], { encoding: "utf8" })).toMatch(/^OK/);
});

test("no reckless wording", () => {
  const banned = /\b(guarantee[ds]?|100% secure|certified|eliminates? all|bulletproof|unhackable|zero false positives|never fails|military[- ]grade|world[- ]class|revolutionary|game[- ]chang\w+)\b/i;
  for (const f of DOCS) expect(banned.exec(read(f))?.[0], f).toBeUndefined();
});

test("published results name no repository", () => {
  for (const f of ["census.json", "census-records.json", "review.json", "comparison.json"]) {
    const text = read(`results/${f}`);
    expect(text, f).not.toMatch(/github\.com|\.ya?ml|"[\w.-]+\/[\w.-]+"/);
  }
});

test("every rule is documented in the README and the specification", () => {
  for (const r of RULES) for (const f of ["README.md", "SPEC.md"]) expect(read(f), `${r.id} in ${f}`).toContain(r.id);
});
