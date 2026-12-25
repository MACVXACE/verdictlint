import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, expect, test } from "vitest";
import { parse } from "yaml";
import { analyze } from "../src/index.ts";

const text = readFileSync(new URL("../action.yml", import.meta.url), "utf8");
const action = parse(text) as { inputs: Record<string, { default: string }>; runs: { steps: { env: Record<string, string>; run: string }[] } };
const step = action.runs.steps[0];
const dir = mkdtempSync(join(tmpdir(), "verdictlint-action-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

/** Runs the action's own script the way the runner does. */
function runAction(inputs: Record<string, string>) {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", GITHUB_ACTION_PATH: resolve("."), GITHUB_OUTPUT: join(dir, "output") };
  writeFileSync(env.GITHUB_OUTPUT ?? "", "");
  for (const [name, expr] of Object.entries(step?.env ?? {})) {
    const input = /inputs\.([\w-]+)/.exec(expr)?.[1] ?? "";
    env[name] = inputs[input] ?? action.inputs[input]?.default ?? "";
  }
  const script = join(dir, "step.sh");
  writeFileSync(script, step?.run ?? "");
  const r = spawnSync("bash", ["--noprofile", "--norc", "-e", "-o", "pipefail", script], { cwd: dir, env, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr, output: readFileSync(env.GITHUB_OUTPUT ?? "", "utf8") };
}

test("no expression is interpolated into a script", () => {
  for (const s of action.runs.steps) expect(s.run).not.toContain("${{");
});

test("the action's own file passes the linter", () => {
  const r = analyze([{ path: "action.yml", text }]);
  expect([r.findings, r.errors, r.coverage.unparsed]).toEqual([[], [], 0]);
});

test.skipIf(!existsSync("dist/cli.js"))("strict and redact take true or false, and anything else is an error, not a silent no", () => {
  writeFileSync(join(dir, "warn.yml"), "on: push\njobs:\n  t:\n    steps:\n      - run: npm test || true\n");
  const code = (inputs: Record<string, string>) => runAction({ paths: "warn.yml", ...inputs }).code;
  expect(["true", "True", "TRUE"].map((strict) => code({ strict }))).toEqual([1, 1, 1]);
  expect(["false", "False", "FALSE", ""].map((strict) => code({ strict }))).toEqual([0, 0, 0, 0]);
  expect([{ strict: "yes" }, { strict: "1" }, { redact: "on" }, { strict: "\n::warning::x" }].map(code)).toEqual([2, 2, 2, 2]);
  expect(runAction({ paths: "warn.yml", redact: "TRUE" }).out).not.toContain("npm test");
});

test.skipIf(!existsSync("dist/cli.js"))("runs end to end, and hostile inputs stay data", () => {
  mkdirSync(join(dir, "a b"), { recursive: true });
  writeFileSync(join(dir, "a b", "w.yml"), "on: push\njobs:\n  t:\n    steps:\n      - run: npm test | tee x\n");
  const bad = runAction({ paths: "a b/w.yml\n" });
  expect(bad.code).toBe(1);
  expect(bad.out).toContain("VL101");
  expect(bad.output).toBe("sarif-file=verdictlint.sarif\n");
  const hostile = runAction({ paths: "$(touch pwned1)\n--help", "required-checks": "`touch pwned2`", "sarif-file": "x.sarif\nevil=1" });
  expect(hostile.code).toBe(2);
  expect(hostile.output.trim().split("\n").length).toBe(1);
  expect(existsSync(join(dir, "pwned1")) || existsSync(join(dir, "pwned2"))).toBe(false);
});
