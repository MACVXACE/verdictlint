// PowerShell: the runner returns only the last native exit code, so an earlier native failure is lost.
// Works on top-level statements. Anything nested in a block is left undecided rather than guessed.

import { classify, ignoresBuild, unwrap, type Argv, type Verdict } from "./commands.ts";
import { OPAQUE } from "./shell/parse.ts";

export interface PwshStatement { text: string; start: number; end: number }
export interface PwshVerdict {
  verdict: Verdict; start: number; end: number;
  outcome: "reaches" | "handled" | "undecided" | "masked";
  detail: string;
}
export type PwshResult = { ok: true; verdicts: PwshVerdict[] } | { ok: false; message: string };

const BLOCK = /^(if|else|elseif|foreach|for|while|do|switch|try|catch|finally|function|filter|class|param|trap|begin|process|end)\b/i;
const NATIVE = new Set([
  "git", "npm", "npx", "node", "pnpm", "yarn", "bun", "python", "python3", "py", "pip", "pip3", "uv", "dotnet", "cargo", "rustup", "rustc", "go",
  "cmake", "ctest", "msbuild", "nuget", "vcpkg", "choco", "winget", "docker", "gh", "7z", "tar", "java", "mvn", "gradle", "ruby", "gem", "bundle",
  "make", "ninja", "meson", "conan", "bazel", "bash", "cmd", "robocopy", "signtool", "poetry", "tox", "nox", "deno", "flutter", "dart", "swift",
]);

/** Splits into top-level statements, or null when quotes or brackets do not balance. */
export function splitStatements(src: string): PwshStatement[] | null {
  const out: PwshStatement[] = [];
  let start = 0;
  let depth = 0;
  let i = 0;
  const flush = (end: number) => {
    const raw = src.slice(start, end);
    const text = raw.trim();
    if (text !== "") {
      const s = start + (raw.length - raw.trimStart().length);
      out.push({ text, start: s, end: s + text.length });
    }
  };
  while (i < src.length) {
    const c = src[i] ?? "";
    if (c === "`") { i += src[i + 1] === "\r" ? 3 : 2; continue; }
    if (c === "@" && (src[i + 1] === "'" || src[i + 1] === '"')) {
      const close = src.indexOf(`\n${src[i + 1] ?? ""}@`, i + 2);
      if (close < 0) return null;
      i = close + 3;
      continue;
    }
    if (c === "'") {
      const close = src.indexOf("'", i + 1);
      if (close < 0) return null;
      i = close + 1;
      continue;
    }
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') i += src[i] === "`" ? 2 : 1;
      if (i >= src.length) return null;
      i++;
      continue;
    }
    if (c === "<" && src[i + 1] === "#") {
      const close = src.indexOf("#>", i + 2);
      if (close < 0) return null;
      i = close + 2;
      continue;
    }
    if (c === "#" && (i === 0 || /[\s;({]/.test(src[i - 1] ?? ""))) {
      if (depth === 0) { flush(i); }
      while (i < src.length && src[i] !== "\n") i++;
      if (depth === 0) start = i;
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth++;
    if (c === ")" || c === "}" || c === "]") { depth--; if (depth < 0) return null; }
    if (depth === 0 && (c === ";" || c === "\n")) {
      const continued = c === "\n" && /(\||&&|\|\||,)\s*$/.test(src.slice(Math.max(start, i - 8), i));
      if (!continued) { flush(i); start = i + 1; }
    }
    i++;
  }
  if (depth !== 0) return null;
  flush(src.length);
  return out;
}

function firstCommand(text: string): Argv {
  const value = text.slice(0, 4000).replace(/^\$[\w:]{1,80}\s*=\s*/, "");
  const called = value.startsWith("&");
  const rhs = value.replace(/^&\s*/, "");
  // A leading quote, bracket, sigil or digit starts an expression, not a command, unless `&` calls it.
  if (!called && /^["'@$([{\d-]/.test(rhs)) return [];
  const segment = rhs.split(/\s*(?:\||&&|\|\||>|2>)/, 1)[0] ?? "";
  return segment.split(/\s+/).filter((t) => t !== "").slice(0, 200)
    .map((t) => (t.includes("$") || t.includes(OPAQUE) ? null : t.replace(/^["']|["']$/g, "")));
}

function isNative(argv: Argv): boolean {
  const name = unwrap(argv)[0] ?? argv[0];
  if (!name) return false;
  const base = (name.split(/[\\/]/).pop() ?? "").toLowerCase();
  return /\.(exe|cmd|bat)$/.test(base) || NATIVE.has(base) || classify(argv) !== null;
}

/** Where the last statement starts that could fail because an earlier build did, or -1. */
export function lastBuildUserPwsh(script: string): number {
  const user = splitStatements(script)?.findLast((s) => {
    const argv = firstCommand(s.text);
    return BLOCK.test(s.text) || (argv.length === 0 ? s.text.includes("(") : !ignoresBuild(argv));
  });
  return user?.start ?? -1;
}

export function analyzePwsh(script: string): PwshResult {
  const statements = splitStatements(script);
  if (statements === null) return { ok: false, message: "unbalanced quotes or brackets" };
  const verdicts: PwshVerdict[] = [];
  let nativePreference = false;
  statements.forEach((s, i) => {
    if (/^\$PSNativeCommandUseErrorActionPreference\s*=\s*\$true\b/i.test(s.text)) nativePreference = true;
    if (/^\$PSNativeCommandUseErrorActionPreference\s*=\s*\$false\b/i.test(s.text)) nativePreference = false;
    if (BLOCK.test(s.text)) {
      // Report the count honestly: a verdict inside a block is seen but not decided.
      for (const line of s.text.split("\n")) {
        const argv = firstCommand(line.trim().replace(/^.*?\{\s*/, ""));
        const verdict = classify(argv);
        if (verdict) verdicts.push({ verdict, start: s.start, end: s.end, outcome: "undecided", detail: "inside a PowerShell block" });
      }
      return;
    }
    const verdict = classify(firstCommand(s.text));
    if (!verdict) return;
    const push = (outcome: PwshVerdict["outcome"], detail = "") => verdicts.push({ verdict, start: s.start, end: s.end, outcome, detail });
    if (nativePreference) { push("reaches"); return; }
    if (/&&|\|\|/.test(s.text)) { push("undecided", "part of a PowerShell chain"); return; }
    for (const later of statements.slice(i + 1)) {
      if (/\$LASTEXITCODE|\$\?/i.test(later.text)) { push("handled"); return; }
      if (/^(exit|return|throw)\b/i.test(later.text)) { push(/^exit\s+0\s*$/i.test(later.text) ? "masked" : "undecided", "the script ends with `exit 0`"); return; }
      if (BLOCK.test(later.text)) {
        if (/\b(exit|throw)\b/i.test(later.text)) { push("undecided", "a later block may fail the step"); return; }
        if (later.text.split(/[\n;{}]/).some((l) => isNative(firstCommand(l.trim())))) { push("undecided", "a later block may replace $LASTEXITCODE"); return; }
        continue;
      }
      const argv = firstCommand(later.text);
      if (isNative(argv)) {
        push("masked", `\`${(argv[0] ?? "").slice(0, 60)}\` runs afterwards, and the runner only checks the last native exit code`);
        return;
      }
    }
    push("reaches");
  });
  return { ok: true, verdicts };
}
