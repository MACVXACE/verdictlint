// Seeded mutation of the specification cases.
import { readFileSync } from "node:fs";
import { rng } from "./differential.ts";

const { cases } = JSON.parse(readFileSync(new URL("./parity/spec.json", import.meta.url), "utf8")) as { cases: { workflow: string[] }[] };
export const seeds: string[] = cases.map((c) => c.workflow.join("\n"));
const TOKENS = ["|", "||", "&&", "&", ";", ";;", "(", ")", "{", "}", "$(", "`", "\"", "'", "$((", "))", "${", "${{", "}}", "<<EOF", "<(", "[[", "]]", "if ", "fi", "case x in", "esac", "do", "done", "\\", "\n", "\r\n", "\t", "\0", "\uFEFF", "\u2028", "é", "😀", "&a ", "*a", "!!binary ", "- ", ": ", "? ", "|2-", ">", "%YAML 1.1", "set +e", "exit $?", "#", "@'", "`n", "<<: *a"];

export function mutant(seed: number): string {
  const rand = rng(seed);
  const int = (n: number) => Math.floor(rand() * n);
  let text = seeds[int(seeds.length)] ?? "";
  // Half of the mutants change script text only, so that they get past the YAML parser.
  if (rand() < 0.5) {
    const lines = text.split("\n");
    const script = lines.flatMap((l, i) => (/^ {10}\S/.test(l) ? [i] : []));
    for (let k = 1 + int(3); k > 0 && script.length > 0; k--) {
      const n = script[int(script.length)] ?? 0;
      const line = lines[n] ?? "";
      const at = 10 + int(line.length - 9);
      const token = (TOKENS[int(TOKENS.length)] ?? "").replace(/[\r\n\0]/g, " ");
      lines[n] = rand() < 0.7 ? line.slice(0, at) + token + line.slice(at) : line.slice(0, at) + line.slice(at + 1 + int(5));
    }
    if (script.length > 0) return lines.join("\n");
  }
  for (let k = 1 + int(4); k > 0; k--) {
    const at = int(text.length + 1);
    const to = Math.min(text.length, at + int(30));
    switch (int(7)) {
      case 0: text = text.slice(0, at) + (TOKENS[int(TOKENS.length)] ?? "") + text.slice(at); break;
      case 1: text = text.slice(0, at) + text.slice(to); break;
      case 2: text = text.slice(0, to) + text.slice(at); break;
      case 3: text = text.slice(0, at); break;
      case 4: { const other = seeds[int(seeds.length)] ?? ""; text = text.slice(0, at) + other.slice(int(other.length)); break; }
      case 5: text = text.slice(0, at) + (TOKENS[int(TOKENS.length)] ?? "").repeat(1 + int(400)) + text.slice(at); break;
      default: text = text.slice(0, at) + String.fromCharCode(int(0xffff)) + text.slice(at + 1);
    }
  }
  return text;
}
