import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { build } from "esbuild";
// @ts-expect-error plain JavaScript module
import { bundleOptions } from "../scripts/bundle-options.mjs";

const dir = mkdtempSync(join(tmpdir(), "verdictlint-cli-"));
const cli = join(dir, "cli.mjs");
const step = (s: string) => `on: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: ${s}\n`;
const put = (path: string, text: string) => { const p = join(dir, path); mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, text); return path; };
const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: "utf8" });
  expect(r.stderr).not.toMatch(/\n\s+at /);
  return { code: r.status, out: r.stdout, err: r.stderr };
};

beforeAll(async () => {
  await build({ ...(bundleOptions as object), platform: "node", target: "node22", entryPoints: ["src/cli.ts"], outfile: cli });
  put("clean.yml", step("npm test"));
  put("error.yml", step("npm test | tee log"));
  put("warning.yml", step("npm test || true"));
  put("bad.yml", "a: [\n");
  put("repo/.github/workflows/ci.yml", step("npm test | tee log"));
  put("repo/.github/workflows/notes.txt", "x");
  put("repo/.github/actions/a/b/action.yaml", "runs:\n  using: composite\n  steps:\n    - shell: sh\n      run: npm test | tee log\n");
  put("repo/action.yml", "runs:\n  using: node20\n  main: x.js\n");
  mkdirSync(join(dir, "empty"));
});
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

test("exit codes", () => {
  expect(run("clean.yml").code).toBe(0);
  expect(run("error.yml").code).toBe(1);
  expect(run("warning.yml").code).toBe(0);
  expect(run("--strict", "warning.yml").code).toBe(1);
  expect(run("bad.yml").code).toBe(2);
  expect(run("bad.yml", "error.yml").code).toBe(2);
  expect(run("bad.yml", "error.yml").out).toContain("VL101");
});

test("usage errors are exit 2 with one line on stderr", () => {
  for (const args of [["--nope"], ["missing.yml"], ["empty"], ["--json", "--sarif", "clean.yml"], ["--output", "no/such/dir/x", "clean.yml"]]) {
    const r = run(...args);
    expect(r.code, args.join(" ")).toBe(2);
    expect(r.err.trim().split("\n").length).toBe(1);
  }
});

test("directories: workflows, nested actions and the root action, nothing else", () => {
  const report = JSON.parse(run("--json", "repo").out) as { findings: { file: string }[]; coverage: { files: number } };
  expect(report.coverage.files).toBe(3);
  expect(report.findings.map((f) => f.file)).toEqual(["repo/.github/actions/a/b/action.yaml", "repo/.github/workflows/ci.yml"]);
});

test("--output writes the report and still prints a summary", () => {
  const r = run("--sarif", "--output", "out.sarif", "error.yml");
  expect(r.code).toBe(1);
  expect(r.out).toContain("1 error");
  expect((JSON.parse(readFileSync(join(dir, "out.sarif"), "utf8")) as { version: string }).version).toBe("2.1.0");
});

test("--required accepts repeats and newlines", () => {
  put("gate.yml", "on: pull_request\njobs:\n  a:\n    steps: [{run: npm test}]\n  ok:\n    needs: a\n    steps: [{run: echo}]\n");
  expect(run("--required", "ok", "gate.yml").out).toContain("VL205");
  expect(run("--required", "ok\na\n", "gate.yml").out).not.toContain("VL205");
  expect(run("--required", "gone", "gate.yml").out).toContain("required checks not found: gone");
});

test("--help and --version", () => {
  expect(run("--help").code).toBe(0);
  expect(run("--version").out).toMatch(/^\d+\.\d+\.\d+\n$/);
});
