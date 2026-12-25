// Workflow or composite action → jobs, steps and the shell each script really runs in.

import { isMap, isScalar, isSeq, type Node, type Scalar, type Source } from "./yaml.ts";
import type { ShellMode } from "./shell/sim.ts";

export type Shell =
  | { kind: "posix"; mode: ShellMode; why: string; explicit: boolean }
  | { kind: "pwsh"; why: string }
  | { kind: "unsupported"; name: string };

export interface Step {
  id: string | null;
  label: string;
  node: Node;
  uses: string | null;
  ifText: string | null;
  run: Scalar | null;
  shells: Shell[];
  assumedShell: boolean;
  toleratesFailure: boolean;
}
export interface Job {
  id: string;
  name: string | null;
  keyOffset: number;
  node: Node;
  needs: string[];
  ifText: string | null;
  uses: string | null;
  toleratesFailure: boolean;
  hasEnvironment: boolean;
  hasOutputs: boolean;
  steps: Step[];
}
export interface Workflow {
  kind: "workflow" | "action";
  /** Runs on events whose checks can guard a merge. */
  guardsMerges: boolean;
  jobs: Job[];
}

const BASH = "the default shell is `bash -e`, without pipefail";

function templateMode(shell: string): Shell {
  const [name = "", ...rest] = shell.trim().split(/\s+/);
  const base = (name.split(/[\\/]/).pop() ?? "").replace(/\.exe$/i, "").toLowerCase();
  if (rest.length === 0) {
    if (base === "bash") return { kind: "posix", explicit: true, why: "`shell: bash` runs with `-e -o pipefail`", mode: { errexit: true, pipefail: true, substitutionInheritsErrexit: false } };
    if (base === "sh") return { kind: "posix", explicit: true, why: "`shell: sh` runs with `-e`, without pipefail", mode: { errexit: true, pipefail: false, substitutionInheritsErrexit: true } };
    if (base === "pwsh" || base === "powershell") return { kind: "pwsh", why: `\`shell: ${base}\`` };
  } else if (base === "bash" || base === "sh" || base === "dash") {
    let errexit = false;
    let pipefail = false;
    for (let i = 0; i < rest.length; i++) {
      const flag = rest[i] ?? "";
      // `bash wrapper.sh {0}`: the wrapper decides what the status means.
      if (flag !== "{0}" && !flag.startsWith("-")) return { kind: "unsupported", name: base };
      if (!/^-[A-Za-z]+$/.test(flag)) continue;
      if (flag.includes("c")) return { kind: "unsupported", name: base };
      if (flag.includes("e")) errexit = true;
      if (flag.includes("o")) {
        const option = rest[++i];
        if (option === "pipefail") pipefail = true;
        if (option === "errexit") errexit = true;
      }
    }
    return { kind: "posix", explicit: true, why: `the custom shell is \`${shell.trim().slice(0, 80)}\``, mode: { errexit, pipefail, substitutionInheritsErrexit: base !== "bash" } };
  }
  return { kind: "unsupported", name: base.slice(0, 40) || "expression" };
}

type Runner = "posix" | "windows" | "unknown";

function runners(src: Source, job: Node): Set<Runner> {
  const label = (s: string): Runner => (/windows/i.test(s) ? "windows" : s.includes("${{") ? "unknown" : "posix");
  const node = src.get(job, "runs-on");
  const labels = isSeq(node) ? src.items(node) : isMap(node) ? [src.get(node, "labels")].flatMap((l) => (isSeq(l) ? src.items(l) : l ? [l] : [])) : node ? [node] : [];
  const texts = labels.map((l) => src.string(l) ?? "");
  if (texts.some((t) => label(t) === "windows" && !t.includes("${{"))) return new Set(["windows"]);
  const only = texts[0] ?? "";
  const ref = /^\s*\$\{\{\s*matrix\.([\w-]+)(?:\.([\w-]+))?\s*\}\}\s*$/.exec(only);
  if (texts.length !== 1 || !ref) return new Set([texts.length === 0 || texts.some((t) => label(t) === "unknown") ? "unknown" : "posix"]);
  const key = ref[1] ?? "";
  const sub = ref[2];
  const matrix = src.get(src.get(job, "strategy"), "matrix");
  const include = src.items(src.get(matrix, "include")).map((i) => src.get(i, key));
  const values = [...src.items(src.get(matrix, key)), ...include].filter((v) => v !== null);
  const out = new Set<Runner>();
  for (const v of values) {
    const leaf = sub === undefined ? v : src.get(v, sub);
    if (isScalar(leaf)) out.add(label(String(leaf.value)));
    else if (isSeq(leaf)) out.add(src.items(leaf).some((x) => label(src.string(x) ?? "") === "windows") ? "windows" : "posix");
    else out.add("unknown");
  }
  return out.size > 0 ? out : new Set(["unknown"]);
}

function readSteps(src: Source, list: Node | null, defaults: string | null, os: Set<Runner>, container: boolean): Step[] {
  return src.items(list).filter((s) => isMap(s)).map((node, i) => {
    const run = src.get(node, "run");
    const uses = src.string(src.get(node, "uses"));
    const name = src.string(src.get(node, "name"));
    const id = src.string(src.get(node, "id"));
    const declared = src.string(src.get(node, "shell")) ?? defaults;
    const shells: Shell[] = [];
    let assumedShell = false;
    if (declared !== null) shells.push(templateMode(declared));
    else if (container) shells.push({ kind: "posix", explicit: false, why: "the default shell in a container job is `sh -e`, without pipefail", mode: { errexit: true, pipefail: false, substitutionInheritsErrexit: true } });
    else {
      if (os.has("posix") || os.has("unknown")) shells.push({ kind: "posix", explicit: false, why: BASH, mode: { errexit: true, pipefail: false, substitutionInheritsErrexit: false } });
      if (os.has("windows")) shells.push({ kind: "pwsh", why: "the default shell on Windows runners is `pwsh`" });
      assumedShell = os.has("unknown");
    }
    return {
      id, uses, node, shells, assumedShell,
      label: name ?? id ?? uses ?? `step ${i + 1}`,
      ifText: src.string(src.get(node, "if")),
      run: isScalar(run) && typeof run.value === "string" ? run : null,
      toleratesFailure: src.string(src.get(node, "continue-on-error")) === "true",
    };
  });
}

/** Returns a message instead of a workflow when the document is something else. */
export function readWorkflow(src: Source): Workflow | string {
  const root = src.resolve(src.doc.contents);
  if (!isMap(root)) return "not a workflow or action: the document is not a mapping";
  const runs = src.get(root, "runs");
  if (isMap(runs) && src.string(src.get(runs, "using")) !== null) {
    const steps = readSteps(src, src.get(runs, "steps"), null, new Set(["posix"]), false);
    return {
      kind: "action",
      guardsMerges: false,
      jobs: steps.length === 0 ? [] : [{
        id: "runs", name: null, keyOffset: runs.range?.[0] ?? 0, node: runs, needs: [], ifText: null, uses: null,
        toleratesFailure: false, hasEnvironment: false, hasOutputs: false, steps,
      }],
    };
  }
  const jobs = src.get(root, "jobs");
  if (!isMap(jobs) || jobs.items.length === 0) return "not a workflow or action: no `jobs` mapping and no `runs.using`";
  const shellOf = (n: Node | null) => src.string(src.get(src.get(src.get(n, "defaults"), "run"), "shell"));
  const workflowShell = shellOf(root);
  const out: Job[] = [];
  for (const { key, keyNode, value } of src.entries(jobs)) {
    if (!isMap(value)) return `job \`${key.slice(0, 80)}\` is not a mapping`;
    const needs = src.get(value, "needs");
    out.push({
      id: key,
      name: src.string(src.get(value, "name")),
      keyOffset: keyNode.range?.[0] ?? 0,
      node: value,
      needs: isSeq(needs) ? src.items(needs).map((n) => src.string(n) ?? "") : needs ? [src.string(needs) ?? ""] : [],
      ifText: src.string(src.get(value, "if")),
      uses: src.string(src.get(value, "uses")),
      toleratesFailure: src.string(src.get(value, "continue-on-error")) === "true",
      hasEnvironment: src.get(value, "environment") !== null,
      hasOutputs: src.get(value, "outputs") !== null,
      steps: readSteps(src, src.get(value, "steps"), shellOf(value) ?? workflowShell, runners(src, value), src.get(value, "container") !== null),
    });
  }
  const on = src.get(root, "on") ?? src.get(root, "true");
  const events = isMap(on) ? src.entries(on).map((e) => e.key) : isSeq(on) ? src.items(on).map((e) => src.string(e) ?? "") : [src.string(on) ?? ""];
  return { kind: "workflow", guardsMerges: events.some((e) => e.startsWith("pull_request") || e === "merge_group"), jobs: out };
}
