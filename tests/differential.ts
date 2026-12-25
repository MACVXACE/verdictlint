// Generates random scripts made only of stub functions and compares the simulator with a real shell.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseShell, walk, type Simple } from "../src/shell/parse.ts";
import { simulate, type ShellMode } from "../src/shell/sim.ts";

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Variant { shell: string; args: string[]; mode: ShellMode; posix: boolean }
const CONDITIONS = 3;

/** A random script containing the target command `V` exactly once. */
export function generate(rand: () => number, posix: boolean): string {
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  const filler = () => pick(["ok", "ok", "echo a", "x=1", "ok && ok", "ok | cat", "if c0; then ok; fi", "if c1; then exit 1; fi", "true"]);
  let functions = 0;
  const wrap = (s: string, depth: number): string => {
    if (depth === 0) return s;
    const inner = wrap(s, depth - 1);
    const n = Math.floor(rand() * 21);
    switch (n) {
      case 0: return `${inner}\n${filler()}`;
      case 1: return `${filler()}\n${inner}`;
      case 2: return `{ ${inner}\n}`;
      case 3: return `( ${inner}\n)`;
      case 4: return `if c2; then\n${inner}\nfi`;
      case 5: return `if c2; then\n${filler()}\nelse\n${inner}\nfi`;
      case 6: return `for i in 1 2; do\n${inner}\ndone`;
      case 7: return `{ ${inner}\n} && ok`;
      case 8: return `ok && { ${inner}\n}`;
      case 9: return `{ ${inner}\n} | cat`;
      case 10: return `{ ${inner}\n} || ${pick(["true", "echo no", "exit 1", "false", "exit 0"])}`;
      case 11: return `y=$( ${inner}\n)`;
      case 12: return `export y="$( ${inner}\n)"`;
      case 13: return `echo "$( ${inner}\n)"`;
      case 14: { const f = `f${functions++}`; return `${f}() {\n${inner}\n}\n${f}`; }
      case 15: return `${pick(posix ? ["set +e", "set -e"] : ["set +e", "set -e", "set -o pipefail", "set +o pipefail", "set -eo pipefail"])}\n${inner}`;
      case 16: return `{ ${inner}\n} && ok || ${pick(["true", "exit 1"])}`;
      case 17: return `${inner}\nrc=$?\n${filler()}\nexit $rc`;
      case 18: return `${inner}\nexit $?`;
      case 19: return `case a in\n(a) ${inner}\n;;\nesac`;
      default: return `${inner}\nif [ $? -ne 0 ]; then exit 1; fi`;
    }
  };
  const seed = pick(["V", "V", "V", "V | cat", "V && ok", "V && echo ok\nok", "V | cat | cat", "V || echo no", "ok && V"]);
  return `${wrap(seed, 1 + Math.floor(rand() * 4))}\n${rand() < 0.5 ? `${filler()}\n` : ""}`;
}

export interface Mismatch { script: string; variant: string; predicted: string; observed: string }

export async function compare(count: number, seed: number, variants: Variant[]): Promise<{ checked: Record<string, number>; mismatches: Mismatch[] }> {
  const rand = rng(seed);
  const dir = mkdtempSync(join(tmpdir(), "verdictlint-"));
  const checked: Record<string, number> = { masked: 0, reaches: 0, handled: 0, undecided: 0, neverRan: 0 };
  const mismatches: Mismatch[] = [];
  const jobs = Array.from({ length: count }, (_, i) => {
    const variant = variants[i % variants.length] as Variant;
    return { i, variant, script: generate(rand, variant.posix) };
  });
  const one = async ({ i, variant, script }: (typeof jobs)[number]) => {
    const parsed = parseShell(script);
    if (!parsed.ok) { mismatches.push({ script, variant: variant.shell, predicted: `parse error: ${parsed.message}`, observed: "" }); return; }
    let target: Simple | null = null;
    walk(parsed.ast, (c) => { if (c.type === "simple" && c.words[0]?.raw === "V") target = c; });
    if (!target) throw new Error("generator lost its target");
    const outcome = simulate(parsed.ast, target, variant.mode);
    checked[outcome.kind] = (checked[outcome.kind] ?? 0) + 1;
    if (outcome.kind !== "masked" && outcome.kind !== "reaches") return;
    const codes: number[] = [];
    for (let bits = 0; bits < 2 ** CONDITIONS; bits++) {
      const marker = join(dir, `${i}-${bits}.ran`);
      const file = join(dir, `${i}-${bits}.sh`);
      const conditions = Array.from({ length: CONDITIONS }, (_, b) => `c${b}() { return ${(bits >> b) & 1}; }`).join("\n");
      writeFileSync(file, `${conditions}\nok() { return 0; }\nV() { echo x >> '${marker}'; return 1; }\n${script}`);
      const code = await new Promise<number>((resolve) => {
        const child = execFile(variant.shell, [...variant.args, file], { timeout: 10_000 }, (e) => { resolve(e ? (typeof e.code === "number" ? e.code : -1) : 0); });
        child.stdin?.end();
      });
      let ran = true;
      try { readFileSync(marker); } catch { ran = false; }
      if (ran) codes.push(code);
    }
    const wrong = outcome.kind === "masked" ? codes.some((c) => c !== 0) : !codes.some((c) => c !== 0);
    // Contradictory nested conditions, or bash 3.2 failing to parse `case` inside `$(…)`.
    if (codes.length === 0) { checked.neverRan = (checked.neverRan ?? 0) + 1; return; }
    if (wrong) mismatches.push({ script, variant: `${variant.shell} ${variant.args.join(" ")}`, predicted: outcome.kind === "masked" ? `masked (${outcome.cause})` : outcome.kind, observed: `exit codes ${codes.join(",")}` });
  };
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { for (let j = jobs[next++]; j; j = jobs[next++]) await one(j); }));
  rmSync(dir, { recursive: true, force: true });
  return { checked, mismatches };
}

export function bashVariants(bash: string): Variant[] {
  const mode = (errexit: boolean, pipefail: boolean): ShellMode => ({ errexit, pipefail, substitutionInheritsErrexit: false });
  return [
    { shell: bash, args: ["-e"], mode: mode(true, false), posix: false },
    { shell: bash, args: ["--noprofile", "--norc", "-e", "-o", "pipefail"], mode: mode(true, true), posix: false },
    { shell: bash, args: [], mode: mode(false, false), posix: false },
  ];
}
export const shVariant: Variant = { shell: "sh", args: ["-e"], mode: { errexit: true, pipefail: false, substitutionInheritsErrexit: true }, posix: true };
