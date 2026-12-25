// Compares the models with real shells and with shfmt on larger samples. Writes results/oracles.json.
// VERDICTLINT_TOOLS points at a directory with bash5/bash, pwsh/pwsh and shfmt/shfmt (default .cache/tools).
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { release, type } from "node:os";
import { resolve } from "node:path";
import { readWorkflow } from "../src/model.ts";
import { maskExpressions } from "../src/shell/parse.ts";
import { Source } from "../src/yaml.ts";
import { bashVariants, compare, shVariant } from "../tests/differential.ts";
import { comparePwsh } from "../tests/pwsh-differential.ts";
import { ownCommands, shfmtCommands } from "../tests/shfmt-oracle.ts";

const tools = resolve(process.env.VERDICTLINT_TOOLS ?? ".cache/tools");
const version = (bin: string, args = ["--version"]) => /\d+\.\d+(\.\d+)?/.exec(execFileSync(bin, args, { encoding: "utf8" }))?.[0];
const decided = (c: Record<string, number>) => (c.masked ?? 0) + (c.reaches ?? 0) - (c.neverRan ?? 0);
const SEED = 1225;

const shells: Record<string, object> = {};
for (const [name, bin] of [["bash 5", `${tools}/bash5/bash`], ["system bash and sh", "bash"]] as const) {
  const r = await compare(1200, SEED, [...bashVariants(bin), ...(bin === "bash" ? [shVariant] : [])]);
  shells[name] = { version: version(bin), generated: 1200, decidedAndRun: decided(r.checked), mismatches: r.mismatches.length };
  for (const m of r.mismatches.slice(0, 3)) console.error(m);
}
const p = await comparePwsh(`${tools}/pwsh/pwsh`, 400, SEED);
shells.PowerShell = { version: version(`${tools}/pwsh/pwsh`), generated: 400, decidedAndRun: decided(p.checked), mismatches: p.mismatches.length };
for (const m of p.mismatches.slice(0, 3)) console.error(m);

const scripts = new Set<string>();
for (const f of readdirSync("study/raw").filter((x) => /^(popular|mid)-/.test(x))) {
  for (const r of JSON.parse(readFileSync(`study/raw/${f}`, "utf8")) as { object: { entries: { name: string; object: { text?: string } }[] } | null }[]) {
    for (const e of r.object?.entries ?? []) {
      if (!/\.ya?ml$/.test(e.name) || !e.object.text) continue;
      try {
        const w = readWorkflow(new Source(e.object.text));
        if (typeof w === "string") continue;
        for (const s of w.jobs.flatMap((j) => j.steps)) if (s.run && s.shells.length === 1 && s.shells[0]?.kind === "posix") scripts.add(maskExpressions(String(s.run.value)));
      } catch { /* unreadable YAML is counted by the census */ }
    }
  }
}
// shfmt reports byte offsets, so only ASCII scripts compare directly. Every fourth one keeps this under a minute.
const sample = [...scripts].filter((s) => /^[\t\n\r\x20-\x7e\uE000]*$/.test(s)).sort().filter((_, i) => i % 4 === 0);
const parser = { version: version(`${tools}/shfmt/shfmt`), scripts: sample.length, identical: 0, commands: 0, bothRefuse: 0, onlyWeRefuse: 0, onlyShfmtRefuses: 0, different: 0 };
let next = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let s = sample[next++]; s !== undefined; s = sample[next++]) {
    const [a, b] = [ownCommands(s), await shfmtCommands(`${tools}/shfmt/shfmt`, s)];
    if (!a && !b) parser.bothRefuse++;
    else if (!a) { parser.onlyWeRefuse++; console.error("ONLY WE REFUSE", s.slice(0, 300)); }
    else if (!b) { parser.onlyShfmtRefuses++; console.error("ONLY SHFMT REFUSES", s.slice(0, 300)); }
    else if (a.join() === b.join()) { parser.identical++; parser.commands += a.length; }
    else { parser.different++; const x = [...a.filter((o) => !b.includes(o)), ...b.filter((o) => !a.includes(o))][0] ?? 0; console.error("DIFFERENT", JSON.stringify(s.slice(Math.max(0, x - 40), x + 60))); }
  }
}));
const out = { date: new Date().toISOString().slice(0, 10), os: `${type()} ${release()}`, seed: SEED, shells, parser };
writeFileSync("results/oracles.json", `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, null, 1));
