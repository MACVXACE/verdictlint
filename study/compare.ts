// Do existing linters report anything about the exit status on the lines verdictlint flags? Writes results/comparison.json.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RULES } from "../src/index.ts";

const TOOLS = process.env.VERDICTLINT_TOOLS ?? ".cache/tools";
const actionlint = `${TOOLS}/actionlint/actionlint`;
const zizmor = `${TOOLS}/zizmor/zizmor`;
const shellcheck = `${TOOLS}/shellcheck/shellcheck`;
interface F { file: string; line: number; rule: string; severity: string }
const findings = (JSON.parse(readFileSync("study/raw/findings.json", "utf8")) as F[]).filter((f) => f.severity === "error" && f.rule !== "VL205");
const texts = new Map<string, string>();
for (const f of readdirSync("study/raw").filter((x) => /^(popular|mid)-/.test(x))) {
  for (const r of JSON.parse(readFileSync(`study/raw/${f}`, "utf8")) as { nameWithOwner: string; object: { entries: { name: string; object: { text?: string } }[] } | null }[]) {
    for (const e of r.object?.entries ?? []) if (e.object.text) texts.set(`${r.nameWithOwner}/.github/workflows/${e.name}`, e.object.text);
  }
}
const dir = mkdtempSync(join(tmpdir(), "compare-"));
const wf = join(dir, ".github", "workflows");
mkdirSync(wf, { recursive: true });
const names = new Map([...new Set(findings.map((f) => f.file))].map((f, i) => [f, `w${i}.yml`]));
for (const [f, n] of names) writeFileSync(join(wf, n), texts.get(f) ?? "");
const all = [...names.values()].map((n) => join(wf, n));

/** file:line → rule names reported there */
const reported: Record<string, Map<string, string[]>> = { actionlint: new Map(), zizmor: new Map() };
const add = (tool: string, file: string, line: number, rule: string) => {
  const key = `${file.split("/").pop() ?? ""}:${line}`;
  reported[tool]?.set(key, [...(reported[tool].get(key) ?? []), rule]);
};
const a = spawnSync(actionlint, ["-shellcheck", shellcheck, "-pyflakes", "", "-format", "{{json .}}", ...all], { encoding: "utf8", maxBuffer: 1 << 30 });
for (const x of JSON.parse(a.stdout) as { filepath: string; line: number; kind: string; message: string }[]) {
  // actionlint reports shellcheck issues at the `run:` line and gives the script position in the message.
  const inner = /^shellcheck reported issue in this script: (SC\d+):\w+:(\d+):/.exec(x.message);
  // `run: cmd` starts on that line and `run: |` on the next, so both candidates are counted.
  if (inner) { add("actionlint", x.filepath, x.line + Number(inner[2]) - 1, inner[1] ?? ""); add("actionlint", x.filepath, x.line + Number(inner[2]), inner[1] ?? ""); }
  else add("actionlint", x.filepath, x.line, x.kind);
}
let zizmorFiles = 0;
for (let i = 0; i < all.length; i += 40) {
  const z = spawnSync(zizmor, ["--offline", "--no-config", "--persona=auditor", "--no-exit-codes", "--format=json", ...all.slice(i, i + 40)], { encoding: "utf8", maxBuffer: 1 << 30 });
  if (!z.stdout.trim().startsWith("[")) throw new Error(`zizmor failed: ${z.stderr.slice(0, 400)}`);
  zizmorFiles += all.slice(i, i + 40).length;
  for (const x of JSON.parse(z.stdout) as { ident: string; locations: { symbolic: { key: { Local?: { given_path?: string; verbatim_path?: string } } }; concrete: { location: { start_point: { row: number }; end_point: { row: number } } } }[] }[]) {
    for (const l of x.locations) {
      const path = l.symbolic.key.Local?.given_path ?? l.symbolic.key.Local?.verbatim_path ?? "";
      const { start_point: s, end_point: e } = l.concrete.location;
      if (e.row - s.row < 3) for (let r = s.row; r <= e.row; r++) add("zizmor", path, r + 1, x.ident);
    }
  }
}
const version = (bin: string) => /\d+\.\d+\.\d+/.exec(execFileSync(bin, ["--version"], { encoding: "utf8" }))?.[0];
const tool = (name: string) => {
  const kinds: Record<string, number> = {};
  let sameLine = 0;
  for (const f of findings) {
    const rules = new Set(reported[name]?.get(`${names.get(f.file) ?? ""}:${f.line}`) ?? []);
    if (rules.size > 0) sameLine++;
    for (const r of rules) kinds[r] = (kinds[r] ?? 0) + 1;
  }
  return { onSameLine: sameLine, rulesOnSameLine: Object.fromEntries(Object.entries(kinds).sort(([x], [y]) => (x < y ? -1 : 1))) };
};
const out = {
  findings: findings.length, files: all.length, rules: RULES.filter((r) => r.severity === "error" && r.id !== "VL205").map((r) => r.id),
  actionlint: { version: version(actionlint), shellcheck: version(shellcheck), ...tool("actionlint") },
  zizmor: { version: version(zizmor), persona: "auditor", offline: true, ...tool("zizmor") },
};
rmSync(dir, { recursive: true, force: true });
writeFileSync("results/comparison.json", `${JSON.stringify(out, null, 1)}\n`);
console.log(JSON.stringify(out, null, 1), zizmorFiles);
