// Parser for the bash/sh subset used in workflow scripts.
// It either returns a complete AST or refuses; it never guesses past syntax it does not know.

export interface Word {
  /** Source text, quotes included. */
  raw: string;
  /** Value if the word has no expansions, otherwise null. */
  lit: string | null;
  /** True if any part was quoted or escaped (a quoted word is never a keyword). */
  quoted: boolean;
  /** Command substitutions. */
  subs: List[];
  /** Process substitutions. */
  procs: List[];
  start: number;
  end: number;
}
/** `subs`: command substitutions in the body of an unquoted heredoc. */
export interface Redirect { op: string; target: Word | null; subs: List[] }
export interface Simple {
  type: "simple"; assigns: Word[]; words: Word[]; redirs: Redirect[]; start: number; end: number;
}
/** `[[ … ]]` and `(( … ))`. */
export interface Test { type: "test"; raw: string; subs: List[]; start: number; end: number }
export interface Group { type: "subshell" | "brace"; body: List; redirs: Redirect[]; start: number; end: number }
export interface If { type: "if"; clauses: { cond: List; body: List }[]; otherwise: List | null; redirs: Redirect[]; start: number; end: number }
export interface Loop { type: "while" | "for"; cond: List | null; words: Word[]; body: List; redirs: Redirect[]; start: number; end: number }
export interface Case { type: "case"; word: Word; bodies: List[]; redirs: Redirect[]; start: number; end: number }
export interface Func { type: "func"; name: string; body: Command; start: number; end: number }
export type Command = Simple | Test | Group | If | Loop | Case | Func;
export interface Pipeline { negated: boolean; commands: Command[]; start: number; end: number }
export interface AndOr { first: Pipeline; rest: { op: "&&" | "||"; opStart: number; pipeline: Pipeline }[]; background: boolean; start: number; end: number }
/** `start` and `end` are set for `$(…)` and backticks, delimiters included. */
export interface List { items: AndOr[]; start?: number; end?: number }

export type ParseResult = { ok: true; ast: List } | { ok: false; message: string; offset: number };

/** Stands in for `${{ … }}`; same length as the expression so offsets stay valid. */
export const OPAQUE = "\uE000";
export const MAX_DEPTH = 100;

class ParseError extends Error {
  constructor(message: string, readonly offset: number) { super(message); }
}

const META = new Set([" ", "\t", "\n", ";", "&", "|", "<", ">", "(", ")"]);
const RESERVED_END = new Set(["then", "elif", "else", "fi", "do", "done", "esac", "}"]);
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;
const REDIRECT_OPS = ["&>>", "<<<", "<<-", "<<", ">>", "<&", ">&", "<>", ">|", "&>", "<", ">"];

/** Replaces GitHub expressions with opaque characters, honouring '…' strings inside them. */
export function maskExpressions(script: string): string {
  let out = "";
  let i = 0;
  while (i < script.length) {
    const open = script.indexOf("${{", i);
    if (open < 0) return out + script.slice(i);
    let j = open + 3;
    let inString = false;
    while (j < script.length && (inString || !script.startsWith("}}", j))) {
      if (script[j] === "'") inString = !inString;
      j++;
    }
    if (j >= script.length) return out + script.slice(i);
    out += script.slice(i, open) + OPAQUE.repeat(j + 2 - open);
    i = j + 2;
  }
  return out;
}

class Parser {
  private pos = 0;
  private depth = 0;
  private heredocs: { delimiter: string; stripTabs: boolean; quoted: boolean; subs: List[] }[] = [];

  constructor(private readonly src: string, private end: number) {}

  parseAll(): List {
    const list = this.list();
    if (this.pos < this.end) throw this.error(`unexpected '${this.src[this.pos] ?? ""}'`);
    if (this.heredocs.length > 0) throw this.error("unterminated heredoc");
    return list;
  }

  private error(message: string): ParseError { return new ParseError(message, this.pos); }
  private peek(offset = 0): string { return this.pos + offset < this.end ? (this.src[this.pos + offset] ?? "") : ""; }
  private at(text: string): boolean { return this.pos + text.length <= this.end && this.src.startsWith(text, this.pos); }

  private nested<T>(f: () => T): T {
    if (++this.depth > MAX_DEPTH) throw this.error("nesting too deep");
    try { return f(); } finally { this.depth--; }
  }

  /** Blanks, line continuations and comments, but not newlines. */
  private blanks(): void {
    for (;;) {
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\r") this.pos++;
      else if (c === "\\" && this.peek(1) === "\n") this.pos += 2;
      else if (c === "\\" && this.peek(1) === "\r" && this.peek(2) === "\n") this.pos += 3;
      else if (c === "#") while (this.pos < this.end && this.peek() !== "\n") this.pos++;
      else return;
    }
  }

  private newline(): void {
    this.pos++;
    const pending = this.heredocs;
    this.heredocs = [];
    for (const { delimiter, stripTabs, quoted, subs } of pending) {
      const from = this.pos;
      for (;;) {
        if (this.pos >= this.end) throw this.error("unterminated heredoc");
        let eol = this.src.indexOf("\n", this.pos);
        if (eol < 0 || eol > this.end) eol = this.end;
        let line = this.src.slice(this.pos, eol).replace(/\r$/, "");
        if (stripTabs) line = line.replace(/^\t+/, "");
        const lineStart = this.pos;
        this.pos = Math.min(eol + 1, this.end);
        if (line !== delimiter) continue;
        const after = this.pos;
        if (!quoted) subs.push(...this.expansions(from, lineStart).subs);
        this.pos = after;
        break;
      }
    }
  }

  private skipNewlines(): void {
    for (;;) {
      this.blanks();
      if (this.peek() !== "\n") return;
      this.newline();
    }
  }

  /** Reads a keyword without consuming it. */
  private keyword(): string {
    let i = this.pos;
    while (i < this.end && !META.has(this.src[i] ?? "") && i - this.pos < 10) i++;
    return this.src.slice(this.pos, i);
  }

  private expect(word: string): void {
    this.skipNewlines();
    if (this.keyword() !== word) throw this.error(`expected '${word}'`);
    this.pos += word.length;
  }

  private list(): List {
    return this.nested(() => {
      const items: AndOr[] = [];
      for (;;) {
        this.skipNewlines();
        const c = this.peek();
        if (c === "" || c === ")" || this.at(";;") || this.at(";&") || RESERVED_END.has(this.keyword())) return { items };
        const item = this.andOr();
        items.push(item);
        this.blanks();
        const sep = this.peek();
        if (sep === "&" && this.peek(1) !== "&") { item.background = true; this.pos++; }
        else if (sep === ";" && this.peek(1) !== ";" && this.peek(1) !== "&") this.pos++;
        else if (sep !== "\n" && sep !== "" && sep !== ")" && !this.at(";;") && !this.at(";&")) throw this.error(`unexpected '${sep}'`);
      }
    });
  }

  private andOr(): AndOr {
    const start = this.pos;
    const first = this.pipeline();
    const rest: AndOr["rest"] = [];
    let end = first.end;
    for (;;) {
      this.blanks();
      const op = this.at("&&") ? "&&" : this.at("||") ? "||" : null;
      if (op === null) return { first, rest, background: false, start, end };
      const opStart = this.pos;
      this.pos += 2;
      this.skipNewlines();
      const pipeline = this.pipeline();
      rest.push({ op, opStart, pipeline });
      end = pipeline.end;
    }
  }

  private pipeline(): Pipeline {
    this.blanks();
    const start = this.pos;
    let negated = false;
    while (this.peek() === "!" && /[\s]/.test(this.peek(1))) {
      negated = !negated;
      this.pos++;
      this.blanks();
    }
    const commands = [this.command()];
    for (;;) {
      const end = commands[commands.length - 1]?.end ?? this.pos;
      this.blanks();
      if (this.peek() !== "|" || this.peek(1) === "|") return { negated, commands, start, end };
      this.pos += this.peek(1) === "&" ? 2 : 1;
      this.skipNewlines();
      commands.push(this.command());
    }
  }

  private command(): Command {
    return this.nested(() => {
      this.blanks();
      const start = this.pos;
      if (this.at("((")) {
        const close = this.arithmeticEnd(this.pos + 2);
        if (close >= 0) {
          const w = this.arithmetic(this.pos + 2, close);
          return { type: "test", raw: this.src.slice(start, close), subs: w.subs, start, end: close };
        }
      }
      if (this.peek() === "(") {
        this.pos++;
        const body = this.list();
        if (this.peek() !== ")") throw this.error("expected ')'");
        this.pos++;
        return this.finish({ type: "subshell", body, redirs: [], start, end: this.pos });
      }
      const kw = this.keyword();
      switch (kw) {
        case "{": {
          this.pos++;
          const body = this.list();
          this.expect("}");
          return this.finish({ type: "brace", body, redirs: [], start, end: this.pos });
        }
        case "if": return this.ifCommand(start);
        case "while":
        case "until": {
          this.pos += 5;
          const cond = this.list();
          return this.finish({ type: "while", cond, words: [], body: this.doBody(), redirs: [], start, end: this.pos });
        }
        case "for":
        case "select": return this.forCommand(start, kw.length);
        case "case": return this.caseCommand(start);
        case "[[": return this.testCommand(start);
        case "coproc": throw this.error("coproc is not supported");
        case "function": {
          this.pos += 8;
          this.blanks();
          const name = this.word();
          this.blanks();
          if (this.at("()")) this.pos += 2;
          this.skipNewlines();
          const body = this.command();
          return { type: "func", name: name.raw, body, start, end: body.end };
        }
        default:
          if (RESERVED_END.has(kw)) throw this.error(`unexpected '${kw}'`);
          return this.simple(start);
      }
    });
  }

  private finish<T extends Group | If | Loop | Case>(node: T): T {
    for (;;) {
      this.blanks();
      const r = this.redirect();
      if (r === null) return node;
      node.redirs.push(r);
      node.end = this.pos;
    }
  }

  private doBody(): List {
    this.expect("do");
    const body = this.list();
    this.expect("done");
    return body;
  }

  private ifCommand(start: number): If {
    this.pos += 2;
    const clauses: If["clauses"] = [];
    let otherwise: List | null = null;
    let cond = this.list();
    this.expect("then");
    clauses.push({ cond, body: this.list() });
    for (;;) {
      const kw = this.keyword();
      if (kw === "elif") {
        this.pos += 4;
        cond = this.list();
        this.expect("then");
        clauses.push({ cond, body: this.list() });
      } else if (kw === "else") {
        this.pos += 4;
        otherwise = this.list();
      } else {
        this.expect("fi");
        return this.finish({ type: "if", clauses, otherwise, redirs: [], start, end: this.pos });
      }
    }
  }

  private forCommand(start: number, keywordLength: number): Loop {
    this.pos += keywordLength;
    this.blanks();
    const words: Word[] = [];
    if (this.at("((")) {
      const close = this.arithmeticEnd(this.pos + 2);
      if (close < 0) throw this.error("unterminated '(('");
      this.pos = close;
    } else {
      this.word();
      this.skipNewlines();
      if (this.keyword() === "in") {
        this.pos += 2;
        for (;;) {
          this.blanks();
          if (this.peek() === ";" || this.peek() === "\n" || this.peek() === "") break;
          words.push(this.word());
        }
      }
    }
    this.blanks();
    if (this.peek() === ";") this.pos++;
    return this.finish({ type: "for", cond: null, words, body: this.doBody(), redirs: [], start, end: this.pos });
  }

  private caseCommand(start: number): Case {
    this.pos += 4;
    this.blanks();
    const word = this.word();
    this.expect("in");
    const bodies: List[] = [];
    for (;;) {
      this.skipNewlines();
      if (this.keyword() === "esac") {
        this.pos += 4;
        return this.finish({ type: "case", word, bodies, redirs: [], start, end: this.pos });
      }
      if (this.peek() === "(") this.pos++;
      for (;;) {
        this.blanks();
        word.subs.push(...this.word().subs);
        this.blanks();
        if (this.peek() === "|") { this.pos++; continue; }
        break;
      }
      if (this.peek() !== ")") throw this.error("expected ')' in case pattern");
      this.pos++;
      bodies.push(this.list());
      if (this.at(";;&")) this.pos += 3;
      else if (this.at(";;") || this.at(";&")) this.pos += 2;
    }
  }

  private testCommand(start: number): Test {
    this.pos += 2;
    const w: Word = { raw: "", lit: null, quoted: false, subs: [], procs: [], start, end: start };
    for (;;) {
      const c = this.peek();
      if (c === "") throw this.error("unterminated '[['");
      if (/\s/.test(c)) {
        this.pos++;
        if (this.at("]]") && (this.pos + 2 >= this.end || META.has(this.peek(2)))) {
          this.pos += 2;
          return { type: "test", raw: this.src.slice(start, this.pos), subs: w.subs, start, end: this.pos };
        }
      } else this.wordPart(w);
    }
  }

  /** Collects the command substitutions in a stretch of double-quote-like text. */
  private expansions(from: number, to: number): Word {
    const w: Word = { raw: "", lit: null, quoted: false, subs: [], procs: [], start: from, end: to };
    const savedEnd = this.end;
    this.pos = from;
    this.end = to;
    while (this.pos < this.end) {
      const c = this.peek();
      if (c === "$" || c === "`") this.expansion(w, true);
      else this.pos += c === "\\" ? 2 : 1;
    }
    this.end = savedEnd;
    return w;
  }

  /** The same for an arithmetic expression, moving past its `))`. */
  private arithmetic(from: number, close: number): Word {
    const w = this.expansions(from, close - 2);
    this.pos = close;
    return w;
  }

  /** Offset just past the matching `))`, or -1. */
  private arithmeticEnd(from: number): number {
    let depth = 0;
    for (let i = from; i < this.end; i++) {
      const c = this.src[i];
      if (c === "(") depth++;
      else if (c === ")") {
        if (depth > 0) depth--;
        else return this.src[i + 1] === ")" && i + 1 < this.end ? i + 2 : -1;
      }
    }
    return -1;
  }

  private redirect(): Redirect | null {
    const save = this.pos;
    if (this.peek() === "{") {
      const m = /^\{[A-Za-z_]\w{0,40}\}(?=[<>])/.exec(this.src.slice(this.pos, Math.min(this.end, this.pos + 48)));
      if (m) this.pos += m[0].length;
    } else while (/[0-9]/.test(this.peek())) this.pos++;
    const op = REDIRECT_OPS.find((o) => this.at(o));
    if (op === undefined || (op.startsWith("&") && save !== this.pos) || ((op === "<" || op === ">") && this.peek(1) === "(")) {
      this.pos = save;
      return null;
    }
    this.pos += op.length;
    this.blanks();
    if (this.peek() === "" || this.peek() === "\n") throw this.error("missing redirection target");
    const target = this.word();
    if (op === "<<" || op === "<<-") {
      const subs: List[] = [];
      this.heredocs.push({ delimiter: target.lit ?? target.raw.replace(/["'\\]/g, ""), stripTabs: op === "<<-", quoted: target.quoted, subs });
      return { op, target: null, subs };
    }
    return { op, target, subs: [] };
  }

  private simple(start: number): Command {
    const node: Simple = { type: "simple", assigns: [], words: [], redirs: [], start, end: start };
    for (;;) {
      this.blanks();
      const c = this.peek();
      if (c === "" || c === "\n" || c === ";" || c === "|" || c === ")") break;
      if (c === "&" && !this.at("&>")) break;
      const r = this.redirect();
      if (r !== null) { node.redirs.push(r); node.end = this.pos; continue; }
      if (c === "(") {
        const name = node.words[0];
        if (node.words.length === 1 && name && !name.quoted && node.assigns.length === 0) {
          this.pos++;
          this.blanks();
          if (this.peek() !== ")") throw this.error("unexpected '('");
          this.pos++;
          this.skipNewlines();
          const body = this.command();
          return { type: "func", name: name.raw, body, start, end: body.end };
        }
        throw this.error("unexpected '('");
      }
      const w = this.word();
      if (node.words.length === 0 && ASSIGN.test(w.raw)) node.assigns.push(w);
      else node.words.push(w);
      node.end = this.pos;
    }
    if (node.end === start) throw this.error(`unexpected '${this.peek()}'`);
    return node;
  }

  private word(): Word {
    const start = this.pos;
    const w: Word = { raw: "", lit: "", quoted: false, subs: [], procs: [], start, end: start };
    for (;;) {
      const c = this.peek();
      if (c === "") break;
      if (c === "(" && this.pos > start && /[=]$/.test(this.src.slice(start, this.pos)) && ASSIGN.test(this.src.slice(start, Math.min(this.pos, start + 200)))) {
        this.array(w);
        continue;
      }
      if (c === "(" && this.pos > start && /[@?*+!]/.test(this.src[this.pos - 1] ?? "")) {
        this.extglob(w);
        continue;
      }
      if ((c === "<" || c === ">") && this.peek(1) === "(") {
        this.pos += 2;
        w.procs.push(this.list());
        if (this.peek() !== ")") throw this.error("expected ')'");
        this.pos++;
        w.lit = null;
        continue;
      }
      if (META.has(c)) break;
      this.wordPart(w);
    }
    if (this.pos === start) throw this.error(`unexpected '${this.peek()}'`);
    w.raw = this.src.slice(start, this.pos);
    w.end = this.pos;
    return w;
  }

  private array(w: Word): void {
    this.pos++;
    w.lit = null;
    for (;;) {
      this.skipNewlines();
      if (this.peek() === ")") { this.pos++; return; }
      if (this.peek() === "") throw this.error("unterminated array");
      const item = this.nested(() => this.word());
      w.subs.push(...item.subs);
    }
  }

  private extglob(w: Word): void {
    w.lit = null;
    let depth = 0;
    do {
      const c = this.peek();
      if (c === "") throw this.error("unterminated pattern");
      if (c === "(") { depth++; this.pos++; }
      else if (c === ")") { depth--; this.pos++; }
      else if (META.has(c)) this.pos++;
      else this.wordPart(w);
    } while (depth > 0);
  }

  /** One character, quoted string or expansion. `w` is null where the value is not needed. */
  private wordPart(w: Word | null): void {
    const c = this.peek();
    const add = (s: string) => { if (w && w.lit !== null) w.lit += s; };
    if (c === "\\") {
      if (this.peek(1) === "\n") { this.pos += 2; return; }
      if (w) w.quoted = true;
      add(this.peek(1));
      this.pos = Math.min(this.pos + 2, this.end);
    } else if (c === "'") {
      const close = this.src.indexOf("'", this.pos + 1);
      if (close < 0 || close >= this.end) throw this.error("unterminated single quote");
      if (w) w.quoted = true;
      add(this.src.slice(this.pos + 1, close));
      this.pos = close + 1;
    } else if (c === '"') {
      if (w) w.quoted = true;
      this.pos++;
      while (this.peek() !== '"') {
        const d = this.peek();
        if (d === "") throw this.error("unterminated double quote");
        if (d === "\\") { add(this.peek(1)); this.pos = Math.min(this.pos + 2, this.end); }
        else if (d === "$" || d === "`") this.expansion(w, true);
        else { if (d === OPAQUE && w) w.lit = null; add(d); this.pos++; }
      }
      this.pos++;
    } else if (c === "$" || c === "`") {
      this.expansion(w, false);
    } else {
      if (c === OPAQUE && w) w.lit = null;
      add(c);
      this.pos++;
    }
  }

  private expansion(w: Word | null, inDouble: boolean): void {
    const from = this.pos;
    const sub = (list: List) => { list.start = from; list.end = this.pos; if (w) { w.subs.push(list); w.lit = null; } };
    if (this.peek() === "`") {
      const open = this.pos++;
      let close = this.pos;
      while (close < this.end && this.src[close] !== "`") close += this.src[close] === "\\" ? 2 : 1;
      if (close >= this.end) { this.pos = open; throw this.error("unterminated backtick"); }
      const savedEnd = this.end;
      this.end = close;
      const list = this.list();
      if (this.pos < close) throw this.error("unexpected text in backticks");
      this.end = savedEnd;
      this.pos = close + 1;
      sub(list);
      return;
    }
    if (this.at("$((")) {
      const close = this.arithmeticEnd(this.pos + 3);
      if (close >= 0) {
        const inner = this.arithmetic(this.pos + 3, close);
        if (w) { w.lit = null; w.subs.push(...inner.subs); }
        return;
      }
    }
    if (this.at("$(")) {
      this.pos += 2;
      const saved = this.heredocs;
      this.heredocs = [];
      const list = this.list();
      if (this.peek() !== ")") throw this.error("expected ')'");
      if (this.heredocs.length > 0) throw this.error("unterminated heredoc");
      this.heredocs = saved;
      this.pos++;
      sub(list);
      return;
    }
    if (this.at("${")) {
      if (w) w.lit = null;
      this.nested(() => {
        this.pos += 2;
        while (this.peek() !== "}") {
          const d = this.peek();
          if (d === "") throw this.error("unterminated '${'");
          // Inside double quotes a single quote in ${…} is literal.
          if (d === "'" && inDouble) this.pos++;
          else if (META.has(d)) this.pos++;
          else this.wordPart(w);
        }
        this.pos++;
      });
      return;
    }
    if (!inDouble && this.at("$'")) {
      this.pos += 2;
      while (this.peek() !== "'") {
        if (this.peek() === "") throw this.error("unterminated $'");
        this.pos += this.peek() === "\\" ? 2 : 1;
      }
      this.pos++;
      if (w) { w.quoted = true; w.lit = null; }
      return;
    }
    if (!inDouble && this.at('$"')) { this.pos++; return; }
    this.pos++;
    const name = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9?$!#@*-])/.exec(this.src.slice(this.pos, Math.min(this.end, this.pos + 128)));
    if (name) { this.pos += name[0].length; if (w) w.lit = null; }
    else if (w && w.lit !== null) w.lit += "$";
  }
}

export function parseShell(script: string): ParseResult {
  try {
    return { ok: true, ast: new Parser(script, script.length).parseAll() };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, message: e.message, offset: e.offset };
    throw e;
  }
}

/** Visits every command in the tree, including those inside substitutions. */
export function walk(list: List, visit: (c: Command) => void): void {
  const word = (w: Word) => { for (const s of [...w.subs, ...w.procs]) walk(s, visit); };
  const command = (c: Command): void => {
    visit(c);
    if (c.type === "simple") { c.assigns.forEach(word); c.words.forEach(word); }
    if (c.type === "test") for (const s of c.subs) walk(s, visit);
    if (c.type === "subshell" || c.type === "brace") walk(c.body, visit);
    if (c.type === "if") {
      for (const k of c.clauses) { walk(k.cond, visit); walk(k.body, visit); }
      if (c.otherwise) walk(c.otherwise, visit);
    }
    if (c.type === "while" || c.type === "for") { c.words.forEach(word); if (c.cond) walk(c.cond, visit); walk(c.body, visit); }
    if (c.type === "case") { word(c.word); for (const b of c.bodies) walk(b, visit); }
    if (c.type === "func") command(c.body);
    if ("redirs" in c) for (const r of c.redirs) { if (r.target) word(r.target); for (const s of r.subs) walk(s, visit); }
  };
  for (const item of list.items) for (const p of [item.first, ...item.rest.map((r) => r.pipeline)]) p.commands.forEach(command);
}
