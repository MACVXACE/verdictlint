// Applies every proposed fix for an error-level finding in study/raw and scans again. Writes results/fixes.json.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { analyze, applyFix, VERSION } from "../src/index.ts";

interface Repo { nameWithOwner: string; object: { entries: { name: string; object: { text?: string | null; isTruncated?: boolean } }[] } | null }
const RAW = "study/raw/";
const requiredChecks = JSON.parse(readFileSync(`${RAW}required.json`, "utf8")) as Record<string, string[] | null>;
const out = { date: new Date().toISOString().slice(0, 10), engine: VERSION, errors: 0, withFix: 0, files: 0, filesWithoutErrorsAfterFixing: 0 };
const seen = new Set<string>();
for (const file of readdirSync(RAW).filter((f) => /^(popular|mid|confirm|unseen|holdout)-.*\.json$/.test(f)).sort()) {
  for (const repo of JSON.parse(readFileSync(RAW + file, "utf8")) as Repo[]) {
    if (seen.has(repo.nameWithOwner)) continue;
    seen.add(repo.nameWithOwner);
    for (const e of repo.object?.entries ?? []) {
      if (!/\.ya?ml$/.test(e.name) || !e.object.text || e.object.isTruncated) continue;
      let text = e.object.text;
      let required = requiredChecks[repo.nameWithOwner] ?? [];
      const errors = () => analyze([{ path: e.name, text }], required.length > 0 ? { required } : {}).findings.filter((f) => f.severity === "error");
      let open = errors();
      if (open.length === 0) continue;
      out.files++;
      out.errors += open.length;
      out.withFix += open.filter((f) => f.fix).length;
      for (let round = 0; round < 100; round++) {
        const fix = open.find((f) => f.fix)?.fix;
        if (!fix) break;
        text = applyFix(text, fix);
        if (fix.requires !== null) required = [...required, fix.requires];
        open = errors();
      }
      if (open.length === 0) out.filesWithoutErrorsAfterFixing++;
    }
  }
}
writeFileSync("results/fixes.json", `${JSON.stringify(out, null, 1)}\n`);
console.log(out);
