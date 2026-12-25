// Exit-status simulation: "if this one command fails and everything else succeeds, how does the script exit?"
// Semantics were measured against bash and are re-checked by tests/differential.test.ts.

import { BENIGN, isPassThrough, type Argv } from "../commands.ts";
import { walk, type AndOr, type Command, type List, type Pipeline, type Simple, type Word } from "./parse.ts";

export type Cause = "pipe" | "and-list" | "overwritten" | "fallback";
export type Outcome =
  | { kind: "reaches" }
  | { kind: "handled" }
  | { kind: "undecided"; reason: string }
  | { kind: "masked"; cause: Cause; detail: string };

export interface ShellMode {
  errexit: boolean;
  pipefail: boolean;
  /** bash clears `-e` inside `$(…)`; dash and busybox sh do not. */
  substitutionInheritsErrexit: boolean;
}

export const MAX_PATHS = 256;
/** Commands simulated per verdict command, over all paths. */
export const MAX_STEPS = 200_000;

interface Status {
  code: 0 | 1;
  /** The non-zero code comes from the target command. */
  fromTarget: boolean;
  /** Non-zero, but produced where bash ignores `-e`. */
  exempt: boolean;
}
interface State {
  errexit: boolean;
  pipefail: boolean;
  /** `set +e` was written out by the author. */
  optedOut: boolean;
  trap: boolean;
}
const OK: Status = { code: 0, fromTarget: false, exempt: false };

class Exit { constructor(readonly status: Status) {} }
class Return { constructor(readonly status: Status) {} }
const OUT_OF_BUDGET = Symbol("out of budget");

interface Run {
  ran: boolean;
  handled: boolean;
  undecided: string | null;
  cause: Cause | null;
  detail: string;
  background: boolean;
  /** The last pipeline held the target and hid its status. */
  hiddenByPipe: boolean;
  /** `$?` was read right after a pipe replaced the target's status. */
  misread: boolean;
  /** Variables assigned from such a read. */
  misreadVars: string[];
  /** The pipe loss happened under an explicit `set +e`. */
  pipeOptedOut: boolean;
  /** Status of the last completed list item. */
  last: Status;
  /** The last pipeline held the target, so PIPESTATUS describes it. */
  pipestatusHasTarget: boolean;
  /** Files and variables the target's output went to. */
  logs: Set<string>;
  /** Variables set only when the target succeeds. */
  flags: Set<string>;
}

function visit(c: Command, f: (x: Command) => void): void {
  walk({ items: [{ first: { negated: false, commands: [c], start: 0, end: 0 }, rest: [], background: false, start: 0, end: 0 }] }, f);
}

function mentions(p: Pipeline, pattern: RegExp): boolean {
  let hit = false;
  for (const c of p.commands) visit(c, (x) => {
    if (x.type === "test") hit ||= pattern.test(x.raw);
    if (x.type === "case") hit ||= pattern.test(x.word.raw);
    if (x.type === "simple") hit ||= [...x.assigns, ...x.words].some((w) => pattern.test(w.raw));
  });
  return hit;
}

/** What does not depend on the target. Computed once per script, since each of its commands is simulated in turn. */
interface Facts { funcNames: Set<string>; order: Map<Command, number>; relevance: Map<Command, Relevance>; reads: Map<Command, Reads> }
/** `size` counts the command and all commands inside it, which follow it in walk order. */
interface Relevance { size: number; control: boolean; options: boolean }
interface Reads { text: string; displayOnly: boolean }
const factsOf = new WeakMap<List, Facts>();

function facts(ast: List): Facts {
  const known = factsOf.get(ast);
  if (known) return known;
  const f: Facts = { funcNames: new Set(), order: new Map(), relevance: new Map(), reads: new Map() };
  walk(ast, (c) => { f.order.set(c, f.order.size); if (c.type === "func") f.funcNames.add(c.name); });
  factsOf.set(ast, f);
  return f;
}

export function argvOf(c: Simple): Argv { return c.words.map((w) => w.lit); }

class Simulator {
  private funcs = new Map<string, Command>();
  private calls = 0;
  private steps = 0;
  private loops = 0;
  private decisions: number[] = [];
  private cursor = 0;
  private widths: number[] = [];
  run: Run = this.fresh();

  private readonly facts: Facts;
  private readonly targetOrder: number;

  constructor(private readonly ast: List, private readonly target: Simple, private readonly mode: ShellMode) {
    this.facts = facts(ast);
    this.targetOrder = this.facts.order.get(target) ?? -1;
  }

  private fresh(): Run {
    return { ran: false, handled: false, undecided: null, cause: null, detail: "", background: false, hiddenByPipe: false, misread: false, misreadVars: [], pipeOptedOut: false, last: OK, pipestatusHasTarget: false, logs: new Set(), flags: new Set() };
  }

  /** Runs every branch combination, depth first, up to MAX_PATHS. */
  *paths(): Generator<{ run: Run; status: Status; optedOut: boolean }> {
    this.decisions = [];
    for (let n = 0; n < MAX_PATHS; n++) {
      this.cursor = 0;
      this.widths = [];
      this.calls = 0;
      this.loops = 0;
      this.funcs = new Map();
      this.run = this.fresh();
      const st: State = { errexit: this.mode.errexit, pipefail: this.mode.pipefail, optedOut: false, trap: false };
      let status: Status;
      try { status = this.list(this.ast, st, false); }
      catch (e) {
        if (e instanceof Exit || e instanceof Return) status = e.status;
        else if (e === OUT_OF_BUDGET) break;
        else throw e;
      }
      if (this.run.ran && st.trap) this.run.handled = true;
      yield { run: this.run, status, optedOut: st.optedOut };
      const d = this.decisions.slice(0, this.widths.length);
      while (d.length < this.widths.length) d.push(0);
      while (d.length > 0 && (d[d.length - 1] ?? 0) + 1 >= (this.widths[d.length - 1] ?? 1)) d.pop();
      if (d.length === 0) return;
      d[d.length - 1] = (d[d.length - 1] ?? 0) + 1;
      this.decisions = d;
    }
    this.run = { ...this.fresh(), ran: true, undecided: "too many branches to simulate" };
    yield { run: this.run, status: OK, optedOut: false };
  }

  private choose(width: number): number {
    const i = this.cursor++;
    this.widths[i] = width;
    return this.decisions[i] ?? 0;
  }

  private containsTarget(c: Command): boolean {
    const from = this.facts.order.get(c) ?? Infinity;
    return from <= this.targetOrder && this.targetOrder < from + this.relevance(c).size;
  }

  private relevance(c: Command): Relevance {
    const hit = this.facts.relevance.get(c);
    if (hit) return hit;
    const r = { size: 0, control: false, options: false };
    visit(c, (x) => {
      r.size++;
      if (x.type === "simple") {
        const name = x.words[0]?.lit;
        if (name === "exit" || name === "return" || name === "set" || name === "exec" || name === "wait" || (name && this.facts.funcNames.has(name))) r.control = true;
        if (name === "set" || name === "trap") r.options = true;
        if (x.words.some((w) => /\$\?|PIPESTATUS/.test(w.raw)) || x.assigns.some((w) => /\$\?|PIPESTATUS/.test(w.raw))) r.control = true;
      }
      if (x.type === "test" && /\$\?|PIPESTATUS/.test(x.raw)) r.control = true;
    });
    this.facts.relevance.set(c, r);
    return r;
  }
  private holdsTarget(l: List | null): boolean {
    return l !== null && l.items.some((i) => [i.first, ...i.rest.map((r) => r.pipeline)].some((p) => p.commands.some((c) => this.containsTarget(c))));
  }

  private lose(cause: Cause, detail: string): void {
    if (this.run.cause === null) { this.run.cause = cause; this.run.detail = detail; }
  }

  private list(l: List, st: State, ignore: boolean): Status {
    let status = OK;
    for (const item of l.items) {
      if (status.fromTarget && status.code === 1) {
        if (mentions(item.first, /\$\?/)) this.run.handled = true;
        else this.overwrite(status, st);
      }
      if (this.misreads(item)) { status = OK; this.run.last = OK; continue; }
      if (item.background) {
        const holds = this.holdsTarget({ items: [item] });
        if (holds) {
          this.run.ran = true;
          this.run.background = true;
          this.lose("overwritten", "it runs in the background and nothing waits on its pid");
        }
        status = OK;
        continue;
      }
      status = this.andOr(item, st, ignore);
      this.run.last = status;
      if (status.code === 1 && st.errexit && !ignore && !status.exempt) throw new Exit(status);
    }
    return status;
  }

  /**
   * `V | tee log; rc=$?` reads tee's status, not V's. The value is known to be 0, so conditions on it are
   * false and the item is skipped, unless it ends the script or looks at PIPESTATUS as well.
   */
  private misreads(item: AndOr): boolean {
    const stale = this.run.misreadVars.some((v) => mentions(item.first, new RegExp(`\\$\\{?${v}\\b`)));
    if (!stale && !(this.run.hiddenByPipe && mentions(item.first, /\$\?/))) return false;
    const c = item.first.commands[0];
    if (c === undefined || mentions(item.first, /PIPESTATUS/) || this.containsTarget(c)) return false;
    this.run.misread = true;
    if (c.type === "simple") {
      const name = /^([A-Za-z_]\w*)=/.exec(c.assigns[0]?.raw ?? "")?.[1];
      if (name) this.run.misreadVars.push(name);
      const command = c.words[0]?.lit;
      if (command === "exit" || command === "return") throw new Exit(OK);
    }
    return c.type === "if" || c.type === "simple" || c.type === "test";
  }

  /** The target's failure is still in `$?`, and another command is about to replace it. */
  private overwrite(status: Status, st: State): void {
    if (status.exempt && !st.optedOut) this.lose("and-list", "bash ignores `-e` for the left side of `&&`, and later commands replace the status");
    else if (st.optedOut) this.lose("fallback", "`set +e` is in effect and the status is never read");
    else this.lose("overwritten", "the shell runs without `-e` here, and later commands replace the status");
  }

  private andOr(item: AndOr, st: State, ignore: boolean): Status {
    const last = item.rest.length - 1;
    const lostBefore = this.run.cause !== null;
    let status = this.pipeline(item.first, st, ignore || last >= 0);
    if (last >= 0 && status.code === 1) status = { ...status, exempt: true };
    if (!lostBefore && this.run.cause !== null && item.rest.some((r) => r.op === "||" && this.benign(r.pipeline))) {
      this.run.cause = "fallback";
      this.run.detail = "the `||` fallback succeeds";
    }
    item.rest.forEach(({ op, pipeline }, i) => {
      if ((op === "&&") !== (status.code === 0)) {
        if (op === "&&" && status.fromTarget) this.skipped(pipeline);
        return;
      }
      if (op === "||" && status.fromTarget) {
        const verdict = this.fallback(pipeline);
        if (verdict === "handled") { this.run.handled = true; status = OK; return; }
        if (verdict === "unknown") { this.run.undecided ??= "the fallback command may report failure itself"; status = OK; return; }
      }
      const before = status;
      try {
        status = this.pipeline(pipeline, st, ignore || i < last);
      } catch (e) {
        // `|| exit 0` is as deliberate as `|| true`.
        if (op === "||" && before.fromTarget && e instanceof Exit && e.status.code === 0) this.lose("fallback", "the `||` fallback exits with 0");
        // `|| exit 1` passes the failure on.
        if (op === "||" && before.fromTarget && e instanceof Exit && e.status.code === 1) throw new Exit({ ...e.status, fromTarget: true });
        if (op === "||" && before.fromTarget && e instanceof Return && e.status.code === 1) throw new Return({ ...e.status, fromTarget: true });
        throw e;
      }
      if (op === "||" && before.fromTarget) {
        if (status.code === 0) this.lose("fallback", "the `||` fallback succeeds");
        else status = { ...status, fromTarget: true };
      }
      if (i < last && status.code === 1) status = { ...status, exempt: true };
    });
    return status;
  }

  /** What `V && x` does not do when V fails can still tell the script about it. */
  private skipped(p: Pipeline): void {
    for (const c of p.commands) visit(c, (x) => {
      if (x.type !== "simple") return;
      // `V && exit 0` and `V && continue` read as `if V; then …`. In a loop, `break` and `exit` are retries, which may run out.
      const name = x.words[0]?.lit ?? "";
      if (name === "continue" || (this.loops === 0 && (name === "exit" || name === "return"))) this.run.handled = true;
      for (const a of x.assigns) this.run.flags.add(/^\w+/.exec(a.raw)?.[0] ?? "");
    });
  }

  private benign(p: Pipeline): boolean {
    return p.commands.every((c) => c.type === "simple" && c.words.length > 0 && BENIGN.has(c.words[0]?.lit ?? ""));
  }

  private fallback(p: Pipeline): "handled" | "unknown" | "simulate" {
    let handled = false;
    let unknown = false;
    for (const c of p.commands) visit(c, (x) => {
      if (x.type === "test") { if (/\$\?|PIPESTATUS/.test(x.raw)) handled = true; return; }
      if (x.type !== "simple") return;
      if (x.assigns.length > 0 || x.words.some((w) => /\$\?|PIPESTATUS/.test(w.raw))) handled = true;
      if (x.redirs.some((r) => /GITHUB_(OUTPUT|ENV)/.test(r.target?.raw ?? ""))) handled = true;
      const name = x.words[0]?.lit;
      if (x.words.length > 0 && !(name && (BENIGN.has(name) || name === "exit" || name === "return" || name === "false" || this.funcs.has(name)))) unknown = true;
    });
    return handled ? "handled" : unknown ? "unknown" : "simulate";
  }

  private pipeline(p: Pipeline, st: State, ignore: boolean): Status {
    const holds = p.commands.some((c) => this.containsTarget(c));
    const ranBefore = this.run.ran;
    if (!holds) { this.inspectBefore(p); }
    let status: Status;
    if (p.commands.length === 1 && p.commands[0]) {
      status = this.command(p.commands[0], st, ignore || p.negated);
      if (holds || this.run.ran !== ranBefore) { this.run.hiddenByPipe = false; this.run.pipestatusHasTarget = status.fromTarget; }
      else { this.run.hiddenByPipe = false; this.run.pipestatusHasTarget = false; }
    } else {
      const statuses = p.commands.map((c) => this.subshell(() => this.command(c, { ...st }, ignore)));
      const failed = statuses.findIndex((s) => s.code === 1);
      status = statuses[statuses.length - 1] ?? OK;
      if (st.pipefail && failed >= 0) status = statuses.find((s) => s.code === 1) ?? status;
      const at = statuses.findIndex((s) => s.fromTarget && s.code === 1);
      this.run.pipestatusHasTarget = at >= 0;
      this.run.hiddenByPipe = at >= 0 && status.code === 0;
      if (at >= 0) {
        for (const c of p.commands) this.collectLogs(c);
        if (status.code === 0) {
          const sinks = p.commands.slice(at + 1);
          const opaque = sinks.find((c) => c.type !== "simple" || !isPassThrough(argvOf(c)));
          if (opaque) this.run.undecided ??= "the pipeline ends in a command that may report failure itself";
          else {
            this.run.pipeOptedOut = st.optedOut;
            this.lose("pipe", `the pipeline returns the status of \`${sinks.map((c) => (c as Simple).words[0]?.raw ?? "").join(" | ")}\`, and pipefail is off`);
          }
        }
      }
      status = { ...status, exempt: false };
    }
    if (p.negated) {
      if (status.fromTarget) this.run.handled = true;
      return { code: status.code === 0 ? 1 : 0, fromTarget: false, exempt: true };
    }
    return status;
  }

  /** A command that does not contain the target may still read its status or its log. */
  private inspectBefore(p: Pipeline): void {
    if (!this.run.ran) return;
    for (const c of p.commands) {
      const { text, displayOnly } = this.reads(c);
      if (/PIPESTATUS/.test(text) && this.run.pipestatusHasTarget) this.run.handled = true;
      if (!displayOnly && [...this.run.flags].some((f) => new RegExp(`\\$\\{?${f}\\b`).test(text))) this.run.handled = true;
      if (!displayOnly && [...this.run.logs].some((l) => text.includes(l))) this.run.handled = true;
    }
  }

  private reads(c: Command): Reads {
    const hit = this.facts.reads.get(c);
    if (hit) return hit;
    const raws: string[] = [];
    let displayOnly = true;
    visit(c, (x) => {
      if (x.type === "test") { raws.push(x.raw); displayOnly = false; }
      if (x.type === "case") { raws.push(x.word.raw); displayOnly = false; }
      if (x.type === "simple") {
        for (const w of [...x.assigns, ...x.words]) raws.push(w.raw);
        for (const r of x.redirs) if (r.target && r.op.startsWith("<")) { raws.push(r.target.raw); displayOnly = false; }
        const name = x.words[0]?.lit ?? "";
        if (!["cat", "echo", "printf", "tail", "head", "rm", "tee", "ls", "mv", "cp", "touch", "exit"].includes(name)) displayOnly = false;
      }
    });
    const r = { text: raws.join(" "), displayOnly };
    this.facts.reads.set(c, r);
    return r;
  }

  private collectLogs(c: Command): void {
    const add = (w: Word | null | undefined) => {
      if (w && w.raw.length > 1 && !/GITHUB_|\/dev\/|^["']?-/.test(w.raw)) this.run.logs.add(w.lit ?? w.raw.replace(/["']/g, ""));
    };
    if (c.type === "simple") {
      if (c.words[0]?.lit === "tee") c.words.slice(1).forEach(add);
      for (const r of c.redirs) if (r.op.includes(">") && r.op !== ">&") add(r.target);
    }
  }

  private subshell(f: () => Status): Status {
    try { return { ...f(), exempt: false }; }
    catch (e) {
      if (e instanceof Exit || e instanceof Return) return { ...e.status, exempt: false };
      throw e;
    }
  }

  private command(c: Command, st: State, ignore: boolean): Status {
    if (++this.steps > MAX_STEPS) throw OUT_OF_BUDGET;
    switch (c.type) {
      case "simple": return this.simple(c, st, ignore);
      case "test": return c.subs.some((s) => this.holdsTarget(s)) ? this.tested(null, st) : OK;
      case "func": this.funcs.set(c.name, c.body); return OK;
      case "subshell": return this.subshell(() => this.list(c.body, { ...st }, ignore));
      case "brace": return this.list(c.body, st, ignore);
      case "if": {
        for (const k of c.clauses) if (this.holdsTarget(k.cond)) return this.tested(k.cond, st);
        const bodies = [...c.clauses.map((k) => k.body), ...(c.otherwise ? [c.otherwise] : [])];
        return this.branches(c, bodies, c.otherwise === null, st, ignore);
      }
      case "case":
        if (c.word.subs.some((s) => this.holdsTarget(s))) return this.tested(null, st);
        return this.branches(c, c.bodies, true, st, ignore);
      case "while":
      case "for":
        if (this.holdsTarget(c.cond)) return this.tested(c.cond, st);
        this.loops++;
        try { return this.branches(c, [c.body], true, st, ignore); } finally { this.loops--; }
    }
  }

  private tested(cond: List | null, st: State): Status {
    if (cond) this.subshell(() => this.list(cond, { ...st }, true));
    this.run.ran = true;
    this.run.handled = true;
    return OK;
  }

  private branches(c: Command, bodies: List[], maySkip: boolean, st: State, ignore: boolean): Status {
    const holding = bodies.find((b) => this.holdsTarget(b));
    if (holding) return this.list(holding, st, ignore);
    const rel = this.relevance(c);
    if (!(this.run.ran ? rel.control : rel.options)) return OK;
    const pick = this.choose(bodies.length + (maySkip ? 1 : 0));
    const body = bodies[pick];
    return body ? this.list(body, st, ignore) : OK;
  }

  private simple(c: Simple, st: State, ignore: boolean): Status {
    if (c !== this.target && this.containsTarget(c)) {
      for (const w of [...c.assigns, ...c.words]) {
        for (const p of w.procs) if (this.holdsTarget(p)) { this.run.ran = true; this.run.undecided ??= "it runs in a process substitution"; }
        for (const s of w.subs) if (this.holdsTarget(s)) return this.substitution(c, w, s, st);
      }
      for (const r of c.redirs) for (const s of r.subs) if (this.holdsTarget(s)) return this.substitution(c, null, s, st);
    }
    if (c === this.target) {
      this.run.ran = true;
      this.collectLogs(c);
      return { code: 1, fromTarget: true, exempt: false };
    }
    const argv = argvOf(c);
    const name = argv[0] ?? "";
    const arg = argv[1];
    switch (name) {
      case "": return OK;
      case "false": return { code: 1, fromTarget: false, exempt: false };
      case "exit":
      case "return": {
        const make = (s: Status) => (name === "exit" ? new Exit(s) : new Return(s));
        if (arg === undefined || c.words[1]?.raw === "$?") throw make(this.run.last);
        if (arg === "0") throw make(OK);
        if (arg === null) { if (this.run.ran) this.run.handled = true; throw make(OK); }
        throw make({ code: 1, fromTarget: false, exempt: false });
      }
      case "set": this.setOptions(argv, st); return OK;
      case "trap": if (argv.slice(2).some((a) => a === "ERR" || a === "EXIT")) st.trap = true; return OK;
      case "wait": if (this.run.background && argv.length > 1) this.run.handled = true; return OK;
    }
    const body = this.funcs.get(name);
    if (body) {
      if (++this.calls > 200) { this.run.undecided ??= "recursive function"; return OK; }
      try { return { ...this.command(body, st, ignore), exempt: false }; }
      catch (e) {
        if (e instanceof Return) return { ...e.status, exempt: false };
        throw e;
      }
    }
    return OK;
  }

  private substitution(c: Simple, w: Word | null, s: List, st: State): Status {
    const inner: State = { ...st, errexit: st.errexit && this.mode.substitutionInheritsErrexit };
    const status = this.subshell(() => this.list(s, inner, false));
    if (w && c.words.length === 0) {
      const name = /^[A-Za-z_]\w*/.exec(w.raw)?.[0];
      if (name) this.run.logs.add(`$${name}`).add(`\${${name}`);
      return status;
    }
    if (status.code === 0) return OK;
    const name = c.words[0]?.lit ?? "";
    if (name === "test" || name === "[" || name === "grep") this.run.handled = true;
    else this.lose("overwritten", `it runs inside ${w ? "an argument" : "the heredoc"} of \`${name || "another command"}\`, whose own status is returned instead`);
    return OK;
  }

  private setOptions(argv: Argv, st: State): void {
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i];
      if (!a || !/^[-+]/.test(a) || a === "--") return;
      const on = a.startsWith("-");
      if (a.includes("e")) { st.errexit = on; st.optedOut = !on; }
      if (a.includes("o")) {
        const option = argv[++i];
        if (option === "pipefail") st.pipefail = on;
        if (option === "errexit") { st.errexit = on; st.optedOut = !on; }
      }
    }
  }
}

export function simulate(ast: List, target: Simple, mode: ShellMode): Outcome & { logs: string[] } {
  const sim = new Simulator(ast, target, mode);
  const logs = new Set<string>();
  let masked: { cause: Cause; detail: string } | null = null;
  let reaches = false;
  let handled = false;
  let undecided: string | null = null;
  let ran = false;
  for (const { run, status } of sim.paths()) {
    if (!run.ran) continue;
    ran = true;
    for (const l of run.logs) logs.add(l);
    if (run.undecided) undecided ??= run.undecided;
    else if (run.handled) handled = true;
    else if (status.code === 1 && status.fromTarget) reaches = true;
    else if (status.code === 1) undecided ??= "a later branch exits non-zero for another reason";
    else if (run.cause === "pipe" && run.pipeOptedOut && !run.misread) masked ??= { cause: "fallback", detail: "`set +e` is in effect and the status is never read" };
    else masked ??= {
      cause: run.cause ?? "overwritten",
      detail: (run.detail || "a later command replaces the status") + (run.misread ? "; the `$?` read afterwards is the status of the pipe's last command" : ""),
    };
  }
  const out = (o: Outcome) => ({ ...o, logs: [...logs] });
  if (!ran) return out({ kind: "undecided", reason: "no modelled path runs it" });
  if (handled) return out({ kind: "handled" });
  if (undecided !== null) return out({ kind: "undecided", reason: undecided });
  if (reaches || masked === null) return out({ kind: "reaches" });
  return out({ kind: "masked", ...masked });
}
