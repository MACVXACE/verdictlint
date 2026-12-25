// Compares the parser with shfmt's AST: both must find the same simple commands at the same offsets.
import { execFile } from "node:child_process";
import { OPAQUE, parseShell, walk } from "../src/shell/parse.ts";

// shfmt models these as clauses of their own, not as simple commands.
const CLAUSES = new Set(["export", "declare", "local", "readonly", "typeset", "nameref", "let", "time", "coproc"]);

export function ownCommands(script: string): number[] | null {
  const parsed = parseShell(script);
  if (!parsed.ok) return null;
  const starts: number[] = [];
  walk(parsed.ast, (c) => {
    if (c.type !== "simple") return;
    const words = c.words[0]?.raw === "time" ? c.words.slice(c.words[1]?.raw === "-p" ? 2 : 1) : c.words;
    while (c.words[0]?.raw === "time" && /^[A-Za-z_]\w*=/.test(words[0]?.raw ?? "")) words.shift();
    const first = words[0];
    if (first && !CLAUSES.has(first.raw)) starts.push(first.start);
  });
  return starts.sort((a, b) => a - b);
}

export async function shfmtCommands(shfmt: string, script: string): Promise<number[] | null> {
  const json = await new Promise<string | null>((resolve) => {
    const child = execFile(shfmt, ["-ln", "bash", "--to-json"], { maxBuffer: 1 << 28 }, (e, out) => { resolve(e ? null : out); });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(script.replaceAll(OPAQUE, "X"));
  });
  if (json === null) return null;
  const starts: number[] = [];
  const stack: unknown[] = [JSON.parse(json)];
  while (stack.length > 0) {
    const n = stack.pop();
    if (Array.isArray(n)) { stack.push(...(n as unknown[])); continue; }
    if (typeof n !== "object" || n === null) continue;
    const o = n as Record<string, unknown>;
    if (o.Type === "CallExpr" && Array.isArray(o.Args) && o.Args.length > 0) starts.push((o.Args[0] as { Pos: { Offset?: number } }).Pos.Offset ?? 0);
    stack.push(...Object.values(o));
  }
  return starts.sort((a, b) => a - b);
}
