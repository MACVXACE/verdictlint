// Generated PowerShell scripts against the real pwsh, with native commands replaced by stubs.
import { execFile } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzePwsh } from "../src/pwsh.ts";
import { rng, type Mismatch } from "./differential.ts";

export function generatePwsh(rand: () => number): string {
  const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)] as T;
  const target = () => pick(["pytest", "pytest", "pytest -q", "pytest | Tee-Object log.txt", "$out = pytest", "& pytest"]);
  const other = () => pick([
    "git status", "git status", "Write-Host hi", "Write-Host hi", "$x = 1", "$y = git status", "git status | Out-Null", "exit 0", "exit $LASTEXITCODE",
    "if ($LASTEXITCODE -ne 0) { exit 1 }", "if ($true) { git status }", "if ($true) { Write-Host a }", "$PSNativeCommandUseErrorActionPreference = $true",
    "foreach ($i in 1..2) { git status }", "Write-Host `\n  continued", "# git status", "$s = 'git status; exit 0'", "$h = @'\ngit status\n'@",
  ]);
  const lines = Array.from({ length: Math.floor(rand() * 3) }, other).filter((l) => !l.startsWith("exit"));
  return [...lines, target(), ...Array.from({ length: Math.floor(rand() * 4) }, other)].join(rand() < 0.8 ? "\n" : "\r\n");
}

export async function comparePwsh(pwsh: string, count: number, seed: number): Promise<{ checked: Record<string, number>; mismatches: Mismatch[] }> {
  const rand = rng(seed);
  const dir = mkdtempSync(join(tmpdir(), "verdictlint-pwsh-"));
  mkdirSync(join(dir, "bin"));
  for (const [name, code] of [["pytest", 1], ["git", 0]] as const) {
    writeFileSync(join(dir, "bin", name), `#!/bin/sh\n${name === "pytest" ? ': > "$MARKER"\n' : ""}exit ${code}\n`);
    chmodSync(join(dir, "bin", name), 0o755);
  }
  const env = { HOME: dir, PATH: `${join(dir, "bin")}:/usr/bin:/bin`, TMPDIR: dir, POWERSHELL_TELEMETRY_OPTOUT: "1", DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: "1" };
  const checked: Record<string, number> = {};
  const mismatches: Mismatch[] = [];
  const scripts = Array.from({ length: count }, () => generatePwsh(rand));
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = next++; i < scripts.length; i = next++) {
      const script = scripts[i] ?? "";
      const r = analyzePwsh(script);
      const outcome = r.ok ? (r.verdicts[0]?.outcome ?? "missed") : `unparsed`;
      checked[outcome] = (checked[outcome] ?? 0) + 1;
      if (outcome === "missed" || outcome === "unparsed") { mismatches.push({ script, variant: "pwsh", predicted: outcome, observed: "" }); continue; }
      if (outcome !== "masked" && outcome !== "reaches") continue;
      const file = join(dir, `${i}.ps1`);
      writeFileSync(file, `$ErrorActionPreference = 'stop'\n${script}\nif ((Test-Path -LiteralPath variable:\\LASTEXITCODE)) { exit $LASTEXITCODE }\n`);
      const code = await new Promise<number>((resolve) => {
        execFile(pwsh, ["-NoProfile", "-command", `. '${file}'`], { env: { ...env, MARKER: `${file}.ran` }, cwd: dir, timeout: 30_000 }, (e) => { resolve(e ? (typeof e.code === "number" ? e.code : -1) : 0); });
      });
      if (!existsSync(`${file}.ran`)) { checked.neverRan = (checked.neverRan ?? 0) + 1; continue; }
      if ((code === 0) !== (outcome === "masked")) mismatches.push({ script, variant: "pwsh", predicted: outcome, observed: String(code) });
    }
  }));
  rmSync(dir, { recursive: true, force: true });
  return { checked, mismatches };
}
