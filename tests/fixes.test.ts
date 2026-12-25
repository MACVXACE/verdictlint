import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { analyze, applyFix, redact, toHuman, type Finding } from "../src/index.ts";
import { readWorkflow } from "../src/model.ts";
import { Source } from "../src/yaml.ts";
import { mutant } from "./mutate.ts";

interface Case { id: string; workflow: string[]; required?: string[] }
const { cases } = JSON.parse(readFileSync(new URL("./parity/spec.json", import.meta.url), "utf8")) as { cases: Case[] };
const scan = (text: string, required?: string[]) => analyze([{ path: "w.yml", text }], required ? { required } : {});
const at = (f: Finding) => [f.rule, f.job, f.step, f.command].join(" ");
/** Intent is unknown for these two: the author wrote `|| true` or `continue-on-error` on purpose. */
const BY_HAND = ["VL104", "VL106"];

function applied(text: string, f: Finding, required?: string[]) {
  if (!f.fix) throw new Error(`no fix for ${at(f)}`);
  const checks = f.fix.requires === null ? required : [...(required ?? []), f.fix.requires];
  return { text: applyFix(text, f.fix), required: checks };
}

describe("proposed fixes", () => {
  const flawed = cases.filter((c) => scan(c.workflow.join("\n"), c.required).findings.some((f) => !BY_HAND.includes(f.rule)));

  test("the cases cover every rule that has a fix", () => {
    const rules = new Set(flawed.flatMap((c) => scan(c.workflow.join("\n"), c.required).findings.map((f) => f.rule)).filter((r) => !BY_HAND.includes(r)));
    expect([...rules].sort()).toEqual(["VL101", "VL102", "VL103", "VL105", "VL201", "VL202", "VL203", "VL204", "VL205", "VL206"]);
  });

  test.each(flawed)("$id: each fix clears its finding, and all of them leave none", (c) => {
    const original = c.workflow.join("\n");
    for (const f of scan(original, c.required).findings) {
      if (BY_HAND.includes(f.rule)) { expect(f.fix).toBeNull(); continue; }
      const patched = applied(original, f, c.required);
      const after = scan(patched.text, patched.required);
      expect(after.errors).toEqual([]);
      expect(after.coverage.unparsed).toBe(0);
      expect(after.findings.map(at)).not.toContain(at(f));
    }
    let state: { text: string; required: string[] | undefined } = { text: original, required: c.required };
    for (let round = 0; round < 10; round++) {
      const next = scan(state.text, state.required).findings.find((f) => !BY_HAND.includes(f.rule));
      if (!next) break;
      state = applied(state.text, next, state.required);
    }
    expect(scan(state.text, state.required).findings.filter((f) => !BY_HAND.includes(f.rule))).toEqual([]);
  });

  test.each(flawed)("$id: the printed lines rebuild the patched file", (c) => {
    const original = c.workflow.join("\n");
    for (const f of scan(original, c.required).findings) {
      if (!f.fix) continue;
      const lines = original.split("\n");
      for (const { line, remove, add } of [...f.fix.changes].reverse()) expect(lines.splice(line - 1, remove.length, ...add)).toEqual(remove);
      expect(lines.join("\n")).toBe(applyFix(original, f.fix));
      for (const { add } of f.fix.changes) expect(toHuman(scan(original, c.required))).toContain(add.join("\n"));
    }
  });
});

/** Exit codes of the steps of a specification case, run in a real shell where only the command `failing` fails. */
function runSteps(text: string, dir: string, failing: string): number[] {
  const workflow = readWorkflow(new Source(text));
  if (typeof workflow === "string") throw new Error(workflow);
  return workflow.jobs.flatMap((j) => j.steps).flatMap((step) => {
    const shell = step.shells[0];
    if (step.run === null || shell?.kind !== "posix") return [];
    const { errexit, pipefail, substitutionInheritsErrexit } = shell.mode;
    const args = [...(errexit ? ["-e"] : []), ...(pipefail ? ["-o", "pipefail"] : []), "-c", String(step.run.value)];
    const r = spawnSync(substitutionInheritsErrexit ? "sh" : "bash", args, { cwd: dir, env: { PATH: `${dir}/bin:/usr/bin:/bin`, FAILING: failing }, timeout: 10_000 });
    return [r.status ?? -1];
  });
}

test("in a real shell, the broken scripts exit 0 and the fixed ones do not", () => {
  const dir = mkdtempSync(join(tmpdir(), "fixes-"));
  try {
    mkdirSync(join(dir, "bin"));
    mkdirSync(join(dir, "app"));
    for (const name of ["npm", "pytest", "cargo", "sleep"]) {
      writeFileSync(join(dir, "bin", name), `#!/bin/sh\n[ "${name} $*" != "$FAILING" ]\n`);
      chmodSync(join(dir, "bin", name), 0o755);
    }
    let checked = 0;
    for (const c of cases) {
      const text = c.workflow.join("\n");
      const findings = scan(text).findings;
      // One script, whose only problem is a lost status, so that its exit code speaks for the finding.
      if (findings.length !== 1 || findings[0]?.severity !== "error" || !/^VL10[123]$/.test(findings[0]?.rule ?? "") || !findings[0]?.fix) continue;
      const failing = (findings[0].command ?? "").replace(/ \d?>.*$/, "").replace(/^(?:time |\w+=\S+ )+/, "");
      const before = runSteps(text, dir, failing);
      if (before.length !== 1) continue;
      expect(before, c.id).toEqual([0]);
      expect(runSteps(applyFix(text, findings[0].fix), dir, failing)[0], c.id).toBeGreaterThan(0);
      checked++;
    }
    expect(checked).toBeGreaterThan(25);
  } finally { rmSync(dir, { recursive: true }); }
}, 60_000); // Over a hundred real shells: seconds on a busy CI runner.

test("a lost build is a warning because the next command goes red without its output", () => {
  const dir = mkdtempSync(join(tmpdir(), "lost-build-"));
  const run = (script: string) => spawnSync("bash", ["-e", "-c", `cargo() { return 1; }\n${script}`], { cwd: dir }).status;
  try {
    const script = (id: string) => String(cases.find((c) => c.id === id)?.workflow.slice(6).join("\n"));
    expect(run(script("lost-build-then-test"))).toBeGreaterThan(0);
    expect(run(script("lost-build-is-last"))).toBe(0);
  } finally { rmSync(dir, { recursive: true }); }
});

test("gate fixes also fail for a job that never got a runner", () => {
  const text = "on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps: [{run: npm test}]\n  ok:\n    needs: t\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n";
  const fix = analyze([{ path: "w.yml", text }], { required: ["ok"] }).findings[0]?.fix;
  expect(fix && applyFix(text, fix)).toContain("contains(needs.*.result, 'abandoned')");
});

test("an insertion and a replacement at one place keep their order", () => {
  expect(applyFix("a b", { edits: [{ start: 0, end: 0, text: "x\n" }, { start: 0, end: 1, text: "y" }] })).toBe("x\ny b");
});

test("a fixed retry loop still retries", () => {
  const text = cases.find((c) => c.id === "retry-loop-then-more")?.workflow.join("\n") ?? "";
  const fix = scan(text).findings[0]?.fix;
  const fixed = readWorkflow(new Source(fix ? applyFix(text, fix) : ""));
  const script = typeof fixed === "string" ? "" : String(fixed.jobs[0]?.steps[0]?.run?.value);
  const run = (passesOn: number) => spawnSync("bash", ["-e", "-c", `n=0; sleep() { :; }; npm() { n=$((n+1)); [ "$n" -ge ${passesOn} ]; }\n${script}`]).status;
  expect([run(1), run(3), run(4)]).toEqual([0, 0, 1]);
});

test("fixes for damaged workflows also clear their finding", () => {
  let tried = 0;
  for (let seed = 0; seed < 800; seed++) {
    const text = mutant(9_000 + seed);
    for (const f of scan(text, ["ci-ok"]).findings) {
      if (!f.fix) continue;
      const patched = applied(text, f, ["ci-ok"]);
      const after = scan(patched.text, patched.required);
      expect(after.errors).toEqual([]);
      expect(after.findings.filter((x) => at(x) === at(f)).length).toBeLessThan(scan(text, ["ci-ok"]).findings.filter((x) => at(x) === at(f)).length);
      tried++;
    }
  }
  expect(tried).toBeGreaterThan(50);
});

test("a redacted report keeps the advice and drops the lines", () => {
  const report = redact(scan("on: push\njobs:\n  t:\n    steps:\n      - run: npm test | tee private.log\n"));
  expect(report.findings[0]?.fix).toMatchObject({ edits: [], changes: [] });
  expect(toHuman(report)).toContain("fix: Run the step with `shell: bash`");
});
