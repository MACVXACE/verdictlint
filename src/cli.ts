#!/usr/bin/env node
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { analyze, MAX_FILE_BYTES } from "./analyze.ts";
import { redact, toHuman, toJson, toSarif } from "./report.ts";
import type { InputFile } from "./types.ts";
import { VERSION } from "./version.ts";

const HELP = `verdictlint ${VERSION}
Finds CI checks that stay green when the command they run fails.

Usage: verdictlint [options] [path ...]

Paths are workflow files, action.yml files, or repository roots (default: .).
In a directory, .github/workflows/*.y(a)ml, .github/actions/**/action.y(a)ml
and action.y(a)ml are read.

  --required <name>   A required status check. Repeat, or separate with newlines.
  --strict            Warnings also give exit code 1.
  --json              Print the full report as JSON.
  --sarif             Print SARIF 2.1.0.
  --output <file>     Write the report to a file instead of standard output.
  --redact            Leave out commands, job names and step names.
  --version, --help

Exit codes: 0 no errors, 1 findings, 2 usage or input error.
Runs offline. Never executes anything it reads.
`;

class UsageError extends Error {}

function isDirectory(path: string): boolean {
  try { return statSync(path).isDirectory(); }
  catch { throw new UsageError(`cannot read ${path}`); }
}

function list(dir: string): string[] {
  try { return readdirSync(dir).sort(); } catch { return []; }
}

function collect(path: string): string[] {
  if (!isDirectory(path)) return [path];
  const yaml = /\.ya?ml$/;
  const out = list(join(path, ".github", "workflows")).filter((f) => yaml.test(f)).map((f) => join(path, ".github", "workflows", f));
  const stack = [{ dir: join(path, ".github", "actions"), depth: 0 }];
  for (let next = stack.pop(); next; next = stack.pop()) {
    for (const entry of readdirSafe(next.dir)) {
      const full = join(next.dir, entry.name);
      if (entry.directory && next.depth < 8) stack.push({ dir: full, depth: next.depth + 1 });
      else if (/^action\.ya?ml$/.test(entry.name)) out.push(full);
    }
  }
  for (const f of list(path)) if (/^action\.ya?ml$/.test(f)) out.push(join(path, f));
  if (out.length === 0) throw new UsageError(`no workflow or action files under ${path}`);
  return out;
}

function readdirSafe(dir: string): { name: string; directory: boolean }[] {
  try { return readdirSync(dir, { withFileTypes: true }).map((e) => ({ name: e.name, directory: e.isDirectory() })); } catch { return []; }
}

function read(path: string): InputFile {
  let text: string;
  try {
    if (statSync(path).size > MAX_FILE_BYTES * 4) throw new UsageError(`${path} is too large`);
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw e instanceof UsageError ? e : new UsageError(`cannot read ${path}`);
  }
  const rel = relative(process.cwd(), path);
  return { path: (rel.startsWith("..") || rel === "" ? path : rel).split(sep).join("/"), text: text.replace(/^\uFEFF/, "") };
}

function main(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv, allowPositionals: true,
      options: {
        required: { type: "string", multiple: true }, strict: { type: "boolean" }, json: { type: "boolean" }, sarif: { type: "boolean" },
        output: { type: "string" }, redact: { type: "boolean" }, version: { type: "boolean" }, help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : "bad arguments");
  }
  const { values, positionals } = parsed;
  if (values.help) { process.stdout.write(HELP); return 0; }
  if (values.version) { process.stdout.write(`${VERSION}\n`); return 0; }
  if (values.json && values.sarif) throw new UsageError("choose one of --json and --sarif");

  const paths = [...new Set((positionals.length > 0 ? positionals : ["."]).flatMap(collect))];
  const required = values.required?.flatMap((r) => r.split("\n")).map((r) => r.trim()).filter((r) => r !== "");
  const full = analyze(paths.map(read), required && required.length > 0 ? { required } : {});
  const report = values.redact ? redact(full) : full;
  const text = values.sarif ? toSarif(report) : values.json ? toJson(report) : toHuman(report);
  if (values.output === undefined) process.stdout.write(text);
  else {
    try { writeFileSync(values.output, text); } catch { throw new UsageError(`cannot write ${values.output}`); }
    process.stdout.write(toHuman(report));
  }
  if (report.errors.length > 0) return 2;
  return report.findings.some((f) => values.strict || f.severity === "error") ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof UsageError)) throw e;
  process.stderr.write(`verdictlint: ${e.message}\n`);
  process.exitCode = 2;
}
