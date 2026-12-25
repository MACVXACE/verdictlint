// Runs a TypeScript file: node scripts/run-ts.mjs file.ts [args]
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { bundleOptions } from "./bundle-options.mjs";
const [file, ...args] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), "run-ts-"));
const outfile = join(dir, "main.mjs");
await build({ ...bundleOptions, platform: "node", target: "node22", entryPoints: [file], outfile });
process.argv = [process.argv[0], file, ...args];
try { await import(pathToFileURL(outfile)); } finally { rmSync(dir, { recursive: true, force: true }); }
