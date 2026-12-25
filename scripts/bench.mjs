// Measures the built CLI bundle and engine. Writes results/benchmarks.json.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, release, tmpdir, totalmem, type } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { analyze } from "../dist/index.js";

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const round = (x, d = 1) => Number(x.toFixed(d));
const step = (i) => `      - name: step ${i}\n        run: |\n          set -euo pipefail\n          npm ci && npm run lint\n          if [ "$X" = 1 ]; then echo a; fi\n          npm test 2>&1 | tee log-${i}.txt\n`;
const job = (n, steps) => `  job${n}:\n    runs-on: ubuntu-latest\n    needs: ${n === 0 ? "[]" : `job${n - 1}`}\n    steps:\n${Array.from({ length: steps }, (_, i) => step(i)).join("")}`;
const workflow = (jobs, steps) => `on: pull_request\njobs:\n${Array.from({ length: jobs }, (_, n) => job(n, steps)).join("")}`;
const cases = {
  typical: workflow(3, 8),
  large: workflow(40, 40),
  "one 1 MB file": workflow(150, 40),
  "adversarial: 400 branches after a masked command": `on: push\njobs:\n  t:\n    steps:\n      - run: |\n          npm test | tee x\n${"          if a; then exit 1; fi\n".repeat(400)}`,
  "adversarial: 3000 test commands in one script": `on: push\njobs:\n  t:\n    steps:\n      - run: |\n${"          npm test | tee x\n".repeat(3000)}`,
};
const engine = {};
for (const [name, text] of Object.entries(cases)) {
  const runs = name.startsWith("adversarial") || text.length > 500_000 ? 5 : 30;
  const times = [];
  for (let i = 0; i < runs + 2; i++) { const t = performance.now(); analyze([{ path: "w.yml", text }], { required: ["job1"] }); if (i >= 2) times.push(performance.now() - t); }
  engine[name] = { bytes: text.length, runs, median_ms: round(median(times)), max_ms: round(Math.max(...times)) };
}
const dir = mkdtempSync(join(tmpdir(), "bench-"));
writeFileSync(join(dir, "w.yml"), cases.typical);
const cli = [];
for (let i = 0; i < 15; i++) { const t = performance.now(); spawnSync(process.execPath, ["dist/cli.js", join(dir, "w.yml")]); cli.push(performance.now() - t); }
rmSync(dir, { recursive: true, force: true });
const out = {
  machine: cpus()[0].model, memory_gb: Math.round(totalmem() / 2 ** 30), os: `${type()} ${release()}`, node: process.version,
  date: new Date().toISOString().slice(0, 10),
  bundle_bytes: statSync("dist/cli.js").size, runtime_dependencies: 1,
  cli_typical_file: { runs: cli.length, median_ms: round(median(cli)) }, engine,
};
writeFileSync("results/benchmarks.json", `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, null, 1));
