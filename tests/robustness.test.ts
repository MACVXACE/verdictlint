import { expect, test } from "vitest";
import { analyze, redact, toHuman, toJson, toSarif, type Report } from "../src/index.ts";
import { mutant, seeds } from "./mutate.ts";

const wf = (script: string, extra = "") => `on: push\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n${script.split("\n").map((l) => `          ${l}`).join("\n")}\n${extra}`;
const run = (text: string) => analyze([{ path: "w.yml", text }], { required: ["t"] });

function invariants(r: Report): void {
  const c = r.coverage;
  expect(c.scripts).toBe(c.analyzed + c.inconclusive + c.unsupportedShell + c.unparsed);
  expect(c.verdictCommands).toBe(c.reachesStep + c.handled + c.masked + c.undecided);
  expect(c.unparsedFiles).toBe(r.errors.length);
  // Nothing undecided goes unmentioned.
  if (c.unparsed + c.unsupportedShell + c.inconclusive + c.unparsedFiles > 0) {
    expect(r.residual.length + r.errors.length).toBeGreaterThan(0);
    expect(toHuman(r)).toContain("Not decided");
  }
  for (const f of r.findings) { expect(f.line).toBeGreaterThan(0); expect(f.column).toBeGreaterThan(0); }
}

const SEED = 20261225;
test("200 seeded mutants: no throw, coverage adds up, output is deterministic, bounded time", () => {
  let readable = 0;
  for (let i = 0; i < 200; i++) {
    const text = mutant(SEED + i);
    const started = performance.now();
    const r = run(text);
    expect(performance.now() - started, `mutant ${SEED + i}`).toBeLessThan(2000);
    invariants(r);
    expect(toJson(run(text))).toBe(toJson(r));
    toSarif(r);
    toHuman(redact(r));
    if (r.errors.length === 0) readable++;
  }
  // The mutants must exercise the engine, not only the YAML error path.
  expect(readable).toBeGreaterThan(60);
});

const big = 100_000;
const hostile: Record<string, string> = {
  "deep parentheses": wf("(".repeat(big)),
  "deep substitutions": wf("$(".repeat(big)),
  "deep arithmetic": wf("$((".repeat(5_000)),
  "deep ${": wf("${a:-".repeat(big)),
  "long blank run": wf(`npm test${" ".repeat(big)}| tee x`),
  "long word": wf(`npm test --x=${"a".repeat(big)} | tee x`),
  "many quotes": wf("'".repeat(big + 1)),
  "many verdict commands": wf("npm test | tee x\n".repeat(3_000)),
  "many and-lists": wf("npm test && echo\n".repeat(3_000)),
  "many substitutions": wf("echo $(npm test)\n".repeat(3_000)),
  "many holes": `on: pull_request\njobs:\n  t:\n    needs: [${Array.from({ length: 900 }, (_, i) => `j${i}`).join(", ")}]\n    steps: [{run: npm test}]\n${Array.from({ length: 900 }, (_, i) => `  j${i}:\n    steps: [{run: npm test}]\n`).join("")}`,
  "many branches": wf(`npm test | tee x\n${"if a; then exit 1; fi\n".repeat(400)}`),
  "nested ifs": wf(`${"if a; then\n".repeat(90)}npm test && echo\n${"fi\n".repeat(90)}echo x`),
  "recursive function": wf("f() { f; npm test && echo; }\nf\necho x"),
  "mutual recursion": wf("f() { g; g; }\ng() { f; f; npm test; }\nf\necho x"),
  "open expression": wf(`\${{ ${"x".repeat(big)}`),
  "many open expressions": wf("${{ ' ".repeat(20_000)),
  "yaml nesting": "[".repeat(big),
  "alias bomb": `a: &a [x,x,x,x,x,x,x,x,x]\n${"bcdefghi".split("").map((k, i) => `${k}: &${k} [${Array(9).fill(`*${"abcdefghi"[i] ?? "a"}`).join(",")}]`).join("\n")}\njobs:\n  t: *i\n`,
  "self alias": "on: push\njobs: &j\n  t:\n    steps: *j\n",
  "job cycle": "on: pull_request\njobs:\n  t:\n    needs: u\n    steps: [{run: echo}]\n  u:\n    needs: t\n    steps: [{run: echo}]\n",
  "3000 chained jobs": `on: pull_request\njobs:\n  t:\n    steps: [{run: echo}]\n${Array.from({ length: 3000 }, (_, i) => `  j${i}:\n    needs: ${i === 0 ? "t" : `j${i - 1}`}\n    steps: [{run: echo}]\n`).join("")}`,
  "powershell blanks": wf(`dotnet test${" ".repeat(big)}\ndotnet pack`, "        shell: pwsh\n"),
  "powershell brackets": wf("(".repeat(big), "        shell: pwsh\n"),
  "nul bytes": "on: push\0\njobs:\n  t:\n    steps: [{run: \"npm\\0test | tee\"}]\n",
  "prototype keys": "on: push\njobs:\n  __proto__:\n    needs: constructor\n    steps: [{run: hasOwnProperty test}]\n  constructor:\n    steps: [{run: npm run __proto__}]\n",
  "empty": "",
  "wrong types": "on: 1\njobs:\n  t:\n    needs: {a: b}\n    if: [1]\n    runs-on: {group: x}\n    strategy: 3\n    steps: {a: 1}\n",
  "wrong step types": "on: push\njobs:\n  t:\n    steps: [1, null, [x], {run: 5}, {run: null}, {uses: 7}, {run: [a]}]\n",
};
test.each(Object.entries(hostile))("hostile input: %s", (_name, text) => {
  // CPU time: on a busy machine, wall time measures the other programs.
  const started = process.cpuUsage();
  invariants(run(text));
  const { user, system } = process.cpuUsage(started);
  expect((user + system) / 1000).toBeLessThan(5000);
}, 60_000);

test("result does not depend on file order", () => {
  const files = seeds.map((text, i) => ({ path: `f${String(i).padStart(3, "0")}.yml`, text }));
  expect(toJson(analyze([...files].reverse()))).toBe(toJson(analyze(files)));
});

test("CRLF files give the same findings as LF files", () => {
  for (const text of seeds) {
    const at = (r: Report) => r.findings.map((f) => `${f.rule}:${f.line}:${f.column}`);
    expect(at(run(text.replace(/\n/g, "\r\n")))).toEqual(at(run(text)));
  }
});
