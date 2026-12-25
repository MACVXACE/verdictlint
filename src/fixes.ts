// Proposed fixes. Every function returns candidates in order of preference; analyze() shows the first one that
// clears its finding, adds no other and leaves nothing newly undecided when the patched file is scanned again.

import { runsAfterFailure } from "./expr.ts";
import type { Job, Shell, Step } from "./model.ts";
import { walk, type AndOr, type Command, type List, type Loop, type Simple, type Word } from "./shell/parse.ts";
import type { Change, Edit } from "./types.ts";
import { isScalar, isSeq, type Scalar, type Source } from "./yaml.ts";

export interface Candidate { description: string; edits: Edit[]; requires: string | null }

const quoted = (ids: string[]) => ids.map((i) => `\`${i}\``).join(", ");
// Of two edits at one place, the insertion comes first in the result.
const applyEdits = (text: string, edits: Edit[]) => [...edits].sort((a, b) => b.start - a.start || b.end - a.end).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);
export const applyFix = (text: string, fix: { edits: Edit[] }): string => applyEdits(text, fix.edits);

/** The same edits as whole lines, ready to copy. */
export function changes(text: string, edits: Edit[]): Change[] {
  const spans: { from: number; to: number; edits: Edit[] }[] = [];
  for (const e of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const from = text.lastIndexOf("\n", e.start - 1) + 1;
    const eol = text.indexOf("\n", e.end > e.start && text[e.end - 1] === "\n" ? e.end - 1 : e.end);
    const to = eol < 0 ? text.length : eol;
    const last = spans[spans.length - 1];
    if (last && from <= last.to) { last.to = Math.max(last.to, to); last.edits.push(e); }
    else spans.push({ from, to, edits: [e] });
  }
  return spans.map((s) => {
    const remove = text.slice(s.from, s.to).split("\n").map((l) => l.replace(/\r$/, ""));
    const shifted = s.edits.map((e) => ({ start: e.start - s.from, end: Math.min(e.end, s.to) - s.from, text: e.end > s.to ? e.text.replace(/\n$/, "") : e.text }));
    const add = applyEdits(text.slice(s.from, s.to), shifted).split("\n").map((l) => l.replace(/\r$/, ""));
    let line = text.slice(0, s.from).split("\n").length;
    while (remove.length > 0 && remove[0] === add[0]) { remove.shift(); add.shift(); line++; }
    while (remove.length > 0 && remove[remove.length - 1] === add[add.length - 1]) { remove.pop(); add.pop(); }
    return { line, remove, add };
  });
}

const isFlow = (src: Source, node: { range?: [number, number, number] | null }) => src.text[node.range?.[0] ?? 0] === "{";
const indentOf = (src: Source, offset: number) => " ".repeat(src.position(offset).column - 1);

/** Turns edits of the script into edits of the file. A script that is not a `|` block becomes one if it gains lines. */
function inScript(src: Source, step: Step, run: Scalar, description: string, edits: Edit[]): Candidate[] {
  const value = String(run.value);
  const map = src.offsetMap(run);
  if (map && (run.type === "BLOCK_LITERAL" || !edits.some((e) => e.text.includes("\n")))) return [{
    description, requires: null,
    edits: edits.map((e) => {
      const start = map(e.start);
      const inLine = e.start === 0 ? 0 : e.start - (value.lastIndexOf("\n", e.start - 1) + 1);
      return { start, end: map(e.end), text: e.text.replace(/\n/g, `\n${" ".repeat(Math.max(0, src.position(start).column - 1 - inLine))}`) };
    }),
  }];
  const key = src.entries(step.node).find((e) => e.key === "run")?.keyNode.range?.[0];
  if (!run.range || key === undefined) return [];
  const [start, end] = run.range;
  const script = applyEdits(value, edits).replace(/\n$/, "");
  const indent = `${indentOf(src, key)}  `;
  const block = `|\n${script.split("\n").map((l) => (l === "" ? "" : indent + l)).join("\n")}${src.text[end - 1] === "\n" ? "\n" : ""}`;
  return [{ description, requires: null, edits: [{ start, end, text: isFlow(src, step.node) ? JSON.stringify(script) : block }] }];
}

function useBash(src: Source, step: Step, description: string): Candidate[] {
  const own = src.get(step.node, "shell")?.range;
  const key = src.entries(step.node).find((e) => e.key === "run")?.keyNode.range?.[0];
  if (own) return [{ description, requires: null, edits: [{ start: own[0], end: own[1], text: "bash" }] }];
  if (key === undefined) return [];
  return [{ description, requires: null, edits: [{ start: key, end: key, text: isFlow(src, step.node) ? "shell: bash, " : `shell: bash\n${indentOf(src, key)}` }] }];
}

const listsOf = new WeakMap<List, List[]>();
/** Every statement list in the script, substitutions included. */
function lists(ast: List): List[] {
  const known = listsOf.get(ast);
  if (known) return known;
  const out = [ast];
  listsOf.set(ast, out);
  const word = (w: Word) => out.push(...w.subs, ...w.procs);
  walk(ast, (c) => {
    if (c.type === "simple") { [...c.assigns, ...c.words].forEach(word); for (const r of c.redirs) out.push(...r.subs); }
    if (c.type === "test") out.push(...c.subs);
    if (c.type === "subshell" || c.type === "brace") out.push(c.body);
    if (c.type === "while" || c.type === "for") out.push(c.body, ...(c.cond ? [c.cond] : []));
    if (c.type === "if") out.push(...c.clauses.flatMap((k) => [k.cond, k.body]), ...(c.otherwise ? [c.otherwise] : []));
    if (c.type === "case") { word(c.word); out.push(...c.bodies); }
  });
  return out;
}
const substitutionsOf = new WeakMap<List, { c: Simple; subs: List[] }[]>();
/** Commands with substitutions in them, found once per script. */
function substitutions(ast: List): { c: Simple; subs: List[] }[] {
  const known = substitutionsOf.get(ast);
  if (known) return known;
  const out: { c: Simple; subs: List[] }[] = [];
  walk(ast, (c) => {
    if (c.type !== "simple") return;
    const subs = [...[...c.assigns, ...c.words].flatMap((w) => w.subs), ...c.redirs.flatMap((r) => r.subs)];
    if (subs.length > 0) out.push({ c, subs });
  });
  substitutionsOf.set(ast, out);
  return out;
}
const pipelines = (item: AndOr) => [item.first, ...item.rest.map((r) => r.pipeline)];
/** Statements around a command, innermost first. */
const itemsAround = (ast: List, c: Command) => lists(ast).flatMap((l) => l.items).filter((i) => i.start <= c.start && c.end <= i.end).sort((a, b) => (a.end - a.start) - (b.end - b.start));
function itemOf(ast: List, command: Command): AndOr | null {
  for (const l of lists(ast)) for (const i of l.items) if (pipelines(i).some((p) => p.commands.includes(command))) return i;
  return null;
}
const lineIndent = (script: string, offset: number) => /^[ \t]*/.exec(script.slice(offset === 0 ? 0 : script.lastIndexOf("\n", offset - 1) + 1))?.[0] ?? "";
const unusedName = (script: string, base: string) => { let name = base; for (let i = 2; script.includes(name); i++) name = `${base}${i}`; return name; };

export function posixFixes(src: Source, step: Step, run: Scalar, shell: Shell & { kind: "posix" }, rule: string, ast: List, target: Simple): Candidate[] {
  if (rule === "VL104") return []; // `|| true` is written on purpose. Only the author knows whether the failure should count.
  const script = String(run.value);
  const edit = (description: string, edits: Edit[]) => inScript(src, step, run, description, edits);
  const at = (offset: number, text: string): Edit => ({ start: offset, end: offset, text });
  const item = itemOf(ast, target);
  if (item === null) return [];
  const index = pipelines(item).findIndex((p) => p.commands.includes(target));
  const pipeline = pipelines(item)[index];
  if (pipeline === undefined) return [];

  if (rule === "VL101") {
    const sh = shell.mode.substitutionInheritsErrexit;
    const early = pipeline.commands.some((c) => c.type === "simple" && c.words[0]?.lit === "head") ? " `head` can stop reading early, and then a command it cuts off counts as failed; write to a file first if that matters." : "";
    const bash = useBash(src, step, `Run the step with \`shell: bash\`, which adds \`-o pipefail\`. This applies to every pipeline in the step.${sh ? " The image or runner must have bash." : ""}${early}`);
    const set = (options: string) => edit(`Turn on pipefail at the start of the script. This applies to every pipeline in the step.${early}`, [at(0, `set ${options} pipefail\n`)]);
    return sh || !shell.explicit ? [...bash, ...(sh ? [] : set("-o"))] : [...set("-o"), ...set("-eo"), ...bash];
  }

  const exit = "Stop the script when the command fails.";
  if (rule === "VL102") {
    const around = itemsAround(ast, target).map((i) => ({ i, n: pipelines(i).findIndex((p) => p.start <= target.start && target.end <= p.end) }));
    const jump = around.map(({ i, n }) => i.rest[n]?.pipeline).find((p) => p?.commands.some((c) => c.type === "simple" && /^(break|exit|return)$/.test(c.words[0]?.lit ?? "")));
    if (jump) {
      // A retry loop. Stopping at the first failure would remove the retries, so fail after the last one instead.
      const loops: Loop[] = [];
      walk(ast, (c) => { if ((c.type === "for" || c.type === "while") && c.start <= target.start && target.end <= c.end) loops.push(c); });
      const loop = loops[loops.length - 1];
      const own = loop && itemOf(ast, loop);
      if (!loop || own?.first.commands.length !== 1 || own.rest.length > 0) return [];
      const ok = unusedName(script, "verdict_ok");
      const indent = lineIndent(script, loop.start);
      return edit("Keep the retries, and fail when the last one has failed.", [
        at(loop.start, `${ok}=0\n${indent}`), at(jump.start, `{ ${ok}=1; `), at(jump.end, "; }"), at(loop.end, `\n${indent}[ "$${ok}" = 1 ] || exit 1`),
      ]);
    }
    const split = around.flatMap(({ i, n }) => {
      const [before, next] = [pipelines(i)[n], i.rest[n]];
      if (!before || !next || i.rest.some((r) => r.op !== "&&")) return [];
      return edit("Put the command on its own line, so that `-e` stops the script when it fails.", [{ start: before.end, end: next.pipeline.start, text: `\n${lineIndent(script, i.start)}` }]);
    });
    return [
      ...split,
      ...edit(exit, [at(pipeline.start, "{ "), at(pipeline.end, " || exit 1; }")]),
    ];
  }

  const out = edit(exit, [at(pipeline.end, " || exit 1")]);
  if (item.background) {
    const pid = unusedName(script, "verdict_pid");
    const amp = script.indexOf("&", item.end) + 1;
    const indent = lineIndent(script, item.start);
    let wait: number | null = null;
    walk(ast, (c) => { if (c.type === "simple" && c.start > item.start && c.words.length === 1 && c.words[0]?.lit === "wait") wait ??= c.start; });
    const gap = /^[ \t]*/.exec(script.slice(amp))?.[0].length ?? 0;
    const rest = /^(\n|$)/.test(script.slice(amp + gap)) ? "" : `\n${indent}`;
    out.push(...edit("Wait for this process by its id, which returns its exit status.", [
      { start: amp, end: amp + gap, text: `\n${indent}${pid}=$!${rest}` },
      wait === null ? at(script.trimEnd().length, `\nwait "$${pid}"`) : at(wait, `wait "$${pid}"\n${lineIndent(script, wait)}`),
    ]));
  }
  // `export X="$(V)"`, `echo "$(V)"`, a heredoc: move the substitution into an assignment of its own.
  for (const { c, subs } of substitutions(ast)) {
    const sub = subs.find((s) => s.items.some((i) => pipelines(i).some((p) => p.commands.includes(target))));
    const outer = sub ? itemOf(ast, c) : null;
    if (sub?.start === undefined || sub.end === undefined || outer?.first.commands[0] !== c) continue;
    const name = unusedName(script, "verdict_output");
    out.push(...edit("Run the command in an assignment of its own, which keeps its exit status.", [
      at(outer.start, `${name}=${script.slice(sub.start, sub.end)}\n${lineIndent(script, outer.start)}`),
      { start: sub.start, end: sub.end, text: `\${${name}}` },
    ]));
  }
  return out;
}

export function pwshFixes(src: Source, step: Step, run: Scalar, end: number): Candidate[] {
  const indent = lineIndent(String(run.value), end);
  return [
    ...inScript(src, step, run, "Stop when the command fails.", [{ start: end, end, text: `\n${indent}if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` }]),
    // The script also runs on Linux or macOS, where the line above is not valid.
    ...(step.shells.length > 1 ? useBash(src, step, "Run the step with `shell: bash` on every runner. It stops at the first command that fails.") : []),
  ];
}

/** `abandoned` is not documented. GitHub passes it for a job that never got a runner. */
const BAD_RESULTS = ["failure", "cancelled", "abandoned"];
const FAILED = (needs: string[] | null) => (needs === null
  ? BAD_RESULTS.map((r) => `contains(needs.*.result, '${r}')`)
  : needs.flatMap((n) => BAD_RESULTS.map((r) => `needs.${n}.result == '${r}'`))).join(" || ");
const failingStep = (condition: string, indent: string) => `- name: Fail if a needed job did not succeed\n${indent}  if: ${condition}\n${indent}  run: exit 1`;

/** Makes a job that only reports on others fail when one of them fails. `only` limits the test to some needs. */
export function strengthen(src: Source, job: Job, extraNeeds: string[], only: string[] | null): Candidate[] {
  const status = (job.ifText ?? "").replace(/\b(?:always|success|failure|cancelled)\(\)/g, "").replace(/[\s${}()!&|]/g, "");
  const needsKey = src.entries(job.node).find((e) => e.key === "needs")?.keyNode.range?.[0];
  const needs = src.get(job.node, "needs");
  const first = src.items(src.get(job.node, "steps"))[0]?.range?.[0];
  if (job.uses !== null || needsKey === undefined || !needs?.range || first === undefined || isFlow(src, job.node)) return [];
  const edits: Edit[] = [];
  const ifRange = src.get(job.node, "if")?.range;
  if (!ifRange) edits.push({ start: needsKey, end: needsKey, text: `if: always()\n${indentOf(src, needsKey)}` });
  else if (!runsAfterFailure(job.ifText)) {
    if (status !== "") return [];
    edits.push({ start: ifRange[0], end: ifRange[1], text: "always()" });
  }
  const start = needs.range[0];
  if (extraNeeds.length > 0) {
    if (isScalar(needs)) edits.push({ start, end: needs.range[1], text: `[${[...job.needs, ...extraNeeds].join(", ")}]` });
    else if (isSeq(needs) && src.text[start] === "[") edits.push({ start: start + 1, end: start + 1, text: `${extraNeeds.join(", ")}, ` });
    else edits.push({ start, end: start, text: extraNeeds.map((n) => `- ${n}\n${indentOf(src, start)}`).join("") });
  }
  const dash = src.text.lastIndexOf("-", first);
  const indent = indentOf(src, dash);
  edits.push({ start: dash, end: dash, text: `${failingStep(FAILED(only), indent)}\n${indent}` });
  return [{ description: `Always run \`${job.id}\`, and fail it when ${only ? quoted(only) : "a job it needs"} fails or is cancelled.`, edits, requires: null }];
}

/** Tests for `abandoned` wherever the gate tests for `failure`. */
export function testAbandoned(src: Source, job: Job): Candidate[] {
  const [from, , to] = job.node.range ?? [0, 0, 0];
  const edits = [...src.text.slice(from, to).matchAll(/contains\(needs\.\*\.result, 'failure'\)/g)].map((m) => {
    const start = from + m.index;
    return { start, end: start + m[0].length, text: `(${m[0]} || contains(needs.*.result, 'abandoned'))` };
  });
  return edits.length === 0 ? [] : [{ description: "Test for `abandoned` too, the result of a job that never got a runner.", edits, requires: null }];
}

/** A new job that fails when any of `needs` fails. It has to be made a required check. */
export function aggregator(src: Source, jobs: Job[], needs: string[], path: string): Candidate[] {
  const last = jobs[jobs.length - 1]?.node.range?.[1];
  const firstKey = jobs[0]?.keyOffset;
  if (last === undefined || firstKey === undefined) return [];
  // Check names have to be unique in the repository, so the name carries the workflow's.
  const base = `verdict-gate-${(path.split("/").pop() ?? "").replace(/\.ya?ml$/, "").replace(/[^\w-]/g, "-")}`;
  let name = base;
  for (let i = 2; jobs.some((j) => j.id === name); i++) name = `${base}-${i}`;
  const i1 = indentOf(src, firstKey);
  const i2 = `${i1}  `;
  const eol = src.text.indexOf("\n", src.text.slice(0, last).trimEnd().length);
  const at = eol < 0 ? src.text.length : eol;
  return [{
    description: `Add this job, then make \`${name}\` a required check in the branch protection settings.`,
    requires: name,
    edits: [{ start: at, end: at, text: `\n\n${i1}${name}:\n${i2}if: always()\n${i2}needs: [${needs.join(", ")}]\n${i2}runs-on: ubuntu-latest\n${i2}steps:\n${i2}  ${failingStep(FAILED(null), `${i2}  `)}` }],
  }];
}
