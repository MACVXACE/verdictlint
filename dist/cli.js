#!/usr/bin/env node
/*! Includes yaml 2.9.1, under this licence:
Copyright Eemeli Aro <eemeli@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
*/

// src/cli.ts
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";

// src/commands.ts
var SCRIPT_NAME = /(^|[:_-])(tests?|e2e|unit|integration|spec|coverage|lint|eslint|stylelint|types?|typecheck|type-check|tsc|build|compile|check|verify|validate)($|[:_-])/;
var DIRECT = new Map(Object.entries({
  pytest: "test",
  "py.test": "test",
  tox: "test",
  nox: "test",
  jest: "test",
  vitest: "test",
  mocha: "test",
  ava: "test",
  rspec: "test",
  phpunit: "test",
  ctest: "test",
  nextest: "test",
  gotestsum: "test",
  bats: "test",
  unittest: "test",
  mypy: "types",
  pyright: "types",
  tsc: "types",
  "vue-tsc": "types",
  pyre: "types",
  basedpyright: "types",
  flake8: "lint",
  pylint: "lint",
  eslint: "lint",
  stylelint: "lint",
  "golangci-lint": "lint",
  rubocop: "lint",
  shellcheck: "lint",
  hadolint: "lint",
  actionlint: "lint",
  yamllint: "lint",
  ansible_lint: "lint",
  "ansible-lint": "lint",
  markdownlint: "lint",
  "markdownlint-cli2": "lint",
  codespell: "lint",
  staticcheck: "lint",
  ktlint: "lint",
  detekt: "lint",
  oxlint: "lint",
  bandit: "scan",
  "pip-audit": "scan",
  govulncheck: "scan",
  gitleaks: "scan",
  "cargo-audit": "scan",
  zizmor: "scan",
  checkov: "scan",
  tfsec: "scan",
  msbuild: "build",
  ninja: "build",
  webpack: "build",
  xcodebuild: "build"
}));
var SUB = new Map(Object.entries({
  go: { test: "test", vet: "lint", build: "build" },
  cargo: { test: "test", nextest: "test", clippy: "lint", build: "build", check: "types", audit: "scan", deny: "scan" },
  dotnet: { test: "test", build: "build", pack: "build", publish: "build" },
  npm: { test: "test", t: "test", audit: "scan" },
  yarn: { test: "test", lint: "lint", build: "build", audit: "scan" },
  pnpm: { test: "test", lint: "lint", build: "build", audit: "scan" },
  bun: { test: "test" },
  deno: { test: "test", lint: "lint", check: "types" },
  ruff: { check: "lint" },
  biome: { check: "lint", lint: "lint", ci: "lint" },
  playwright: { test: "test" },
  cypress: { run: "test" },
  swift: { test: "test", build: "build" },
  flutter: { test: "test", analyze: "lint", build: "build" },
  dart: { test: "test", analyze: "lint" },
  mix: { test: "test", credo: "lint", dialyzer: "types" },
  bazel: { test: "test", build: "build" },
  bazelisk: { test: "test", build: "build" },
  terraform: { validate: "lint" },
  tofu: { validate: "lint" },
  helm: { lint: "lint" },
  zig: { build: "build", test: "test" },
  meson: { test: "test", compile: "build" },
  next: { build: "build", lint: "lint" },
  vite: { build: "build" },
  snyk: { test: "scan" },
  docker: { build: "build" }
}));
var RUNNERS = /* @__PURE__ */ new Map([["npm", ["run", "run-script"]], ["yarn", ["run"]], ["pnpm", ["run"]], ["bun", ["run"]]]);
var NOT_MAKE_TARGETS = /(^|[-_:.])(clean|distclean|help|install|uninstall|up|down|stop|start|logs|print|version|fmt|format|fix)$|^(print|echo|list|show|stop|start|clean|install|setup|fmt|format|fix)[-_:.]|(^|[-_:.])get[-_:.]/;
var SERVER_SCRIPT = /^(start|serve|watch)($|[:_-])|^[^:]*-server($|:)/;
var TARGET_KINDS = [
  [/(^|[-_:.])(lint|eslint|stylelint)($|[-_:.])/, "lint"],
  [/(^|[-_:.])(types?|typecheck|tsc)($|[-_:.])/, "types"],
  [/(^|[-_:.])(tests?|e2e|unit|integration|spec|coverage|check|verify|validate)($|[-_:.])/, "test"]
];
var FIXER_SCRIPT = /(^|[:_-])(fix|write)($|[:_-])/;
var NOT_A_CHECK = /* @__PURE__ */ new Set(["--version", "-version", "-V", "--help", "-h", "--fix", "--write", "--fix-only", "--autocorrect"]);
var PASS_THROUGH = /* @__PURE__ */ new Set(["tee", "cat", "tail", "head", "sed", "sort", "uniq", "tr", "cut", "ts", "nl", "column", "fold"]);
var BENIGN = /* @__PURE__ */ new Set(["echo", "printf", "true", ":", "cat", "sleep", "ls", "touch"]);
function ignoresBuild(argv) {
  const verdict = classify(argv);
  if (verdict) return verdict.kind !== "test" && !argv.includes("--no-build");
  const name = argv[0];
  return name === void 0 || name !== null && (BENIGN.has(name) || HOUSEKEEPING.has(name.toLowerCase()) || isPassThrough(argv));
}
var HOUSEKEEPING = /* @__PURE__ */ new Set(["cd", "export", "set", "exit", "write-host", "write-output"]);
function isPassThrough(argv) {
  const args = unwrap(argv);
  const name = base(args[0]);
  if (name === "awk" || name === "gawk") return args.every((a) => a !== null && !/\bexit\b/.test(a));
  if (name === "sed") return args.every((a) => a === null || !/(^|[;\s}])[qQ]\s*[1-9]/.test(a));
  return PASS_THROUGH.has(name);
}
function base(name) {
  if (!name) return "";
  return (name.split(/[\\/]/).pop() ?? "").replace(/\.(exe|cmd|bat)$/i, "");
}
function unwrap(argv) {
  let a = argv;
  for (let guard = 0; guard < 8; guard++) {
    const name = base(a[0]);
    const second = a[1];
    let skip = 0;
    if (["sudo", "env", "time", "command", "exec", "nice", "npx", "bunx", "xvfb-run", "nohup", "ionice", "stdbuf"].includes(name)) skip = 1;
    else if (name === "timeout" || name === "gtimeout") {
      skip = 1;
      while (a[skip]?.startsWith("-")) skip++;
      skip++;
    } else if ((name === "uv" || name === "poetry" || name === "pipenv" || name === "hatch" || name === "pdm" || name === "rye") && second === "run") skip = 2;
    else if ((name === "pnpm" || name === "yarn") && (second === "exec" || second === "dlx")) skip = 2;
    else if (name === "npm" && second === "exec") skip = 2;
    else if (name === "bundle" && second === "exec") skip = 2;
    else if (/^python[0-9.]*$/.test(name) || name === "py") {
      const m = a.indexOf("-m");
      if (m < 1 || a.slice(1, m).some((x) => !x?.startsWith("-"))) return a;
      skip = m + 1;
    } else if (name === "coverage" && second === "run") {
      const m = a.indexOf("-m");
      if (m < 0) return a;
      skip = m + 1;
    } else return a;
    a = a.slice(skip);
    while (a.length > 0 && a[0] !== null && a[0] !== void 0 && (a[0].startsWith("-") || /^[A-Za-z_]\w*=/.test(a[0]))) a = a.slice(1);
  }
  return a;
}
function classify(argv) {
  const a = unwrap(argv);
  const name = base(a[0]);
  if (name === "" || a.some((x) => x !== null && (NOT_A_CHECK.has(x) || /^[-/]{1,2}getProperty:/i.test(x)))) return null;
  const positional = a.slice(1).filter((x) => x !== null && !x.startsWith("-") && !x.startsWith("+"));
  const first = positional[0];
  if (name === "make" || name === "gmake" || name === "just") {
    if (positional.some((t) => NOT_MAKE_TARGETS.test(t)) || a.includes("-n") || a.includes("--dry-run")) return null;
    return { label: first ? `${name} ${first}` : name, kind: TARGET_KINDS.find(([p]) => positional.some((t) => p.test(t)))?.[1] ?? "build" };
  }
  if (["mvn", "mvnw", "gradle", "gradlew"].includes(name)) {
    const goal = positional.find((t) => /(^|:)(test|check|verify|build|assemble|package|install|compile|lint|integrationTest)/.test(t));
    if (!goal) return null;
    const skipsTests = a.some((x, i) => x !== null && (/^-D(skipTests|maven\.test\.skip)(=true)?$/.test(x) || x === "test" && a[i - 1] === "-x"));
    const runsTests = name.startsWith("mvn") ? /test|verify|package|install/i : /test|check|(^|:)build$/i;
    return { label: `${name} ${goal}`, kind: !skipsTests && runsTests.test(goal) ? "test" : "build" };
  }
  if (name === "cmake") return a[1] === "--build" ? { label: "cmake --build", kind: "build" } : null;
  if (name === "trivy") return a.some((x) => x?.startsWith("--exit-code")) ? { label: "trivy", kind: "scan" } : null;
  if (name === "semgrep") return a.includes("--error") || first === "ci" ? { label: "semgrep", kind: "scan" } : null;
  if (name === "terraform" || name === "tofu") {
    if (first === "fmt" && a.some((x) => x?.startsWith("-check"))) return { label: `${name} fmt -check`, kind: "lint" };
  }
  if (["black", "isort", "prettier", "rustfmt", "gofumpt"].includes(name)) {
    return a.some((x) => x !== null && /^(--check|--check-only|-c|--list-different|-l)$/.test(x)) ? { label: `${name} --check`, kind: "lint" } : null;
  }
  if (name === "cargo" && first === "fmt") return a.includes("--check") ? { label: "cargo fmt --check", kind: "lint" } : null;
  if (name === "ruff" && first === "format") return a.includes("--check") ? { label: "ruff format --check", kind: "lint" } : null;
  if (name === "pre-commit" && first === "run") return { label: "pre-commit run", kind: "lint" };
  const runners2 = RUNNERS.get(name);
  if (runners2 && first !== void 0 && runners2.includes(first)) {
    const script = positional[1];
    if (script === void 0 || !SCRIPT_NAME.test(script) || FIXER_SCRIPT.test(script) || SERVER_SCRIPT.test(script)) return null;
    return { label: `${name} run ${script}`, kind: /lint/.test(script) ? "lint" : /typ|tsc/.test(script) ? "types" : /build|compile/.test(script) ? "build" : "test" };
  }
  if (name === "cargo" && first === "deny" && ["list", "init", "fetch"].includes(positional[1] ?? "")) return null;
  const subs = SUB.get(name);
  const sub = name === "cargo" ? positional.find((p) => !p.startsWith("+")) : first;
  if (subs && sub !== void 0 && Object.hasOwn(subs, sub)) return { label: `${name} ${sub}`, kind: subs[sub] ?? "test" };
  if ((name === "yarn" || name === "pnpm") && first !== void 0 && /^(tests?|lint|typecheck|type-check|build|check|e2e)([:_-]|$)/.test(first)) return { label: `${name} ${first}`, kind: /lint/.test(first) ? "lint" : /build/.test(first) ? "build" : "test" };
  const direct = DIRECT.get(name);
  return direct ? { label: name, kind: direct } : null;
}

// src/expr.ts
var blankStrings = (text) => text.replace(/'[^'\n]*'/g, "''");
function runsAfterFailure(condition) {
  if (condition === null) return false;
  const c = blankStrings(condition);
  if (/!\s{0,4}failure\s{0,4}\(/.test(c)) return false;
  return /\balways\s{0,4}\(/.test(c) || /!\s{0,4}cancelled\s{0,4}\(/.test(c) || /\bfailure\s{0,4}\(/.test(c);
}
function onlyAfterFailure(condition) {
  if (condition === null) return false;
  const c = blankStrings(condition);
  return /\bfailure\s{0,4}\(/.test(c) && !/!\s{0,4}failure|\|\|/.test(c);
}
function osCondition(condition) {
  if (condition === null || !/\b(matrix|runner)\b/.test(condition)) return "any";
  const c = condition.toLowerCase();
  if (/\|\|/.test(c)) return "unknown";
  if (/!=\s{0,4}'windows/.test(c) || /!\s{0,4}(startswith|contains)\([^()]{0,100},\s{0,4}'windows/.test(c)) return "posix";
  if (/==\s{0,4}'windows/.test(c) || /(startswith|contains)\([^()]{0,100},\s{0,4}'windows/.test(c)) return "windows";
  if (/!\s{0,4}(startswith|contains)/.test(c)) return "unknown";
  if (/==\s{0,4}'(linux|macos|ubuntu)/.test(c) || /(startswith|contains)\([^()]{0,100},\s{0,4}'(ubuntu|linux|macos)/.test(c)) return "posix";
  return "unknown";
}
function needsUse(texts) {
  const use = { all: false, results: /* @__PURE__ */ new Set(), outputs: /* @__PURE__ */ new Set(), strict: false };
  for (const t of texts) {
    if (/\btoJSON\s{0,4}\(\s{0,4}needs\s{0,4}\)/i.test(t)) {
      use.all = true;
      use.strict = true;
    }
    for (const m of t.matchAll(/\bneeds\s?(?:\.\s?([\w-]{1,100}|\*)|\[\s?['"]([\w-]{1,100})['"]\s?\])\s?\.\s?(result|outputs)\b/g)) {
      const job = m[1] ?? m[2] ?? "";
      if (m[3] === "outputs") use.outputs.add(job);
      else if (job === "*") use.all = true;
      else use.results.add(job);
    }
    if (/\bneeds\s?\[\s?[^'"\]\s][^\]]{0,200}\]\s?\.\s?result\b/.test(t)) use.all = true;
  }
  if ((use.all || use.results.size > 0) && texts.some((t) => /\b(success|skipped)\b/.test(t.replace(/\bsuccess\s{0,4}\(/g, "")))) use.strict = true;
  return use;
}

// src/shell/parse.ts
var OPAQUE = "\uE000";
var MAX_DEPTH = 100;
var ParseError = class extends Error {
  constructor(message, offset) {
    super(message);
    this.offset = offset;
  }
  offset;
};
var META = /* @__PURE__ */ new Set([" ", "	", "\n", ";", "&", "|", "<", ">", "(", ")"]);
var RESERVED_END = /* @__PURE__ */ new Set(["then", "elif", "else", "fi", "do", "done", "esac", "}"]);
var ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*(\[[^\]]*\])?\+?=/;
var REDIRECT_OPS = ["&>>", "<<<", "<<-", "<<", ">>", "<&", ">&", "<>", ">|", "&>", "<", ">"];
function maskExpressions(script) {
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
var Parser = class {
  constructor(src, end) {
    this.src = src;
    this.end = end;
  }
  src;
  end;
  pos = 0;
  depth = 0;
  heredocs = [];
  parseAll() {
    const list2 = this.list();
    if (this.pos < this.end) throw this.error(`unexpected '${this.src[this.pos] ?? ""}'`);
    if (this.heredocs.length > 0) throw this.error("unterminated heredoc");
    return list2;
  }
  error(message) {
    return new ParseError(message, this.pos);
  }
  peek(offset = 0) {
    return this.pos + offset < this.end ? this.src[this.pos + offset] ?? "" : "";
  }
  at(text) {
    return this.pos + text.length <= this.end && this.src.startsWith(text, this.pos);
  }
  nested(f) {
    if (++this.depth > MAX_DEPTH) throw this.error("nesting too deep");
    try {
      return f();
    } finally {
      this.depth--;
    }
  }
  /** Blanks, line continuations and comments, but not newlines. */
  blanks() {
    for (; ; ) {
      const c = this.peek();
      if (c === " " || c === "	" || c === "\r") this.pos++;
      else if (c === "\\" && this.peek(1) === "\n") this.pos += 2;
      else if (c === "\\" && this.peek(1) === "\r" && this.peek(2) === "\n") this.pos += 3;
      else if (c === "#") while (this.pos < this.end && this.peek() !== "\n") this.pos++;
      else return;
    }
  }
  newline() {
    this.pos++;
    const pending = this.heredocs;
    this.heredocs = [];
    for (const { delimiter, stripTabs, quoted: quoted2, subs } of pending) {
      const from = this.pos;
      for (; ; ) {
        if (this.pos >= this.end) throw this.error("unterminated heredoc");
        let eol = this.src.indexOf("\n", this.pos);
        if (eol < 0 || eol > this.end) eol = this.end;
        let line = this.src.slice(this.pos, eol).replace(/\r$/, "");
        if (stripTabs) line = line.replace(/^\t+/, "");
        const lineStart = this.pos;
        this.pos = Math.min(eol + 1, this.end);
        if (line !== delimiter) continue;
        const after = this.pos;
        if (!quoted2) subs.push(...this.expansions(from, lineStart).subs);
        this.pos = after;
        break;
      }
    }
  }
  skipNewlines() {
    for (; ; ) {
      this.blanks();
      if (this.peek() !== "\n") return;
      this.newline();
    }
  }
  /** Reads a keyword without consuming it. */
  keyword() {
    let i = this.pos;
    while (i < this.end && !META.has(this.src[i] ?? "") && i - this.pos < 10) i++;
    return this.src.slice(this.pos, i);
  }
  expect(word) {
    this.skipNewlines();
    if (this.keyword() !== word) throw this.error(`expected '${word}'`);
    this.pos += word.length;
  }
  list() {
    return this.nested(() => {
      const items = [];
      for (; ; ) {
        this.skipNewlines();
        const c = this.peek();
        if (c === "" || c === ")" || this.at(";;") || this.at(";&") || RESERVED_END.has(this.keyword())) return { items };
        const item = this.andOr();
        items.push(item);
        this.blanks();
        const sep2 = this.peek();
        if (sep2 === "&" && this.peek(1) !== "&") {
          item.background = true;
          this.pos++;
        } else if (sep2 === ";" && this.peek(1) !== ";" && this.peek(1) !== "&") this.pos++;
        else if (sep2 !== "\n" && sep2 !== "" && sep2 !== ")" && !this.at(";;") && !this.at(";&")) throw this.error(`unexpected '${sep2}'`);
      }
    });
  }
  andOr() {
    const start = this.pos;
    const first = this.pipeline();
    const rest = [];
    let end = first.end;
    for (; ; ) {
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
  pipeline() {
    this.blanks();
    const start = this.pos;
    let negated = false;
    while (this.peek() === "!" && /[\s]/.test(this.peek(1))) {
      negated = !negated;
      this.pos++;
      this.blanks();
    }
    const commands = [this.command()];
    for (; ; ) {
      const end = commands[commands.length - 1]?.end ?? this.pos;
      this.blanks();
      if (this.peek() !== "|" || this.peek(1) === "|") return { negated, commands, start, end };
      this.pos += this.peek(1) === "&" ? 2 : 1;
      this.skipNewlines();
      commands.push(this.command());
    }
  }
  command() {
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
        case "if":
          return this.ifCommand(start);
        case "while":
        case "until": {
          this.pos += 5;
          const cond = this.list();
          return this.finish({ type: "while", cond, words: [], body: this.doBody(), redirs: [], start, end: this.pos });
        }
        case "for":
        case "select":
          return this.forCommand(start, kw.length);
        case "case":
          return this.caseCommand(start);
        case "[[":
          return this.testCommand(start);
        case "coproc":
          throw this.error("coproc is not supported");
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
  finish(node) {
    for (; ; ) {
      this.blanks();
      const r = this.redirect();
      if (r === null) return node;
      node.redirs.push(r);
      node.end = this.pos;
    }
  }
  doBody() {
    this.expect("do");
    const body = this.list();
    this.expect("done");
    return body;
  }
  ifCommand(start) {
    this.pos += 2;
    const clauses = [];
    let otherwise = null;
    let cond = this.list();
    this.expect("then");
    clauses.push({ cond, body: this.list() });
    for (; ; ) {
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
  forCommand(start, keywordLength) {
    this.pos += keywordLength;
    this.blanks();
    const words = [];
    if (this.at("((")) {
      const close = this.arithmeticEnd(this.pos + 2);
      if (close < 0) throw this.error("unterminated '(('");
      this.pos = close;
    } else {
      this.word();
      this.skipNewlines();
      if (this.keyword() === "in") {
        this.pos += 2;
        for (; ; ) {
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
  caseCommand(start) {
    this.pos += 4;
    this.blanks();
    const word = this.word();
    this.expect("in");
    const bodies = [];
    for (; ; ) {
      this.skipNewlines();
      if (this.keyword() === "esac") {
        this.pos += 4;
        return this.finish({ type: "case", word, bodies, redirs: [], start, end: this.pos });
      }
      if (this.peek() === "(") this.pos++;
      for (; ; ) {
        this.blanks();
        word.subs.push(...this.word().subs);
        this.blanks();
        if (this.peek() === "|") {
          this.pos++;
          continue;
        }
        break;
      }
      if (this.peek() !== ")") throw this.error("expected ')' in case pattern");
      this.pos++;
      bodies.push(this.list());
      if (this.at(";;&")) this.pos += 3;
      else if (this.at(";;") || this.at(";&")) this.pos += 2;
    }
  }
  testCommand(start) {
    this.pos += 2;
    const w = { raw: "", lit: null, quoted: false, subs: [], procs: [], start, end: start };
    for (; ; ) {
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
  expansions(from, to) {
    const w = { raw: "", lit: null, quoted: false, subs: [], procs: [], start: from, end: to };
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
  arithmetic(from, close) {
    const w = this.expansions(from, close - 2);
    this.pos = close;
    return w;
  }
  /** Offset just past the matching `))`, or -1. */
  arithmeticEnd(from) {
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
  redirect() {
    const save = this.pos;
    if (this.peek() === "{") {
      const m = /^\{[A-Za-z_]\w{0,40}\}(?=[<>])/.exec(this.src.slice(this.pos, Math.min(this.end, this.pos + 48)));
      if (m) this.pos += m[0].length;
    } else while (/[0-9]/.test(this.peek())) this.pos++;
    const op = REDIRECT_OPS.find((o) => this.at(o));
    if (op === void 0 || op.startsWith("&") && save !== this.pos || (op === "<" || op === ">") && this.peek(1) === "(") {
      this.pos = save;
      return null;
    }
    this.pos += op.length;
    this.blanks();
    if (this.peek() === "" || this.peek() === "\n") throw this.error("missing redirection target");
    const target = this.word();
    if (op === "<<" || op === "<<-") {
      const subs = [];
      this.heredocs.push({ delimiter: target.lit ?? target.raw.replace(/["'\\]/g, ""), stripTabs: op === "<<-", quoted: target.quoted, subs });
      return { op, target: null, subs };
    }
    return { op, target, subs: [] };
  }
  simple(start) {
    const node = { type: "simple", assigns: [], words: [], redirs: [], start, end: start };
    for (; ; ) {
      this.blanks();
      const c = this.peek();
      if (c === "" || c === "\n" || c === ";" || c === "|" || c === ")") break;
      if (c === "&" && !this.at("&>")) break;
      const r = this.redirect();
      if (r !== null) {
        node.redirs.push(r);
        node.end = this.pos;
        continue;
      }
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
  word() {
    const start = this.pos;
    const w = { raw: "", lit: "", quoted: false, subs: [], procs: [], start, end: start };
    for (; ; ) {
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
  array(w) {
    this.pos++;
    w.lit = null;
    for (; ; ) {
      this.skipNewlines();
      if (this.peek() === ")") {
        this.pos++;
        return;
      }
      if (this.peek() === "") throw this.error("unterminated array");
      const item = this.nested(() => this.word());
      w.subs.push(...item.subs);
    }
  }
  extglob(w) {
    w.lit = null;
    let depth = 0;
    do {
      const c = this.peek();
      if (c === "") throw this.error("unterminated pattern");
      if (c === "(") {
        depth++;
        this.pos++;
      } else if (c === ")") {
        depth--;
        this.pos++;
      } else if (META.has(c)) this.pos++;
      else this.wordPart(w);
    } while (depth > 0);
  }
  /** One character, quoted string or expansion. `w` is null where the value is not needed. */
  wordPart(w) {
    const c = this.peek();
    const add = (s) => {
      if (w && w.lit !== null) w.lit += s;
    };
    if (c === "\\") {
      if (this.peek(1) === "\n") {
        this.pos += 2;
        return;
      }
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
        if (d === "\\") {
          add(this.peek(1));
          this.pos = Math.min(this.pos + 2, this.end);
        } else if (d === "$" || d === "`") this.expansion(w, true);
        else {
          if (d === OPAQUE && w) w.lit = null;
          add(d);
          this.pos++;
        }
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
  expansion(w, inDouble) {
    const from = this.pos;
    const sub = (list2) => {
      list2.start = from;
      list2.end = this.pos;
      if (w) {
        w.subs.push(list2);
        w.lit = null;
      }
    };
    if (this.peek() === "`") {
      const open = this.pos++;
      let close = this.pos;
      while (close < this.end && this.src[close] !== "`") close += this.src[close] === "\\" ? 2 : 1;
      if (close >= this.end) {
        this.pos = open;
        throw this.error("unterminated backtick");
      }
      const savedEnd = this.end;
      this.end = close;
      const list2 = this.list();
      if (this.pos < close) throw this.error("unexpected text in backticks");
      this.end = savedEnd;
      this.pos = close + 1;
      sub(list2);
      return;
    }
    if (this.at("$((")) {
      const close = this.arithmeticEnd(this.pos + 3);
      if (close >= 0) {
        const inner = this.arithmetic(this.pos + 3, close);
        if (w) {
          w.lit = null;
          w.subs.push(...inner.subs);
        }
        return;
      }
    }
    if (this.at("$(")) {
      this.pos += 2;
      const saved = this.heredocs;
      this.heredocs = [];
      const list2 = this.list();
      if (this.peek() !== ")") throw this.error("expected ')'");
      if (this.heredocs.length > 0) throw this.error("unterminated heredoc");
      this.heredocs = saved;
      this.pos++;
      sub(list2);
      return;
    }
    if (this.at("${")) {
      if (w) w.lit = null;
      this.nested(() => {
        this.pos += 2;
        while (this.peek() !== "}") {
          const d = this.peek();
          if (d === "") throw this.error("unterminated '${'");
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
      if (w) {
        w.quoted = true;
        w.lit = null;
      }
      return;
    }
    if (!inDouble && this.at('$"')) {
      this.pos++;
      return;
    }
    this.pos++;
    const name = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9?$!#@*-])/.exec(this.src.slice(this.pos, Math.min(this.end, this.pos + 128)));
    if (name) {
      this.pos += name[0].length;
      if (w) w.lit = null;
    } else if (w && w.lit !== null) w.lit += "$";
  }
};
function parseShell(script) {
  try {
    return { ok: true, ast: new Parser(script, script.length).parseAll() };
  } catch (e) {
    if (e instanceof ParseError) return { ok: false, message: e.message, offset: e.offset };
    throw e;
  }
}
function walk(list2, visit4) {
  const word = (w) => {
    for (const s of [...w.subs, ...w.procs]) walk(s, visit4);
  };
  const command = (c) => {
    visit4(c);
    if (c.type === "simple") {
      c.assigns.forEach(word);
      c.words.forEach(word);
    }
    if (c.type === "test") for (const s of c.subs) walk(s, visit4);
    if (c.type === "subshell" || c.type === "brace") walk(c.body, visit4);
    if (c.type === "if") {
      for (const k of c.clauses) {
        walk(k.cond, visit4);
        walk(k.body, visit4);
      }
      if (c.otherwise) walk(c.otherwise, visit4);
    }
    if (c.type === "while" || c.type === "for") {
      c.words.forEach(word);
      if (c.cond) walk(c.cond, visit4);
      walk(c.body, visit4);
    }
    if (c.type === "case") {
      word(c.word);
      for (const b of c.bodies) walk(b, visit4);
    }
    if (c.type === "func") command(c.body);
    if ("redirs" in c) for (const r of c.redirs) {
      if (r.target) word(r.target);
      for (const s of r.subs) walk(s, visit4);
    }
  };
  for (const item of list2.items) for (const p of [item.first, ...item.rest.map((r) => r.pipeline)]) p.commands.forEach(command);
}

// node_modules/yaml/browser/dist/nodes/identity.js
var ALIAS = /* @__PURE__ */ Symbol.for("yaml.alias");
var DOC = /* @__PURE__ */ Symbol.for("yaml.document");
var MAP = /* @__PURE__ */ Symbol.for("yaml.map");
var PAIR = /* @__PURE__ */ Symbol.for("yaml.pair");
var SCALAR = /* @__PURE__ */ Symbol.for("yaml.scalar");
var SEQ = /* @__PURE__ */ Symbol.for("yaml.seq");
var NODE_TYPE = /* @__PURE__ */ Symbol.for("yaml.node.type");
var isAlias = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === ALIAS;
var isDocument = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === DOC;
var isMap = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === MAP;
var isPair = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === PAIR;
var isScalar = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SCALAR;
var isSeq = (node) => !!node && typeof node === "object" && node[NODE_TYPE] === SEQ;
function isCollection(node) {
  if (node && typeof node === "object")
    switch (node[NODE_TYPE]) {
      case MAP:
      case SEQ:
        return true;
    }
  return false;
}
function isNode(node) {
  if (node && typeof node === "object")
    switch (node[NODE_TYPE]) {
      case ALIAS:
      case MAP:
      case SCALAR:
      case SEQ:
        return true;
    }
  return false;
}
var hasAnchor = (node) => (isScalar(node) || isCollection(node)) && !!node.anchor;

// node_modules/yaml/browser/dist/visit.js
var BREAK = /* @__PURE__ */ Symbol("break visit");
var SKIP = /* @__PURE__ */ Symbol("skip children");
var REMOVE = /* @__PURE__ */ Symbol("remove node");
function visit(node, visitor) {
  const visitor_ = initVisitor(visitor);
  if (isDocument(node)) {
    const cd = visit_(null, node.contents, visitor_, Object.freeze([node]));
    if (cd === REMOVE)
      node.contents = null;
  } else
    visit_(null, node, visitor_, Object.freeze([]));
}
visit.BREAK = BREAK;
visit.SKIP = SKIP;
visit.REMOVE = REMOVE;
function visit_(key, node, visitor, path) {
  const ctrl = callVisitor(key, node, visitor, path);
  if (isNode(ctrl) || isPair(ctrl)) {
    replaceNode(key, path, ctrl);
    return visit_(key, ctrl, visitor, path);
  }
  if (typeof ctrl !== "symbol") {
    if (isCollection(node)) {
      path = Object.freeze(path.concat(node));
      for (let i = 0; i < node.items.length; ++i) {
        const ci = visit_(i, node.items[i], visitor, path);
        if (typeof ci === "number")
          i = ci - 1;
        else if (ci === BREAK)
          return BREAK;
        else if (ci === REMOVE) {
          node.items.splice(i, 1);
          i -= 1;
        }
      }
    } else if (isPair(node)) {
      path = Object.freeze(path.concat(node));
      const ck = visit_("key", node.key, visitor, path);
      if (ck === BREAK)
        return BREAK;
      else if (ck === REMOVE)
        node.key = null;
      const cv = visit_("value", node.value, visitor, path);
      if (cv === BREAK)
        return BREAK;
      else if (cv === REMOVE)
        node.value = null;
    }
  }
  return ctrl;
}
async function visitAsync(node, visitor) {
  const visitor_ = initVisitor(visitor);
  if (isDocument(node)) {
    const cd = await visitAsync_(null, node.contents, visitor_, Object.freeze([node]));
    if (cd === REMOVE)
      node.contents = null;
  } else
    await visitAsync_(null, node, visitor_, Object.freeze([]));
}
visitAsync.BREAK = BREAK;
visitAsync.SKIP = SKIP;
visitAsync.REMOVE = REMOVE;
async function visitAsync_(key, node, visitor, path) {
  const ctrl = await callVisitor(key, node, visitor, path);
  if (isNode(ctrl) || isPair(ctrl)) {
    replaceNode(key, path, ctrl);
    return visitAsync_(key, ctrl, visitor, path);
  }
  if (typeof ctrl !== "symbol") {
    if (isCollection(node)) {
      path = Object.freeze(path.concat(node));
      for (let i = 0; i < node.items.length; ++i) {
        const ci = await visitAsync_(i, node.items[i], visitor, path);
        if (typeof ci === "number")
          i = ci - 1;
        else if (ci === BREAK)
          return BREAK;
        else if (ci === REMOVE) {
          node.items.splice(i, 1);
          i -= 1;
        }
      }
    } else if (isPair(node)) {
      path = Object.freeze(path.concat(node));
      const ck = await visitAsync_("key", node.key, visitor, path);
      if (ck === BREAK)
        return BREAK;
      else if (ck === REMOVE)
        node.key = null;
      const cv = await visitAsync_("value", node.value, visitor, path);
      if (cv === BREAK)
        return BREAK;
      else if (cv === REMOVE)
        node.value = null;
    }
  }
  return ctrl;
}
function initVisitor(visitor) {
  if (typeof visitor === "object" && (visitor.Collection || visitor.Node || visitor.Value)) {
    return Object.assign({
      Alias: visitor.Node,
      Map: visitor.Node,
      Scalar: visitor.Node,
      Seq: visitor.Node
    }, visitor.Value && {
      Map: visitor.Value,
      Scalar: visitor.Value,
      Seq: visitor.Value
    }, visitor.Collection && {
      Map: visitor.Collection,
      Seq: visitor.Collection
    }, visitor);
  }
  return visitor;
}
function callVisitor(key, node, visitor, path) {
  if (typeof visitor === "function")
    return visitor(key, node, path);
  if (isMap(node))
    return visitor.Map?.(key, node, path);
  if (isSeq(node))
    return visitor.Seq?.(key, node, path);
  if (isPair(node))
    return visitor.Pair?.(key, node, path);
  if (isScalar(node))
    return visitor.Scalar?.(key, node, path);
  if (isAlias(node))
    return visitor.Alias?.(key, node, path);
  return void 0;
}
function replaceNode(key, path, node) {
  const parent = path[path.length - 1];
  if (isCollection(parent)) {
    parent.items[key] = node;
  } else if (isPair(parent)) {
    if (key === "key")
      parent.key = node;
    else
      parent.value = node;
  } else if (isDocument(parent)) {
    parent.contents = node;
  } else {
    const pt = isAlias(parent) ? "alias" : "scalar";
    throw new Error(`Cannot replace node with ${pt} parent`);
  }
}

// node_modules/yaml/browser/dist/doc/directives.js
var escapeChars = {
  "!": "%21",
  ",": "%2C",
  "[": "%5B",
  "]": "%5D",
  "{": "%7B",
  "}": "%7D"
};
var escapeTagName = (tn) => tn.replace(/[!,[\]{}]/g, (ch) => escapeChars[ch]);
var Directives = class _Directives {
  constructor(yaml, tags) {
    this.docStart = null;
    this.docEnd = false;
    this.yaml = Object.assign({}, _Directives.defaultYaml, yaml);
    this.tags = Object.assign({}, _Directives.defaultTags, tags);
  }
  clone() {
    const copy = new _Directives(this.yaml, this.tags);
    copy.docStart = this.docStart;
    return copy;
  }
  /**
   * During parsing, get a Directives instance for the current document and
   * update the stream state according to the current version's spec.
   */
  atDocument() {
    const res = new _Directives(this.yaml, this.tags);
    switch (this.yaml.version) {
      case "1.1":
        this.atNextDocument = true;
        break;
      case "1.2":
        this.atNextDocument = false;
        this.yaml = {
          explicit: _Directives.defaultYaml.explicit,
          version: "1.2"
        };
        this.tags = Object.assign({}, _Directives.defaultTags);
        break;
    }
    return res;
  }
  /**
   * @param onError - May be called even if the action was successful
   * @returns `true` on success
   */
  add(line, onError) {
    if (this.atNextDocument) {
      this.yaml = { explicit: _Directives.defaultYaml.explicit, version: "1.1" };
      this.tags = Object.assign({}, _Directives.defaultTags);
      this.atNextDocument = false;
    }
    const parts = line.trim().split(/[ \t]+/);
    const name = parts.shift();
    switch (name) {
      case "%TAG": {
        if (parts.length !== 2) {
          onError(0, "%TAG directive should contain exactly two parts");
          if (parts.length < 2)
            return false;
        }
        const [handle, prefix] = parts;
        this.tags[handle] = prefix;
        return true;
      }
      case "%YAML": {
        this.yaml.explicit = true;
        if (parts.length !== 1) {
          onError(0, "%YAML directive should contain exactly one part");
          return false;
        }
        const [version] = parts;
        if (version === "1.1" || version === "1.2") {
          this.yaml.version = version;
          return true;
        } else {
          const isValid = /^\d+\.\d+$/.test(version);
          onError(6, `Unsupported YAML version ${version}`, isValid);
          return false;
        }
      }
      default:
        onError(0, `Unknown directive ${name}`, true);
        return false;
    }
  }
  /**
   * Resolves a tag, matching handles to those defined in %TAG directives.
   *
   * @returns Resolved tag, which may also be the non-specific tag `'!'` or a
   *   `'!local'` tag, or `null` if unresolvable.
   */
  tagName(source, onError) {
    if (source === "!")
      return "!";
    if (source[0] !== "!") {
      onError(`Not a valid tag: ${source}`);
      return null;
    }
    if (source[1] === "<") {
      const verbatim = source.slice(2, -1);
      if (verbatim === "!" || verbatim === "!!") {
        onError(`Verbatim tags aren't resolved, so ${source} is invalid.`);
        return null;
      }
      if (source[source.length - 1] !== ">")
        onError("Verbatim tags must end with a >");
      return verbatim;
    }
    const [, handle, suffix] = source.match(/^(.*!)([^!]*)$/s);
    if (!suffix)
      onError(`The ${source} tag has no suffix`);
    const prefix = this.tags[handle];
    if (prefix) {
      try {
        return prefix + decodeURIComponent(suffix);
      } catch (error) {
        onError(String(error));
        return null;
      }
    }
    if (handle === "!")
      return source;
    onError(`Could not resolve tag: ${source}`);
    return null;
  }
  /**
   * Given a fully resolved tag, returns its printable string form,
   * taking into account current tag prefixes and defaults.
   */
  tagString(tag) {
    for (const [handle, prefix] of Object.entries(this.tags)) {
      if (tag.startsWith(prefix))
        return handle + escapeTagName(tag.substring(prefix.length));
    }
    return tag[0] === "!" ? tag : `!<${tag}>`;
  }
  toString(doc) {
    const lines = this.yaml.explicit ? [`%YAML ${this.yaml.version || "1.2"}`] : [];
    const tagEntries = Object.entries(this.tags);
    let tagNames;
    if (doc && tagEntries.length > 0 && isNode(doc.contents)) {
      const tags = {};
      visit(doc.contents, (_key, node) => {
        if (isNode(node) && node.tag)
          tags[node.tag] = true;
      });
      tagNames = Object.keys(tags);
    } else
      tagNames = [];
    for (const [handle, prefix] of tagEntries) {
      if (handle === "!!" && prefix === "tag:yaml.org,2002:")
        continue;
      if (!doc || tagNames.some((tn) => tn.startsWith(prefix)))
        lines.push(`%TAG ${handle} ${prefix}`);
    }
    return lines.join("\n");
  }
};
Directives.defaultYaml = { explicit: false, version: "1.2" };
Directives.defaultTags = { "!!": "tag:yaml.org,2002:" };

// node_modules/yaml/browser/dist/doc/anchors.js
function anchorIsValid(anchor) {
  if (/[\x00-\x19\s,[\]{}]/.test(anchor)) {
    const sa = JSON.stringify(anchor);
    const msg = `Anchor must not contain whitespace or control characters: ${sa}`;
    throw new Error(msg);
  }
  return true;
}
function anchorNames(root) {
  const anchors = /* @__PURE__ */ new Set();
  visit(root, {
    Value(_key, node) {
      if (node.anchor)
        anchors.add(node.anchor);
    }
  });
  return anchors;
}
function findNewAnchor(prefix, exclude) {
  for (let i = 1; true; ++i) {
    const name = `${prefix}${i}`;
    if (!exclude.has(name))
      return name;
  }
}
function createNodeAnchors(doc, prefix) {
  const aliasObjects = [];
  const sourceObjects = /* @__PURE__ */ new Map();
  let prevAnchors = null;
  return {
    onAnchor: (source) => {
      aliasObjects.push(source);
      prevAnchors ?? (prevAnchors = anchorNames(doc));
      const anchor = findNewAnchor(prefix, prevAnchors);
      prevAnchors.add(anchor);
      return anchor;
    },
    /**
     * With circular references, the source node is only resolved after all
     * of its child nodes are. This is why anchors are set only after all of
     * the nodes have been created.
     */
    setAnchors: () => {
      for (const source of aliasObjects) {
        const ref = sourceObjects.get(source);
        if (typeof ref === "object" && ref.anchor && (isScalar(ref.node) || isCollection(ref.node))) {
          ref.node.anchor = ref.anchor;
        } else {
          const error = new Error("Failed to resolve repeated object (this should not happen)");
          error.source = source;
          throw error;
        }
      }
    },
    sourceObjects
  };
}

// node_modules/yaml/browser/dist/doc/applyReviver.js
function applyReviver(reviver, obj, key, val) {
  if (val && typeof val === "object") {
    if (Array.isArray(val)) {
      for (let i = 0, len = val.length; i < len; ++i) {
        const v0 = val[i];
        const v1 = applyReviver(reviver, val, String(i), v0);
        if (v1 === void 0)
          delete val[i];
        else if (v1 !== v0)
          val[i] = v1;
      }
    } else if (val instanceof Map) {
      for (const k of Array.from(val.keys())) {
        const v0 = val.get(k);
        const v1 = applyReviver(reviver, val, k, v0);
        if (v1 === void 0)
          val.delete(k);
        else if (v1 !== v0)
          val.set(k, v1);
      }
    } else if (val instanceof Set) {
      for (const v0 of Array.from(val)) {
        const v1 = applyReviver(reviver, val, v0, v0);
        if (v1 === void 0)
          val.delete(v0);
        else if (v1 !== v0) {
          val.delete(v0);
          val.add(v1);
        }
      }
    } else {
      for (const [k, v0] of Object.entries(val)) {
        const v1 = applyReviver(reviver, val, k, v0);
        if (v1 === void 0)
          delete val[k];
        else if (v1 !== v0)
          val[k] = v1;
      }
    }
  }
  return reviver.call(obj, key, val);
}

// node_modules/yaml/browser/dist/nodes/toJS.js
function toJS(value, arg, ctx) {
  if (Array.isArray(value))
    return value.map((v, i) => toJS(v, String(i), ctx));
  if (value && typeof value.toJSON === "function") {
    if (!ctx || !hasAnchor(value))
      return value.toJSON(arg, ctx);
    const data = { aliasCount: 0, count: 1, res: void 0 };
    ctx.anchors.set(value, data);
    ctx.onCreate = (res2) => {
      data.res = res2;
      delete ctx.onCreate;
    };
    const res = value.toJSON(arg, ctx);
    if (ctx.onCreate)
      ctx.onCreate(res);
    return res;
  }
  if (typeof value === "bigint" && !ctx?.keep)
    return Number(value);
  return value;
}

// node_modules/yaml/browser/dist/nodes/Node.js
var NodeBase = class {
  constructor(type) {
    Object.defineProperty(this, NODE_TYPE, { value: type });
  }
  /** Create a copy of this node.  */
  clone() {
    const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
    if (this.range)
      copy.range = this.range.slice();
    return copy;
  }
  /** A plain JavaScript representation of this node. */
  toJS(doc, { mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
    if (!isDocument(doc))
      throw new TypeError("A document argument is required");
    const ctx = {
      anchors: /* @__PURE__ */ new Map(),
      doc,
      keep: true,
      mapAsMap: mapAsMap === true,
      mapKeyWarned: false,
      maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
    };
    const res = toJS(this, "", ctx);
    if (typeof onAnchor === "function")
      for (const { count, res: res2 } of ctx.anchors.values())
        onAnchor(res2, count);
    return typeof reviver === "function" ? applyReviver(reviver, { "": res }, "", res) : res;
  }
};

// node_modules/yaml/browser/dist/nodes/Alias.js
var Alias = class extends NodeBase {
  constructor(source) {
    super(ALIAS);
    this.source = source;
    Object.defineProperty(this, "tag", {
      set() {
        throw new Error("Alias nodes cannot have tags");
      }
    });
  }
  /**
   * Resolve the value of this alias within `doc`, finding the last
   * instance of the `source` anchor before this node.
   */
  resolve(doc, ctx) {
    if (ctx?.maxAliasCount === 0)
      throw new ReferenceError("Alias resolution is disabled");
    let nodes;
    if (ctx?.aliasResolveCache) {
      nodes = ctx.aliasResolveCache;
    } else {
      nodes = [];
      visit(doc, {
        Node: (_key, node) => {
          if (isAlias(node) || hasAnchor(node))
            nodes.push(node);
        }
      });
      if (ctx)
        ctx.aliasResolveCache = nodes;
    }
    let found = void 0;
    for (const node of nodes) {
      if (node === this)
        break;
      if (node.anchor === this.source)
        found = node;
    }
    if (found && ctx) {
      const { anchors, doc: doc2, maxAliasCount } = ctx;
      let data = anchors.get(found);
      if (!data) {
        toJS(found, null, ctx);
        data = anchors.get(found);
      }
      if (data?.res === void 0) {
        const msg = "This should not happen: Alias anchor was not resolved?";
        throw new ReferenceError(msg);
      }
      if (maxAliasCount >= 0) {
        data.count += 1;
        if (data.aliasCount === 0)
          data.aliasCount = getAliasCount(doc2, found, anchors);
        if (data.count * data.aliasCount > maxAliasCount) {
          const msg = "Excessive alias count indicates a resource exhaustion attack";
          throw new ReferenceError(msg);
        }
      }
    }
    return found;
  }
  toJSON(_arg, ctx) {
    if (!ctx)
      return { source: this.source };
    const source = this.resolve(ctx.doc, ctx);
    if (!source) {
      const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
      throw new ReferenceError(msg);
    }
    return ctx.anchors.get(source).res;
  }
  toString(ctx, _onComment, _onChompKeep) {
    const src = `*${this.source}`;
    if (ctx) {
      anchorIsValid(this.source);
      if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
        const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
        throw new Error(msg);
      }
      if (ctx.implicitKey)
        return `${src} `;
    }
    return src;
  }
};
function getAliasCount(doc, node, anchors) {
  if (isAlias(node)) {
    const source = node.resolve(doc);
    const anchor = anchors && source && anchors.get(source);
    return anchor ? anchor.count * anchor.aliasCount : 0;
  } else if (isCollection(node)) {
    let count = 0;
    for (const item of node.items) {
      const c = getAliasCount(doc, item, anchors);
      if (c > count)
        count = c;
    }
    return count;
  } else if (isPair(node)) {
    const kc = getAliasCount(doc, node.key, anchors);
    const vc = getAliasCount(doc, node.value, anchors);
    return Math.max(kc, vc);
  }
  return 1;
}

// node_modules/yaml/browser/dist/nodes/Scalar.js
var isScalarValue = (value) => !value || typeof value !== "function" && typeof value !== "object";
var Scalar = class extends NodeBase {
  constructor(value) {
    super(SCALAR);
    this.value = value;
  }
  toJSON(arg, ctx) {
    return ctx?.keep ? this.value : toJS(this.value, arg, ctx);
  }
  toString() {
    return String(this.value);
  }
};
Scalar.BLOCK_FOLDED = "BLOCK_FOLDED";
Scalar.BLOCK_LITERAL = "BLOCK_LITERAL";
Scalar.PLAIN = "PLAIN";
Scalar.QUOTE_DOUBLE = "QUOTE_DOUBLE";
Scalar.QUOTE_SINGLE = "QUOTE_SINGLE";

// node_modules/yaml/browser/dist/doc/createNode.js
var defaultTagPrefix = "tag:yaml.org,2002:";
function findTagObject(value, tagName, tags) {
  if (tagName) {
    const match = tags.filter((t) => t.tag === tagName);
    const tagObj = match.find((t) => !t.format) ?? match[0];
    if (!tagObj)
      throw new Error(`Tag ${tagName} not found`);
    return tagObj;
  }
  return tags.find((t) => t.identify?.(value) && !t.format);
}
function createNode(value, tagName, ctx) {
  if (isDocument(value))
    value = value.contents;
  if (isNode(value))
    return value;
  if (isPair(value)) {
    const map2 = ctx.schema[MAP].createNode?.(ctx.schema, null, ctx);
    map2.items.push(value);
    return map2;
  }
  if (value instanceof String || value instanceof Number || value instanceof Boolean || typeof BigInt !== "undefined" && value instanceof BigInt) {
    value = value.valueOf();
  }
  const { aliasDuplicateObjects, onAnchor, onTagObj, schema: schema4, sourceObjects } = ctx;
  let ref = void 0;
  if (aliasDuplicateObjects && value && typeof value === "object") {
    ref = sourceObjects.get(value);
    if (ref) {
      ref.anchor ?? (ref.anchor = onAnchor(value));
      return new Alias(ref.anchor);
    } else {
      ref = { anchor: null, node: null };
      sourceObjects.set(value, ref);
    }
  }
  if (tagName?.startsWith("!!"))
    tagName = defaultTagPrefix + tagName.slice(2);
  let tagObj = findTagObject(value, tagName, schema4.tags);
  if (!tagObj) {
    if (value && typeof value.toJSON === "function") {
      value = value.toJSON();
    }
    if (!value || typeof value !== "object") {
      const node2 = new Scalar(value);
      if (ref)
        ref.node = node2;
      return node2;
    }
    tagObj = value instanceof Map ? schema4[MAP] : Symbol.iterator in Object(value) ? schema4[SEQ] : schema4[MAP];
  }
  if (onTagObj) {
    onTagObj(tagObj);
    delete ctx.onTagObj;
  }
  const node = tagObj?.createNode ? tagObj.createNode(ctx.schema, value, ctx) : typeof tagObj?.nodeClass?.from === "function" ? tagObj.nodeClass.from(ctx.schema, value, ctx) : new Scalar(value);
  if (tagName)
    node.tag = tagName;
  else if (!tagObj.default)
    node.tag = tagObj.tag;
  if (ref)
    ref.node = node;
  return node;
}

// node_modules/yaml/browser/dist/nodes/Collection.js
function collectionFromPath(schema4, path, value) {
  let v = value;
  for (let i = path.length - 1; i >= 0; --i) {
    const k = path[i];
    if (typeof k === "number" && Number.isInteger(k) && k >= 0) {
      const a = [];
      a[k] = v;
      v = a;
    } else {
      v = /* @__PURE__ */ new Map([[k, v]]);
    }
  }
  return createNode(v, void 0, {
    aliasDuplicateObjects: false,
    keepUndefined: false,
    onAnchor: () => {
      throw new Error("This should not happen, please report a bug.");
    },
    schema: schema4,
    sourceObjects: /* @__PURE__ */ new Map()
  });
}
var isEmptyPath = (path) => path == null || typeof path === "object" && !!path[Symbol.iterator]().next().done;
var Collection = class extends NodeBase {
  constructor(type, schema4) {
    super(type);
    Object.defineProperty(this, "schema", {
      value: schema4,
      configurable: true,
      enumerable: false,
      writable: true
    });
  }
  /**
   * Create a copy of this collection.
   *
   * @param schema - If defined, overwrites the original's schema
   */
  clone(schema4) {
    const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
    if (schema4)
      copy.schema = schema4;
    copy.items = copy.items.map((it) => isNode(it) || isPair(it) ? it.clone(schema4) : it);
    if (this.range)
      copy.range = this.range.slice();
    return copy;
  }
  /**
   * Adds a value to the collection. For `!!map` and `!!omap` the value must
   * be a Pair instance or a `{ key, value }` object, which may not have a key
   * that already exists in the map.
   */
  addIn(path, value) {
    if (isEmptyPath(path))
      this.add(value);
    else {
      const [key, ...rest] = path;
      const node = this.get(key, true);
      if (isCollection(node))
        node.addIn(rest, value);
      else if (node === void 0 && this.schema)
        this.set(key, collectionFromPath(this.schema, rest, value));
      else
        throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
    }
  }
  /**
   * Removes a value from the collection.
   * @returns `true` if the item was found and removed.
   */
  deleteIn(path) {
    const [key, ...rest] = path;
    if (rest.length === 0)
      return this.delete(key);
    const node = this.get(key, true);
    if (isCollection(node))
      return node.deleteIn(rest);
    else
      throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
  }
  /**
   * Returns item at `key`, or `undefined` if not found. By default unwraps
   * scalar values from their surrounding node; to disable set `keepScalar` to
   * `true` (collections are always returned intact).
   */
  getIn(path, keepScalar) {
    const [key, ...rest] = path;
    const node = this.get(key, true);
    if (rest.length === 0)
      return !keepScalar && isScalar(node) ? node.value : node;
    else
      return isCollection(node) ? node.getIn(rest, keepScalar) : void 0;
  }
  hasAllNullValues(allowScalar) {
    return this.items.every((node) => {
      if (!isPair(node))
        return false;
      const n = node.value;
      return n == null || allowScalar && isScalar(n) && n.value == null && !n.commentBefore && !n.comment && !n.tag;
    });
  }
  /**
   * Checks if the collection includes a value with the key `key`.
   */
  hasIn(path) {
    const [key, ...rest] = path;
    if (rest.length === 0)
      return this.has(key);
    const node = this.get(key, true);
    return isCollection(node) ? node.hasIn(rest) : false;
  }
  /**
   * Sets a value in this collection. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   */
  setIn(path, value) {
    const [key, ...rest] = path;
    if (rest.length === 0) {
      this.set(key, value);
    } else {
      const node = this.get(key, true);
      if (isCollection(node))
        node.setIn(rest, value);
      else if (node === void 0 && this.schema)
        this.set(key, collectionFromPath(this.schema, rest, value));
      else
        throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
    }
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyComment.js
var stringifyComment = (str) => str.replace(/^(?!$)(?: $)?/gm, "#");
function indentComment(comment, indent) {
  if (/^\n+$/.test(comment))
    return comment.substring(1);
  return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
}
var lineComment = (str, indent, comment) => str.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str.endsWith(" ") ? "" : " ") + comment;

// node_modules/yaml/browser/dist/stringify/foldFlowLines.js
var FOLD_FLOW = "flow";
var FOLD_BLOCK = "block";
var FOLD_QUOTED = "quoted";
function foldFlowLines(text, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
  if (!lineWidth || lineWidth < 0)
    return text;
  if (lineWidth < minContentWidth)
    minContentWidth = 0;
  const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
  if (text.length <= endStep)
    return text;
  const folds = [];
  const escapedFolds = {};
  let end = lineWidth - indent.length;
  if (typeof indentAtStart === "number") {
    if (indentAtStart > lineWidth - Math.max(2, minContentWidth))
      folds.push(0);
    else
      end = lineWidth - indentAtStart;
  }
  let split = void 0;
  let prev = void 0;
  let overflow = false;
  let i = -1;
  let escStart = -1;
  let escEnd = -1;
  if (mode === FOLD_BLOCK) {
    i = consumeMoreIndentedLines(text, i, indent.length);
    if (i !== -1)
      end = i + endStep;
  }
  for (let ch; ch = text[i += 1]; ) {
    if (mode === FOLD_QUOTED && ch === "\\") {
      escStart = i;
      switch (text[i + 1]) {
        case "x":
          i += 3;
          break;
        case "u":
          i += 5;
          break;
        case "U":
          i += 9;
          break;
        default:
          i += 1;
      }
      escEnd = i;
    }
    if (ch === "\n") {
      if (mode === FOLD_BLOCK)
        i = consumeMoreIndentedLines(text, i, indent.length);
      end = i + indent.length + endStep;
      split = void 0;
    } else {
      if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
        const next = text[i + 1];
        if (next && next !== " " && next !== "\n" && next !== "	")
          split = i;
      }
      if (i >= end) {
        if (split) {
          folds.push(split);
          end = split + endStep;
          split = void 0;
        } else if (mode === FOLD_QUOTED) {
          while (prev === " " || prev === "	") {
            prev = ch;
            ch = text[i += 1];
            overflow = true;
          }
          const j = i > escEnd + 1 ? i - 2 : escStart - 1;
          if (escapedFolds[j])
            return text;
          folds.push(j);
          escapedFolds[j] = true;
          end = j + endStep;
          split = void 0;
        } else {
          overflow = true;
        }
      }
    }
    prev = ch;
  }
  if (overflow && onOverflow)
    onOverflow();
  if (folds.length === 0)
    return text;
  if (onFold)
    onFold();
  let res = text.slice(0, folds[0]);
  for (let i2 = 0; i2 < folds.length; ++i2) {
    const fold = folds[i2];
    const end2 = folds[i2 + 1] || text.length;
    if (fold === 0)
      res = `
${indent}${text.slice(0, end2)}`;
    else {
      if (mode === FOLD_QUOTED && escapedFolds[fold])
        res += `${text[fold]}\\`;
      res += `
${indent}${text.slice(fold + 1, end2)}`;
    }
  }
  return res;
}
function consumeMoreIndentedLines(text, i, indent) {
  let end = i;
  let start = i + 1;
  let ch = text[start];
  while (ch === " " || ch === "	") {
    if (i < start + indent) {
      ch = text[++i];
    } else {
      do {
        ch = text[++i];
      } while (ch && ch !== "\n");
      end = i;
      start = i + 1;
      ch = text[start];
    }
  }
  return end;
}

// node_modules/yaml/browser/dist/stringify/stringifyString.js
var getFoldOptions = (ctx, isBlock2) => ({
  indentAtStart: isBlock2 ? ctx.indent.length : ctx.indentAtStart,
  lineWidth: ctx.options.lineWidth,
  minContentWidth: ctx.options.minContentWidth
});
var containsDocumentMarker = (str) => /^(%|---|\.\.\.)/m.test(str);
function lineLengthOverLimit(str, lineWidth, indentLength) {
  if (!lineWidth || lineWidth < 0)
    return false;
  const limit = lineWidth - indentLength;
  const strLen = str.length;
  if (strLen <= limit)
    return false;
  for (let i = 0, start = 0; i < strLen; ++i) {
    if (str[i] === "\n") {
      if (i - start > limit)
        return true;
      start = i + 1;
      if (strLen - start <= limit)
        return false;
    }
  }
  return true;
}
function doubleQuotedString(value, ctx) {
  const json = JSON.stringify(value);
  if (ctx.options.doubleQuotedAsJSON)
    return json;
  const { implicitKey } = ctx;
  const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
  const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
  let str = "";
  let start = 0;
  for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
    if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
      str += json.slice(start, i) + "\\ ";
      i += 1;
      start = i;
      ch = "\\";
    }
    if (ch === "\\")
      switch (json[i + 1]) {
        case "u":
          {
            str += json.slice(start, i);
            const code = json.substr(i + 2, 4);
            switch (code) {
              case "0000":
                str += "\\0";
                break;
              case "0007":
                str += "\\a";
                break;
              case "000b":
                str += "\\v";
                break;
              case "001b":
                str += "\\e";
                break;
              case "0085":
                str += "\\N";
                break;
              case "00a0":
                str += "\\_";
                break;
              case "2028":
                str += "\\L";
                break;
              case "2029":
                str += "\\P";
                break;
              default:
                if (code.substr(0, 2) === "00")
                  str += "\\x" + code.substr(2);
                else
                  str += json.substr(i, 6);
            }
            i += 5;
            start = i + 1;
          }
          break;
        case "n":
          if (implicitKey || json[i + 2] === '"' || json.length < minMultiLineLength) {
            i += 1;
          } else {
            str += json.slice(start, i) + "\n\n";
            while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== '"') {
              str += "\n";
              i += 2;
            }
            str += indent;
            if (json[i + 2] === " ")
              str += "\\";
            i += 1;
            start = i + 1;
          }
          break;
        default:
          i += 1;
      }
  }
  str = start ? str + json.slice(start) : json;
  return implicitKey ? str : foldFlowLines(str, indent, FOLD_QUOTED, getFoldOptions(ctx, false));
}
function singleQuotedString(value, ctx) {
  if (ctx.options.singleQuote === false || ctx.implicitKey && value.includes("\n") || /[ \t]\n|\n[ \t]/.test(value))
    return doubleQuotedString(value, ctx);
  const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
  const res = "'" + value.replace(/'/g, "''").replace(/\n+/g, `$&
${indent}`) + "'";
  return ctx.implicitKey ? res : foldFlowLines(res, indent, FOLD_FLOW, getFoldOptions(ctx, false));
}
function quotedString(value, ctx) {
  const { singleQuote } = ctx.options;
  let qs;
  if (singleQuote === false)
    qs = doubleQuotedString;
  else {
    const hasDouble = value.includes('"');
    const hasSingle = value.includes("'");
    if (hasDouble && !hasSingle)
      qs = singleQuotedString;
    else if (hasSingle && !hasDouble)
      qs = doubleQuotedString;
    else
      qs = singleQuote ? singleQuotedString : doubleQuotedString;
  }
  return qs(value, ctx);
}
var blockEndNewlines;
try {
  blockEndNewlines = new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
} catch {
  blockEndNewlines = /\n+(?!\n|$)/g;
}
function blockString({ comment, type, value }, ctx, onComment, onChompKeep) {
  const { blockQuote, commentString, lineWidth } = ctx.options;
  if (!blockQuote || /\n[\t ]+$/.test(value)) {
    return quotedString(value, ctx);
  }
  const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value) ? "  " : "");
  const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type === Scalar.BLOCK_FOLDED ? false : type === Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value, lineWidth, indent.length);
  if (!value)
    return literal ? "|\n" : ">\n";
  let chomp;
  let endStart;
  for (endStart = value.length; endStart > 0; --endStart) {
    const ch = value[endStart - 1];
    if (ch !== "\n" && ch !== "	" && ch !== " ")
      break;
  }
  let end = value.substring(endStart);
  const endNlPos = end.indexOf("\n");
  if (endNlPos === -1) {
    chomp = "-";
  } else if (value === end || endNlPos !== end.length - 1) {
    chomp = "+";
    if (onChompKeep)
      onChompKeep();
  } else {
    chomp = "";
  }
  if (end) {
    value = value.slice(0, -end.length);
    if (end[end.length - 1] === "\n")
      end = end.slice(0, -1);
    end = end.replace(blockEndNewlines, `$&${indent}`);
  }
  let startWithSpace = false;
  let startEnd;
  let startNlPos = -1;
  for (startEnd = 0; startEnd < value.length; ++startEnd) {
    const ch = value[startEnd];
    if (ch === " ")
      startWithSpace = true;
    else if (ch === "\n")
      startNlPos = startEnd;
    else
      break;
  }
  let start = value.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
  if (start) {
    value = value.substring(start.length);
    start = start.replace(/\n+/g, `$&${indent}`);
  }
  const indentSize = indent ? "2" : "1";
  let header = (startWithSpace ? indentSize : "") + chomp;
  if (comment) {
    header += " " + commentString(comment.replace(/ ?[\r\n]+/g, " "));
    if (onComment)
      onComment();
  }
  if (!literal) {
    const foldedValue = value.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
    let literalFallback = false;
    const foldOptions = getFoldOptions(ctx, true);
    if (blockQuote !== "folded" && type !== Scalar.BLOCK_FOLDED) {
      foldOptions.onOverflow = () => {
        literalFallback = true;
      };
    }
    const body = foldFlowLines(`${start}${foldedValue}${end}`, indent, FOLD_BLOCK, foldOptions);
    if (!literalFallback)
      return `>${header}
${indent}${body}`;
  }
  value = value.replace(/\n+/g, `$&${indent}`);
  return `|${header}
${indent}${start}${value}${end}`;
}
function plainString(item, ctx, onComment, onChompKeep) {
  const { type, value } = item;
  const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
  if (implicitKey && value.includes("\n") || inFlow && /[[\]{},]/.test(value)) {
    return quotedString(value, ctx);
  }
  if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value)) {
    return implicitKey || inFlow || !value.includes("\n") ? quotedString(value, ctx) : blockString(item, ctx, onComment, onChompKeep);
  }
  if (!implicitKey && !inFlow && type !== Scalar.PLAIN && value.includes("\n")) {
    return blockString(item, ctx, onComment, onChompKeep);
  }
  if (containsDocumentMarker(value)) {
    if (indent === "") {
      ctx.forceBlockIndent = true;
      return blockString(item, ctx, onComment, onChompKeep);
    } else if (implicitKey && indent === indentStep) {
      return quotedString(value, ctx);
    }
  }
  const str = value.replace(/\n+/g, `$&
${indent}`);
  if (actualString) {
    const test = (tag) => tag.default && tag.tag !== "tag:yaml.org,2002:str" && tag.test?.test(str);
    const { compat, tags } = ctx.doc.schema;
    if (tags.some(test) || compat?.some(test))
      return quotedString(value, ctx);
  }
  return implicitKey ? str : foldFlowLines(str, indent, FOLD_FLOW, getFoldOptions(ctx, false));
}
function stringifyString(item, ctx, onComment, onChompKeep) {
  const { implicitKey, inFlow } = ctx;
  const ss = typeof item.value === "string" ? item : Object.assign({}, item, { value: String(item.value) });
  let { type } = item;
  if (type !== Scalar.QUOTE_DOUBLE) {
    if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{D800}-\u{DFFF}]/u.test(ss.value))
      type = Scalar.QUOTE_DOUBLE;
  }
  const _stringify = (_type) => {
    switch (_type) {
      case Scalar.BLOCK_FOLDED:
      case Scalar.BLOCK_LITERAL:
        return implicitKey || inFlow ? quotedString(ss.value, ctx) : blockString(ss, ctx, onComment, onChompKeep);
      case Scalar.QUOTE_DOUBLE:
        return doubleQuotedString(ss.value, ctx);
      case Scalar.QUOTE_SINGLE:
        return singleQuotedString(ss.value, ctx);
      case Scalar.PLAIN:
        return plainString(ss, ctx, onComment, onChompKeep);
      default:
        return null;
    }
  };
  let res = _stringify(type);
  if (res === null) {
    const { defaultKeyType, defaultStringType } = ctx.options;
    const t = implicitKey && defaultKeyType || defaultStringType;
    res = _stringify(t);
    if (res === null)
      throw new Error(`Unsupported default string type ${t}`);
  }
  return res;
}

// node_modules/yaml/browser/dist/stringify/stringify.js
function createStringifyContext(doc, options) {
  const opt = Object.assign({
    blockQuote: true,
    commentString: stringifyComment,
    defaultKeyType: null,
    defaultStringType: "PLAIN",
    directives: null,
    doubleQuotedAsJSON: false,
    doubleQuotedMinMultiLineLength: 40,
    falseStr: "false",
    flowCollectionPadding: true,
    indentSeq: true,
    lineWidth: 80,
    minContentWidth: 20,
    nullStr: "null",
    simpleKeys: false,
    singleQuote: null,
    trailingComma: false,
    trueStr: "true",
    verifyAliasOrder: true
  }, doc.schema.toStringOptions, options);
  let inFlow;
  switch (opt.collectionStyle) {
    case "block":
      inFlow = false;
      break;
    case "flow":
      inFlow = true;
      break;
    default:
      inFlow = null;
  }
  return {
    anchors: /* @__PURE__ */ new Set(),
    doc,
    flowCollectionPadding: opt.flowCollectionPadding ? " " : "",
    indent: "",
    indentStep: typeof opt.indent === "number" ? " ".repeat(opt.indent) : "  ",
    inFlow,
    options: opt
  };
}
function getTagObject(tags, item) {
  if (item.tag) {
    const match = tags.filter((t) => t.tag === item.tag);
    if (match.length > 0)
      return match.find((t) => t.format === item.format) ?? match[0];
  }
  let tagObj = void 0;
  let obj;
  if (isScalar(item)) {
    obj = item.value;
    let match = tags.filter((t) => t.identify?.(obj));
    if (match.length > 1) {
      const testMatch = match.filter((t) => t.test);
      if (testMatch.length > 0)
        match = testMatch;
    }
    tagObj = match.find((t) => t.format === item.format) ?? match.find((t) => !t.format);
  } else {
    obj = item;
    tagObj = tags.find((t) => t.nodeClass && obj instanceof t.nodeClass);
  }
  if (!tagObj) {
    const name = obj?.constructor?.name ?? (obj === null ? "null" : typeof obj);
    throw new Error(`Tag not resolved for ${name} value`);
  }
  return tagObj;
}
function stringifyProps(node, tagObj, { anchors, doc }) {
  if (!doc.directives)
    return "";
  const props = [];
  const anchor = (isScalar(node) || isCollection(node)) && node.anchor;
  if (anchor && anchorIsValid(anchor)) {
    anchors.add(anchor);
    props.push(`&${anchor}`);
  }
  const tag = node.tag ?? (tagObj.default ? null : tagObj.tag);
  if (tag)
    props.push(doc.directives.tagString(tag));
  return props.join(" ");
}
function stringify(item, ctx, onComment, onChompKeep) {
  if (isPair(item))
    return item.toString(ctx, onComment, onChompKeep);
  if (isAlias(item)) {
    if (ctx.doc.directives)
      return item.toString(ctx);
    if (ctx.resolvedAliases?.has(item)) {
      throw new TypeError(`Cannot stringify circular structure without alias nodes`);
    } else {
      if (ctx.resolvedAliases)
        ctx.resolvedAliases.add(item);
      else
        ctx.resolvedAliases = /* @__PURE__ */ new Set([item]);
      item = item.resolve(ctx.doc);
    }
  }
  let tagObj = void 0;
  const node = isNode(item) ? item : ctx.doc.createNode(item, { onTagObj: (o) => tagObj = o });
  tagObj ?? (tagObj = getTagObject(ctx.doc.schema.tags, node));
  const props = stringifyProps(node, tagObj, ctx);
  if (props.length > 0)
    ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1;
  const str = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : isScalar(node) ? stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
  if (!props)
    return str;
  return isScalar(node) || str[0] === "{" || str[0] === "[" ? `${props} ${str}` : `${props}
${ctx.indent}${str}`;
}

// node_modules/yaml/browser/dist/stringify/stringifyPair.js
function stringifyPair({ key, value }, ctx, onComment, onChompKeep) {
  const { allNullValues, doc, indent, indentStep, options: { commentString, indentSeq, simpleKeys } } = ctx;
  let keyComment = isNode(key) && key.comment || null;
  if (simpleKeys) {
    if (keyComment) {
      throw new Error("With simple keys, key nodes cannot have comments");
    }
    if (isCollection(key) || !isNode(key) && typeof key === "object") {
      const msg = "With simple keys, collection cannot be used as a key value";
      throw new Error(msg);
    }
  }
  let explicitKey = !simpleKeys && (!key || keyComment && value == null && !ctx.inFlow || isCollection(key) || (isScalar(key) ? key.type === Scalar.BLOCK_FOLDED || key.type === Scalar.BLOCK_LITERAL : typeof key === "object"));
  ctx = Object.assign({}, ctx, {
    allNullValues: false,
    implicitKey: !explicitKey && (simpleKeys || !allNullValues),
    indent: indent + indentStep
  });
  let keyCommentDone = false;
  let chompKeep = false;
  let str = stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
  if (!explicitKey && !ctx.inFlow && str.length > 1024) {
    if (simpleKeys)
      throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
    explicitKey = true;
  }
  if (ctx.inFlow) {
    if (allNullValues || value == null) {
      if (keyCommentDone && onComment)
        onComment();
      return str === "" ? "?" : explicitKey ? `? ${str}` : str;
    }
  } else if (allNullValues && !simpleKeys || value == null && explicitKey) {
    str = `? ${str}`;
    if (keyComment && !keyCommentDone) {
      str += lineComment(str, ctx.indent, commentString(keyComment));
    } else if (chompKeep && onChompKeep)
      onChompKeep();
    return str;
  }
  if (keyCommentDone)
    keyComment = null;
  if (explicitKey) {
    if (keyComment)
      str += lineComment(str, ctx.indent, commentString(keyComment));
    str = `? ${str}
${indent}:`;
  } else {
    str = `${str}:`;
    if (keyComment)
      str += lineComment(str, ctx.indent, commentString(keyComment));
  }
  let vsb, vcb, valueComment;
  if (isNode(value)) {
    vsb = !!value.spaceBefore;
    vcb = value.commentBefore;
    valueComment = value.comment;
  } else {
    vsb = false;
    vcb = null;
    valueComment = null;
    if (value && typeof value === "object")
      value = doc.createNode(value);
  }
  ctx.implicitKey = false;
  if (!explicitKey && !keyComment && isScalar(value))
    ctx.indentAtStart = str.length + 1;
  chompKeep = false;
  if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && isSeq(value) && !value.flow && !value.tag && !value.anchor) {
    ctx.indent = ctx.indent.substring(2);
  }
  let valueCommentDone = false;
  const valueStr = stringify(value, ctx, () => valueCommentDone = true, () => chompKeep = true);
  let ws = " ";
  if (keyComment || vsb || vcb) {
    ws = vsb ? "\n" : "";
    if (vcb) {
      const cs = commentString(vcb);
      ws += `
${indentComment(cs, ctx.indent)}`;
    }
    if (valueStr === "" && !ctx.inFlow) {
      if (ws === "\n" && valueComment)
        ws = "\n\n";
    } else {
      ws += `
${ctx.indent}`;
    }
  } else if (!explicitKey && isCollection(value)) {
    const vs0 = valueStr[0];
    const nl0 = valueStr.indexOf("\n");
    const hasNewline = nl0 !== -1;
    const flow = ctx.inFlow ?? value.flow ?? value.items.length === 0;
    if (hasNewline || !flow) {
      let hasPropsLine = false;
      if (hasNewline && (vs0 === "&" || vs0 === "!")) {
        let sp0 = valueStr.indexOf(" ");
        if (vs0 === "&" && sp0 !== -1 && sp0 < nl0 && valueStr[sp0 + 1] === "!") {
          sp0 = valueStr.indexOf(" ", sp0 + 1);
        }
        if (sp0 === -1 || nl0 < sp0)
          hasPropsLine = true;
      }
      if (!hasPropsLine)
        ws = `
${ctx.indent}`;
    }
  } else if (valueStr === "" || valueStr[0] === "\n") {
    ws = "";
  }
  str += ws + valueStr;
  if (ctx.inFlow) {
    if (valueCommentDone && onComment)
      onComment();
  } else if (valueComment && !valueCommentDone) {
    str += lineComment(str, ctx.indent, commentString(valueComment));
  } else if (chompKeep && onChompKeep) {
    onChompKeep();
  }
  return str;
}

// node_modules/yaml/browser/dist/log.js
function warn(logLevel, warning) {
  if (logLevel === "debug" || logLevel === "warn") {
    console.warn(warning);
  }
}

// node_modules/yaml/browser/dist/schema/yaml-1.1/merge.js
var MERGE_KEY = "<<";
var merge = {
  identify: (value) => value === MERGE_KEY || typeof value === "symbol" && value.description === MERGE_KEY,
  default: "key",
  tag: "tag:yaml.org,2002:merge",
  test: /^<<$/,
  resolve: () => Object.assign(new Scalar(Symbol(MERGE_KEY)), {
    addToJSMap: addMergeToJSMap
  }),
  stringify: () => MERGE_KEY
};
var isMergeKey = (ctx, key) => (merge.identify(key) || isScalar(key) && (!key.type || key.type === Scalar.PLAIN) && merge.identify(key.value)) && ctx?.doc.schema.tags.some((tag) => tag.tag === merge.tag && tag.default);
function addMergeToJSMap(ctx, map2, value) {
  const source = resolveAliasValue(ctx, value);
  if (isSeq(source))
    for (const it of source.items)
      mergeValue(ctx, map2, it);
  else if (Array.isArray(source))
    for (const it of source)
      mergeValue(ctx, map2, it);
  else
    mergeValue(ctx, map2, source);
}
function mergeValue(ctx, map2, value) {
  const source = resolveAliasValue(ctx, value);
  if (!isMap(source))
    throw new Error("Merge sources must be maps or map aliases");
  const srcMap = source.toJSON(null, ctx, Map);
  for (const [key, value2] of srcMap) {
    if (map2 instanceof Map) {
      if (!map2.has(key))
        map2.set(key, value2);
    } else if (map2 instanceof Set) {
      map2.add(key);
    } else if (!Object.prototype.hasOwnProperty.call(map2, key)) {
      Object.defineProperty(map2, key, {
        value: value2,
        writable: true,
        enumerable: true,
        configurable: true
      });
    }
  }
  return map2;
}
function resolveAliasValue(ctx, value) {
  return ctx && isAlias(value) ? value.resolve(ctx.doc, ctx) : value;
}

// node_modules/yaml/browser/dist/nodes/addPairToJSMap.js
function addPairToJSMap(ctx, map2, { key, value }) {
  if (isNode(key) && key.addToJSMap)
    key.addToJSMap(ctx, map2, value);
  else if (isMergeKey(ctx, key))
    addMergeToJSMap(ctx, map2, value);
  else {
    const jsKey = toJS(key, "", ctx);
    if (map2 instanceof Map) {
      map2.set(jsKey, toJS(value, jsKey, ctx));
    } else if (map2 instanceof Set) {
      map2.add(jsKey);
    } else {
      const stringKey = stringifyKey(key, jsKey, ctx);
      const jsValue = toJS(value, stringKey, ctx);
      if (stringKey in map2)
        Object.defineProperty(map2, stringKey, {
          value: jsValue,
          writable: true,
          enumerable: true,
          configurable: true
        });
      else
        map2[stringKey] = jsValue;
    }
  }
  return map2;
}
function stringifyKey(key, jsKey, ctx) {
  if (jsKey === null)
    return "";
  if (typeof jsKey !== "object")
    return String(jsKey);
  if (isNode(key) && ctx?.doc) {
    const strCtx = createStringifyContext(ctx.doc, {});
    strCtx.anchors = /* @__PURE__ */ new Set();
    for (const node of ctx.anchors.keys())
      strCtx.anchors.add(node.anchor);
    strCtx.inFlow = true;
    strCtx.inStringifyKey = true;
    const strKey = key.toString(strCtx);
    if (!ctx.mapKeyWarned) {
      let jsonStr = JSON.stringify(strKey);
      if (jsonStr.length > 40)
        jsonStr = jsonStr.substring(0, 36) + '..."';
      warn(ctx.doc.options.logLevel, `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`);
      ctx.mapKeyWarned = true;
    }
    return strKey;
  }
  return JSON.stringify(jsKey);
}

// node_modules/yaml/browser/dist/nodes/Pair.js
function createPair(key, value, ctx) {
  const k = createNode(key, void 0, ctx);
  const v = createNode(value, void 0, ctx);
  return new Pair(k, v);
}
var Pair = class _Pair {
  constructor(key, value = null) {
    Object.defineProperty(this, NODE_TYPE, { value: PAIR });
    this.key = key;
    this.value = value;
  }
  clone(schema4) {
    let { key, value } = this;
    if (isNode(key))
      key = key.clone(schema4);
    if (isNode(value))
      value = value.clone(schema4);
    return new _Pair(key, value);
  }
  toJSON(_, ctx) {
    const pair = ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
    return addPairToJSMap(ctx, pair, this);
  }
  toString(ctx, onComment, onChompKeep) {
    return ctx?.doc ? stringifyPair(this, ctx, onComment, onChompKeep) : JSON.stringify(this);
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyCollection.js
function stringifyCollection(collection, ctx, options) {
  const flow = ctx.inFlow ?? collection.flow;
  const stringify4 = flow ? stringifyFlowCollection : stringifyBlockCollection;
  return stringify4(collection, ctx, options);
}
function stringifyBlockCollection({ comment, items }, ctx, { blockItemPrefix, flowChars, itemIndent, onChompKeep, onComment }) {
  const { indent, options: { commentString } } = ctx;
  const itemCtx = Object.assign({}, ctx, { indent: itemIndent, type: null });
  let chompKeep = false;
  const lines = [];
  for (let i = 0; i < items.length; ++i) {
    const item = items[i];
    let comment2 = null;
    if (isNode(item)) {
      if (!chompKeep && item.spaceBefore)
        lines.push("");
      addCommentBefore(ctx, lines, item.commentBefore, chompKeep);
      if (item.comment)
        comment2 = item.comment;
    } else if (isPair(item)) {
      const ik = isNode(item.key) ? item.key : null;
      if (ik) {
        if (!chompKeep && ik.spaceBefore)
          lines.push("");
        addCommentBefore(ctx, lines, ik.commentBefore, chompKeep);
      }
    }
    chompKeep = false;
    let str2 = stringify(item, itemCtx, () => comment2 = null, () => chompKeep = true);
    if (comment2)
      str2 += lineComment(str2, itemIndent, commentString(comment2));
    if (chompKeep && comment2)
      chompKeep = false;
    lines.push(blockItemPrefix + str2);
  }
  let str;
  if (lines.length === 0) {
    str = flowChars.start + flowChars.end;
  } else {
    str = lines[0];
    for (let i = 1; i < lines.length; ++i) {
      const line = lines[i];
      str += line ? `
${indent}${line}` : "\n";
    }
  }
  if (comment) {
    str += "\n" + indentComment(commentString(comment), indent);
    if (onComment)
      onComment();
  } else if (chompKeep && onChompKeep)
    onChompKeep();
  return str;
}
function stringifyFlowCollection({ items }, ctx, { flowChars, itemIndent }) {
  const { indent, indentStep, flowCollectionPadding: fcPadding, options: { commentString } } = ctx;
  itemIndent += indentStep;
  const itemCtx = Object.assign({}, ctx, {
    indent: itemIndent,
    inFlow: true,
    type: null
  });
  let reqNewline = false;
  let linesAtValue = 0;
  const lines = [];
  for (let i = 0; i < items.length; ++i) {
    const item = items[i];
    let comment = null;
    if (isNode(item)) {
      if (item.spaceBefore)
        lines.push("");
      addCommentBefore(ctx, lines, item.commentBefore, false);
      if (item.comment)
        comment = item.comment;
    } else if (isPair(item)) {
      const ik = isNode(item.key) ? item.key : null;
      if (ik) {
        if (ik.spaceBefore)
          lines.push("");
        addCommentBefore(ctx, lines, ik.commentBefore, false);
        if (ik.comment)
          reqNewline = true;
      }
      const iv = isNode(item.value) ? item.value : null;
      if (iv) {
        if (iv.comment)
          comment = iv.comment;
        if (iv.commentBefore)
          reqNewline = true;
      } else if (item.value == null && ik?.comment) {
        comment = ik.comment;
      }
    }
    if (comment)
      reqNewline = true;
    let str = stringify(item, itemCtx, () => comment = null);
    reqNewline || (reqNewline = lines.length > linesAtValue || str.includes("\n"));
    if (i < items.length - 1) {
      str += ",";
    } else if (ctx.options.trailingComma) {
      if (ctx.options.lineWidth > 0) {
        reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str.length + 2) > ctx.options.lineWidth);
      }
      if (reqNewline) {
        str += ",";
      }
    }
    if (comment)
      str += lineComment(str, itemIndent, commentString(comment));
    lines.push(str);
    linesAtValue = lines.length;
  }
  const { start, end } = flowChars;
  if (lines.length === 0) {
    return start + end;
  } else {
    if (!reqNewline) {
      const len = lines.reduce((sum, line) => sum + line.length + 2, 2);
      reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth;
    }
    if (reqNewline) {
      let str = start;
      for (const line of lines)
        str += line ? `
${indentStep}${indent}${line}` : "\n";
      return `${str}
${indent}${end}`;
    } else {
      return `${start}${fcPadding}${lines.join(" ")}${fcPadding}${end}`;
    }
  }
}
function addCommentBefore({ indent, options: { commentString } }, lines, comment, chompKeep) {
  if (comment && chompKeep)
    comment = comment.replace(/^\n+/, "");
  if (comment) {
    const ic = indentComment(commentString(comment), indent);
    lines.push(ic.trimStart());
  }
}

// node_modules/yaml/browser/dist/nodes/YAMLMap.js
function findPair(items, key) {
  const k = isScalar(key) ? key.value : key;
  for (const it of items) {
    if (isPair(it)) {
      if (it.key === key || it.key === k)
        return it;
      if (isScalar(it.key) && it.key.value === k)
        return it;
    }
  }
  return void 0;
}
var YAMLMap = class extends Collection {
  static get tagName() {
    return "tag:yaml.org,2002:map";
  }
  constructor(schema4) {
    super(MAP, schema4);
    this.items = [];
  }
  /**
   * A generic collection parsing method that can be extended
   * to other node classes that inherit from YAMLMap
   */
  static from(schema4, obj, ctx) {
    const { keepUndefined, replacer } = ctx;
    const map2 = new this(schema4);
    const add = (key, value) => {
      if (typeof replacer === "function")
        value = replacer.call(obj, key, value);
      else if (Array.isArray(replacer) && !replacer.includes(key))
        return;
      if (value !== void 0 || keepUndefined)
        map2.items.push(createPair(key, value, ctx));
    };
    if (obj instanceof Map) {
      for (const [key, value] of obj)
        add(key, value);
    } else if (obj && typeof obj === "object") {
      for (const key of Object.keys(obj))
        add(key, obj[key]);
    }
    if (typeof schema4.sortMapEntries === "function") {
      map2.items.sort(schema4.sortMapEntries);
    }
    return map2;
  }
  /**
   * Adds a value to the collection.
   *
   * @param overwrite - If not set `true`, using a key that is already in the
   *   collection will throw. Otherwise, overwrites the previous value.
   */
  add(pair, overwrite) {
    let _pair;
    if (isPair(pair))
      _pair = pair;
    else if (!pair || typeof pair !== "object" || !("key" in pair)) {
      _pair = new Pair(pair, pair?.value);
    } else
      _pair = new Pair(pair.key, pair.value);
    const prev = findPair(this.items, _pair.key);
    const sortEntries = this.schema?.sortMapEntries;
    if (prev) {
      if (!overwrite)
        throw new Error(`Key ${_pair.key} already set`);
      if (isScalar(prev.value) && isScalarValue(_pair.value))
        prev.value.value = _pair.value;
      else
        prev.value = _pair.value;
    } else if (sortEntries) {
      const i = this.items.findIndex((item) => sortEntries(_pair, item) < 0);
      if (i === -1)
        this.items.push(_pair);
      else
        this.items.splice(i, 0, _pair);
    } else {
      this.items.push(_pair);
    }
  }
  delete(key) {
    const it = findPair(this.items, key);
    if (!it)
      return false;
    const del = this.items.splice(this.items.indexOf(it), 1);
    return del.length > 0;
  }
  get(key, keepScalar) {
    const it = findPair(this.items, key);
    const node = it?.value;
    return (!keepScalar && isScalar(node) ? node.value : node) ?? void 0;
  }
  has(key) {
    return !!findPair(this.items, key);
  }
  set(key, value) {
    this.add(new Pair(key, value), true);
  }
  /**
   * @param ctx - Conversion context, originally set in Document#toJS()
   * @param {Class} Type - If set, forces the returned collection type
   * @returns Instance of Type, Map, or Object
   */
  toJSON(_, ctx, Type) {
    const map2 = Type ? new Type() : ctx?.mapAsMap ? /* @__PURE__ */ new Map() : {};
    if (ctx?.onCreate)
      ctx.onCreate(map2);
    for (const item of this.items)
      addPairToJSMap(ctx, map2, item);
    return map2;
  }
  toString(ctx, onComment, onChompKeep) {
    if (!ctx)
      return JSON.stringify(this);
    for (const item of this.items) {
      if (!isPair(item))
        throw new Error(`Map items must all be pairs; found ${JSON.stringify(item)} instead`);
    }
    if (!ctx.allNullValues && this.hasAllNullValues(false))
      ctx = Object.assign({}, ctx, { allNullValues: true });
    return stringifyCollection(this, ctx, {
      blockItemPrefix: "",
      flowChars: { start: "{", end: "}" },
      itemIndent: ctx.indent || "",
      onChompKeep,
      onComment
    });
  }
};

// node_modules/yaml/browser/dist/schema/common/map.js
var map = {
  collection: "map",
  default: true,
  nodeClass: YAMLMap,
  tag: "tag:yaml.org,2002:map",
  resolve(map2, onError) {
    if (!isMap(map2))
      onError("Expected a mapping for this tag");
    return map2;
  },
  createNode: (schema4, obj, ctx) => YAMLMap.from(schema4, obj, ctx)
};

// node_modules/yaml/browser/dist/nodes/YAMLSeq.js
var YAMLSeq = class extends Collection {
  static get tagName() {
    return "tag:yaml.org,2002:seq";
  }
  constructor(schema4) {
    super(SEQ, schema4);
    this.items = [];
  }
  add(value) {
    this.items.push(value);
  }
  /**
   * Removes a value from the collection.
   *
   * `key` must contain a representation of an integer for this to succeed.
   * It may be wrapped in a `Scalar`.
   *
   * @returns `true` if the item was found and removed.
   */
  delete(key) {
    const idx = asItemIndex(key);
    if (typeof idx !== "number")
      return false;
    const del = this.items.splice(idx, 1);
    return del.length > 0;
  }
  get(key, keepScalar) {
    const idx = asItemIndex(key);
    if (typeof idx !== "number")
      return void 0;
    const it = this.items[idx];
    return !keepScalar && isScalar(it) ? it.value : it;
  }
  /**
   * Checks if the collection includes a value with the key `key`.
   *
   * `key` must contain a representation of an integer for this to succeed.
   * It may be wrapped in a `Scalar`.
   */
  has(key) {
    const idx = asItemIndex(key);
    return typeof idx === "number" && idx < this.items.length;
  }
  /**
   * Sets a value in this collection. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   *
   * If `key` does not contain a representation of an integer, this will throw.
   * It may be wrapped in a `Scalar`.
   */
  set(key, value) {
    const idx = asItemIndex(key);
    if (typeof idx !== "number")
      throw new Error(`Expected a valid index, not ${key}.`);
    const prev = this.items[idx];
    if (isScalar(prev) && isScalarValue(value))
      prev.value = value;
    else
      this.items[idx] = value;
  }
  toJSON(_, ctx) {
    const seq2 = [];
    if (ctx?.onCreate)
      ctx.onCreate(seq2);
    let i = 0;
    for (const item of this.items)
      seq2.push(toJS(item, String(i++), ctx));
    return seq2;
  }
  toString(ctx, onComment, onChompKeep) {
    if (!ctx)
      return JSON.stringify(this);
    return stringifyCollection(this, ctx, {
      blockItemPrefix: "- ",
      flowChars: { start: "[", end: "]" },
      itemIndent: (ctx.indent || "") + "  ",
      onChompKeep,
      onComment
    });
  }
  static from(schema4, obj, ctx) {
    const { replacer } = ctx;
    const seq2 = new this(schema4);
    if (obj && Symbol.iterator in Object(obj)) {
      let i = 0;
      for (let it of obj) {
        if (typeof replacer === "function") {
          const key = obj instanceof Set ? it : String(i++);
          it = replacer.call(obj, key, it);
        }
        seq2.items.push(createNode(it, void 0, ctx));
      }
    }
    return seq2;
  }
};
function asItemIndex(key) {
  let idx = isScalar(key) ? key.value : key;
  if (idx && typeof idx === "string")
    idx = Number(idx);
  return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
}

// node_modules/yaml/browser/dist/schema/common/seq.js
var seq = {
  collection: "seq",
  default: true,
  nodeClass: YAMLSeq,
  tag: "tag:yaml.org,2002:seq",
  resolve(seq2, onError) {
    if (!isSeq(seq2))
      onError("Expected a sequence for this tag");
    return seq2;
  },
  createNode: (schema4, obj, ctx) => YAMLSeq.from(schema4, obj, ctx)
};

// node_modules/yaml/browser/dist/schema/common/string.js
var string = {
  identify: (value) => typeof value === "string",
  default: true,
  tag: "tag:yaml.org,2002:str",
  resolve: (str) => str,
  stringify(item, ctx, onComment, onChompKeep) {
    ctx = Object.assign({ actualString: true }, ctx);
    return stringifyString(item, ctx, onComment, onChompKeep);
  }
};

// node_modules/yaml/browser/dist/schema/common/null.js
var nullTag = {
  identify: (value) => value == null,
  createNode: () => new Scalar(null),
  default: true,
  tag: "tag:yaml.org,2002:null",
  test: /^(?:~|[Nn]ull|NULL)?$/,
  resolve: () => new Scalar(null),
  stringify: ({ source }, ctx) => typeof source === "string" && nullTag.test.test(source) ? source : ctx.options.nullStr
};

// node_modules/yaml/browser/dist/schema/core/bool.js
var boolTag = {
  identify: (value) => typeof value === "boolean",
  default: true,
  tag: "tag:yaml.org,2002:bool",
  test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
  resolve: (str) => new Scalar(str[0] === "t" || str[0] === "T"),
  stringify({ source, value }, ctx) {
    if (source && boolTag.test.test(source)) {
      const sv = source[0] === "t" || source[0] === "T";
      if (value === sv)
        return source;
    }
    return value ? ctx.options.trueStr : ctx.options.falseStr;
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyNumber.js
function stringifyNumber({ format, minFractionDigits, tag, value }) {
  if (typeof value === "bigint")
    return String(value);
  const num = typeof value === "number" ? value : Number(value);
  if (!isFinite(num))
    return isNaN(num) ? ".nan" : num < 0 ? "-.inf" : ".inf";
  let n = Object.is(value, -0) ? "-0" : JSON.stringify(value);
  if (!format && minFractionDigits && (!tag || tag === "tag:yaml.org,2002:float") && /^-?\d/.test(n) && !n.includes("e")) {
    let i = n.indexOf(".");
    if (i < 0) {
      i = n.length;
      n += ".";
    }
    let d = minFractionDigits - (n.length - i - 1);
    while (d-- > 0)
      n += "0";
  }
  return n;
}

// node_modules/yaml/browser/dist/schema/core/float.js
var floatNaN = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
  resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
  stringify: stringifyNumber
};
var floatExp = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  format: "EXP",
  test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
  resolve: (str) => parseFloat(str),
  stringify(node) {
    const num = Number(node.value);
    return isFinite(num) ? num.toExponential() : stringifyNumber(node);
  }
};
var float = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/,
  resolve(str) {
    const node = new Scalar(parseFloat(str));
    const dot = str.indexOf(".");
    if (dot !== -1 && str[str.length - 1] === "0")
      node.minFractionDigits = str.length - dot - 1;
    return node;
  },
  stringify: stringifyNumber
};

// node_modules/yaml/browser/dist/schema/core/int.js
var intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
var intResolve = (str, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str.substring(offset), radix);
function intStringify(node, radix, prefix) {
  const { value } = node;
  if (intIdentify(value) && value >= 0)
    return prefix + value.toString(radix);
  return stringifyNumber(node);
}
var intOct = {
  identify: (value) => intIdentify(value) && value >= 0,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "OCT",
  test: /^0o[0-7]+$/,
  resolve: (str, _onError, opt) => intResolve(str, 2, 8, opt),
  stringify: (node) => intStringify(node, 8, "0o")
};
var int = {
  identify: intIdentify,
  default: true,
  tag: "tag:yaml.org,2002:int",
  test: /^[-+]?[0-9]+$/,
  resolve: (str, _onError, opt) => intResolve(str, 0, 10, opt),
  stringify: stringifyNumber
};
var intHex = {
  identify: (value) => intIdentify(value) && value >= 0,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "HEX",
  test: /^0x[0-9a-fA-F]+$/,
  resolve: (str, _onError, opt) => intResolve(str, 2, 16, opt),
  stringify: (node) => intStringify(node, 16, "0x")
};

// node_modules/yaml/browser/dist/schema/core/schema.js
var schema = [
  map,
  seq,
  string,
  nullTag,
  boolTag,
  intOct,
  int,
  intHex,
  floatNaN,
  floatExp,
  float
];

// node_modules/yaml/browser/dist/schema/json/schema.js
function intIdentify2(value) {
  return typeof value === "bigint" || Number.isInteger(value);
}
var stringifyJSON = ({ value }) => JSON.stringify(value);
var jsonScalars = [
  {
    identify: (value) => typeof value === "string",
    default: true,
    tag: "tag:yaml.org,2002:str",
    resolve: (str) => str,
    stringify: stringifyJSON
  },
  {
    identify: (value) => value == null,
    createNode: () => new Scalar(null),
    default: true,
    tag: "tag:yaml.org,2002:null",
    test: /^null$/,
    resolve: () => null,
    stringify: stringifyJSON
  },
  {
    identify: (value) => typeof value === "boolean",
    default: true,
    tag: "tag:yaml.org,2002:bool",
    test: /^true$|^false$/,
    resolve: (str) => str === "true",
    stringify: stringifyJSON
  },
  {
    identify: intIdentify2,
    default: true,
    tag: "tag:yaml.org,2002:int",
    test: /^-?(?:0|[1-9][0-9]*)$/,
    resolve: (str, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str) : parseInt(str, 10),
    stringify: ({ value }) => intIdentify2(value) ? value.toString() : JSON.stringify(value)
  },
  {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
    resolve: (str) => parseFloat(str),
    stringify: stringifyJSON
  }
];
var jsonError = {
  default: true,
  tag: "",
  test: /^/,
  resolve(str, onError) {
    onError(`Unresolved plain scalar ${JSON.stringify(str)}`);
    return str;
  }
};
var schema2 = [map, seq].concat(jsonScalars, jsonError);

// node_modules/yaml/browser/dist/schema/yaml-1.1/binary.js
var binary = {
  identify: (value) => value instanceof Uint8Array,
  // Buffer inherits from Uint8Array
  default: false,
  tag: "tag:yaml.org,2002:binary",
  /**
   * Returns a Buffer in node and an Uint8Array in browsers
   *
   * To use the resulting buffer as an image, you'll want to do something like:
   *
   *   const blob = new Blob([buffer], { type: 'image/jpeg' })
   *   document.querySelector('#photo').src = URL.createObjectURL(blob)
   */
  resolve(src, onError) {
    if (typeof atob === "function") {
      const str = atob(src.replace(/[\n\r]/g, ""));
      const buffer = new Uint8Array(str.length);
      for (let i = 0; i < str.length; ++i)
        buffer[i] = str.charCodeAt(i);
      return buffer;
    } else {
      onError("This environment does not support reading binary tags; either Buffer or atob is required");
      return src;
    }
  },
  stringify({ comment, type, value }, ctx, onComment, onChompKeep) {
    if (!value)
      return "";
    const buf = value;
    let str;
    if (typeof btoa === "function") {
      let s = "";
      for (let i = 0; i < buf.length; ++i)
        s += String.fromCharCode(buf[i]);
      str = btoa(s);
    } else {
      throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
    }
    type ?? (type = Scalar.BLOCK_LITERAL);
    if (type !== Scalar.QUOTE_DOUBLE) {
      const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
      const n = Math.ceil(str.length / lineWidth);
      const lines = new Array(n);
      for (let i = 0, o = 0; i < n; ++i, o += lineWidth) {
        lines[i] = str.substr(o, lineWidth);
      }
      str = lines.join(type === Scalar.BLOCK_LITERAL ? "\n" : " ");
    }
    return stringifyString({ comment, type, value: str }, ctx, onComment, onChompKeep);
  }
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/pairs.js
function resolvePairs(seq2, onError) {
  if (isSeq(seq2)) {
    for (let i = 0; i < seq2.items.length; ++i) {
      let item = seq2.items[i];
      if (isPair(item))
        continue;
      else if (isMap(item)) {
        if (item.items.length > 1)
          onError("Each pair must have its own sequence indicator");
        const pair = item.items[0] || new Pair(new Scalar(null));
        if (item.commentBefore)
          pair.key.commentBefore = pair.key.commentBefore ? `${item.commentBefore}
${pair.key.commentBefore}` : item.commentBefore;
        if (item.comment) {
          const cn = pair.value ?? pair.key;
          cn.comment = cn.comment ? `${item.comment}
${cn.comment}` : item.comment;
        }
        item = pair;
      }
      seq2.items[i] = isPair(item) ? item : new Pair(item);
    }
  } else
    onError("Expected a sequence for this tag");
  return seq2;
}
function createPairs(schema4, iterable, ctx) {
  const { replacer } = ctx;
  const pairs2 = new YAMLSeq(schema4);
  pairs2.tag = "tag:yaml.org,2002:pairs";
  let i = 0;
  if (iterable && Symbol.iterator in Object(iterable))
    for (let it of iterable) {
      if (typeof replacer === "function")
        it = replacer.call(iterable, String(i++), it);
      let key, value;
      if (Array.isArray(it)) {
        if (it.length === 2) {
          key = it[0];
          value = it[1];
        } else
          throw new TypeError(`Expected [key, value] tuple: ${it}`);
      } else if (it && it instanceof Object) {
        const keys = Object.keys(it);
        if (keys.length === 1) {
          key = keys[0];
          value = it[key];
        } else {
          throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
        }
      } else {
        key = it;
      }
      pairs2.items.push(createPair(key, value, ctx));
    }
  return pairs2;
}
var pairs = {
  collection: "seq",
  default: false,
  tag: "tag:yaml.org,2002:pairs",
  resolve: resolvePairs,
  createNode: createPairs
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/omap.js
var YAMLOMap = class _YAMLOMap extends YAMLSeq {
  constructor() {
    super();
    this.add = YAMLMap.prototype.add.bind(this);
    this.delete = YAMLMap.prototype.delete.bind(this);
    this.get = YAMLMap.prototype.get.bind(this);
    this.has = YAMLMap.prototype.has.bind(this);
    this.set = YAMLMap.prototype.set.bind(this);
    this.tag = _YAMLOMap.tag;
  }
  /**
   * If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
   * but TypeScript won't allow widening the signature of a child method.
   */
  toJSON(_, ctx) {
    if (!ctx)
      return super.toJSON(_);
    const map2 = /* @__PURE__ */ new Map();
    if (ctx?.onCreate)
      ctx.onCreate(map2);
    for (const pair of this.items) {
      let key, value;
      if (isPair(pair)) {
        key = toJS(pair.key, "", ctx);
        value = toJS(pair.value, key, ctx);
      } else {
        key = toJS(pair, "", ctx);
      }
      if (map2.has(key))
        throw new Error("Ordered maps must not include duplicate keys");
      map2.set(key, value);
    }
    return map2;
  }
  static from(schema4, iterable, ctx) {
    const pairs2 = createPairs(schema4, iterable, ctx);
    const omap2 = new this();
    omap2.items = pairs2.items;
    return omap2;
  }
};
YAMLOMap.tag = "tag:yaml.org,2002:omap";
var omap = {
  collection: "seq",
  identify: (value) => value instanceof Map,
  nodeClass: YAMLOMap,
  default: false,
  tag: "tag:yaml.org,2002:omap",
  resolve(seq2, onError) {
    const pairs2 = resolvePairs(seq2, onError);
    const seenKeys = [];
    for (const { key } of pairs2.items) {
      if (isScalar(key)) {
        if (seenKeys.includes(key.value)) {
          onError(`Ordered maps must not include duplicate keys: ${key.value}`);
        } else {
          seenKeys.push(key.value);
        }
      }
    }
    return Object.assign(new YAMLOMap(), pairs2);
  },
  createNode: (schema4, iterable, ctx) => YAMLOMap.from(schema4, iterable, ctx)
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/bool.js
function boolStringify({ value, source }, ctx) {
  const boolObj = value ? trueTag : falseTag;
  if (source && boolObj.test.test(source))
    return source;
  return value ? ctx.options.trueStr : ctx.options.falseStr;
}
var trueTag = {
  identify: (value) => value === true,
  default: true,
  tag: "tag:yaml.org,2002:bool",
  test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
  resolve: () => new Scalar(true),
  stringify: boolStringify
};
var falseTag = {
  identify: (value) => value === false,
  default: true,
  tag: "tag:yaml.org,2002:bool",
  test: /^(?:N|n|[Nn]o|NO|[Ff]alse|FALSE|[Oo]ff|OFF)$/,
  resolve: () => new Scalar(false),
  stringify: boolStringify
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/float.js
var floatNaN2 = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
  resolve: (str) => str.slice(-3).toLowerCase() === "nan" ? NaN : str[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
  stringify: stringifyNumber
};
var floatExp2 = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  format: "EXP",
  test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
  resolve: (str) => parseFloat(str.replace(/_/g, "")),
  stringify(node) {
    const num = Number(node.value);
    return isFinite(num) ? num.toExponential() : stringifyNumber(node);
  }
};
var float2 = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  test: /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*$/,
  resolve(str) {
    const node = new Scalar(parseFloat(str.replace(/_/g, "")));
    const dot = str.indexOf(".");
    if (dot !== -1) {
      const f = str.substring(dot + 1).replace(/_/g, "");
      if (f[f.length - 1] === "0")
        node.minFractionDigits = f.length;
    }
    return node;
  },
  stringify: stringifyNumber
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/int.js
var intIdentify3 = (value) => typeof value === "bigint" || Number.isInteger(value);
function intResolve2(str, offset, radix, { intAsBigInt }) {
  const sign = str[0];
  if (sign === "-" || sign === "+")
    offset += 1;
  str = str.substring(offset).replace(/_/g, "");
  if (intAsBigInt) {
    switch (radix) {
      case 2:
        str = `0b${str}`;
        break;
      case 8:
        str = `0o${str}`;
        break;
      case 16:
        str = `0x${str}`;
        break;
    }
    const n2 = BigInt(str);
    return sign === "-" ? BigInt(-1) * n2 : n2;
  }
  const n = parseInt(str, radix);
  return sign === "-" ? -1 * n : n;
}
function intStringify2(node, radix, prefix) {
  const { value } = node;
  if (intIdentify3(value)) {
    const str = value.toString(radix);
    return value < 0 ? "-" + prefix + str.substr(1) : prefix + str;
  }
  return stringifyNumber(node);
}
var intBin = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "BIN",
  test: /^[-+]?0b[0-1_]+$/,
  resolve: (str, _onError, opt) => intResolve2(str, 2, 2, opt),
  stringify: (node) => intStringify2(node, 2, "0b")
};
var intOct2 = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "OCT",
  test: /^[-+]?0[0-7_]+$/,
  resolve: (str, _onError, opt) => intResolve2(str, 1, 8, opt),
  stringify: (node) => intStringify2(node, 8, "0")
};
var int2 = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  test: /^[-+]?[0-9][0-9_]*$/,
  resolve: (str, _onError, opt) => intResolve2(str, 0, 10, opt),
  stringify: stringifyNumber
};
var intHex2 = {
  identify: intIdentify3,
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "HEX",
  test: /^[-+]?0x[0-9a-fA-F_]+$/,
  resolve: (str, _onError, opt) => intResolve2(str, 2, 16, opt),
  stringify: (node) => intStringify2(node, 16, "0x")
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/set.js
var YAMLSet = class _YAMLSet extends YAMLMap {
  constructor(schema4) {
    super(schema4);
    this.tag = _YAMLSet.tag;
  }
  add(key) {
    let pair;
    if (isPair(key))
      pair = key;
    else if (key && typeof key === "object" && "key" in key && "value" in key && key.value === null)
      pair = new Pair(key.key, null);
    else
      pair = new Pair(key, null);
    const prev = findPair(this.items, pair.key);
    if (!prev)
      this.items.push(pair);
  }
  /**
   * If `keepPair` is `true`, returns the Pair matching `key`.
   * Otherwise, returns the value of that Pair's key.
   */
  get(key, keepPair) {
    const pair = findPair(this.items, key);
    return !keepPair && isPair(pair) ? isScalar(pair.key) ? pair.key.value : pair.key : pair;
  }
  set(key, value) {
    if (typeof value !== "boolean")
      throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
    const prev = findPair(this.items, key);
    if (prev && !value) {
      this.items.splice(this.items.indexOf(prev), 1);
    } else if (!prev && value) {
      this.items.push(new Pair(key));
    }
  }
  toJSON(_, ctx) {
    return super.toJSON(_, ctx, Set);
  }
  toString(ctx, onComment, onChompKeep) {
    if (!ctx)
      return JSON.stringify(this);
    if (this.hasAllNullValues(true))
      return super.toString(Object.assign({}, ctx, { allNullValues: true }), onComment, onChompKeep);
    else
      throw new Error("Set items must all have null values");
  }
  static from(schema4, iterable, ctx) {
    const { replacer } = ctx;
    const set2 = new this(schema4);
    if (iterable && Symbol.iterator in Object(iterable))
      for (let value of iterable) {
        if (typeof replacer === "function")
          value = replacer.call(iterable, value, value);
        set2.items.push(createPair(value, null, ctx));
      }
    return set2;
  }
};
YAMLSet.tag = "tag:yaml.org,2002:set";
var set = {
  collection: "map",
  identify: (value) => value instanceof Set,
  nodeClass: YAMLSet,
  default: false,
  tag: "tag:yaml.org,2002:set",
  createNode: (schema4, iterable, ctx) => YAMLSet.from(schema4, iterable, ctx),
  resolve(map2, onError) {
    if (isMap(map2)) {
      if (map2.hasAllNullValues(true))
        return Object.assign(new YAMLSet(), map2);
      else
        onError("Set items must all have null values");
    } else
      onError("Expected a mapping for this tag");
    return map2;
  }
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/timestamp.js
function parseSexagesimal(str, asBigInt) {
  const sign = str[0];
  const parts = sign === "-" || sign === "+" ? str.substring(1) : str;
  const num = (n) => asBigInt ? BigInt(n) : Number(n);
  const res = parts.replace(/_/g, "").split(":").reduce((res2, p) => res2 * num(60) + num(p), num(0));
  return sign === "-" ? num(-1) * res : res;
}
function stringifySexagesimal(node) {
  let { value } = node;
  let num = (n) => n;
  if (typeof value === "bigint")
    num = (n) => BigInt(n);
  else if (isNaN(value) || !isFinite(value))
    return stringifyNumber(node);
  let sign = "";
  if (value < 0) {
    sign = "-";
    value *= num(-1);
  }
  const _60 = num(60);
  const parts = [value % _60];
  if (value < 60) {
    parts.unshift(0);
  } else {
    value = (value - parts[0]) / _60;
    parts.unshift(value % _60);
    if (value >= 60) {
      value = (value - parts[0]) / _60;
      parts.unshift(value);
    }
  }
  return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
}
var intTime = {
  identify: (value) => typeof value === "bigint" || Number.isInteger(value),
  default: true,
  tag: "tag:yaml.org,2002:int",
  format: "TIME",
  test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
  resolve: (str, _onError, { intAsBigInt }) => parseSexagesimal(str, intAsBigInt),
  stringify: stringifySexagesimal
};
var floatTime = {
  identify: (value) => typeof value === "number",
  default: true,
  tag: "tag:yaml.org,2002:float",
  format: "TIME",
  test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
  resolve: (str) => parseSexagesimal(str, false),
  stringify: stringifySexagesimal
};
var timestamp = {
  identify: (value) => value instanceof Date,
  default: true,
  tag: "tag:yaml.org,2002:timestamp",
  // If the time zone is omitted, the timestamp is assumed to be specified in UTC. The time part
  // may be omitted altogether, resulting in a date format. In such a case, the time part is
  // assumed to be 00:00:00Z (start of day, UTC).
  test: RegExp("^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?:(?:t|T|[ \\t]+)([0-9]{1,2}):([0-9]{1,2}):([0-9]{1,2}(\\.[0-9]+)?)(?:[ \\t]*(Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?$"),
  resolve(str) {
    const match = str.match(timestamp.test);
    if (!match)
      throw new Error("!!timestamp expects a date, starting with yyyy-mm-dd");
    const [, year, month, day, hour, minute, second] = match.map(Number);
    const millisec = match[7] ? Number((match[7] + "00").substr(1, 3)) : 0;
    let date = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0, millisec);
    const tz = match[8];
    if (tz && tz !== "Z") {
      let d = parseSexagesimal(tz, false);
      if (Math.abs(d) < 30)
        d *= 60;
      date -= 6e4 * d;
    }
    return new Date(date);
  },
  stringify: ({ value }) => value?.toISOString().replace(/(T00:00:00)?\.000Z$/, "") ?? ""
};

// node_modules/yaml/browser/dist/schema/yaml-1.1/schema.js
var schema3 = [
  map,
  seq,
  string,
  nullTag,
  trueTag,
  falseTag,
  intBin,
  intOct2,
  int2,
  intHex2,
  floatNaN2,
  floatExp2,
  float2,
  binary,
  merge,
  omap,
  pairs,
  set,
  intTime,
  floatTime,
  timestamp
];

// node_modules/yaml/browser/dist/schema/tags.js
var schemas = /* @__PURE__ */ new Map([
  ["core", schema],
  ["failsafe", [map, seq, string]],
  ["json", schema2],
  ["yaml11", schema3],
  ["yaml-1.1", schema3]
]);
var tagsByName = {
  binary,
  bool: boolTag,
  float,
  floatExp,
  floatNaN,
  floatTime,
  int,
  intHex,
  intOct,
  intTime,
  map,
  merge,
  null: nullTag,
  omap,
  pairs,
  seq,
  set,
  timestamp
};
var coreKnownTags = {
  "tag:yaml.org,2002:binary": binary,
  "tag:yaml.org,2002:merge": merge,
  "tag:yaml.org,2002:omap": omap,
  "tag:yaml.org,2002:pairs": pairs,
  "tag:yaml.org,2002:set": set,
  "tag:yaml.org,2002:timestamp": timestamp
};
function getTags(customTags, schemaName, addMergeTag) {
  const schemaTags = schemas.get(schemaName);
  if (schemaTags && !customTags) {
    return addMergeTag && !schemaTags.includes(merge) ? schemaTags.concat(merge) : schemaTags.slice();
  }
  let tags = schemaTags;
  if (!tags) {
    if (Array.isArray(customTags))
      tags = [];
    else {
      const keys = Array.from(schemas.keys()).filter((key) => key !== "yaml11").map((key) => JSON.stringify(key)).join(", ");
      throw new Error(`Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`);
    }
  }
  if (Array.isArray(customTags)) {
    for (const tag of customTags)
      tags = tags.concat(tag);
  } else if (typeof customTags === "function") {
    tags = customTags(tags.slice());
  }
  if (addMergeTag)
    tags = tags.concat(merge);
  return tags.reduce((tags2, tag) => {
    const tagObj = typeof tag === "string" ? tagsByName[tag] : tag;
    if (!tagObj) {
      const tagName = JSON.stringify(tag);
      const keys = Object.keys(tagsByName).map((key) => JSON.stringify(key)).join(", ");
      throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`);
    }
    if (!tags2.includes(tagObj))
      tags2.push(tagObj);
    return tags2;
  }, []);
}

// node_modules/yaml/browser/dist/schema/Schema.js
var sortMapEntriesByKey = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
var Schema = class _Schema {
  constructor({ compat, customTags, merge: merge2, resolveKnownTags, schema: schema4, sortMapEntries, toStringDefaults }) {
    this.compat = Array.isArray(compat) ? getTags(compat, "compat") : compat ? getTags(null, compat) : null;
    this.name = typeof schema4 === "string" && schema4 || "core";
    this.knownTags = resolveKnownTags ? coreKnownTags : {};
    this.tags = getTags(customTags, this.name, merge2);
    this.toStringOptions = toStringDefaults ?? null;
    Object.defineProperty(this, MAP, { value: map });
    Object.defineProperty(this, SCALAR, { value: string });
    Object.defineProperty(this, SEQ, { value: seq });
    this.sortMapEntries = typeof sortMapEntries === "function" ? sortMapEntries : sortMapEntries === true ? sortMapEntriesByKey : null;
  }
  clone() {
    const copy = Object.create(_Schema.prototype, Object.getOwnPropertyDescriptors(this));
    copy.tags = this.tags.slice();
    return copy;
  }
};

// node_modules/yaml/browser/dist/stringify/stringifyDocument.js
function stringifyDocument(doc, options) {
  const lines = [];
  let hasDirectives = options.directives === true;
  if (options.directives !== false && doc.directives) {
    const dir = doc.directives.toString(doc);
    if (dir) {
      lines.push(dir);
      hasDirectives = true;
    } else if (doc.directives.docStart)
      hasDirectives = true;
  }
  if (hasDirectives)
    lines.push("---");
  const ctx = createStringifyContext(doc, options);
  const { commentString } = ctx.options;
  if (doc.commentBefore) {
    if (lines.length !== 1)
      lines.unshift("");
    const cs = commentString(doc.commentBefore);
    lines.unshift(indentComment(cs, ""));
  }
  let chompKeep = false;
  let contentComment = null;
  if (doc.contents) {
    if (isNode(doc.contents)) {
      if (doc.contents.spaceBefore && hasDirectives)
        lines.push("");
      if (doc.contents.commentBefore) {
        const cs = commentString(doc.contents.commentBefore);
        lines.push(indentComment(cs, ""));
      }
      ctx.forceBlockIndent = !!doc.comment;
      contentComment = doc.contents.comment;
    }
    const onChompKeep = contentComment ? void 0 : () => chompKeep = true;
    let body = stringify(doc.contents, ctx, () => contentComment = null, onChompKeep);
    if (contentComment)
      body += lineComment(body, "", commentString(contentComment));
    if ((body[0] === "|" || body[0] === ">") && lines[lines.length - 1] === "---") {
      lines[lines.length - 1] = `--- ${body}`;
    } else
      lines.push(body);
  } else {
    lines.push(stringify(doc.contents, ctx));
  }
  if (doc.directives?.docEnd) {
    if (doc.comment) {
      const cs = commentString(doc.comment);
      if (cs.includes("\n")) {
        lines.push("...");
        lines.push(indentComment(cs, ""));
      } else {
        lines.push(`... ${cs}`);
      }
    } else {
      lines.push("...");
    }
  } else {
    let dc = doc.comment;
    if (dc && chompKeep)
      dc = dc.replace(/^\n+/, "");
    if (dc) {
      if ((!chompKeep || contentComment) && lines[lines.length - 1] !== "")
        lines.push("");
      lines.push(indentComment(commentString(dc), ""));
    }
  }
  return lines.join("\n") + "\n";
}

// node_modules/yaml/browser/dist/doc/Document.js
var Document = class _Document {
  constructor(value, replacer, options) {
    this.commentBefore = null;
    this.comment = null;
    this.errors = [];
    this.warnings = [];
    Object.defineProperty(this, NODE_TYPE, { value: DOC });
    let _replacer = null;
    if (typeof replacer === "function" || Array.isArray(replacer)) {
      _replacer = replacer;
    } else if (options === void 0 && replacer) {
      options = replacer;
      replacer = void 0;
    }
    const opt = Object.assign({
      intAsBigInt: false,
      keepSourceTokens: false,
      logLevel: "warn",
      prettyErrors: true,
      strict: true,
      stringKeys: false,
      uniqueKeys: true,
      version: "1.2"
    }, options);
    this.options = opt;
    let { version } = opt;
    if (options?._directives) {
      this.directives = options._directives.atDocument();
      if (this.directives.yaml.explicit)
        version = this.directives.yaml.version;
    } else
      this.directives = new Directives({ version });
    this.setSchema(version, options);
    this.contents = value === void 0 ? null : this.createNode(value, _replacer, options);
  }
  /**
   * Create a deep copy of this Document and its contents.
   *
   * Custom Node values that inherit from `Object` still refer to their original instances.
   */
  clone() {
    const copy = Object.create(_Document.prototype, {
      [NODE_TYPE]: { value: DOC }
    });
    copy.commentBefore = this.commentBefore;
    copy.comment = this.comment;
    copy.errors = this.errors.slice();
    copy.warnings = this.warnings.slice();
    copy.options = Object.assign({}, this.options);
    if (this.directives)
      copy.directives = this.directives.clone();
    copy.schema = this.schema.clone();
    copy.contents = isNode(this.contents) ? this.contents.clone(copy.schema) : this.contents;
    if (this.range)
      copy.range = this.range.slice();
    return copy;
  }
  /** Adds a value to the document. */
  add(value) {
    if (assertCollection(this.contents))
      this.contents.add(value);
  }
  /** Adds a value to the document. */
  addIn(path, value) {
    if (assertCollection(this.contents))
      this.contents.addIn(path, value);
  }
  /**
   * Create a new `Alias` node, ensuring that the target `node` has the required anchor.
   *
   * If `node` already has an anchor, `name` is ignored.
   * Otherwise, the `node.anchor` value will be set to `name`,
   * or if an anchor with that name is already present in the document,
   * `name` will be used as a prefix for a new unique anchor.
   * If `name` is undefined, the generated anchor will use 'a' as a prefix.
   */
  createAlias(node, name) {
    if (!node.anchor) {
      const prev = anchorNames(this);
      node.anchor = // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      !name || prev.has(name) ? findNewAnchor(name || "a", prev) : name;
    }
    return new Alias(node.anchor);
  }
  createNode(value, replacer, options) {
    let _replacer = void 0;
    if (typeof replacer === "function") {
      value = replacer.call({ "": value }, "", value);
      _replacer = replacer;
    } else if (Array.isArray(replacer)) {
      const keyToStr = (v) => typeof v === "number" || v instanceof String || v instanceof Number;
      const asStr = replacer.filter(keyToStr).map(String);
      if (asStr.length > 0)
        replacer = replacer.concat(asStr);
      _replacer = replacer;
    } else if (options === void 0 && replacer) {
      options = replacer;
      replacer = void 0;
    }
    const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options ?? {};
    const { onAnchor, setAnchors, sourceObjects } = createNodeAnchors(
      this,
      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
      anchorPrefix || "a"
    );
    const ctx = {
      aliasDuplicateObjects: aliasDuplicateObjects ?? true,
      keepUndefined: keepUndefined ?? false,
      onAnchor,
      onTagObj,
      replacer: _replacer,
      schema: this.schema,
      sourceObjects
    };
    const node = createNode(value, tag, ctx);
    if (flow && isCollection(node))
      node.flow = true;
    setAnchors();
    return node;
  }
  /**
   * Convert a key and a value into a `Pair` using the current schema,
   * recursively wrapping all values as `Scalar` or `Collection` nodes.
   */
  createPair(key, value, options = {}) {
    const k = this.createNode(key, null, options);
    const v = this.createNode(value, null, options);
    return new Pair(k, v);
  }
  /**
   * Removes a value from the document.
   * @returns `true` if the item was found and removed.
   */
  delete(key) {
    return assertCollection(this.contents) ? this.contents.delete(key) : false;
  }
  /**
   * Removes a value from the document.
   * @returns `true` if the item was found and removed.
   */
  deleteIn(path) {
    if (isEmptyPath(path)) {
      if (this.contents == null)
        return false;
      this.contents = null;
      return true;
    }
    return assertCollection(this.contents) ? this.contents.deleteIn(path) : false;
  }
  /**
   * Returns item at `key`, or `undefined` if not found. By default unwraps
   * scalar values from their surrounding node; to disable set `keepScalar` to
   * `true` (collections are always returned intact).
   */
  get(key, keepScalar) {
    return isCollection(this.contents) ? this.contents.get(key, keepScalar) : void 0;
  }
  /**
   * Returns item at `path`, or `undefined` if not found. By default unwraps
   * scalar values from their surrounding node; to disable set `keepScalar` to
   * `true` (collections are always returned intact).
   */
  getIn(path, keepScalar) {
    if (isEmptyPath(path))
      return !keepScalar && isScalar(this.contents) ? this.contents.value : this.contents;
    return isCollection(this.contents) ? this.contents.getIn(path, keepScalar) : void 0;
  }
  /**
   * Checks if the document includes a value with the key `key`.
   */
  has(key) {
    return isCollection(this.contents) ? this.contents.has(key) : false;
  }
  /**
   * Checks if the document includes a value at `path`.
   */
  hasIn(path) {
    if (isEmptyPath(path))
      return this.contents !== void 0;
    return isCollection(this.contents) ? this.contents.hasIn(path) : false;
  }
  /**
   * Sets a value in this document. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   */
  set(key, value) {
    if (this.contents == null) {
      this.contents = collectionFromPath(this.schema, [key], value);
    } else if (assertCollection(this.contents)) {
      this.contents.set(key, value);
    }
  }
  /**
   * Sets a value in this document. For `!!set`, `value` needs to be a
   * boolean to add/remove the item from the set.
   */
  setIn(path, value) {
    if (isEmptyPath(path)) {
      this.contents = value;
    } else if (this.contents == null) {
      this.contents = collectionFromPath(this.schema, Array.from(path), value);
    } else if (assertCollection(this.contents)) {
      this.contents.setIn(path, value);
    }
  }
  /**
   * Change the YAML version and schema used by the document.
   * A `null` version disables support for directives, explicit tags, anchors, and aliases.
   * It also requires the `schema` option to be given as a `Schema` instance value.
   *
   * Overrides all previously set schema options.
   */
  setSchema(version, options = {}) {
    if (typeof version === "number")
      version = String(version);
    let opt;
    switch (version) {
      case "1.1":
        if (this.directives)
          this.directives.yaml.version = "1.1";
        else
          this.directives = new Directives({ version: "1.1" });
        opt = { resolveKnownTags: false, schema: "yaml-1.1" };
        break;
      case "1.2":
      case "next":
        if (this.directives)
          this.directives.yaml.version = version;
        else
          this.directives = new Directives({ version });
        opt = { resolveKnownTags: true, schema: "core" };
        break;
      case null:
        if (this.directives)
          delete this.directives;
        opt = null;
        break;
      default: {
        const sv = JSON.stringify(version);
        throw new Error(`Expected '1.1', '1.2' or null as first argument, but found: ${sv}`);
      }
    }
    if (options.schema instanceof Object)
      this.schema = options.schema;
    else if (opt)
      this.schema = new Schema(Object.assign(opt, options));
    else
      throw new Error(`With a null YAML version, the { schema: Schema } option is required`);
  }
  // json & jsonArg are only used from toJSON()
  toJS({ json, jsonArg, mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
    const ctx = {
      anchors: /* @__PURE__ */ new Map(),
      doc: this,
      keep: !json,
      mapAsMap: mapAsMap === true,
      mapKeyWarned: false,
      maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
    };
    const res = toJS(this.contents, jsonArg ?? "", ctx);
    if (typeof onAnchor === "function")
      for (const { count, res: res2 } of ctx.anchors.values())
        onAnchor(res2, count);
    return typeof reviver === "function" ? applyReviver(reviver, { "": res }, "", res) : res;
  }
  /**
   * A JSON representation of the document `contents`.
   *
   * @param jsonArg Used by `JSON.stringify` to indicate the array index or
   *   property name.
   */
  toJSON(jsonArg, onAnchor) {
    return this.toJS({ json: true, jsonArg, mapAsMap: false, onAnchor });
  }
  /** A YAML representation of the document. */
  toString(options = {}) {
    if (this.errors.length > 0)
      throw new Error("Document with errors cannot be stringified");
    if ("indent" in options && (!Number.isInteger(options.indent) || Number(options.indent) <= 0)) {
      const s = JSON.stringify(options.indent);
      throw new Error(`"indent" option must be a positive integer, not ${s}`);
    }
    return stringifyDocument(this, options);
  }
};
function assertCollection(contents) {
  if (isCollection(contents))
    return true;
  throw new Error("Expected a YAML collection as document contents");
}

// node_modules/yaml/browser/dist/errors.js
var YAMLError = class extends Error {
  constructor(name, pos, code, message) {
    super();
    this.name = name;
    this.code = code;
    this.message = message;
    this.pos = pos;
  }
};
var YAMLParseError = class extends YAMLError {
  constructor(pos, code, message) {
    super("YAMLParseError", pos, code, message);
  }
};
var YAMLWarning = class extends YAMLError {
  constructor(pos, code, message) {
    super("YAMLWarning", pos, code, message);
  }
};
var prettifyError = (src, lc) => (error) => {
  if (error.pos[0] === -1)
    return;
  error.linePos = error.pos.map((pos) => lc.linePos(pos));
  const { line, col } = error.linePos[0];
  error.message += ` at line ${line}, column ${col}`;
  let ci = col - 1;
  let lineStr = src.substring(lc.lineStarts[line - 1], lc.lineStarts[line]).replace(/[\n\r]+$/, "");
  if (ci >= 60 && lineStr.length > 80) {
    const trimStart = Math.min(ci - 39, lineStr.length - 79);
    lineStr = "\u2026" + lineStr.substring(trimStart);
    ci -= trimStart - 1;
  }
  if (lineStr.length > 80)
    lineStr = lineStr.substring(0, 79) + "\u2026";
  if (line > 1 && /^ *$/.test(lineStr.substring(0, ci))) {
    let prev = src.substring(lc.lineStarts[line - 2], lc.lineStarts[line - 1]);
    if (prev.length > 80)
      prev = prev.substring(0, 79) + "\u2026\n";
    lineStr = prev + lineStr;
  }
  if (/[^ ]/.test(lineStr)) {
    let count = 1;
    const end = error.linePos[1];
    if (end?.line === line && end.col > col) {
      count = Math.max(1, Math.min(end.col - col, 80 - ci));
    }
    const pointer = " ".repeat(ci) + "^".repeat(count);
    error.message += `:

${lineStr}
${pointer}
`;
  }
};

// node_modules/yaml/browser/dist/compose/resolve-props.js
function resolveProps(tokens, { flow, indicator, next, offset, onError, parentIndent, startOnNewline }) {
  let spaceBefore = false;
  let atNewline = startOnNewline;
  let hasSpace = startOnNewline;
  let comment = "";
  let commentSep = "";
  let hasNewline = false;
  let reqSpace = false;
  let tab = null;
  let anchor = null;
  let tag = null;
  let newlineAfterProp = null;
  let comma = null;
  let found = null;
  let start = null;
  for (const token of tokens) {
    if (reqSpace) {
      if (token.type !== "space" && token.type !== "newline" && token.type !== "comma")
        onError(token.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
      reqSpace = false;
    }
    if (tab) {
      if (atNewline && token.type !== "comment" && token.type !== "newline") {
        onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
      }
      tab = null;
    }
    switch (token.type) {
      case "space":
        if (!flow && (indicator !== "doc-start" || next?.type !== "flow-collection") && token.source.includes("	")) {
          tab = token;
        }
        hasSpace = true;
        break;
      case "comment": {
        if (!hasSpace)
          onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
        const cb = token.source.substring(1) || " ";
        if (!comment)
          comment = cb;
        else
          comment += commentSep + cb;
        commentSep = "";
        atNewline = false;
        break;
      }
      case "newline":
        if (atNewline) {
          if (comment)
            comment += token.source;
          else if (!found || indicator !== "seq-item-ind")
            spaceBefore = true;
        } else
          commentSep += token.source;
        atNewline = true;
        hasNewline = true;
        if (anchor || tag)
          newlineAfterProp = token;
        hasSpace = true;
        break;
      case "anchor":
        if (anchor)
          onError(token, "MULTIPLE_ANCHORS", "A node can have at most one anchor");
        if (token.source.endsWith(":"))
          onError(token.offset + token.source.length - 1, "BAD_ALIAS", "Anchor ending in : is ambiguous", true);
        anchor = token;
        start ?? (start = token.offset);
        atNewline = false;
        hasSpace = false;
        reqSpace = true;
        break;
      case "tag": {
        if (tag)
          onError(token, "MULTIPLE_TAGS", "A node can have at most one tag");
        tag = token;
        start ?? (start = token.offset);
        atNewline = false;
        hasSpace = false;
        reqSpace = true;
        break;
      }
      case indicator:
        if (anchor || tag)
          onError(token, "BAD_PROP_ORDER", `Anchors and tags must be after the ${token.source} indicator`);
        if (found)
          onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.source} in ${flow ?? "collection"}`);
        found = token;
        atNewline = indicator === "seq-item-ind" || indicator === "explicit-key-ind";
        hasSpace = false;
        break;
      case "comma":
        if (flow) {
          if (comma)
            onError(token, "UNEXPECTED_TOKEN", `Unexpected , in ${flow}`);
          comma = token;
          atNewline = false;
          hasSpace = false;
          break;
        }
      // else fallthrough
      default:
        onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.type} token`);
        atNewline = false;
        hasSpace = false;
    }
  }
  const last = tokens[tokens.length - 1];
  const end = last ? last.offset + last.source.length : offset;
  if (reqSpace && next && next.type !== "space" && next.type !== "newline" && next.type !== "comma" && (next.type !== "scalar" || next.source !== "")) {
    onError(next.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
  }
  if (tab && (atNewline && tab.indent <= parentIndent || next?.type === "block-map" || next?.type === "block-seq"))
    onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
  return {
    comma,
    found,
    spaceBefore,
    comment,
    hasNewline,
    anchor,
    tag,
    newlineAfterProp,
    end,
    start: start ?? end
  };
}

// node_modules/yaml/browser/dist/compose/util-contains-newline.js
function containsNewline(key) {
  if (!key)
    return null;
  switch (key.type) {
    case "alias":
    case "scalar":
    case "double-quoted-scalar":
    case "single-quoted-scalar":
      if (key.source.includes("\n"))
        return true;
      if (key.end) {
        for (const st of key.end)
          if (st.type === "newline")
            return true;
      }
      return false;
    case "flow-collection":
      for (const it of key.items) {
        for (const st of it.start)
          if (st.type === "newline")
            return true;
        if (it.sep) {
          for (const st of it.sep)
            if (st.type === "newline")
              return true;
        }
        if (containsNewline(it.key) || containsNewline(it.value))
          return true;
      }
      return false;
    default:
      return true;
  }
}

// node_modules/yaml/browser/dist/compose/util-flow-indent-check.js
function flowIndentCheck(indent, fc, onError) {
  if (fc?.type === "flow-collection") {
    const end = fc.end[0];
    if (end.indent === indent && (end.source === "]" || end.source === "}") && containsNewline(fc)) {
      const msg = "Flow end indicator should be more indented than parent";
      onError(end, "BAD_INDENT", msg, true);
    }
  }
}

// node_modules/yaml/browser/dist/compose/util-map-includes.js
function mapIncludes(ctx, items, search) {
  const { uniqueKeys } = ctx.options;
  if (uniqueKeys === false)
    return false;
  const isEqual = typeof uniqueKeys === "function" ? uniqueKeys : (a, b) => a === b || isScalar(a) && isScalar(b) && a.value === b.value;
  return items.some((pair) => isEqual(pair.key, search));
}

// node_modules/yaml/browser/dist/compose/resolve-block-map.js
var startColMsg = "All mapping items must start at the same column";
function resolveBlockMap({ composeNode: composeNode2, composeEmptyNode: composeEmptyNode2 }, ctx, bm, onError, tag) {
  const NodeClass = tag?.nodeClass ?? YAMLMap;
  const map2 = new NodeClass(ctx.schema);
  if (ctx.atRoot)
    ctx.atRoot = false;
  let offset = bm.offset;
  let commentEnd = null;
  for (const collItem of bm.items) {
    const { start, key, sep: sep2, value } = collItem;
    const keyProps = resolveProps(start, {
      indicator: "explicit-key-ind",
      next: key ?? sep2?.[0],
      offset,
      onError,
      parentIndent: bm.indent,
      startOnNewline: true
    });
    const implicitKey = !keyProps.found;
    if (implicitKey) {
      if (key) {
        if (key.type === "block-seq")
          onError(offset, "BLOCK_AS_IMPLICIT_KEY", "A block sequence may not be used as an implicit map key");
        else if ("indent" in key && key.indent !== bm.indent)
          onError(offset, "BAD_INDENT", startColMsg);
      }
      if (!keyProps.anchor && !keyProps.tag && !sep2) {
        commentEnd = keyProps.end;
        if (keyProps.comment) {
          if (map2.comment)
            map2.comment += "\n" + keyProps.comment;
          else
            map2.comment = keyProps.comment;
        }
        continue;
      }
      if (keyProps.newlineAfterProp || containsNewline(key)) {
        onError(key ?? start[start.length - 1], "MULTILINE_IMPLICIT_KEY", "Implicit keys need to be on a single line");
      }
    } else if (keyProps.found?.indent !== bm.indent) {
      onError(offset, "BAD_INDENT", startColMsg);
    }
    ctx.atKey = true;
    const keyStart = keyProps.end;
    const keyNode = key ? composeNode2(ctx, key, keyProps, onError) : composeEmptyNode2(ctx, keyStart, start, null, keyProps, onError);
    if (ctx.schema.compat)
      flowIndentCheck(bm.indent, key, onError);
    ctx.atKey = false;
    if (mapIncludes(ctx, map2.items, keyNode))
      onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
    const valueProps = resolveProps(sep2 ?? [], {
      indicator: "map-value-ind",
      next: value,
      offset: keyNode.range[2],
      onError,
      parentIndent: bm.indent,
      startOnNewline: !key || key.type === "block-scalar"
    });
    offset = valueProps.end;
    if (valueProps.found) {
      if (implicitKey) {
        if (value?.type === "block-map" && !valueProps.hasNewline)
          onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
        if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024)
          onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
      }
      const valueNode = value ? composeNode2(ctx, value, valueProps, onError) : composeEmptyNode2(ctx, offset, sep2, null, valueProps, onError);
      if (ctx.schema.compat)
        flowIndentCheck(bm.indent, value, onError);
      offset = valueNode.range[2];
      const pair = new Pair(keyNode, valueNode);
      if (ctx.options.keepSourceTokens)
        pair.srcToken = collItem;
      map2.items.push(pair);
    } else {
      if (implicitKey)
        onError(keyNode.range, "MISSING_CHAR", "Implicit map keys need to be followed by map values");
      if (valueProps.comment) {
        if (keyNode.comment)
          keyNode.comment += "\n" + valueProps.comment;
        else
          keyNode.comment = valueProps.comment;
      }
      const pair = new Pair(keyNode);
      if (ctx.options.keepSourceTokens)
        pair.srcToken = collItem;
      map2.items.push(pair);
    }
  }
  if (commentEnd && commentEnd < offset)
    onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
  map2.range = [bm.offset, offset, commentEnd ?? offset];
  return map2;
}

// node_modules/yaml/browser/dist/compose/resolve-block-seq.js
function resolveBlockSeq({ composeNode: composeNode2, composeEmptyNode: composeEmptyNode2 }, ctx, bs, onError, tag) {
  const NodeClass = tag?.nodeClass ?? YAMLSeq;
  const seq2 = new NodeClass(ctx.schema);
  if (ctx.atRoot)
    ctx.atRoot = false;
  if (ctx.atKey)
    ctx.atKey = false;
  let offset = bs.offset;
  let commentEnd = null;
  for (const { start, value } of bs.items) {
    const props = resolveProps(start, {
      indicator: "seq-item-ind",
      next: value,
      offset,
      onError,
      parentIndent: bs.indent,
      startOnNewline: true
    });
    if (!props.found) {
      if (props.anchor || props.tag || value) {
        if (value?.type === "block-seq")
          onError(props.end, "BAD_INDENT", "All sequence items must start at the same column");
        else
          onError(offset, "MISSING_CHAR", "Sequence item without - indicator");
      } else {
        commentEnd = props.end;
        if (props.comment)
          seq2.comment = props.comment;
        continue;
      }
    }
    const node = value ? composeNode2(ctx, value, props, onError) : composeEmptyNode2(ctx, props.end, start, null, props, onError);
    if (ctx.schema.compat)
      flowIndentCheck(bs.indent, value, onError);
    offset = node.range[2];
    seq2.items.push(node);
  }
  seq2.range = [bs.offset, offset, commentEnd ?? offset];
  return seq2;
}

// node_modules/yaml/browser/dist/compose/resolve-end.js
function resolveEnd(end, offset, reqSpace, onError) {
  let comment = "";
  if (end) {
    let hasSpace = false;
    let sep2 = "";
    for (const token of end) {
      const { source, type } = token;
      switch (type) {
        case "space":
          hasSpace = true;
          break;
        case "comment": {
          if (reqSpace && !hasSpace)
            onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
          const cb = source.substring(1) || " ";
          if (!comment)
            comment = cb;
          else
            comment += sep2 + cb;
          sep2 = "";
          break;
        }
        case "newline":
          if (comment)
            sep2 += source;
          hasSpace = true;
          break;
        default:
          onError(token, "UNEXPECTED_TOKEN", `Unexpected ${type} at node end`);
      }
      offset += source.length;
    }
  }
  return { comment, offset };
}

// node_modules/yaml/browser/dist/compose/resolve-flow-collection.js
var blockMsg = "Block collections are not allowed within flow collections";
var isBlock = (token) => token && (token.type === "block-map" || token.type === "block-seq");
function resolveFlowCollection({ composeNode: composeNode2, composeEmptyNode: composeEmptyNode2 }, ctx, fc, onError, tag) {
  const isMap2 = fc.start.source === "{";
  const fcName = isMap2 ? "flow map" : "flow sequence";
  const NodeClass = tag?.nodeClass ?? (isMap2 ? YAMLMap : YAMLSeq);
  const coll = new NodeClass(ctx.schema);
  coll.flow = true;
  const atRoot = ctx.atRoot;
  if (atRoot)
    ctx.atRoot = false;
  if (ctx.atKey)
    ctx.atKey = false;
  let offset = fc.offset + fc.start.source.length;
  for (let i = 0; i < fc.items.length; ++i) {
    const collItem = fc.items[i];
    const { start, key, sep: sep2, value } = collItem;
    const props = resolveProps(start, {
      flow: fcName,
      indicator: "explicit-key-ind",
      next: key ?? sep2?.[0],
      offset,
      onError,
      parentIndent: fc.indent,
      startOnNewline: false
    });
    if (!props.found) {
      if (!props.anchor && !props.tag && !sep2 && !value) {
        if (i === 0 && props.comma)
          onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
        else if (i < fc.items.length - 1)
          onError(props.start, "UNEXPECTED_TOKEN", `Unexpected empty item in ${fcName}`);
        if (props.comment) {
          if (coll.comment)
            coll.comment += "\n" + props.comment;
          else
            coll.comment = props.comment;
        }
        offset = props.end;
        continue;
      }
      if (!isMap2 && ctx.options.strict && containsNewline(key))
        onError(
          key,
          // checked by containsNewline()
          "MULTILINE_IMPLICIT_KEY",
          "Implicit keys of flow sequence pairs need to be on a single line"
        );
    }
    if (i === 0) {
      if (props.comma)
        onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
    } else {
      if (!props.comma)
        onError(props.start, "MISSING_CHAR", `Missing , between ${fcName} items`);
      if (props.comment) {
        let prevItemComment = "";
        loop: for (const st of start) {
          switch (st.type) {
            case "comma":
            case "space":
              break;
            case "comment":
              prevItemComment = st.source.substring(1);
              break loop;
            default:
              break loop;
          }
        }
        if (prevItemComment) {
          let prev = coll.items[coll.items.length - 1];
          if (isPair(prev))
            prev = prev.value ?? prev.key;
          if (prev.comment)
            prev.comment += "\n" + prevItemComment;
          else
            prev.comment = prevItemComment;
          props.comment = props.comment.substring(prevItemComment.length + 1);
        }
      }
    }
    if (!isMap2 && !sep2 && !props.found) {
      const valueNode = value ? composeNode2(ctx, value, props, onError) : composeEmptyNode2(ctx, props.end, sep2, null, props, onError);
      coll.items.push(valueNode);
      offset = valueNode.range[2];
      if (isBlock(value))
        onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
    } else {
      ctx.atKey = true;
      const keyStart = props.end;
      const keyNode = key ? composeNode2(ctx, key, props, onError) : composeEmptyNode2(ctx, keyStart, start, null, props, onError);
      if (isBlock(key))
        onError(keyNode.range, "BLOCK_IN_FLOW", blockMsg);
      ctx.atKey = false;
      const valueProps = resolveProps(sep2 ?? [], {
        flow: fcName,
        indicator: "map-value-ind",
        next: value,
        offset: keyNode.range[2],
        onError,
        parentIndent: fc.indent,
        startOnNewline: false
      });
      if (valueProps.found) {
        if (!isMap2 && !props.found && ctx.options.strict) {
          if (sep2)
            for (const st of sep2) {
              if (st === valueProps.found)
                break;
              if (st.type === "newline") {
                onError(st, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
                break;
              }
            }
          if (props.start < valueProps.found.offset - 1024)
            onError(valueProps.found, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit flow sequence key");
        }
      } else if (value) {
        if ("source" in value && value.source?.[0] === ":")
          onError(value, "MISSING_CHAR", `Missing space after : in ${fcName}`);
        else
          onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
      }
      const valueNode = value ? composeNode2(ctx, value, valueProps, onError) : valueProps.found ? composeEmptyNode2(ctx, valueProps.end, sep2, null, valueProps, onError) : null;
      if (valueNode) {
        if (isBlock(value))
          onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
      } else if (valueProps.comment) {
        if (keyNode.comment)
          keyNode.comment += "\n" + valueProps.comment;
        else
          keyNode.comment = valueProps.comment;
      }
      const pair = new Pair(keyNode, valueNode);
      if (ctx.options.keepSourceTokens)
        pair.srcToken = collItem;
      if (isMap2) {
        const map2 = coll;
        if (mapIncludes(ctx, map2.items, keyNode))
          onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
        map2.items.push(pair);
      } else {
        const map2 = new YAMLMap(ctx.schema);
        map2.flow = true;
        map2.items.push(pair);
        const endRange = (valueNode ?? keyNode).range;
        map2.range = [keyNode.range[0], endRange[1], endRange[2]];
        coll.items.push(map2);
      }
      offset = valueNode ? valueNode.range[2] : valueProps.end;
    }
  }
  const expectedEnd = isMap2 ? "}" : "]";
  const [ce, ...ee] = fc.end;
  let cePos = offset;
  if (ce?.source === expectedEnd)
    cePos = ce.offset + ce.source.length;
  else {
    const name = fcName[0].toUpperCase() + fcName.substring(1);
    const msg = atRoot ? `${name} must end with a ${expectedEnd}` : `${name} in block collection must be sufficiently indented and end with a ${expectedEnd}`;
    onError(offset, atRoot ? "MISSING_CHAR" : "BAD_INDENT", msg);
    if (ce && ce.source.length !== 1)
      ee.unshift(ce);
  }
  if (ee.length > 0) {
    const end = resolveEnd(ee, cePos, ctx.options.strict, onError);
    if (end.comment) {
      if (coll.comment)
        coll.comment += "\n" + end.comment;
      else
        coll.comment = end.comment;
    }
    coll.range = [fc.offset, cePos, end.offset];
  } else {
    coll.range = [fc.offset, cePos, cePos];
  }
  return coll;
}

// node_modules/yaml/browser/dist/compose/compose-collection.js
function resolveCollection(CN2, ctx, token, onError, tagName, tag) {
  const coll = token.type === "block-map" ? resolveBlockMap(CN2, ctx, token, onError, tag) : token.type === "block-seq" ? resolveBlockSeq(CN2, ctx, token, onError, tag) : resolveFlowCollection(CN2, ctx, token, onError, tag);
  const Coll = coll.constructor;
  if (tagName === "!" || tagName === Coll.tagName) {
    coll.tag = Coll.tagName;
    return coll;
  }
  if (tagName)
    coll.tag = tagName;
  return coll;
}
function composeCollection(CN2, ctx, token, props, onError) {
  const tagToken = props.tag;
  const tagName = !tagToken ? null : ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg));
  if (token.type === "block-seq") {
    const { anchor, newlineAfterProp: nl } = props;
    const lastProp = anchor && tagToken ? anchor.offset > tagToken.offset ? anchor : tagToken : anchor ?? tagToken;
    if (lastProp && (!nl || nl.offset < lastProp.offset)) {
      const message = "Missing newline after block sequence props";
      onError(lastProp, "MISSING_CHAR", message);
    }
  }
  const expType = token.type === "block-map" ? "map" : token.type === "block-seq" ? "seq" : token.start.source === "{" ? "map" : "seq";
  if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap.tagName && expType === "map" || tagName === YAMLSeq.tagName && expType === "seq") {
    return resolveCollection(CN2, ctx, token, onError, tagName);
  }
  let tag = ctx.schema.tags.find((t) => t.tag === tagName && t.collection === expType);
  if (!tag) {
    const kt = ctx.schema.knownTags[tagName];
    if (kt?.collection === expType) {
      ctx.schema.tags.push(Object.assign({}, kt, { default: false }));
      tag = kt;
    } else {
      if (kt) {
        onError(tagToken, "BAD_COLLECTION_TYPE", `${kt.tag} used for ${expType} collection, but expects ${kt.collection ?? "scalar"}`, true);
      } else {
        onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, true);
      }
      return resolveCollection(CN2, ctx, token, onError, tagName);
    }
  }
  const coll = resolveCollection(CN2, ctx, token, onError, tagName, tag);
  const res = tag.resolve?.(coll, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg), ctx.options) ?? coll;
  const node = isNode(res) ? res : new Scalar(res);
  node.range = coll.range;
  node.tag = tagName;
  if (tag?.format)
    node.format = tag.format;
  return node;
}

// node_modules/yaml/browser/dist/compose/resolve-block-scalar.js
function resolveBlockScalar(ctx, scalar, onError) {
  const start = scalar.offset;
  const header = parseBlockScalarHeader(scalar, ctx.options.strict, onError);
  if (!header)
    return { value: "", type: null, comment: "", range: [start, start, start] };
  const type = header.mode === ">" ? Scalar.BLOCK_FOLDED : Scalar.BLOCK_LITERAL;
  const lines = scalar.source ? splitLines(scalar.source) : [];
  let chompStart = lines.length;
  for (let i = lines.length - 1; i >= 0; --i) {
    const content = lines[i][1];
    if (content === "" || content === "\r")
      chompStart = i;
    else
      break;
  }
  if (chompStart === 0) {
    const value2 = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
    let end2 = start + header.length;
    if (scalar.source)
      end2 += scalar.source.length;
    return { value: value2, type, comment: header.comment, range: [start, end2, end2] };
  }
  let trimIndent = scalar.indent + header.indent;
  let offset = scalar.offset + header.length;
  let contentStart = 0;
  for (let i = 0; i < chompStart; ++i) {
    const [indent, content] = lines[i];
    if (content === "" || content === "\r") {
      if (header.indent === 0 && indent.length > trimIndent)
        trimIndent = indent.length;
    } else {
      if (indent.length < trimIndent) {
        const message = "Block scalars with more-indented leading empty lines must use an explicit indentation indicator";
        onError(offset + indent.length, "MISSING_CHAR", message);
      }
      if (header.indent === 0)
        trimIndent = indent.length;
      contentStart = i;
      if (trimIndent === 0 && !ctx.atRoot) {
        const message = "Block scalar values in collections must be indented";
        onError(offset, "BAD_INDENT", message);
      }
      break;
    }
    offset += indent.length + content.length + 1;
  }
  for (let i = lines.length - 1; i >= chompStart; --i) {
    if (lines[i][0].length > trimIndent)
      chompStart = i + 1;
  }
  let value = "";
  let sep2 = "";
  let prevMoreIndented = false;
  for (let i = 0; i < contentStart; ++i)
    value += lines[i][0].slice(trimIndent) + "\n";
  for (let i = contentStart; i < chompStart; ++i) {
    let [indent, content] = lines[i];
    offset += indent.length + content.length + 1;
    const crlf = content[content.length - 1] === "\r";
    if (crlf)
      content = content.slice(0, -1);
    if (content && indent.length < trimIndent) {
      const src = header.indent ? "explicit indentation indicator" : "first line";
      const message = `Block scalar lines must not be less indented than their ${src}`;
      onError(offset - content.length - (crlf ? 2 : 1), "BAD_INDENT", message);
      indent = "";
    }
    if (type === Scalar.BLOCK_LITERAL) {
      value += sep2 + indent.slice(trimIndent) + content;
      sep2 = "\n";
    } else if (indent.length > trimIndent || content[0] === "	") {
      if (sep2 === " ")
        sep2 = "\n";
      else if (!prevMoreIndented && sep2 === "\n")
        sep2 = "\n\n";
      value += sep2 + indent.slice(trimIndent) + content;
      sep2 = "\n";
      prevMoreIndented = true;
    } else if (content === "") {
      if (sep2 === "\n")
        value += "\n";
      else
        sep2 = "\n";
    } else {
      value += sep2 + content;
      sep2 = " ";
      prevMoreIndented = false;
    }
  }
  switch (header.chomp) {
    case "-":
      break;
    case "+":
      for (let i = chompStart; i < lines.length; ++i)
        value += "\n" + lines[i][0].slice(trimIndent);
      if (value[value.length - 1] !== "\n")
        value += "\n";
      break;
    default:
      value += "\n";
  }
  const end = start + header.length + scalar.source.length;
  return { value, type, comment: header.comment, range: [start, end, end] };
}
function parseBlockScalarHeader({ offset, props }, strict, onError) {
  if (props[0].type !== "block-scalar-header") {
    onError(props[0], "IMPOSSIBLE", "Block scalar header not found");
    return null;
  }
  const { source } = props[0];
  const mode = source[0];
  let indent = 0;
  let chomp = "";
  let error = -1;
  for (let i = 1; i < source.length; ++i) {
    const ch = source[i];
    if (!chomp && (ch === "-" || ch === "+"))
      chomp = ch;
    else {
      const n = Number(ch);
      if (!indent && n)
        indent = n;
      else if (error === -1)
        error = offset + i;
    }
  }
  if (error !== -1)
    onError(error, "UNEXPECTED_TOKEN", `Block scalar header includes extra characters: ${source}`);
  let hasSpace = false;
  let comment = "";
  let length = source.length;
  for (let i = 1; i < props.length; ++i) {
    const token = props[i];
    switch (token.type) {
      case "space":
        hasSpace = true;
      // fallthrough
      case "newline":
        length += token.source.length;
        break;
      case "comment":
        if (strict && !hasSpace) {
          const message = "Comments must be separated from other tokens by white space characters";
          onError(token, "MISSING_CHAR", message);
        }
        length += token.source.length;
        comment = token.source.substring(1);
        break;
      case "error":
        onError(token, "UNEXPECTED_TOKEN", token.message);
        length += token.source.length;
        break;
      /* istanbul ignore next should not happen */
      default: {
        const message = `Unexpected token in block scalar header: ${token.type}`;
        onError(token, "UNEXPECTED_TOKEN", message);
        const ts = token.source;
        if (ts && typeof ts === "string")
          length += ts.length;
      }
    }
  }
  return { mode, indent, chomp, comment, length };
}
function splitLines(source) {
  const split = source.split(/\n( *)/);
  const first = split[0];
  const m = first.match(/^( *)/);
  const line0 = m?.[1] ? [m[1], first.slice(m[1].length)] : ["", first];
  const lines = [line0];
  for (let i = 1; i < split.length; i += 2)
    lines.push([split[i], split[i + 1]]);
  return lines;
}

// node_modules/yaml/browser/dist/compose/resolve-flow-scalar.js
function resolveFlowScalar(scalar, strict, onError) {
  const { offset, type, source, end } = scalar;
  let _type;
  let value;
  const _onError = (rel, code, msg) => onError(offset + rel, code, msg);
  switch (type) {
    case "scalar":
      _type = Scalar.PLAIN;
      value = plainValue(source, _onError);
      break;
    case "single-quoted-scalar":
      _type = Scalar.QUOTE_SINGLE;
      value = singleQuotedValue(source, _onError);
      break;
    case "double-quoted-scalar":
      _type = Scalar.QUOTE_DOUBLE;
      value = doubleQuotedValue(source, _onError);
      break;
    /* istanbul ignore next should not happen */
    default:
      onError(scalar, "UNEXPECTED_TOKEN", `Expected a flow scalar value, but found: ${type}`);
      return {
        value: "",
        type: null,
        comment: "",
        range: [offset, offset + source.length, offset + source.length]
      };
  }
  const valueEnd = offset + source.length;
  const re = resolveEnd(end, valueEnd, strict, onError);
  return {
    value,
    type: _type,
    comment: re.comment,
    range: [offset, valueEnd, re.offset]
  };
}
function plainValue(source, onError) {
  let badChar = "";
  switch (source[0]) {
    /* istanbul ignore next should not happen */
    case "	":
      badChar = "a tab character";
      break;
    case ",":
      badChar = "flow indicator character ,";
      break;
    case "%":
      badChar = "directive indicator character %";
      break;
    case "|":
    case ">": {
      badChar = `block scalar indicator ${source[0]}`;
      break;
    }
    case "@":
    case "`": {
      badChar = `reserved character ${source[0]}`;
      break;
    }
  }
  if (badChar)
    onError(0, "BAD_SCALAR_START", `Plain value cannot start with ${badChar}`);
  return unfoldLines(source);
}
function singleQuotedValue(source, onError) {
  if (source[source.length - 1] !== "'" || source.length === 1)
    onError(source.length, "MISSING_CHAR", "Missing closing 'quote");
  return unfoldLines(source.slice(1, -1)).replace(/''/g, "'");
}
function unfoldLines(source) {
  const line = /(.*?)\r?\n/sy;
  let match = line.exec(source);
  if (!match)
    return source;
  let trimEnd, trimBoth;
  try {
    trimEnd = new RegExp("(?<![ 	])[ 	]+$");
    trimBoth = new RegExp("^[ 	]+|(?<![ 	])[ 	]+$", "g");
  } catch {
    trimEnd = /[ \t]+$/;
    trimBoth = /^[ \t]+|[ \t]+$/g;
  }
  let res = match[1].replace(trimEnd, "");
  let sep2 = " ";
  let pos = line.lastIndex;
  while (match = line.exec(source)) {
    const lm = match[1].replace(trimBoth, "");
    if (lm === "") {
      if (sep2 === "\n")
        res += sep2;
      else
        sep2 = "\n";
    } else {
      res += sep2 + lm;
      sep2 = " ";
    }
    pos = line.lastIndex;
  }
  const last = /[ \t]*(.*)/sy;
  last.lastIndex = pos;
  match = last.exec(source);
  return res + sep2 + (match?.[1] ?? "");
}
function doubleQuotedValue(source, onError) {
  let res = "";
  for (let i = 1; i < source.length - 1; ++i) {
    const ch = source[i];
    if (ch === "\r" && source[i + 1] === "\n")
      continue;
    if (ch === "\n") {
      const { fold, offset } = foldNewline(source, i);
      res += fold;
      i = offset;
    } else if (ch === "\\") {
      let next = source[++i];
      const cc = escapeCodes[next];
      if (cc)
        res += cc;
      else if (next === "\n") {
        next = source[i + 1];
        while (next === " " || next === "	")
          next = source[++i + 1];
      } else if (next === "\r" && source[i + 1] === "\n") {
        next = source[++i + 1];
        while (next === " " || next === "	")
          next = source[++i + 1];
      } else if (next === "x" || next === "u" || next === "U") {
        const length = next === "x" ? 2 : next === "u" ? 4 : 8;
        res += parseCharCode(source, i + 1, length, onError);
        i += length;
      } else {
        const raw = source.substr(i - 1, 2);
        onError(i - 1, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
        res += raw;
      }
    } else if (ch === " " || ch === "	") {
      const wsStart = i;
      let next = source[i + 1];
      while (next === " " || next === "	")
        next = source[++i + 1];
      if (next !== "\n" && !(next === "\r" && source[i + 2] === "\n"))
        res += i > wsStart ? source.slice(wsStart, i + 1) : ch;
    } else {
      res += ch;
    }
  }
  if (source[source.length - 1] !== '"' || source.length === 1)
    onError(source.length, "MISSING_CHAR", 'Missing closing "quote');
  return res;
}
function foldNewline(source, offset) {
  let fold = "";
  let ch = source[offset + 1];
  while (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
    if (ch === "\r" && source[offset + 2] !== "\n")
      break;
    if (ch === "\n")
      fold += "\n";
    offset += 1;
    ch = source[offset + 1];
  }
  if (!fold)
    fold = " ";
  return { fold, offset };
}
var escapeCodes = {
  "0": "\0",
  // null character
  a: "\x07",
  // bell character
  b: "\b",
  // backspace
  e: "\x1B",
  // escape character
  f: "\f",
  // form feed
  n: "\n",
  // line feed
  r: "\r",
  // carriage return
  t: "	",
  // horizontal tab
  v: "\v",
  // vertical tab
  N: "\x85",
  // Unicode next line
  _: "\xA0",
  // Unicode non-breaking space
  L: "\u2028",
  // Unicode line separator
  P: "\u2029",
  // Unicode paragraph separator
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  "	": "	"
};
function parseCharCode(source, offset, length, onError) {
  const cc = source.substr(offset, length);
  const ok = cc.length === length && /^[0-9a-fA-F]+$/.test(cc);
  const code = ok ? parseInt(cc, 16) : NaN;
  try {
    return String.fromCodePoint(code);
  } catch {
    const raw = source.substr(offset - 2, length + 2);
    onError(offset - 2, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
    return raw;
  }
}

// node_modules/yaml/browser/dist/compose/compose-scalar.js
function composeScalar(ctx, token, tagToken, onError) {
  const { value, type, comment, range } = token.type === "block-scalar" ? resolveBlockScalar(ctx, token, onError) : resolveFlowScalar(token, ctx.options.strict, onError);
  const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
  let tag;
  if (ctx.options.stringKeys && ctx.atKey) {
    tag = ctx.schema[SCALAR];
  } else if (tagName)
    tag = findScalarTagByName(ctx.schema, value, tagName, tagToken, onError);
  else if (token.type === "scalar")
    tag = findScalarTagByTest(ctx, value, token, onError);
  else
    tag = ctx.schema[SCALAR];
  let scalar;
  try {
    const res = tag.resolve(value, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
    scalar = isScalar(res) ? res : new Scalar(res);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
    scalar = new Scalar(value);
  }
  scalar.range = range;
  scalar.source = value;
  if (type)
    scalar.type = type;
  if (tagName)
    scalar.tag = tagName;
  if (tag.format)
    scalar.format = tag.format;
  if (comment)
    scalar.comment = comment;
  return scalar;
}
function findScalarTagByName(schema4, value, tagName, tagToken, onError) {
  if (tagName === "!")
    return schema4[SCALAR];
  const matchWithTest = [];
  for (const tag of schema4.tags) {
    if (!tag.collection && tag.tag === tagName) {
      if (tag.default && tag.test)
        matchWithTest.push(tag);
      else
        return tag;
    }
  }
  for (const tag of matchWithTest)
    if (tag.test?.test(value))
      return tag;
  const kt = schema4.knownTags[tagName];
  if (kt && !kt.collection) {
    schema4.tags.push(Object.assign({}, kt, { default: false, test: void 0 }));
    return kt;
  }
  onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, tagName !== "tag:yaml.org,2002:str");
  return schema4[SCALAR];
}
function findScalarTagByTest({ atKey, directives, schema: schema4 }, value, token, onError) {
  const tag = schema4.tags.find((tag2) => (tag2.default === true || atKey && tag2.default === "key") && tag2.test?.test(value)) || schema4[SCALAR];
  if (schema4.compat) {
    const compat = schema4.compat.find((tag2) => tag2.default && tag2.test?.test(value)) ?? schema4[SCALAR];
    if (tag.tag !== compat.tag) {
      const ts = directives.tagString(tag.tag);
      const cs = directives.tagString(compat.tag);
      const msg = `Value may be parsed as either ${ts} or ${cs}`;
      onError(token, "TAG_RESOLVE_FAILED", msg, true);
    }
  }
  return tag;
}

// node_modules/yaml/browser/dist/compose/util-empty-scalar-position.js
function emptyScalarPosition(offset, before, pos) {
  if (before) {
    pos ?? (pos = before.length);
    for (let i = pos - 1; i >= 0; --i) {
      let st = before[i];
      switch (st.type) {
        case "space":
        case "comment":
        case "newline":
          offset -= st.source.length;
          continue;
      }
      st = before[++i];
      while (st?.type === "space") {
        offset += st.source.length;
        st = before[++i];
      }
      break;
    }
  }
  return offset;
}

// node_modules/yaml/browser/dist/compose/compose-node.js
var CN = { composeNode, composeEmptyNode };
function composeNode(ctx, token, props, onError) {
  const atKey = ctx.atKey;
  const { spaceBefore, comment, anchor, tag } = props;
  let node;
  let isSrcToken = true;
  switch (token.type) {
    case "alias":
      node = composeAlias(ctx, token, onError);
      if (anchor || tag)
        onError(token, "ALIAS_PROPS", "An alias node must not specify any properties");
      break;
    case "scalar":
    case "single-quoted-scalar":
    case "double-quoted-scalar":
    case "block-scalar":
      node = composeScalar(ctx, token, tag, onError);
      if (anchor)
        node.anchor = anchor.source.substring(1);
      break;
    case "block-map":
    case "block-seq":
    case "flow-collection":
      try {
        node = composeCollection(CN, ctx, token, props, onError);
        if (anchor)
          node.anchor = anchor.source.substring(1);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        onError(token, "RESOURCE_EXHAUSTION", message);
      }
      break;
    default: {
      const message = token.type === "error" ? token.message : `Unsupported token (type: ${token.type})`;
      onError(token, "UNEXPECTED_TOKEN", message);
      isSrcToken = false;
    }
  }
  node ?? (node = composeEmptyNode(ctx, token.offset, void 0, null, props, onError));
  if (anchor && node.anchor === "")
    onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
  if (atKey && ctx.options.stringKeys && (!isScalar(node) || typeof node.value !== "string" || node.tag && node.tag !== "tag:yaml.org,2002:str")) {
    const msg = "With stringKeys, all keys must be strings";
    onError(tag ?? token, "NON_STRING_KEY", msg);
  }
  if (spaceBefore)
    node.spaceBefore = true;
  if (comment) {
    if (token.type === "scalar" && token.source === "")
      node.comment = comment;
    else
      node.commentBefore = comment;
  }
  if (ctx.options.keepSourceTokens && isSrcToken)
    node.srcToken = token;
  return node;
}
function composeEmptyNode(ctx, offset, before, pos, { spaceBefore, comment, anchor, tag, end }, onError) {
  const token = {
    type: "scalar",
    offset: emptyScalarPosition(offset, before, pos),
    indent: -1,
    source: ""
  };
  const node = composeScalar(ctx, token, tag, onError);
  if (anchor) {
    node.anchor = anchor.source.substring(1);
    if (node.anchor === "")
      onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
  }
  if (spaceBefore)
    node.spaceBefore = true;
  if (comment) {
    node.comment = comment;
    node.range[2] = end;
  }
  return node;
}
function composeAlias({ options }, { offset, source, end }, onError) {
  const alias = new Alias(source.substring(1));
  if (alias.source === "")
    onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
  if (alias.source.endsWith(":"))
    onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
  const valueEnd = offset + source.length;
  const re = resolveEnd(end, valueEnd, options.strict, onError);
  alias.range = [offset, valueEnd, re.offset];
  if (re.comment)
    alias.comment = re.comment;
  return alias;
}

// node_modules/yaml/browser/dist/compose/compose-doc.js
function composeDoc(options, directives, { offset, start, value, end }, onError) {
  const opts = Object.assign({ _directives: directives }, options);
  const doc = new Document(void 0, opts);
  const ctx = {
    atKey: false,
    atRoot: true,
    directives: doc.directives,
    options: doc.options,
    schema: doc.schema
  };
  const props = resolveProps(start, {
    indicator: "doc-start",
    next: value ?? end?.[0],
    offset,
    onError,
    parentIndent: 0,
    startOnNewline: true
  });
  if (props.found) {
    doc.directives.docStart = true;
    if (value && (value.type === "block-map" || value.type === "block-seq") && !props.hasNewline)
      onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
  }
  doc.contents = value ? composeNode(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
  const contentEnd = doc.contents.range[2];
  const re = resolveEnd(end, contentEnd, false, onError);
  if (re.comment)
    doc.comment = re.comment;
  doc.range = [offset, contentEnd, re.offset];
  return doc;
}

// node_modules/yaml/browser/dist/compose/composer.js
function getErrorPos(src) {
  if (typeof src === "number")
    return [src, src + 1];
  if (Array.isArray(src))
    return src.length === 2 ? src : [src[0], src[1]];
  const { offset, source } = src;
  return [offset, offset + (typeof source === "string" ? source.length : 1)];
}
function parsePrelude(prelude) {
  let comment = "";
  let atComment = false;
  let afterEmptyLine = false;
  for (let i = 0; i < prelude.length; ++i) {
    const source = prelude[i];
    switch (source[0]) {
      case "#":
        comment += (comment === "" ? "" : afterEmptyLine ? "\n\n" : "\n") + (source.substring(1) || " ");
        atComment = true;
        afterEmptyLine = false;
        break;
      case "%":
        if (prelude[i + 1]?.[0] !== "#")
          i += 1;
        atComment = false;
        break;
      default:
        if (!atComment)
          afterEmptyLine = true;
        atComment = false;
    }
  }
  return { comment, afterEmptyLine };
}
var Composer = class {
  constructor(options = {}) {
    this.doc = null;
    this.atDirectives = false;
    this.prelude = [];
    this.errors = [];
    this.warnings = [];
    this.onError = (source, code, message, warning) => {
      const pos = getErrorPos(source);
      if (warning)
        this.warnings.push(new YAMLWarning(pos, code, message));
      else
        this.errors.push(new YAMLParseError(pos, code, message));
    };
    this.directives = new Directives({ version: options.version || "1.2" });
    this.options = options;
  }
  decorate(doc, afterDoc) {
    const { comment, afterEmptyLine } = parsePrelude(this.prelude);
    if (comment) {
      const dc = doc.contents;
      if (afterDoc) {
        doc.comment = doc.comment ? `${doc.comment}
${comment}` : comment;
      } else if (afterEmptyLine || doc.directives.docStart || !dc) {
        doc.commentBefore = comment;
      } else if (isCollection(dc) && !dc.flow && dc.items.length > 0) {
        let it = dc.items[0];
        if (isPair(it))
          it = it.key;
        const cb = it.commentBefore;
        it.commentBefore = cb ? `${comment}
${cb}` : comment;
      } else {
        const cb = dc.commentBefore;
        dc.commentBefore = cb ? `${comment}
${cb}` : comment;
      }
    }
    if (afterDoc) {
      for (let i = 0; i < this.errors.length; ++i)
        doc.errors.push(this.errors[i]);
      for (let i = 0; i < this.warnings.length; ++i)
        doc.warnings.push(this.warnings[i]);
    } else {
      doc.errors = this.errors;
      doc.warnings = this.warnings;
    }
    this.prelude = [];
    this.errors = [];
    this.warnings = [];
  }
  /**
   * Current stream status information.
   *
   * Mostly useful at the end of input for an empty stream.
   */
  streamInfo() {
    return {
      comment: parsePrelude(this.prelude).comment,
      directives: this.directives,
      errors: this.errors,
      warnings: this.warnings
    };
  }
  /**
   * Compose tokens into documents.
   *
   * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
   * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
   */
  *compose(tokens, forceDoc = false, endOffset = -1) {
    for (const token of tokens)
      yield* this.next(token);
    yield* this.end(forceDoc, endOffset);
  }
  /** Advance the composer by one CST token. */
  *next(token) {
    switch (token.type) {
      case "directive":
        this.directives.add(token.source, (offset, message, warning) => {
          const pos = getErrorPos(token);
          pos[0] += offset;
          this.onError(pos, "BAD_DIRECTIVE", message, warning);
        });
        this.prelude.push(token.source);
        this.atDirectives = true;
        break;
      case "document": {
        const doc = composeDoc(this.options, this.directives, token, this.onError);
        if (this.atDirectives && !doc.directives.docStart)
          this.onError(token, "MISSING_CHAR", "Missing directives-end/doc-start indicator line");
        this.decorate(doc, false);
        if (this.doc)
          yield this.doc;
        this.doc = doc;
        this.atDirectives = false;
        break;
      }
      case "byte-order-mark":
      case "space":
        break;
      case "comment":
      case "newline":
        this.prelude.push(token.source);
        break;
      case "error": {
        const msg = token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message;
        const error = new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg);
        if (this.atDirectives || !this.doc)
          this.errors.push(error);
        else
          this.doc.errors.push(error);
        break;
      }
      case "doc-end": {
        if (!this.doc) {
          const msg = "Unexpected doc-end without preceding document";
          this.errors.push(new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg));
          break;
        }
        this.doc.directives.docEnd = true;
        const end = resolveEnd(token.end, token.offset + token.source.length, this.doc.options.strict, this.onError);
        this.decorate(this.doc, true);
        if (end.comment) {
          const dc = this.doc.comment;
          this.doc.comment = dc ? `${dc}
${end.comment}` : end.comment;
        }
        this.doc.range[2] = end.offset;
        break;
      }
      default:
        this.errors.push(new YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", `Unsupported token ${token.type}`));
    }
  }
  /**
   * Call at end of input to yield any remaining document.
   *
   * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
   * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
   */
  *end(forceDoc = false, endOffset = -1) {
    if (this.doc) {
      this.decorate(this.doc, true);
      yield this.doc;
      this.doc = null;
    } else if (forceDoc) {
      const opts = Object.assign({ _directives: this.directives }, this.options);
      const doc = new Document(void 0, opts);
      if (this.atDirectives)
        this.onError(endOffset, "MISSING_CHAR", "Missing directives-end indicator line");
      doc.range = [0, endOffset, endOffset];
      this.decorate(doc, false);
      yield doc;
    }
  }
};

// node_modules/yaml/browser/dist/parse/cst-visit.js
var BREAK2 = /* @__PURE__ */ Symbol("break visit");
var SKIP2 = /* @__PURE__ */ Symbol("skip children");
var REMOVE2 = /* @__PURE__ */ Symbol("remove item");
function visit2(cst, visitor) {
  if ("type" in cst && cst.type === "document")
    cst = { start: cst.start, value: cst.value };
  _visit(Object.freeze([]), cst, visitor);
}
visit2.BREAK = BREAK2;
visit2.SKIP = SKIP2;
visit2.REMOVE = REMOVE2;
visit2.itemAtPath = (cst, path) => {
  let item = cst;
  for (const [field, index] of path) {
    const tok = item?.[field];
    if (tok && "items" in tok) {
      item = tok.items[index];
    } else
      return void 0;
  }
  return item;
};
visit2.parentCollection = (cst, path) => {
  const parent = visit2.itemAtPath(cst, path.slice(0, -1));
  const field = path[path.length - 1][0];
  const coll = parent?.[field];
  if (coll && "items" in coll)
    return coll;
  throw new Error("Parent collection not found");
};
function _visit(path, item, visitor) {
  let ctrl = visitor(item, path);
  if (typeof ctrl === "symbol")
    return ctrl;
  for (const field of ["key", "value"]) {
    const token = item[field];
    if (token && "items" in token) {
      for (let i = 0; i < token.items.length; ++i) {
        const ci = _visit(Object.freeze(path.concat([[field, i]])), token.items[i], visitor);
        if (typeof ci === "number")
          i = ci - 1;
        else if (ci === BREAK2)
          return BREAK2;
        else if (ci === REMOVE2) {
          token.items.splice(i, 1);
          i -= 1;
        }
      }
      if (typeof ctrl === "function" && field === "key")
        ctrl = ctrl(item, path);
    }
  }
  return typeof ctrl === "function" ? ctrl(item, path) : ctrl;
}

// node_modules/yaml/browser/dist/parse/cst.js
var BOM = "\uFEFF";
var DOCUMENT = "";
var FLOW_END = "";
var SCALAR2 = "";
function tokenType(source) {
  switch (source) {
    case BOM:
      return "byte-order-mark";
    case DOCUMENT:
      return "doc-mode";
    case FLOW_END:
      return "flow-error-end";
    case SCALAR2:
      return "scalar";
    case "---":
      return "doc-start";
    case "...":
      return "doc-end";
    case "":
    case "\n":
    case "\r\n":
      return "newline";
    case "-":
      return "seq-item-ind";
    case "?":
      return "explicit-key-ind";
    case ":":
      return "map-value-ind";
    case "{":
      return "flow-map-start";
    case "}":
      return "flow-map-end";
    case "[":
      return "flow-seq-start";
    case "]":
      return "flow-seq-end";
    case ",":
      return "comma";
  }
  switch (source[0]) {
    case " ":
    case "	":
      return "space";
    case "#":
      return "comment";
    case "%":
      return "directive-line";
    case "*":
      return "alias";
    case "&":
      return "anchor";
    case "!":
      return "tag";
    case "'":
      return "single-quoted-scalar";
    case '"':
      return "double-quoted-scalar";
    case "|":
    case ">":
      return "block-scalar-header";
  }
  return null;
}

// node_modules/yaml/browser/dist/parse/lexer.js
function isEmpty(ch) {
  switch (ch) {
    case void 0:
    case " ":
    case "\n":
    case "\r":
    case "	":
      return true;
    default:
      return false;
  }
}
var hexDigits = new Set("0123456789ABCDEFabcdef");
var tagChars = new Set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-#;/?:@&=+$_.!~*'()");
var flowIndicatorChars = new Set(",[]{}");
var invalidAnchorChars = new Set(" ,[]{}\n\r	");
var isNotAnchorChar = (ch) => !ch || invalidAnchorChars.has(ch);
var Lexer = class {
  constructor() {
    this.atEnd = false;
    this.blockScalarIndent = -1;
    this.blockScalarKeep = false;
    this.buffer = "";
    this.flowKey = false;
    this.flowLevel = 0;
    this.indentNext = 0;
    this.indentValue = 0;
    this.lineEndPos = null;
    this.next = null;
    this.pos = 0;
  }
  /**
   * Generate YAML tokens from the `source` string. If `incomplete`,
   * a part of the last line may be left as a buffer for the next call.
   *
   * @returns A generator of lexical tokens
   */
  *lex(source, incomplete = false) {
    if (source) {
      if (typeof source !== "string")
        throw TypeError("source is not a string");
      this.buffer = this.buffer ? this.buffer + source : source;
      this.lineEndPos = null;
    }
    this.atEnd = !incomplete;
    let next = this.next ?? "stream";
    while (next && (incomplete || this.hasChars(1)))
      next = yield* this.parseNext(next);
  }
  atLineEnd() {
    let i = this.pos;
    let ch = this.buffer[i];
    while (ch === " " || ch === "	")
      ch = this.buffer[++i];
    if (!ch || ch === "#" || ch === "\n")
      return true;
    if (ch === "\r")
      return this.buffer[i + 1] === "\n";
    return false;
  }
  charAt(n) {
    return this.buffer[this.pos + n];
  }
  continueScalar(offset) {
    let ch = this.buffer[offset];
    if (this.indentNext > 0) {
      let indent = 0;
      while (ch === " ")
        ch = this.buffer[++indent + offset];
      if (ch === "\r") {
        const next = this.buffer[indent + offset + 1];
        if (next === "\n" || !next && !this.atEnd)
          return offset + indent + 1;
      }
      return ch === "\n" || indent >= this.indentNext || !ch && !this.atEnd ? offset + indent : -1;
    }
    if (ch === "-" || ch === ".") {
      const dt = this.buffer.substr(offset, 3);
      if ((dt === "---" || dt === "...") && isEmpty(this.buffer[offset + 3]))
        return -1;
    }
    return offset;
  }
  getLine() {
    let end = this.lineEndPos;
    if (typeof end !== "number" || end !== -1 && end < this.pos) {
      end = this.buffer.indexOf("\n", this.pos);
      this.lineEndPos = end;
    }
    if (end === -1)
      return this.atEnd ? this.buffer.substring(this.pos) : null;
    if (this.buffer[end - 1] === "\r")
      end -= 1;
    return this.buffer.substring(this.pos, end);
  }
  hasChars(n) {
    return this.pos + n <= this.buffer.length;
  }
  setNext(state) {
    this.buffer = this.buffer.substring(this.pos);
    this.pos = 0;
    this.lineEndPos = null;
    this.next = state;
    return null;
  }
  peek(n) {
    return this.buffer.substr(this.pos, n);
  }
  *parseNext(next) {
    switch (next) {
      case "stream":
        return yield* this.parseStream();
      case "line-start":
        return yield* this.parseLineStart();
      case "block-start":
        return yield* this.parseBlockStart();
      case "doc":
        return yield* this.parseDocument();
      case "flow":
        return yield* this.parseFlowCollection();
      case "quoted-scalar":
        return yield* this.parseQuotedScalar();
      case "block-scalar":
        return yield* this.parseBlockScalar();
      case "plain-scalar":
        return yield* this.parsePlainScalar();
    }
  }
  *parseStream() {
    let line = this.getLine();
    if (line === null)
      return this.setNext("stream");
    if (line[0] === BOM) {
      yield* this.pushCount(1);
      line = line.substring(1);
    }
    if (line[0] === "%") {
      let dirEnd = line.length;
      let cs = line.indexOf("#");
      while (cs !== -1) {
        const ch = line[cs - 1];
        if (ch === " " || ch === "	") {
          dirEnd = cs - 1;
          break;
        } else {
          cs = line.indexOf("#", cs + 1);
        }
      }
      while (true) {
        const ch = line[dirEnd - 1];
        if (ch === " " || ch === "	")
          dirEnd -= 1;
        else
          break;
      }
      const n = (yield* this.pushCount(dirEnd)) + (yield* this.pushSpaces(true));
      yield* this.pushCount(line.length - n);
      this.pushNewline();
      return "stream";
    }
    if (this.atLineEnd()) {
      const sp = yield* this.pushSpaces(true);
      yield* this.pushCount(line.length - sp);
      yield* this.pushNewline();
      return "stream";
    }
    yield DOCUMENT;
    return yield* this.parseLineStart();
  }
  *parseLineStart() {
    const ch = this.charAt(0);
    if (!ch && !this.atEnd)
      return this.setNext("line-start");
    if (ch === "-" || ch === ".") {
      if (!this.atEnd && !this.hasChars(4))
        return this.setNext("line-start");
      const s = this.peek(3);
      if ((s === "---" || s === "...") && isEmpty(this.charAt(3))) {
        yield* this.pushCount(3);
        this.indentValue = 0;
        this.indentNext = 0;
        return s === "---" ? "doc" : "stream";
      }
    }
    this.indentValue = yield* this.pushSpaces(false);
    if (this.indentNext > this.indentValue && !isEmpty(this.charAt(1)))
      this.indentNext = this.indentValue;
    return yield* this.parseBlockStart();
  }
  *parseBlockStart() {
    const [ch0, ch1] = this.peek(2);
    if (!ch1 && !this.atEnd)
      return this.setNext("block-start");
    if ((ch0 === "-" || ch0 === "?" || ch0 === ":") && isEmpty(ch1)) {
      const n = (yield* this.pushCount(1)) + (yield* this.pushSpaces(true));
      this.indentNext = this.indentValue + 1;
      this.indentValue += n;
      return "block-start";
    }
    return "doc";
  }
  *parseDocument() {
    yield* this.pushSpaces(true);
    const line = this.getLine();
    if (line === null)
      return this.setNext("doc");
    let n = yield* this.pushIndicators();
    switch (line[n]) {
      case "#":
        yield* this.pushCount(line.length - n);
      // fallthrough
      case void 0:
        yield* this.pushNewline();
        return yield* this.parseLineStart();
      case "{":
      case "[":
        yield* this.pushCount(1);
        this.flowKey = false;
        this.flowLevel = 1;
        return "flow";
      case "}":
      case "]":
        yield* this.pushCount(1);
        return "doc";
      case "*":
        yield* this.pushUntil(isNotAnchorChar);
        return "doc";
      case '"':
      case "'":
        return yield* this.parseQuotedScalar();
      case "|":
      case ">":
        n += yield* this.parseBlockScalarHeader();
        n += yield* this.pushSpaces(true);
        yield* this.pushCount(line.length - n);
        yield* this.pushNewline();
        return yield* this.parseBlockScalar();
      default:
        return yield* this.parsePlainScalar();
    }
  }
  *parseFlowCollection() {
    let nl, sp;
    let indent = -1;
    do {
      nl = yield* this.pushNewline();
      if (nl > 0) {
        sp = yield* this.pushSpaces(false);
        this.indentValue = indent = sp;
      } else {
        sp = 0;
      }
      sp += yield* this.pushSpaces(true);
    } while (nl + sp > 0);
    const line = this.getLine();
    if (line === null)
      return this.setNext("flow");
    if (indent !== -1 && indent < this.indentNext && line[0] !== "#" || indent === 0 && (line.startsWith("---") || line.startsWith("...")) && isEmpty(line[3])) {
      const atFlowEndMarker = indent === this.indentNext - 1 && this.flowLevel === 1 && (line[0] === "]" || line[0] === "}");
      if (!atFlowEndMarker) {
        this.flowLevel = 0;
        yield FLOW_END;
        return yield* this.parseLineStart();
      }
    }
    let n = 0;
    while (line[n] === ",") {
      n += yield* this.pushCount(1);
      n += yield* this.pushSpaces(true);
      this.flowKey = false;
    }
    n += yield* this.pushIndicators();
    switch (line[n]) {
      case void 0:
        return "flow";
      case "#":
        yield* this.pushCount(line.length - n);
        return "flow";
      case "{":
      case "[":
        yield* this.pushCount(1);
        this.flowKey = false;
        this.flowLevel += 1;
        return "flow";
      case "}":
      case "]":
        yield* this.pushCount(1);
        this.flowKey = true;
        this.flowLevel -= 1;
        return this.flowLevel ? "flow" : "doc";
      case "*":
        yield* this.pushUntil(isNotAnchorChar);
        return "flow";
      case '"':
      case "'":
        this.flowKey = true;
        return yield* this.parseQuotedScalar();
      case ":": {
        const next = this.charAt(1);
        if (this.flowKey || isEmpty(next) || next === ",") {
          this.flowKey = false;
          yield* this.pushCount(1);
          yield* this.pushSpaces(true);
          return "flow";
        }
      }
      // fallthrough
      default:
        this.flowKey = false;
        return yield* this.parsePlainScalar();
    }
  }
  *parseQuotedScalar() {
    const quote2 = this.charAt(0);
    let end = this.buffer.indexOf(quote2, this.pos + 1);
    if (quote2 === "'") {
      while (end !== -1 && this.buffer[end + 1] === "'")
        end = this.buffer.indexOf("'", end + 2);
    } else {
      while (end !== -1) {
        let n = 0;
        while (this.buffer[end - 1 - n] === "\\")
          n += 1;
        if (n % 2 === 0)
          break;
        end = this.buffer.indexOf('"', end + 1);
      }
    }
    const qb = this.buffer.substring(0, end);
    let nl = qb.indexOf("\n", this.pos);
    if (nl !== -1) {
      while (nl !== -1) {
        const cs = this.continueScalar(nl + 1);
        if (cs === -1)
          break;
        nl = qb.indexOf("\n", cs);
      }
      if (nl !== -1) {
        end = nl - (qb[nl - 1] === "\r" ? 2 : 1);
      }
    }
    if (end === -1) {
      if (!this.atEnd)
        return this.setNext("quoted-scalar");
      end = this.buffer.length;
    }
    yield* this.pushToIndex(end + 1, false);
    return this.flowLevel ? "flow" : "doc";
  }
  *parseBlockScalarHeader() {
    this.blockScalarIndent = -1;
    this.blockScalarKeep = false;
    let i = this.pos;
    while (true) {
      const ch = this.buffer[++i];
      if (ch === "+")
        this.blockScalarKeep = true;
      else if (ch > "0" && ch <= "9")
        this.blockScalarIndent = Number(ch) - 1;
      else if (ch !== "-")
        break;
    }
    return yield* this.pushUntil((ch) => isEmpty(ch) || ch === "#");
  }
  *parseBlockScalar() {
    let nl = this.pos - 1;
    let indent = 0;
    let ch;
    loop: for (let i2 = this.pos; ch = this.buffer[i2]; ++i2) {
      switch (ch) {
        case " ":
          indent += 1;
          break;
        case "\n":
          nl = i2;
          indent = 0;
          break;
        case "\r": {
          const next = this.buffer[i2 + 1];
          if (!next && !this.atEnd)
            return this.setNext("block-scalar");
          if (next === "\n")
            break;
        }
        // fallthrough
        default:
          break loop;
      }
    }
    if (!ch && !this.atEnd)
      return this.setNext("block-scalar");
    if (indent >= this.indentNext) {
      if (this.blockScalarIndent === -1)
        this.indentNext = indent;
      else {
        this.indentNext = this.blockScalarIndent + (this.indentNext === 0 ? 1 : this.indentNext);
      }
      do {
        const cs = this.continueScalar(nl + 1);
        if (cs === -1)
          break;
        nl = this.buffer.indexOf("\n", cs);
      } while (nl !== -1);
      if (nl === -1) {
        if (!this.atEnd)
          return this.setNext("block-scalar");
        nl = this.buffer.length;
      }
    }
    let i = nl + 1;
    ch = this.buffer[i];
    while (ch === " ")
      ch = this.buffer[++i];
    if (ch === "	") {
      while (ch === "	" || ch === " " || ch === "\r" || ch === "\n")
        ch = this.buffer[++i];
      nl = i - 1;
    } else if (!this.blockScalarKeep) {
      do {
        let i2 = nl - 1;
        let ch2 = this.buffer[i2];
        if (ch2 === "\r")
          ch2 = this.buffer[--i2];
        const lastChar = i2;
        while (ch2 === " ")
          ch2 = this.buffer[--i2];
        if (ch2 === "\n" && i2 >= this.pos && i2 + 1 + indent > lastChar)
          nl = i2;
        else
          break;
      } while (true);
    }
    yield SCALAR2;
    yield* this.pushToIndex(nl + 1, true);
    return yield* this.parseLineStart();
  }
  *parsePlainScalar() {
    const inFlow = this.flowLevel > 0;
    let end = this.pos - 1;
    let i = this.pos - 1;
    let ch;
    while (ch = this.buffer[++i]) {
      if (ch === ":") {
        const next = this.buffer[i + 1];
        if (isEmpty(next) || inFlow && flowIndicatorChars.has(next))
          break;
        end = i;
      } else if (isEmpty(ch)) {
        let next = this.buffer[i + 1];
        if (ch === "\r") {
          if (next === "\n") {
            i += 1;
            ch = "\n";
            next = this.buffer[i + 1];
          } else
            end = i;
        }
        if (next === "#" || inFlow && flowIndicatorChars.has(next))
          break;
        if (ch === "\n") {
          const cs = this.continueScalar(i + 1);
          if (cs === -1)
            break;
          i = Math.max(i, cs - 2);
        }
      } else {
        if (inFlow && flowIndicatorChars.has(ch))
          break;
        end = i;
      }
    }
    if (!ch && !this.atEnd)
      return this.setNext("plain-scalar");
    yield SCALAR2;
    yield* this.pushToIndex(end + 1, true);
    return inFlow ? "flow" : "doc";
  }
  *pushCount(n) {
    if (n > 0) {
      yield this.buffer.substr(this.pos, n);
      this.pos += n;
      return n;
    }
    return 0;
  }
  *pushToIndex(i, allowEmpty) {
    const s = this.buffer.slice(this.pos, i);
    if (s) {
      yield s;
      this.pos += s.length;
      return s.length;
    } else if (allowEmpty)
      yield "";
    return 0;
  }
  *pushIndicators() {
    let n = 0;
    loop: while (true) {
      switch (this.charAt(0)) {
        case "!":
          n += yield* this.pushTag();
          n += yield* this.pushSpaces(true);
          continue loop;
        case "&":
          n += yield* this.pushUntil(isNotAnchorChar);
          n += yield* this.pushSpaces(true);
          continue loop;
        case "-":
        // this is an error
        case "?":
        // this is an error outside flow collections
        case ":": {
          const inFlow = this.flowLevel > 0;
          const ch1 = this.charAt(1);
          if (isEmpty(ch1) || inFlow && flowIndicatorChars.has(ch1)) {
            if (!inFlow)
              this.indentNext = this.indentValue + 1;
            else if (this.flowKey)
              this.flowKey = false;
            n += yield* this.pushCount(1);
            n += yield* this.pushSpaces(true);
            continue loop;
          }
        }
      }
      break loop;
    }
    return n;
  }
  *pushTag() {
    if (this.charAt(1) === "<") {
      let i = this.pos + 2;
      let ch = this.buffer[i];
      while (!isEmpty(ch) && ch !== ">")
        ch = this.buffer[++i];
      return yield* this.pushToIndex(ch === ">" ? i + 1 : i, false);
    } else {
      let i = this.pos + 1;
      let ch = this.buffer[i];
      while (ch) {
        if (tagChars.has(ch))
          ch = this.buffer[++i];
        else if (ch === "%" && hexDigits.has(this.buffer[i + 1]) && hexDigits.has(this.buffer[i + 2])) {
          ch = this.buffer[i += 3];
        } else
          break;
      }
      return yield* this.pushToIndex(i, false);
    }
  }
  *pushNewline() {
    const ch = this.buffer[this.pos];
    if (ch === "\n")
      return yield* this.pushCount(1);
    else if (ch === "\r" && this.charAt(1) === "\n")
      return yield* this.pushCount(2);
    else
      return 0;
  }
  *pushSpaces(allowTabs) {
    let i = this.pos - 1;
    let ch;
    do {
      ch = this.buffer[++i];
    } while (ch === " " || allowTabs && ch === "	");
    const n = i - this.pos;
    if (n > 0) {
      yield this.buffer.substr(this.pos, n);
      this.pos = i;
    }
    return n;
  }
  *pushUntil(test) {
    let i = this.pos;
    let ch = this.buffer[i];
    while (!test(ch))
      ch = this.buffer[++i];
    return yield* this.pushToIndex(i, false);
  }
};

// node_modules/yaml/browser/dist/parse/line-counter.js
var LineCounter = class {
  constructor() {
    this.lineStarts = [];
    this.addNewLine = (offset) => this.lineStarts.push(offset);
    this.linePos = (offset) => {
      let low = 0;
      let high = this.lineStarts.length;
      while (low < high) {
        const mid = low + high >> 1;
        if (this.lineStarts[mid] < offset)
          low = mid + 1;
        else
          high = mid;
      }
      if (this.lineStarts[low] === offset)
        return { line: low + 1, col: 1 };
      if (low === 0)
        return { line: 0, col: offset };
      const start = this.lineStarts[low - 1];
      return { line: low, col: offset - start + 1 };
    };
  }
};

// node_modules/yaml/browser/dist/parse/parser.js
function includesToken(list2, type) {
  for (let i = 0; i < list2.length; ++i)
    if (list2[i].type === type)
      return true;
  return false;
}
function findNonEmptyIndex(list2) {
  for (let i = 0; i < list2.length; ++i) {
    switch (list2[i].type) {
      case "space":
      case "comment":
      case "newline":
        break;
      default:
        return i;
    }
  }
  return -1;
}
function isFlowToken(token) {
  switch (token?.type) {
    case "alias":
    case "scalar":
    case "single-quoted-scalar":
    case "double-quoted-scalar":
    case "flow-collection":
      return true;
    default:
      return false;
  }
}
function getPrevProps(parent) {
  switch (parent.type) {
    case "document":
      return parent.start;
    case "block-map": {
      const it = parent.items[parent.items.length - 1];
      return it.sep ?? it.start;
    }
    case "block-seq":
      return parent.items[parent.items.length - 1].start;
    /* istanbul ignore next should not happen */
    default:
      return [];
  }
}
function getFirstKeyStartProps(prev) {
  if (prev.length === 0)
    return [];
  let i = prev.length;
  loop: while (--i >= 0) {
    switch (prev[i].type) {
      case "doc-start":
      case "explicit-key-ind":
      case "map-value-ind":
      case "seq-item-ind":
      case "newline":
        break loop;
    }
  }
  while (prev[++i]?.type === "space") {
  }
  return prev.splice(i, prev.length);
}
function arrayPushArray(target, source) {
  if (source.length < 1e5)
    Array.prototype.push.apply(target, source);
  else
    for (let i = 0; i < source.length; ++i)
      target.push(source[i]);
}
function fixFlowSeqItems(fc) {
  if (fc.start.type === "flow-seq-start") {
    for (const it of fc.items) {
      if (it.sep && !it.value && !includesToken(it.start, "explicit-key-ind") && !includesToken(it.sep, "map-value-ind")) {
        if (it.key)
          it.value = it.key;
        delete it.key;
        if (isFlowToken(it.value)) {
          if (it.value.end)
            arrayPushArray(it.value.end, it.sep);
          else
            it.value.end = it.sep;
        } else
          arrayPushArray(it.start, it.sep);
        delete it.sep;
      }
    }
  }
}
var Parser2 = class {
  /**
   * @param onNewLine - If defined, called separately with the start position of
   *   each new line (in `parse()`, including the start of input).
   */
  constructor(onNewLine) {
    this.atNewLine = true;
    this.atScalar = false;
    this.indent = 0;
    this.offset = 0;
    this.onKeyLine = false;
    this.stack = [];
    this.source = "";
    this.type = "";
    this.lexer = new Lexer();
    this.onNewLine = onNewLine;
  }
  /**
   * Parse `source` as a YAML stream.
   * If `incomplete`, a part of the last line may be left as a buffer for the next call.
   *
   * Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
   *
   * @returns A generator of tokens representing each directive, document, and other structure.
   */
  *parse(source, incomplete = false) {
    if (this.onNewLine && this.offset === 0)
      this.onNewLine(0);
    for (const lexeme of this.lexer.lex(source, incomplete))
      yield* this.next(lexeme);
    if (!incomplete)
      yield* this.end();
  }
  /**
   * Advance the parser by the `source` of one lexical token.
   */
  *next(source) {
    this.source = source;
    if (this.atScalar) {
      this.atScalar = false;
      yield* this.step();
      this.offset += source.length;
      return;
    }
    const type = tokenType(source);
    if (!type) {
      const message = `Not a YAML token: ${source}`;
      yield* this.pop({ type: "error", offset: this.offset, message, source });
      this.offset += source.length;
    } else if (type === "scalar") {
      this.atNewLine = false;
      this.atScalar = true;
      this.type = "scalar";
    } else {
      this.type = type;
      yield* this.step();
      switch (type) {
        case "newline":
          this.atNewLine = true;
          this.indent = 0;
          if (this.onNewLine)
            this.onNewLine(this.offset + source.length);
          break;
        case "space":
          if (this.atNewLine && source[0] === " ")
            this.indent += source.length;
          break;
        case "explicit-key-ind":
        case "map-value-ind":
        case "seq-item-ind":
          if (this.atNewLine)
            this.indent += source.length;
          break;
        case "doc-mode":
        case "flow-error-end":
          return;
        default:
          this.atNewLine = false;
      }
      this.offset += source.length;
    }
  }
  /** Call at end of input to push out any remaining constructions */
  *end() {
    while (this.stack.length > 0)
      yield* this.pop();
  }
  get sourceToken() {
    const st = {
      type: this.type,
      offset: this.offset,
      indent: this.indent,
      source: this.source
    };
    return st;
  }
  *step() {
    const top = this.peek(1);
    if (this.type === "doc-end" && top?.type !== "doc-end") {
      while (this.stack.length > 0)
        yield* this.pop();
      this.stack.push({
        type: "doc-end",
        offset: this.offset,
        source: this.source
      });
      return;
    }
    if (!top)
      return yield* this.stream();
    switch (top.type) {
      case "document":
        return yield* this.document(top);
      case "alias":
      case "scalar":
      case "single-quoted-scalar":
      case "double-quoted-scalar":
        return yield* this.scalar(top);
      case "block-scalar":
        return yield* this.blockScalar(top);
      case "block-map":
        return yield* this.blockMap(top);
      case "block-seq":
        return yield* this.blockSequence(top);
      case "flow-collection":
        return yield* this.flowCollection(top);
      case "doc-end":
        return yield* this.documentEnd(top);
    }
    yield* this.pop();
  }
  peek(n) {
    return this.stack[this.stack.length - n];
  }
  *pop(error) {
    const token = error ?? this.stack.pop();
    if (!token) {
      const message = "Tried to pop an empty stack";
      yield { type: "error", offset: this.offset, source: "", message };
    } else if (this.stack.length === 0) {
      yield token;
    } else {
      const top = this.peek(1);
      if (token.type === "block-scalar") {
        token.indent = "indent" in top ? top.indent : 0;
      } else if (token.type === "flow-collection" && top.type === "document") {
        token.indent = 0;
      }
      if (token.type === "flow-collection")
        fixFlowSeqItems(token);
      switch (top.type) {
        case "document":
          top.value = token;
          break;
        case "block-scalar":
          top.props.push(token);
          break;
        case "block-map": {
          const it = top.items[top.items.length - 1];
          if (it.value) {
            top.items.push({ start: [], key: token, sep: [] });
            this.onKeyLine = true;
            return;
          } else if (it.sep) {
            it.value = token;
          } else {
            Object.assign(it, { key: token, sep: [] });
            this.onKeyLine = !it.explicitKey;
            return;
          }
          break;
        }
        case "block-seq": {
          const it = top.items[top.items.length - 1];
          if (it.value)
            top.items.push({ start: [], value: token });
          else
            it.value = token;
          break;
        }
        case "flow-collection": {
          const it = top.items[top.items.length - 1];
          if (!it || it.value)
            top.items.push({ start: [], key: token, sep: [] });
          else if (it.sep)
            it.value = token;
          else
            Object.assign(it, { key: token, sep: [] });
          return;
        }
        /* istanbul ignore next should not happen */
        default:
          yield* this.pop();
          yield* this.pop(token);
      }
      if ((top.type === "document" || top.type === "block-map" || top.type === "block-seq") && (token.type === "block-map" || token.type === "block-seq")) {
        const last = token.items[token.items.length - 1];
        if (last && !last.sep && !last.value && last.start.length > 0 && findNonEmptyIndex(last.start) === -1 && (token.indent === 0 || last.start.every((st) => st.type !== "comment" || st.indent < token.indent))) {
          if (top.type === "document")
            top.end = last.start;
          else
            top.items.push({ start: last.start });
          token.items.splice(-1, 1);
        }
      }
    }
  }
  *stream() {
    switch (this.type) {
      case "directive-line":
        yield { type: "directive", offset: this.offset, source: this.source };
        return;
      case "byte-order-mark":
      case "space":
      case "comment":
      case "newline":
        yield this.sourceToken;
        return;
      case "doc-mode":
      case "doc-start": {
        const doc = {
          type: "document",
          offset: this.offset,
          start: []
        };
        if (this.type === "doc-start")
          doc.start.push(this.sourceToken);
        this.stack.push(doc);
        return;
      }
    }
    yield {
      type: "error",
      offset: this.offset,
      message: `Unexpected ${this.type} token in YAML stream`,
      source: this.source
    };
  }
  *document(doc) {
    if (doc.value)
      return yield* this.lineEnd(doc);
    switch (this.type) {
      case "doc-start": {
        if (findNonEmptyIndex(doc.start) !== -1) {
          yield* this.pop();
          yield* this.step();
        } else
          doc.start.push(this.sourceToken);
        return;
      }
      case "anchor":
      case "tag":
      case "space":
      case "comment":
      case "newline":
        doc.start.push(this.sourceToken);
        return;
    }
    const bv = this.startBlockValue(doc);
    if (bv)
      this.stack.push(bv);
    else {
      yield {
        type: "error",
        offset: this.offset,
        message: `Unexpected ${this.type} token in YAML document`,
        source: this.source
      };
    }
  }
  *scalar(scalar) {
    if (this.type === "map-value-ind") {
      const prev = getPrevProps(this.peek(2));
      const start = getFirstKeyStartProps(prev);
      let sep2;
      if (scalar.end) {
        sep2 = scalar.end;
        sep2.push(this.sourceToken);
        delete scalar.end;
      } else
        sep2 = [this.sourceToken];
      const map2 = {
        type: "block-map",
        offset: scalar.offset,
        indent: scalar.indent,
        items: [{ start, key: scalar, sep: sep2 }]
      };
      this.onKeyLine = true;
      this.stack[this.stack.length - 1] = map2;
    } else
      yield* this.lineEnd(scalar);
  }
  *blockScalar(scalar) {
    switch (this.type) {
      case "space":
      case "comment":
      case "newline":
        scalar.props.push(this.sourceToken);
        return;
      case "scalar":
        scalar.source = this.source;
        this.atNewLine = true;
        this.indent = 0;
        if (this.onNewLine) {
          let nl = this.source.indexOf("\n") + 1;
          while (nl !== 0) {
            this.onNewLine(this.offset + nl);
            nl = this.source.indexOf("\n", nl) + 1;
          }
        }
        yield* this.pop();
        break;
      /* istanbul ignore next should not happen */
      default:
        yield* this.pop();
        yield* this.step();
    }
  }
  *blockMap(map2) {
    const it = map2.items[map2.items.length - 1];
    switch (this.type) {
      case "newline":
        this.onKeyLine = false;
        if (it.value) {
          const end = "end" in it.value ? it.value.end : void 0;
          const last = Array.isArray(end) ? end[end.length - 1] : void 0;
          if (last?.type === "comment")
            end?.push(this.sourceToken);
          else
            map2.items.push({ start: [this.sourceToken] });
        } else if (it.sep) {
          it.sep.push(this.sourceToken);
        } else {
          it.start.push(this.sourceToken);
        }
        return;
      case "space":
      case "comment":
        if (it.value) {
          map2.items.push({ start: [this.sourceToken] });
        } else if (it.sep) {
          it.sep.push(this.sourceToken);
        } else {
          if (this.atIndentedComment(it.start, map2.indent)) {
            const prev = map2.items[map2.items.length - 2];
            const end = prev?.value?.end;
            if (Array.isArray(end)) {
              arrayPushArray(end, it.start);
              end.push(this.sourceToken);
              map2.items.pop();
              return;
            }
          }
          it.start.push(this.sourceToken);
        }
        return;
    }
    if (this.indent >= map2.indent) {
      const atMapIndent = !this.onKeyLine && this.indent === map2.indent;
      const atNextItem = atMapIndent && (it.sep || it.explicitKey) && this.type !== "seq-item-ind";
      let start = [];
      if (atNextItem && it.sep && !it.value) {
        const nl = [];
        for (let i = 0; i < it.sep.length; ++i) {
          const st = it.sep[i];
          switch (st.type) {
            case "newline":
              nl.push(i);
              break;
            case "space":
              break;
            case "comment":
              if (st.indent > map2.indent)
                nl.length = 0;
              break;
            default:
              nl.length = 0;
          }
        }
        if (nl.length >= 2)
          start = it.sep.splice(nl[1]);
      }
      switch (this.type) {
        case "anchor":
        case "tag":
          if (atNextItem || it.value) {
            start.push(this.sourceToken);
            map2.items.push({ start });
            this.onKeyLine = true;
          } else if (it.sep) {
            it.sep.push(this.sourceToken);
          } else {
            it.start.push(this.sourceToken);
          }
          return;
        case "explicit-key-ind":
          if (!it.sep && !it.explicitKey) {
            it.start.push(this.sourceToken);
            it.explicitKey = true;
          } else if (atNextItem || it.value) {
            start.push(this.sourceToken);
            map2.items.push({ start, explicitKey: true });
          } else {
            this.stack.push({
              type: "block-map",
              offset: this.offset,
              indent: this.indent,
              items: [{ start: [this.sourceToken], explicitKey: true }]
            });
          }
          this.onKeyLine = true;
          return;
        case "map-value-ind":
          if (it.explicitKey) {
            if (!it.sep) {
              if (includesToken(it.start, "newline")) {
                Object.assign(it, { key: null, sep: [this.sourceToken] });
              } else {
                const start2 = getFirstKeyStartProps(it.start);
                this.stack.push({
                  type: "block-map",
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start: start2, key: null, sep: [this.sourceToken] }]
                });
              }
            } else if (it.value) {
              map2.items.push({ start: [], key: null, sep: [this.sourceToken] });
            } else if (includesToken(it.sep, "map-value-ind")) {
              this.stack.push({
                type: "block-map",
                offset: this.offset,
                indent: this.indent,
                items: [{ start, key: null, sep: [this.sourceToken] }]
              });
            } else if (isFlowToken(it.key) && !includesToken(it.sep, "newline")) {
              const start2 = getFirstKeyStartProps(it.start);
              const key = it.key;
              const sep2 = it.sep;
              sep2.push(this.sourceToken);
              delete it.key;
              delete it.sep;
              this.stack.push({
                type: "block-map",
                offset: this.offset,
                indent: this.indent,
                items: [{ start: start2, key, sep: sep2 }]
              });
            } else if (start.length > 0) {
              it.sep = it.sep.concat(start, this.sourceToken);
            } else {
              it.sep.push(this.sourceToken);
            }
          } else {
            if (!it.sep) {
              Object.assign(it, { key: null, sep: [this.sourceToken] });
            } else if (it.value || atNextItem) {
              map2.items.push({ start, key: null, sep: [this.sourceToken] });
            } else if (includesToken(it.sep, "map-value-ind")) {
              this.stack.push({
                type: "block-map",
                offset: this.offset,
                indent: this.indent,
                items: [{ start: [], key: null, sep: [this.sourceToken] }]
              });
            } else {
              it.sep.push(this.sourceToken);
            }
          }
          this.onKeyLine = true;
          return;
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar": {
          const fs = this.flowScalar(this.type);
          if (atNextItem || it.value) {
            map2.items.push({ start, key: fs, sep: [] });
            this.onKeyLine = true;
          } else if (it.sep) {
            this.stack.push(fs);
          } else {
            Object.assign(it, { key: fs, sep: [] });
            this.onKeyLine = true;
          }
          return;
        }
        default: {
          const bv = this.startBlockValue(map2);
          if (bv) {
            if (bv.type === "block-seq") {
              if (!it.explicitKey && it.sep && !includesToken(it.sep, "newline")) {
                yield* this.pop({
                  type: "error",
                  offset: this.offset,
                  message: "Unexpected block-seq-ind on same line with key",
                  source: this.source
                });
                return;
              }
            } else if (atMapIndent) {
              map2.items.push({ start });
            }
            this.stack.push(bv);
            return;
          }
        }
      }
    }
    yield* this.pop();
    yield* this.step();
  }
  *blockSequence(seq2) {
    const it = seq2.items[seq2.items.length - 1];
    switch (this.type) {
      case "newline":
        if (it.value) {
          const end = "end" in it.value ? it.value.end : void 0;
          const last = Array.isArray(end) ? end[end.length - 1] : void 0;
          if (last?.type === "comment")
            end?.push(this.sourceToken);
          else
            seq2.items.push({ start: [this.sourceToken] });
        } else
          it.start.push(this.sourceToken);
        return;
      case "space":
      case "comment":
        if (it.value)
          seq2.items.push({ start: [this.sourceToken] });
        else {
          if (this.atIndentedComment(it.start, seq2.indent)) {
            const prev = seq2.items[seq2.items.length - 2];
            const end = prev?.value?.end;
            if (Array.isArray(end)) {
              arrayPushArray(end, it.start);
              end.push(this.sourceToken);
              seq2.items.pop();
              return;
            }
          }
          it.start.push(this.sourceToken);
        }
        return;
      case "anchor":
      case "tag":
        if (it.value || this.indent <= seq2.indent)
          break;
        it.start.push(this.sourceToken);
        return;
      case "seq-item-ind":
        if (this.indent !== seq2.indent)
          break;
        if (it.value || includesToken(it.start, "seq-item-ind"))
          seq2.items.push({ start: [this.sourceToken] });
        else
          it.start.push(this.sourceToken);
        return;
    }
    if (this.indent > seq2.indent) {
      const bv = this.startBlockValue(seq2);
      if (bv) {
        this.stack.push(bv);
        return;
      }
    }
    yield* this.pop();
    yield* this.step();
  }
  *flowCollection(fc) {
    const it = fc.items[fc.items.length - 1];
    if (this.type === "flow-error-end") {
      let top;
      do {
        yield* this.pop();
        top = this.peek(1);
      } while (top?.type === "flow-collection");
    } else if (fc.end.length === 0) {
      switch (this.type) {
        case "comma":
        case "explicit-key-ind":
          if (!it || it.sep)
            fc.items.push({ start: [this.sourceToken] });
          else
            it.start.push(this.sourceToken);
          return;
        case "map-value-ind":
          if (!it || it.value)
            fc.items.push({ start: [], key: null, sep: [this.sourceToken] });
          else if (it.sep)
            it.sep.push(this.sourceToken);
          else
            Object.assign(it, { key: null, sep: [this.sourceToken] });
          return;
        case "space":
        case "comment":
        case "newline":
        case "anchor":
        case "tag":
          if (!it || it.value)
            fc.items.push({ start: [this.sourceToken] });
          else if (it.sep)
            it.sep.push(this.sourceToken);
          else
            it.start.push(this.sourceToken);
          return;
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar": {
          const fs = this.flowScalar(this.type);
          if (!it || it.value)
            fc.items.push({ start: [], key: fs, sep: [] });
          else if (it.sep)
            this.stack.push(fs);
          else
            Object.assign(it, { key: fs, sep: [] });
          return;
        }
        case "flow-map-end":
        case "flow-seq-end":
          fc.end.push(this.sourceToken);
          return;
      }
      const bv = this.startBlockValue(fc);
      if (bv)
        this.stack.push(bv);
      else {
        yield* this.pop();
        yield* this.step();
      }
    } else {
      const parent = this.peek(2);
      if (parent.type === "block-map" && (this.type === "map-value-ind" && parent.indent === fc.indent || this.type === "newline" && !parent.items[parent.items.length - 1].sep)) {
        yield* this.pop();
        yield* this.step();
      } else if (this.type === "map-value-ind" && parent.type !== "flow-collection") {
        const prev = getPrevProps(parent);
        const start = getFirstKeyStartProps(prev);
        fixFlowSeqItems(fc);
        const sep2 = fc.end.splice(1, fc.end.length);
        sep2.push(this.sourceToken);
        const map2 = {
          type: "block-map",
          offset: fc.offset,
          indent: fc.indent,
          items: [{ start, key: fc, sep: sep2 }]
        };
        this.onKeyLine = true;
        this.stack[this.stack.length - 1] = map2;
      } else {
        yield* this.lineEnd(fc);
      }
    }
  }
  flowScalar(type) {
    if (this.onNewLine) {
      let nl = this.source.indexOf("\n") + 1;
      while (nl !== 0) {
        this.onNewLine(this.offset + nl);
        nl = this.source.indexOf("\n", nl) + 1;
      }
    }
    return {
      type,
      offset: this.offset,
      indent: this.indent,
      source: this.source
    };
  }
  startBlockValue(parent) {
    switch (this.type) {
      case "alias":
      case "scalar":
      case "single-quoted-scalar":
      case "double-quoted-scalar":
        return this.flowScalar(this.type);
      case "block-scalar-header":
        return {
          type: "block-scalar",
          offset: this.offset,
          indent: this.indent,
          props: [this.sourceToken],
          source: ""
        };
      case "flow-map-start":
      case "flow-seq-start":
        return {
          type: "flow-collection",
          offset: this.offset,
          indent: this.indent,
          start: this.sourceToken,
          items: [],
          end: []
        };
      case "seq-item-ind":
        return {
          type: "block-seq",
          offset: this.offset,
          indent: this.indent,
          items: [{ start: [this.sourceToken] }]
        };
      case "explicit-key-ind": {
        this.onKeyLine = true;
        const prev = getPrevProps(parent);
        const start = getFirstKeyStartProps(prev);
        start.push(this.sourceToken);
        return {
          type: "block-map",
          offset: this.offset,
          indent: this.indent,
          items: [{ start, explicitKey: true }]
        };
      }
      case "map-value-ind": {
        this.onKeyLine = true;
        const prev = getPrevProps(parent);
        const start = getFirstKeyStartProps(prev);
        return {
          type: "block-map",
          offset: this.offset,
          indent: this.indent,
          items: [{ start, key: null, sep: [this.sourceToken] }]
        };
      }
    }
    return null;
  }
  atIndentedComment(start, indent) {
    if (this.type !== "comment")
      return false;
    if (this.indent <= indent)
      return false;
    return start.every((st) => st.type === "newline" || st.type === "space");
  }
  *documentEnd(docEnd) {
    if (this.type !== "doc-mode") {
      if (docEnd.end)
        docEnd.end.push(this.sourceToken);
      else
        docEnd.end = [this.sourceToken];
      if (this.type === "newline")
        yield* this.pop();
    }
  }
  *lineEnd(token) {
    switch (this.type) {
      case "comma":
      case "doc-start":
      case "doc-end":
      case "flow-seq-end":
      case "flow-map-end":
      case "map-value-ind":
        yield* this.pop();
        yield* this.step();
        break;
      case "newline":
        this.onKeyLine = false;
      // fallthrough
      case "space":
      case "comment":
      default:
        if (token.end)
          token.end.push(this.sourceToken);
        else
          token.end = [this.sourceToken];
        if (this.type === "newline")
          yield* this.pop();
    }
  }
};

// node_modules/yaml/browser/dist/public-api.js
function parseOptions(options) {
  const prettyErrors = options.prettyErrors !== false;
  const lineCounter = options.lineCounter || prettyErrors && new LineCounter() || null;
  return { lineCounter, prettyErrors };
}
function parseDocument(source, options = {}) {
  const { lineCounter, prettyErrors } = parseOptions(options);
  const parser = new Parser2(lineCounter?.addNewLine);
  const composer = new Composer(options);
  let doc = null;
  for (const _doc of composer.compose(parser.parse(source), true, source.length)) {
    if (!doc)
      doc = _doc;
    else if (doc.options.logLevel !== "silent") {
      doc.errors.push(new YAMLParseError(_doc.range.slice(0, 2), "MULTIPLE_DOCS", "Source contains multiple documents; please use YAML.parseAllDocuments()"));
      break;
    }
  }
  if (prettyErrors && lineCounter) {
    doc.errors.forEach(prettifyError(source, lineCounter));
    doc.warnings.forEach(prettifyError(source, lineCounter));
  }
  return doc;
}

// src/yaml.ts
var Source = class {
  constructor(text) {
    this.text = text;
    this.doc = parseDocument(text, { lineCounter: this.lines, strict: true, uniqueKeys: true, logLevel: "silent" });
  }
  text;
  doc;
  lines = new LineCounter();
  maps = /* @__PURE__ */ new Map();
  position(offset) {
    const p = this.lines.linePos(Math.max(0, Math.min(offset, this.text.length)));
    return { line: Math.max(1, p.line), column: Math.max(1, p.col) };
  }
  resolve(node) {
    let n = node;
    for (let i = 0; i < 10 && isAlias(n); i++) n = n.resolve(this.doc);
    return isMap(n) || isSeq(n) || isScalar(n) ? n : null;
  }
  get(node, key) {
    const m = this.resolve(node);
    if (!isMap(m)) return null;
    for (const p of m.items) if (isScalar(p.key) && String(p.key.value) === key) return this.resolve(p.value);
    return null;
  }
  entries(node) {
    const m = this.resolve(node);
    if (!isMap(m)) return [];
    const out = [];
    for (const p of m.items) if (isScalar(p.key)) out.push({ key: String(p.key.value), keyNode: p.key, value: this.resolve(p.value) });
    return out;
  }
  items(node) {
    const s = this.resolve(node);
    return isSeq(s) ? s.items.map((i) => this.resolve(i)).filter((i) => i !== null) : [];
  }
  string(node) {
    const s = this.resolve(node);
    if (!isScalar(s) || s.value === null || s.value === void 0) return null;
    return typeof s.value === "string" ? s.value : s.source ?? String(s.value);
  }
  /** Every scalar below a node. Each node is visited once, so aliases cannot blow up. */
  scalars(node) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    const stack = [node];
    while (stack.length > 0) {
      const n = this.resolve(stack.pop());
      if (n === null || seen.has(n)) continue;
      seen.add(n);
      if (isScalar(n)) out.push(String(n.value));
      else if (isMap(n)) for (const p of n.items) stack.push(p.value);
      else if (isSeq(n)) stack.push(...n.items);
    }
    return out;
  }
  /**
   * Maps offsets in a scalar's value to offsets in the file.
   * Exact for literal blocks and for flow scalars without escapes; otherwise null, and callers use the node start.
   */
  offsetMap(node) {
    let map2 = this.maps.get(node);
    if (map2 === void 0) this.maps.set(node, map2 = this.computeMap(node));
    return map2;
  }
  computeMap(node) {
    const range = node.range;
    if (!range || typeof node.value !== "string") return null;
    const [start, end] = range;
    if (node.type === "BLOCK_LITERAL") {
      const lines = node.value.split("\n");
      let at = this.text.indexOf("\n", start) + 1;
      if (at === 0) return null;
      const valueStarts = [];
      const fileStarts = [];
      let v = 0;
      for (const line of lines) {
        const eol = this.text.indexOf("\n", at);
        const raw = this.text.slice(at, eol < 0 ? this.text.length : eol).replace(/\r$/, "");
        if (line !== "" && !raw.endsWith(line)) return null;
        valueStarts.push(v);
        fileStarts.push(at + raw.length - line.length);
        v += line.length + 1;
        if (eol < 0) break;
        at = eol + 1;
      }
      return (offset) => {
        let lo = 0;
        let hi = valueStarts.length - 1;
        while (lo < hi) {
          const mid = lo + hi + 1 >> 1;
          if ((valueStarts[mid] ?? 0) <= offset) lo = mid;
          else hi = mid - 1;
        }
        return (fileStarts[lo] ?? start) + offset - (valueStarts[lo] ?? 0);
      };
    }
    const quote2 = node.type === "PLAIN" ? 0 : 1;
    return this.text.slice(start + quote2, start + quote2 + node.value.length) === node.value && end >= start ? (o) => start + quote2 + o : null;
  }
};

// src/fixes.ts
var quoted = (ids) => ids.map((i) => `\`${i}\``).join(", ");
var applyEdits = (text, edits) => [...edits].sort((a, b) => b.start - a.start || b.end - a.end).reduce((t, e) => t.slice(0, e.start) + e.text + t.slice(e.end), text);
var applyFix = (text, fix) => applyEdits(text, fix.edits);
function changes(text, edits) {
  const spans = [];
  for (const e of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const from = text.lastIndexOf("\n", e.start - 1) + 1;
    const eol = text.indexOf("\n", e.end > e.start && text[e.end - 1] === "\n" ? e.end - 1 : e.end);
    const to = eol < 0 ? text.length : eol;
    const last = spans[spans.length - 1];
    if (last && from <= last.to) {
      last.to = Math.max(last.to, to);
      last.edits.push(e);
    } else spans.push({ from, to, edits: [e] });
  }
  return spans.map((s) => {
    const remove = text.slice(s.from, s.to).split("\n").map((l) => l.replace(/\r$/, ""));
    const shifted = s.edits.map((e) => ({ start: e.start - s.from, end: Math.min(e.end, s.to) - s.from, text: e.end > s.to ? e.text.replace(/\n$/, "") : e.text }));
    const add = applyEdits(text.slice(s.from, s.to), shifted).split("\n").map((l) => l.replace(/\r$/, ""));
    let line = text.slice(0, s.from).split("\n").length;
    while (remove.length > 0 && remove[0] === add[0]) {
      remove.shift();
      add.shift();
      line++;
    }
    while (remove.length > 0 && remove[remove.length - 1] === add[add.length - 1]) {
      remove.pop();
      add.pop();
    }
    return { line, remove, add };
  });
}
var isFlow = (src, node) => src.text[node.range?.[0] ?? 0] === "{";
var indentOf = (src, offset) => " ".repeat(src.position(offset).column - 1);
function inScript(src, step, run, description, edits) {
  const value = String(run.value);
  const map2 = src.offsetMap(run);
  if (map2 && (run.type === "BLOCK_LITERAL" || !edits.some((e) => e.text.includes("\n")))) return [{
    description,
    requires: null,
    edits: edits.map((e) => {
      const start2 = map2(e.start);
      const inLine = e.start === 0 ? 0 : e.start - (value.lastIndexOf("\n", e.start - 1) + 1);
      return { start: start2, end: map2(e.end), text: e.text.replace(/\n/g, `
${" ".repeat(Math.max(0, src.position(start2).column - 1 - inLine))}`) };
    })
  }];
  const key = src.entries(step.node).find((e) => e.key === "run")?.keyNode.range?.[0];
  if (!run.range || key === void 0) return [];
  const [start, end] = run.range;
  const script = applyEdits(value, edits).replace(/\n$/, "");
  const indent = `${indentOf(src, key)}  `;
  const block = `|
${script.split("\n").map((l) => l === "" ? "" : indent + l).join("\n")}${src.text[end - 1] === "\n" ? "\n" : ""}`;
  return [{ description, requires: null, edits: [{ start, end, text: isFlow(src, step.node) ? JSON.stringify(script) : block }] }];
}
function useBash(src, step, description) {
  const own = src.get(step.node, "shell")?.range;
  const key = src.entries(step.node).find((e) => e.key === "run")?.keyNode.range?.[0];
  if (own) return [{ description, requires: null, edits: [{ start: own[0], end: own[1], text: "bash" }] }];
  if (key === void 0) return [];
  return [{ description, requires: null, edits: [{ start: key, end: key, text: isFlow(src, step.node) ? "shell: bash, " : `shell: bash
${indentOf(src, key)}` }] }];
}
var listsOf = /* @__PURE__ */ new WeakMap();
function lists(ast) {
  const known = listsOf.get(ast);
  if (known) return known;
  const out = [ast];
  listsOf.set(ast, out);
  const word = (w) => out.push(...w.subs, ...w.procs);
  walk(ast, (c) => {
    if (c.type === "simple") {
      [...c.assigns, ...c.words].forEach(word);
      for (const r of c.redirs) out.push(...r.subs);
    }
    if (c.type === "test") out.push(...c.subs);
    if (c.type === "subshell" || c.type === "brace") out.push(c.body);
    if (c.type === "while" || c.type === "for") out.push(c.body, ...c.cond ? [c.cond] : []);
    if (c.type === "if") out.push(...c.clauses.flatMap((k) => [k.cond, k.body]), ...c.otherwise ? [c.otherwise] : []);
    if (c.type === "case") {
      word(c.word);
      out.push(...c.bodies);
    }
  });
  return out;
}
var substitutionsOf = /* @__PURE__ */ new WeakMap();
function substitutions(ast) {
  const known = substitutionsOf.get(ast);
  if (known) return known;
  const out = [];
  walk(ast, (c) => {
    if (c.type !== "simple") return;
    const subs = [...[...c.assigns, ...c.words].flatMap((w) => w.subs), ...c.redirs.flatMap((r) => r.subs)];
    if (subs.length > 0) out.push({ c, subs });
  });
  substitutionsOf.set(ast, out);
  return out;
}
var pipelines = (item) => [item.first, ...item.rest.map((r) => r.pipeline)];
var itemsAround = (ast, c) => lists(ast).flatMap((l) => l.items).filter((i) => i.start <= c.start && c.end <= i.end).sort((a, b) => a.end - a.start - (b.end - b.start));
function itemOf(ast, command) {
  for (const l of lists(ast)) for (const i of l.items) if (pipelines(i).some((p) => p.commands.includes(command))) return i;
  return null;
}
var lineIndent = (script, offset) => /^[ \t]*/.exec(script.slice(offset === 0 ? 0 : script.lastIndexOf("\n", offset - 1) + 1))?.[0] ?? "";
var unusedName = (script, base2) => {
  let name = base2;
  for (let i = 2; script.includes(name); i++) name = `${base2}${i}`;
  return name;
};
function posixFixes(src, step, run, shell, rule2, ast, target) {
  if (rule2 === "VL104") return [];
  const script = String(run.value);
  const edit = (description, edits) => inScript(src, step, run, description, edits);
  const at = (offset, text) => ({ start: offset, end: offset, text });
  const item = itemOf(ast, target);
  if (item === null) return [];
  const index = pipelines(item).findIndex((p) => p.commands.includes(target));
  const pipeline = pipelines(item)[index];
  if (pipeline === void 0) return [];
  if (rule2 === "VL101") {
    const sh = shell.mode.substitutionInheritsErrexit;
    const early = pipeline.commands.some((c) => c.type === "simple" && c.words[0]?.lit === "head") ? " `head` can stop reading early, and then a command it cuts off counts as failed; write to a file first if that matters." : "";
    const bash = useBash(src, step, `Run the step with \`shell: bash\`, which adds \`-o pipefail\`. This applies to every pipeline in the step.${sh ? " The image or runner must have bash." : ""}${early}`);
    const set2 = (options) => edit(`Turn on pipefail at the start of the script. This applies to every pipeline in the step.${early}`, [at(0, `set ${options} pipefail
`)]);
    return sh || !shell.explicit ? [...bash, ...sh ? [] : set2("-o")] : [...set2("-o"), ...set2("-eo"), ...bash];
  }
  const exit = "Stop the script when the command fails.";
  if (rule2 === "VL102") {
    const around = itemsAround(ast, target).map((i) => ({ i, n: pipelines(i).findIndex((p) => p.start <= target.start && target.end <= p.end) }));
    const jump = around.map(({ i, n }) => i.rest[n]?.pipeline).find((p) => p?.commands.some((c) => c.type === "simple" && /^(break|exit|return)$/.test(c.words[0]?.lit ?? "")));
    if (jump) {
      const loops = [];
      walk(ast, (c) => {
        if ((c.type === "for" || c.type === "while") && c.start <= target.start && target.end <= c.end) loops.push(c);
      });
      const loop = loops[loops.length - 1];
      const own = loop && itemOf(ast, loop);
      if (!loop || own?.first.commands.length !== 1 || own.rest.length > 0) return [];
      const ok = unusedName(script, "verdict_ok");
      const indent = lineIndent(script, loop.start);
      return edit("Keep the retries, and fail when the last one has failed.", [
        at(loop.start, `${ok}=0
${indent}`),
        at(jump.start, `{ ${ok}=1; `),
        at(jump.end, "; }"),
        at(loop.end, `
${indent}[ "$${ok}" = 1 ] || exit 1`)
      ]);
    }
    const split = around.flatMap(({ i, n }) => {
      const [before, next] = [pipelines(i)[n], i.rest[n]];
      if (!before || !next || i.rest.some((r) => r.op !== "&&")) return [];
      return edit("Put the command on its own line, so that `-e` stops the script when it fails.", [{ start: before.end, end: next.pipeline.start, text: `
${lineIndent(script, i.start)}` }]);
    });
    return [
      ...split,
      ...edit(exit, [at(pipeline.start, "{ "), at(pipeline.end, " || exit 1; }")])
    ];
  }
  const out = edit(exit, [at(pipeline.end, " || exit 1")]);
  if (item.background) {
    const pid = unusedName(script, "verdict_pid");
    const amp = script.indexOf("&", item.end) + 1;
    const indent = lineIndent(script, item.start);
    let wait = null;
    walk(ast, (c) => {
      if (c.type === "simple" && c.start > item.start && c.words.length === 1 && c.words[0]?.lit === "wait") wait ??= c.start;
    });
    const gap = /^[ \t]*/.exec(script.slice(amp))?.[0].length ?? 0;
    const rest = /^(\n|$)/.test(script.slice(amp + gap)) ? "" : `
${indent}`;
    out.push(...edit("Wait for this process by its id, which returns its exit status.", [
      { start: amp, end: amp + gap, text: `
${indent}${pid}=$!${rest}` },
      wait === null ? at(script.trimEnd().length, `
wait "$${pid}"`) : at(wait, `wait "$${pid}"
${lineIndent(script, wait)}`)
    ]));
  }
  for (const { c, subs } of substitutions(ast)) {
    const sub = subs.find((s) => s.items.some((i) => pipelines(i).some((p) => p.commands.includes(target))));
    const outer = sub ? itemOf(ast, c) : null;
    if (sub?.start === void 0 || sub.end === void 0 || outer?.first.commands[0] !== c) continue;
    const name = unusedName(script, "verdict_output");
    out.push(...edit("Run the command in an assignment of its own, which keeps its exit status.", [
      at(outer.start, `${name}=${script.slice(sub.start, sub.end)}
${lineIndent(script, outer.start)}`),
      { start: sub.start, end: sub.end, text: `\${${name}}` }
    ]));
  }
  return out;
}
function pwshFixes(src, step, run, end) {
  const indent = lineIndent(String(run.value), end);
  return [
    ...inScript(src, step, run, "Stop when the command fails.", [{ start: end, end, text: `
${indent}if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` }]),
    // The script also runs on Linux or macOS, where the line above is not valid.
    ...step.shells.length > 1 ? useBash(src, step, "Run the step with `shell: bash` on every runner. It stops at the first command that fails.") : []
  ];
}
var BAD_RESULTS = ["failure", "cancelled", "abandoned"];
var FAILED = (needs) => (needs === null ? BAD_RESULTS.map((r) => `contains(needs.*.result, '${r}')`) : needs.flatMap((n) => BAD_RESULTS.map((r) => `needs.${n}.result == '${r}'`))).join(" || ");
var failingStep = (condition, indent) => `- name: Fail if a needed job did not succeed
${indent}  if: ${condition}
${indent}  run: exit 1`;
function strengthen(src, job, extraNeeds, only) {
  const status = (job.ifText ?? "").replace(/\b(?:always|success|failure|cancelled)\(\)/g, "").replace(/[\s${}()!&|]/g, "");
  const needsKey = src.entries(job.node).find((e) => e.key === "needs")?.keyNode.range?.[0];
  const needs = src.get(job.node, "needs");
  const first = src.items(src.get(job.node, "steps"))[0]?.range?.[0];
  if (job.uses !== null || needsKey === void 0 || !needs?.range || first === void 0 || isFlow(src, job.node)) return [];
  const edits = [];
  const ifRange = src.get(job.node, "if")?.range;
  if (!ifRange) edits.push({ start: needsKey, end: needsKey, text: `if: always()
${indentOf(src, needsKey)}` });
  else if (!runsAfterFailure(job.ifText)) {
    if (status !== "") return [];
    edits.push({ start: ifRange[0], end: ifRange[1], text: "always()" });
  }
  const start = needs.range[0];
  if (extraNeeds.length > 0) {
    if (isScalar(needs)) edits.push({ start, end: needs.range[1], text: `[${[...job.needs, ...extraNeeds].join(", ")}]` });
    else if (isSeq(needs) && src.text[start] === "[") edits.push({ start: start + 1, end: start + 1, text: `${extraNeeds.join(", ")}, ` });
    else edits.push({ start, end: start, text: extraNeeds.map((n) => `- ${n}
${indentOf(src, start)}`).join("") });
  }
  const dash = src.text.lastIndexOf("-", first);
  const indent = indentOf(src, dash);
  edits.push({ start: dash, end: dash, text: `${failingStep(FAILED(only), indent)}
${indent}` });
  return [{ description: `Always run \`${job.id}\`, and fail it when ${only ? quoted(only) : "a job it needs"} fails or is cancelled.`, edits, requires: null }];
}
function testAbandoned(src, job) {
  const [from, , to] = job.node.range ?? [0, 0, 0];
  const edits = [...src.text.slice(from, to).matchAll(/contains\(needs\.\*\.result, 'failure'\)/g)].map((m) => {
    const start = from + m.index;
    return { start, end: start + m[0].length, text: `(${m[0]} || contains(needs.*.result, 'abandoned'))` };
  });
  return edits.length === 0 ? [] : [{ description: "Test for `abandoned` too, the result of a job that never got a runner.", edits, requires: null }];
}
function aggregator(src, jobs, needs, path) {
  const last = jobs[jobs.length - 1]?.node.range?.[1];
  const firstKey = jobs[0]?.keyOffset;
  if (last === void 0 || firstKey === void 0) return [];
  const base2 = `verdict-gate-${(path.split("/").pop() ?? "").replace(/\.ya?ml$/, "").replace(/[^\w-]/g, "-")}`;
  let name = base2;
  for (let i = 2; jobs.some((j) => j.id === name); i++) name = `${base2}-${i}`;
  const i1 = indentOf(src, firstKey);
  const i2 = `${i1}  `;
  const eol = src.text.indexOf("\n", src.text.slice(0, last).trimEnd().length);
  const at = eol < 0 ? src.text.length : eol;
  return [{
    description: `Add this job, then make \`${name}\` a required check in the branch protection settings.`,
    requires: name,
    edits: [{ start: at, end: at, text: `

${i1}${name}:
${i2}if: always()
${i2}needs: [${needs.join(", ")}]
${i2}runs-on: ubuntu-latest
${i2}steps:
${i2}  ${failingStep(FAILED(null), `${i2}  `)}` }]
  }];
}

// src/shell/sim.ts
var MAX_PATHS = 256;
var MAX_STEPS = 2e5;
var OK = { code: 0, fromTarget: false, exempt: false };
var Exit = class {
  constructor(status) {
    this.status = status;
  }
  status;
};
var Return = class {
  constructor(status) {
    this.status = status;
  }
  status;
};
var OUT_OF_BUDGET = /* @__PURE__ */ Symbol("out of budget");
function visit3(c, f) {
  walk({ items: [{ first: { negated: false, commands: [c], start: 0, end: 0 }, rest: [], background: false, start: 0, end: 0 }] }, f);
}
function mentions(p, pattern) {
  let hit = false;
  for (const c of p.commands) visit3(c, (x) => {
    if (x.type === "test") hit ||= pattern.test(x.raw);
    if (x.type === "case") hit ||= pattern.test(x.word.raw);
    if (x.type === "simple") hit ||= [...x.assigns, ...x.words].some((w) => pattern.test(w.raw));
  });
  return hit;
}
var factsOf = /* @__PURE__ */ new WeakMap();
function facts(ast) {
  const known = factsOf.get(ast);
  if (known) return known;
  const f = { funcNames: /* @__PURE__ */ new Set(), order: /* @__PURE__ */ new Map(), relevance: /* @__PURE__ */ new Map(), reads: /* @__PURE__ */ new Map() };
  walk(ast, (c) => {
    f.order.set(c, f.order.size);
    if (c.type === "func") f.funcNames.add(c.name);
  });
  factsOf.set(ast, f);
  return f;
}
function argvOf(c) {
  return c.words.map((w) => w.lit);
}
var Simulator = class {
  constructor(ast, target, mode) {
    this.ast = ast;
    this.target = target;
    this.mode = mode;
    this.facts = facts(ast);
    this.targetOrder = this.facts.order.get(target) ?? -1;
  }
  ast;
  target;
  mode;
  funcs = /* @__PURE__ */ new Map();
  calls = 0;
  steps = 0;
  loops = 0;
  decisions = [];
  cursor = 0;
  widths = [];
  run = this.fresh();
  facts;
  targetOrder;
  fresh() {
    return { ran: false, handled: false, undecided: null, cause: null, detail: "", background: false, hiddenByPipe: false, misread: false, misreadVars: [], pipeOptedOut: false, last: OK, pipestatusHasTarget: false, logs: /* @__PURE__ */ new Set(), flags: /* @__PURE__ */ new Set() };
  }
  /** Runs every branch combination, depth first, up to MAX_PATHS. */
  *paths() {
    this.decisions = [];
    for (let n = 0; n < MAX_PATHS; n++) {
      this.cursor = 0;
      this.widths = [];
      this.calls = 0;
      this.loops = 0;
      this.funcs = /* @__PURE__ */ new Map();
      this.run = this.fresh();
      const st = { errexit: this.mode.errexit, pipefail: this.mode.pipefail, optedOut: false, trap: false };
      let status;
      try {
        status = this.list(this.ast, st, false);
      } catch (e) {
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
  choose(width) {
    const i = this.cursor++;
    this.widths[i] = width;
    return this.decisions[i] ?? 0;
  }
  containsTarget(c) {
    const from = this.facts.order.get(c) ?? Infinity;
    return from <= this.targetOrder && this.targetOrder < from + this.relevance(c).size;
  }
  relevance(c) {
    const hit = this.facts.relevance.get(c);
    if (hit) return hit;
    const r = { size: 0, control: false, options: false };
    visit3(c, (x) => {
      r.size++;
      if (x.type === "simple") {
        const name = x.words[0]?.lit;
        if (name === "exit" || name === "return" || name === "set" || name === "exec" || name === "wait" || name && this.facts.funcNames.has(name)) r.control = true;
        if (name === "set" || name === "trap") r.options = true;
        if (x.words.some((w) => /\$\?|PIPESTATUS/.test(w.raw)) || x.assigns.some((w) => /\$\?|PIPESTATUS/.test(w.raw))) r.control = true;
      }
      if (x.type === "test" && /\$\?|PIPESTATUS/.test(x.raw)) r.control = true;
    });
    this.facts.relevance.set(c, r);
    return r;
  }
  holdsTarget(l) {
    return l !== null && l.items.some((i) => [i.first, ...i.rest.map((r) => r.pipeline)].some((p) => p.commands.some((c) => this.containsTarget(c))));
  }
  lose(cause, detail) {
    if (this.run.cause === null) {
      this.run.cause = cause;
      this.run.detail = detail;
    }
  }
  list(l, st, ignore) {
    let status = OK;
    for (const item of l.items) {
      if (status.fromTarget && status.code === 1) {
        if (mentions(item.first, /\$\?/)) this.run.handled = true;
        else this.overwrite(status, st);
      }
      if (this.misreads(item)) {
        status = OK;
        this.run.last = OK;
        continue;
      }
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
  misreads(item) {
    const stale = this.run.misreadVars.some((v) => mentions(item.first, new RegExp(`\\$\\{?${v}\\b`)));
    if (!stale && !(this.run.hiddenByPipe && mentions(item.first, /\$\?/))) return false;
    const c = item.first.commands[0];
    if (c === void 0 || mentions(item.first, /PIPESTATUS/) || this.containsTarget(c)) return false;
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
  overwrite(status, st) {
    if (status.exempt && !st.optedOut) this.lose("and-list", "bash ignores `-e` for the left side of `&&`, and later commands replace the status");
    else if (st.optedOut) this.lose("fallback", "`set +e` is in effect and the status is never read");
    else this.lose("overwritten", "the shell runs without `-e` here, and later commands replace the status");
  }
  andOr(item, st, ignore) {
    const last = item.rest.length - 1;
    const lostBefore = this.run.cause !== null;
    let status = this.pipeline(item.first, st, ignore || last >= 0);
    if (last >= 0 && status.code === 1) status = { ...status, exempt: true };
    if (!lostBefore && this.run.cause !== null && item.rest.some((r) => r.op === "||" && this.benign(r.pipeline))) {
      this.run.cause = "fallback";
      this.run.detail = "the `||` fallback succeeds";
    }
    item.rest.forEach(({ op, pipeline }, i) => {
      if (op === "&&" !== (status.code === 0)) {
        if (op === "&&" && status.fromTarget) this.skipped(pipeline);
        return;
      }
      if (op === "||" && status.fromTarget) {
        const verdict = this.fallback(pipeline);
        if (verdict === "handled") {
          this.run.handled = true;
          status = OK;
          return;
        }
        if (verdict === "unknown") {
          this.run.undecided ??= "the fallback command may report failure itself";
          status = OK;
          return;
        }
      }
      const before = status;
      try {
        status = this.pipeline(pipeline, st, ignore || i < last);
      } catch (e) {
        if (op === "||" && before.fromTarget && e instanceof Exit && e.status.code === 0) this.lose("fallback", "the `||` fallback exits with 0");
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
  skipped(p) {
    for (const c of p.commands) visit3(c, (x) => {
      if (x.type !== "simple") return;
      const name = x.words[0]?.lit ?? "";
      if (name === "continue" || this.loops === 0 && (name === "exit" || name === "return")) this.run.handled = true;
      for (const a of x.assigns) this.run.flags.add(/^\w+/.exec(a.raw)?.[0] ?? "");
    });
  }
  benign(p) {
    return p.commands.every((c) => c.type === "simple" && c.words.length > 0 && BENIGN.has(c.words[0]?.lit ?? ""));
  }
  fallback(p) {
    let handled = false;
    let unknown = false;
    for (const c of p.commands) visit3(c, (x) => {
      if (x.type === "test") {
        if (/\$\?|PIPESTATUS/.test(x.raw)) handled = true;
        return;
      }
      if (x.type !== "simple") return;
      if (x.assigns.length > 0 || x.words.some((w) => /\$\?|PIPESTATUS/.test(w.raw))) handled = true;
      if (x.redirs.some((r) => /GITHUB_(OUTPUT|ENV)/.test(r.target?.raw ?? ""))) handled = true;
      const name = x.words[0]?.lit;
      if (x.words.length > 0 && !(name && (BENIGN.has(name) || name === "exit" || name === "return" || name === "false" || this.funcs.has(name)))) unknown = true;
    });
    return handled ? "handled" : unknown ? "unknown" : "simulate";
  }
  pipeline(p, st, ignore) {
    const holds = p.commands.some((c) => this.containsTarget(c));
    const ranBefore = this.run.ran;
    if (!holds) {
      this.inspectBefore(p);
    }
    let status;
    if (p.commands.length === 1 && p.commands[0]) {
      status = this.command(p.commands[0], st, ignore || p.negated);
      if (holds || this.run.ran !== ranBefore) {
        this.run.hiddenByPipe = false;
        this.run.pipestatusHasTarget = status.fromTarget;
      } else {
        this.run.hiddenByPipe = false;
        this.run.pipestatusHasTarget = false;
      }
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
            this.lose("pipe", `the pipeline returns the status of \`${sinks.map((c) => c.words[0]?.raw ?? "").join(" | ")}\`, and pipefail is off`);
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
  inspectBefore(p) {
    if (!this.run.ran) return;
    for (const c of p.commands) {
      const { text, displayOnly } = this.reads(c);
      if (/PIPESTATUS/.test(text) && this.run.pipestatusHasTarget) this.run.handled = true;
      if (!displayOnly && [...this.run.flags].some((f) => new RegExp(`\\$\\{?${f}\\b`).test(text))) this.run.handled = true;
      if (!displayOnly && [...this.run.logs].some((l) => text.includes(l))) this.run.handled = true;
    }
  }
  reads(c) {
    const hit = this.facts.reads.get(c);
    if (hit) return hit;
    const raws = [];
    let displayOnly = true;
    visit3(c, (x) => {
      if (x.type === "test") {
        raws.push(x.raw);
        displayOnly = false;
      }
      if (x.type === "case") {
        raws.push(x.word.raw);
        displayOnly = false;
      }
      if (x.type === "simple") {
        for (const w of [...x.assigns, ...x.words]) raws.push(w.raw);
        for (const r2 of x.redirs) if (r2.target && r2.op.startsWith("<")) {
          raws.push(r2.target.raw);
          displayOnly = false;
        }
        const name = x.words[0]?.lit ?? "";
        if (!["cat", "echo", "printf", "tail", "head", "rm", "tee", "ls", "mv", "cp", "touch", "exit"].includes(name)) displayOnly = false;
      }
    });
    const r = { text: raws.join(" "), displayOnly };
    this.facts.reads.set(c, r);
    return r;
  }
  collectLogs(c) {
    const add = (w) => {
      if (w && w.raw.length > 1 && !/GITHUB_|\/dev\/|^["']?-/.test(w.raw)) this.run.logs.add(w.lit ?? w.raw.replace(/["']/g, ""));
    };
    if (c.type === "simple") {
      if (c.words[0]?.lit === "tee") c.words.slice(1).forEach(add);
      for (const r of c.redirs) if (r.op.includes(">") && r.op !== ">&") add(r.target);
    }
  }
  subshell(f) {
    try {
      return { ...f(), exempt: false };
    } catch (e) {
      if (e instanceof Exit || e instanceof Return) return { ...e.status, exempt: false };
      throw e;
    }
  }
  command(c, st, ignore) {
    if (++this.steps > MAX_STEPS) throw OUT_OF_BUDGET;
    switch (c.type) {
      case "simple":
        return this.simple(c, st, ignore);
      case "test":
        return c.subs.some((s) => this.holdsTarget(s)) ? this.tested(null, st) : OK;
      case "func":
        this.funcs.set(c.name, c.body);
        return OK;
      case "subshell":
        return this.subshell(() => this.list(c.body, { ...st }, ignore));
      case "brace":
        return this.list(c.body, st, ignore);
      case "if": {
        for (const k of c.clauses) if (this.holdsTarget(k.cond)) return this.tested(k.cond, st);
        const bodies = [...c.clauses.map((k) => k.body), ...c.otherwise ? [c.otherwise] : []];
        return this.branches(c, bodies, c.otherwise === null, st, ignore);
      }
      case "case":
        if (c.word.subs.some((s) => this.holdsTarget(s))) return this.tested(null, st);
        return this.branches(c, c.bodies, true, st, ignore);
      case "while":
      case "for":
        if (this.holdsTarget(c.cond)) return this.tested(c.cond, st);
        this.loops++;
        try {
          return this.branches(c, [c.body], true, st, ignore);
        } finally {
          this.loops--;
        }
    }
  }
  tested(cond, st) {
    if (cond) this.subshell(() => this.list(cond, { ...st }, true));
    this.run.ran = true;
    this.run.handled = true;
    return OK;
  }
  branches(c, bodies, maySkip, st, ignore) {
    const holding = bodies.find((b) => this.holdsTarget(b));
    if (holding) return this.list(holding, st, ignore);
    const rel = this.relevance(c);
    if (!(this.run.ran ? rel.control : rel.options)) return OK;
    const pick = this.choose(bodies.length + (maySkip ? 1 : 0));
    const body = bodies[pick];
    return body ? this.list(body, st, ignore) : OK;
  }
  simple(c, st, ignore) {
    if (c !== this.target && this.containsTarget(c)) {
      for (const w of [...c.assigns, ...c.words]) {
        for (const p of w.procs) if (this.holdsTarget(p)) {
          this.run.ran = true;
          this.run.undecided ??= "it runs in a process substitution";
        }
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
      case "":
        return OK;
      case "false":
        return { code: 1, fromTarget: false, exempt: false };
      case "exit":
      case "return": {
        const make = (s) => name === "exit" ? new Exit(s) : new Return(s);
        if (arg === void 0 || c.words[1]?.raw === "$?") throw make(this.run.last);
        if (arg === "0") throw make(OK);
        if (arg === null) {
          if (this.run.ran) this.run.handled = true;
          throw make(OK);
        }
        throw make({ code: 1, fromTarget: false, exempt: false });
      }
      case "set":
        this.setOptions(argv, st);
        return OK;
      case "trap":
        if (argv.slice(2).some((a) => a === "ERR" || a === "EXIT")) st.trap = true;
        return OK;
      case "wait":
        if (this.run.background && argv.length > 1) this.run.handled = true;
        return OK;
    }
    const body = this.funcs.get(name);
    if (body) {
      if (++this.calls > 200) {
        this.run.undecided ??= "recursive function";
        return OK;
      }
      try {
        return { ...this.command(body, st, ignore), exempt: false };
      } catch (e) {
        if (e instanceof Return) return { ...e.status, exempt: false };
        throw e;
      }
    }
    return OK;
  }
  substitution(c, w, s, st) {
    const inner = { ...st, errexit: st.errexit && this.mode.substitutionInheritsErrexit };
    const status = this.subshell(() => this.list(s, inner, false));
    if (w && c.words.length === 0) {
      const name2 = /^[A-Za-z_]\w*/.exec(w.raw)?.[0];
      if (name2) this.run.logs.add(`$${name2}`).add(`\${${name2}`);
      return status;
    }
    if (status.code === 0) return OK;
    const name = c.words[0]?.lit ?? "";
    if (name === "test" || name === "[" || name === "grep") this.run.handled = true;
    else this.lose("overwritten", `it runs inside ${w ? "an argument" : "the heredoc"} of \`${name || "another command"}\`, whose own status is returned instead`);
    return OK;
  }
  setOptions(argv, st) {
    for (let i = 1; i < argv.length; i++) {
      const a = argv[i];
      if (!a || !/^[-+]/.test(a) || a === "--") return;
      const on = a.startsWith("-");
      if (a.includes("e")) {
        st.errexit = on;
        st.optedOut = !on;
      }
      if (a.includes("o")) {
        const option = argv[++i];
        if (option === "pipefail") st.pipefail = on;
        if (option === "errexit") {
          st.errexit = on;
          st.optedOut = !on;
        }
      }
    }
  }
};
function simulate(ast, target, mode) {
  const sim = new Simulator(ast, target, mode);
  const logs = /* @__PURE__ */ new Set();
  let masked = null;
  let reaches = false;
  let handled = false;
  let undecided = null;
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
      detail: (run.detail || "a later command replaces the status") + (run.misread ? "; the `$?` read afterwards is the status of the pipe's last command" : "")
    };
  }
  const out = (o) => ({ ...o, logs: [...logs] });
  if (!ran) return out({ kind: "undecided", reason: "no modelled path runs it" });
  if (handled) return out({ kind: "handled" });
  if (undecided !== null) return out({ kind: "undecided", reason: undecided });
  if (reaches || masked === null) return out({ kind: "reaches" });
  return out({ kind: "masked", ...masked });
}

// src/gates.ts
var MAX_GRAPH_JOBS = 1e3;
var quote = (s) => `\`${s.replace(/[`\r\n]/g, "'").slice(0, 120)}\``;
function isNoop(job) {
  return job.uses === null && job.steps.length > 0 && job.steps.every((s) => {
    if (s.run === null || s.uses !== null) return false;
    const parsed = parseShell(maskExpressions(String(s.run.value)));
    return parsed.ok && parsed.ast.items.every((i) => !i.background && [i.first, ...i.rest.map((r) => r.pipeline)].every((p) => !p.negated && p.commands.every((c) => {
      if (c.type !== "simple" || c.assigns.length > 0 || c.redirs.some((r) => r.op !== ">&")) return false;
      if ([...c.words].some((w) => w.subs.length > 0)) return false;
      const name = c.words[0]?.lit;
      return name === "echo" || name === "printf" || name === "true" || name === ":" || name === "exit" && c.words[1]?.lit === "0";
    })));
  });
}
function hasVerdict(job) {
  if (job.uses !== null) return true;
  return job.steps.some((s) => {
    const parsed = s.run === null ? null : parseShell(maskExpressions(String(s.run.value)));
    let found = false;
    if (parsed?.ok) walk(parsed.ast, (c) => {
      if (c.type === "simple" && classify(argvOf(c)) !== null) found = true;
    });
    return found;
  });
}
var usesAction = (job, action) => job.steps.some((s) => s.uses?.startsWith(action) === true);
function ancestors(job, byId) {
  const seen = /* @__PURE__ */ new Set();
  const stack = [...job.needs];
  while (stack.length > 0) {
    const id = stack.pop() ?? "";
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...byId.get(id)?.needs ?? []);
  }
  return seen;
}
function matchesCheck(check, job) {
  const own = job.uses !== null ? check.split(" / ")[0] ?? check : check;
  for (const name of [job.name, job.id]) {
    if (!name) continue;
    if (own === name || own.startsWith(`${name} (`)) return true;
    if (!name.includes("${{")) continue;
    const parts = name.split(/\$\{\{[^}]{0,500}\}\}/);
    if (parts.every((p) => p.trim() === "")) continue;
    let at = 0;
    const ok = parts.every((p, i) => {
      const found = i === 0 ? own.startsWith(p) ? 0 : -1 : i === parts.length - 1 && p !== "" ? own.endsWith(p) && own.length - p.length >= at ? own.length - p.length : -1 : own.indexOf(p, at);
      at = found + p.length;
      return found >= 0;
    });
    if (ok) return true;
  }
  return false;
}
var reportedWhenSkipped = (check, job) => check === (job.name ?? job.id);
function propagate(order, failing, uses, stepUses) {
  const result = /* @__PURE__ */ new Map();
  for (const job of order) {
    if (job.id === failing) {
      result.set(job.id, "failure");
      continue;
    }
    const bad = job.needs.filter((n) => (result.get(n) ?? "success") !== "success");
    if (bad.length === 0) {
      result.set(job.id, "success");
      continue;
    }
    if (!runsAfterFailure(job.ifText)) {
      result.set(job.id, "skipped");
      continue;
    }
    const use = uses.get(job.id);
    const red = use !== void 0 && bad.some((n) => (use.all || use.results.has(n)) && (result.get(n) === "failure" || use.strict));
    const downloads = usesAction(job, "actions/download-artifact");
    const mayBeRed = bad.some((n) => stepUses.get(job.id)?.outputs.has(n) || downloads && order.some((j) => j.id === n && usesAction(j, "actions/upload-artifact")));
    result.set(job.id, red || mayBeRed ? "failure" : "success");
  }
  return result;
}
function topological(jobs) {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const waiting = new Map(jobs.map((j) => [j.id, new Set(j.needs.filter((n) => byId.has(n)))]));
  const dependents = /* @__PURE__ */ new Map();
  for (const [id, needs] of waiting) for (const n of needs) dependents.set(n, [...dependents.get(n) ?? [], id]);
  const ready = jobs.filter((j) => waiting.get(j.id)?.size === 0);
  const order = [];
  for (let job = ready.pop(); job !== void 0; job = ready.pop()) {
    order.push(job);
    for (const d of dependents.get(job.id) ?? []) {
      const w = waiting.get(d);
      w?.delete(job.id);
      const next = byId.get(d);
      if (w?.size === 0 && next) ready.push(next);
    }
  }
  return order.length === jobs.length ? order : null;
}
function gateFindings(src, wf, required, path) {
  const matched = /* @__PURE__ */ new Set();
  if (wf.kind !== "workflow") return { findings: [], matched, skipped: null };
  const byId = new Map(wf.jobs.map((j) => [j.id, j]));
  const out = [];
  const uses = new Map(wf.jobs.map((j) => [j.id, needsUse(src.scalars(j.node))]));
  const requiredIds = /* @__PURE__ */ new Map();
  if (wf.guardsMerges) {
    for (const check of required ?? []) for (const job of wf.jobs) if (matchesCheck(check, job)) {
      requiredIds.set(job.id, [...requiredIds.get(job.id) ?? [], check]);
      matched.add(check);
    }
  }
  if (wf.guardsMerges) for (const job of wf.jobs) {
    if (job.needs.length === 0) continue;
    const use = uses.get(job.id);
    if (!use) continue;
    const always = runsAfterFailure(job.ifText);
    if (!job.hasEnvironment && !job.hasOutputs && use.outputs.size === 0 && isNoop(job)) {
      const needs = job.needs.map(quote).join(", ");
      if (job.ifText === null && required === null) out.push({
        rule: "VL202",
        job,
        message: `${quote(job.id)} only prints a message, so its purpose is to report on ${needs}; when one of them fails it is skipped, and a skipped check counts as passing if it is required.`,
        trace: [`a job in ${needs} fails`, `${quote(job.id)} has no status function in \`if:\`, so it is skipped`, "branch protection accepts skipped checks"],
        fixes: strengthen(src, job, [], null)
      });
      if (always && !onlyAfterFailure(job.ifText) && !use.all && use.results.size === 0) out.push({
        rule: "VL203",
        job,
        message: `${quote(job.id)} always runs, only prints a message and never reads the results of ${needs}, so it cannot fail.`,
        trace: [`a job in ${needs} fails`, `${quote(job.id)} runs anyway`, "none of its steps can fail"],
        fixes: strengthen(src, job, [], null)
      });
    }
    const inSteps = needsUse(job.steps.flatMap((s) => src.scalars(s.node)));
    const pure = job.steps.every((s) => s.uses === null) && !job.hasOutputs;
    const texts = src.scalars(job.node);
    const canFail = always && pure && texts.some((t) => /\bexit\s{1,4}["']?[1-9]|setFailed|process\.exit\(\s?1/.test(t));
    if (canFail && (required === null || requiredIds.has(job.id)) && (inSteps.all || inSteps.results.size > 0) && texts.some((t) => /["']failure["']/.test(t)) && !texts.some((t) => /success|abandoned|toJSON/i.test(t))) out.push({
      rule: "VL206",
      job,
      message: `${quote(job.id)} fails when a needed job has the result \`failure\`, but a job that never got a runner has the result \`abandoned\`, which it does not test.`,
      trace: ["GitHub finds no runner for a needed job and gives up", "`needs` reports `abandoned`", `${quote(job.id)} passes`],
      fixes: [...testAbandoned(src, job), ...strengthen(src, job, [], null)]
    });
    if (canFail && !use.all && inSteps.results.size > 0) {
      const covered = /* @__PURE__ */ new Set();
      if (use.strict) for (const r of use.results) {
        const j = byId.get(r);
        if (j) for (const a of ancestors(j, byId)) covered.add(a);
      }
      const missing = job.needs.filter((n) => byId.has(n) && !use.results.has(n) && !use.outputs.has(n) && !covered.has(n) && !byId.get(n)?.toleratesFailure);
      if (missing.length > 0) out.push({
        rule: "VL204",
        job,
        message: `${quote(job.id)} fails when some of its needed jobs fail, but it never checks ${missing.map(quote).join(", ")}.`,
        trace: [`${missing.map(quote).join(" or ")} fails`, `${quote(job.id)} runs and checks only ${[...use.results].map(quote).join(", ")}`, "the gate passes"],
        fixes: strengthen(src, job, [], missing)
      });
    }
  }
  if (requiredIds.size > 0) {
    const order = wf.jobs.length <= MAX_GRAPH_JOBS ? topological(wf.jobs) : null;
    if (order === null) return { findings: out, matched, skipped: "the job graph has a cycle or is too large, so required checks were not simulated" };
    const upstream = /* @__PURE__ */ new Set();
    for (const id of requiredIds.keys()) {
      const j = byId.get(id);
      if (j) for (const a of ancestors(j, byId)) upstream.add(a);
    }
    const stepUses = new Map(wf.jobs.map((j) => [j.id, needsUse(j.steps.flatMap((s) => src.scalars(s.node)))]));
    const holes = [];
    const fixes = [];
    for (const job of wf.jobs) {
      if (!upstream.has(job.id) || requiredIds.has(job.id) || job.toleratesFailure) continue;
      const result = propagate(order, job.id, uses, stepUses);
      const blocks = ([id, checks]) => {
        const j = byId.get(id);
        return result.get(id) === "failure" || result.get(id) === "skipped" && j !== void 0 && !checks.every((c) => reportedWhenSkipped(c, j));
      };
      if ([...requiredIds].some(blocks)) continue;
      const skips = wf.jobs.some((j) => result.get(j.id) === "skipped" && (requiredIds.has(j.id) || upstream.has(j.id)));
      if (!skips && job.hasOutputs && !hasVerdict(job)) continue;
      const downstream = [...requiredIds.keys()].filter((id) => {
        const j = byId.get(id);
        return j !== void 0 && ancestors(j, byId).has(job.id);
      });
      const effect = downstream.map((id) => `required ${quote(id)} is ${result.get(id) === "skipped" ? "skipped" : "green"}`);
      holes.push(job.id);
      out.push({
        rule: "VL205",
        job,
        fixes,
        message: `${quote(job.id)} can fail without blocking the merge: ${effect.join("; ")}, and ${quote(job.id)} is not a required check itself.`,
        trace: [`${quote(job.id)} fails`, ...effect, "no required check is red"]
      });
    }
    if (holes.length > 0) {
      for (const id of requiredIds.keys()) {
        const j = byId.get(id);
        if (!j || hasVerdict(j) || j.steps.some((s) => s.uses !== null)) continue;
        const above = ancestors(j, byId);
        fixes.push(...strengthen(src, j, holes.filter((h) => above.has(h) && !j.needs.includes(h)), null));
      }
      fixes.push(...aggregator(src, wf.jobs, holes, path));
    }
  }
  return { findings: out, matched, skipped: null };
}

// src/model.ts
var BASH = "the default shell is `bash -e`, without pipefail";
function templateMode(shell) {
  const [name = "", ...rest] = shell.trim().split(/\s+/);
  const base2 = (name.split(/[\\/]/).pop() ?? "").replace(/\.exe$/i, "").toLowerCase();
  if (rest.length === 0) {
    if (base2 === "bash") return { kind: "posix", explicit: true, why: "`shell: bash` runs with `-e -o pipefail`", mode: { errexit: true, pipefail: true, substitutionInheritsErrexit: false } };
    if (base2 === "sh") return { kind: "posix", explicit: true, why: "`shell: sh` runs with `-e`, without pipefail", mode: { errexit: true, pipefail: false, substitutionInheritsErrexit: true } };
    if (base2 === "pwsh" || base2 === "powershell") return { kind: "pwsh", why: `\`shell: ${base2}\`` };
  } else if (base2 === "bash" || base2 === "sh" || base2 === "dash") {
    let errexit = false;
    let pipefail = false;
    for (let i = 0; i < rest.length; i++) {
      const flag = rest[i] ?? "";
      if (flag !== "{0}" && !flag.startsWith("-")) return { kind: "unsupported", name: base2 };
      if (!/^-[A-Za-z]+$/.test(flag)) continue;
      if (flag.includes("c")) return { kind: "unsupported", name: base2 };
      if (flag.includes("e")) errexit = true;
      if (flag.includes("o")) {
        const option = rest[++i];
        if (option === "pipefail") pipefail = true;
        if (option === "errexit") errexit = true;
      }
    }
    return { kind: "posix", explicit: true, why: `the custom shell is \`${shell.trim().slice(0, 80)}\``, mode: { errexit, pipefail, substitutionInheritsErrexit: base2 !== "bash" } };
  }
  return { kind: "unsupported", name: base2.slice(0, 40) || "expression" };
}
function runners(src, job) {
  const label = (s) => /windows/i.test(s) ? "windows" : s.includes("${{") ? "unknown" : "posix";
  const node = src.get(job, "runs-on");
  const labels = isSeq(node) ? src.items(node) : isMap(node) ? [src.get(node, "labels")].flatMap((l) => isSeq(l) ? src.items(l) : l ? [l] : []) : node ? [node] : [];
  const texts = labels.map((l) => src.string(l) ?? "");
  if (texts.some((t) => label(t) === "windows" && !t.includes("${{"))) return /* @__PURE__ */ new Set(["windows"]);
  const only = texts[0] ?? "";
  const ref = /^\s*\$\{\{\s*matrix\.([\w-]+)(?:\.([\w-]+))?\s*\}\}\s*$/.exec(only);
  if (texts.length !== 1 || !ref) return /* @__PURE__ */ new Set([texts.length === 0 || texts.some((t) => label(t) === "unknown") ? "unknown" : "posix"]);
  const key = ref[1] ?? "";
  const sub = ref[2];
  const matrix = src.get(src.get(job, "strategy"), "matrix");
  const include = src.items(src.get(matrix, "include")).map((i) => src.get(i, key));
  const values = [...src.items(src.get(matrix, key)), ...include].filter((v) => v !== null);
  const out = /* @__PURE__ */ new Set();
  for (const v of values) {
    const leaf = sub === void 0 ? v : src.get(v, sub);
    if (isScalar(leaf)) out.add(label(String(leaf.value)));
    else if (isSeq(leaf)) out.add(src.items(leaf).some((x) => label(src.string(x) ?? "") === "windows") ? "windows" : "posix");
    else out.add("unknown");
  }
  return out.size > 0 ? out : /* @__PURE__ */ new Set(["unknown"]);
}
function readSteps(src, list2, defaults, os, container) {
  return src.items(list2).filter((s) => isMap(s)).map((node, i) => {
    const run = src.get(node, "run");
    const uses = src.string(src.get(node, "uses"));
    const name = src.string(src.get(node, "name"));
    const id = src.string(src.get(node, "id"));
    const declared = src.string(src.get(node, "shell")) ?? defaults;
    const shells = [];
    let assumedShell = false;
    if (declared !== null) shells.push(templateMode(declared));
    else if (container) shells.push({ kind: "posix", explicit: false, why: "the default shell in a container job is `sh -e`, without pipefail", mode: { errexit: true, pipefail: false, substitutionInheritsErrexit: true } });
    else {
      if (os.has("posix") || os.has("unknown")) shells.push({ kind: "posix", explicit: false, why: BASH, mode: { errexit: true, pipefail: false, substitutionInheritsErrexit: false } });
      if (os.has("windows")) shells.push({ kind: "pwsh", why: "the default shell on Windows runners is `pwsh`" });
      assumedShell = os.has("unknown");
    }
    return {
      id,
      uses,
      node,
      shells,
      assumedShell,
      label: name ?? id ?? uses ?? `step ${i + 1}`,
      ifText: src.string(src.get(node, "if")),
      run: isScalar(run) && typeof run.value === "string" ? run : null,
      toleratesFailure: src.string(src.get(node, "continue-on-error")) === "true"
    };
  });
}
function readWorkflow(src) {
  const root = src.resolve(src.doc.contents);
  if (!isMap(root)) return "not a workflow or action: the document is not a mapping";
  const runs = src.get(root, "runs");
  if (isMap(runs) && src.string(src.get(runs, "using")) !== null) {
    const steps = readSteps(src, src.get(runs, "steps"), null, /* @__PURE__ */ new Set(["posix"]), false);
    return {
      kind: "action",
      guardsMerges: false,
      jobs: steps.length === 0 ? [] : [{
        id: "runs",
        name: null,
        keyOffset: runs.range?.[0] ?? 0,
        node: runs,
        needs: [],
        ifText: null,
        uses: null,
        toleratesFailure: false,
        hasEnvironment: false,
        hasOutputs: false,
        steps
      }]
    };
  }
  const jobs = src.get(root, "jobs");
  if (!isMap(jobs) || jobs.items.length === 0) return "not a workflow or action: no `jobs` mapping and no `runs.using`";
  const shellOf = (n) => src.string(src.get(src.get(src.get(n, "defaults"), "run"), "shell"));
  const workflowShell = shellOf(root);
  const out = [];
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
      steps: readSteps(src, src.get(value, "steps"), shellOf(value) ?? workflowShell, runners(src, value), src.get(value, "container") !== null)
    });
  }
  const on = src.get(root, "on") ?? src.get(root, "true");
  const events = isMap(on) ? src.entries(on).map((e) => e.key) : isSeq(on) ? src.items(on).map((e) => src.string(e) ?? "") : [src.string(on) ?? ""];
  return { kind: "workflow", guardsMerges: events.some((e) => e.startsWith("pull_request") || e === "merge_group"), jobs: out };
}

// src/pwsh.ts
var BLOCK = /^(if|else|elseif|foreach|for|while|do|switch|try|catch|finally|function|filter|class|param|trap|begin|process|end)\b/i;
var NATIVE = /* @__PURE__ */ new Set([
  "git",
  "npm",
  "npx",
  "node",
  "pnpm",
  "yarn",
  "bun",
  "python",
  "python3",
  "py",
  "pip",
  "pip3",
  "uv",
  "dotnet",
  "cargo",
  "rustup",
  "rustc",
  "go",
  "cmake",
  "ctest",
  "msbuild",
  "nuget",
  "vcpkg",
  "choco",
  "winget",
  "docker",
  "gh",
  "7z",
  "tar",
  "java",
  "mvn",
  "gradle",
  "ruby",
  "gem",
  "bundle",
  "make",
  "ninja",
  "meson",
  "conan",
  "bazel",
  "bash",
  "cmd",
  "robocopy",
  "signtool",
  "poetry",
  "tox",
  "nox",
  "deno",
  "flutter",
  "dart",
  "swift"
]);
function splitStatements(src) {
  const out = [];
  let start = 0;
  let depth = 0;
  let i = 0;
  const flush = (end) => {
    const raw = src.slice(start, end);
    const text = raw.trim();
    if (text !== "") {
      const s = start + (raw.length - raw.trimStart().length);
      out.push({ text, start: s, end: s + text.length });
    }
  };
  while (i < src.length) {
    const c = src[i] ?? "";
    if (c === "`") {
      i += src[i + 1] === "\r" ? 3 : 2;
      continue;
    }
    if (c === "@" && (src[i + 1] === "'" || src[i + 1] === '"')) {
      const close = src.indexOf(`
${src[i + 1] ?? ""}@`, i + 2);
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
      if (depth === 0) {
        flush(i);
      }
      while (i < src.length && src[i] !== "\n") i++;
      if (depth === 0) start = i;
      continue;
    }
    if (c === "(" || c === "{" || c === "[") depth++;
    if (c === ")" || c === "}" || c === "]") {
      depth--;
      if (depth < 0) return null;
    }
    if (depth === 0 && (c === ";" || c === "\n")) {
      const continued = c === "\n" && /(\||&&|\|\||,)\s*$/.test(src.slice(Math.max(start, i - 8), i));
      if (!continued) {
        flush(i);
        start = i + 1;
      }
    }
    i++;
  }
  if (depth !== 0) return null;
  flush(src.length);
  return out;
}
function firstCommand(text) {
  const value = text.slice(0, 4e3).replace(/^\$[\w:]{1,80}\s*=\s*/, "");
  const called = value.startsWith("&");
  const rhs = value.replace(/^&\s*/, "");
  if (!called && /^["'@$([{\d-]/.test(rhs)) return [];
  const segment = rhs.split(/\s*(?:\||&&|\|\||>|2>)/, 1)[0] ?? "";
  return segment.split(/\s+/).filter((t) => t !== "").slice(0, 200).map((t) => t.includes("$") || t.includes(OPAQUE) ? null : t.replace(/^["']|["']$/g, ""));
}
function isNative(argv) {
  const name = unwrap(argv)[0] ?? argv[0];
  if (!name) return false;
  const base2 = (name.split(/[\\/]/).pop() ?? "").toLowerCase();
  return /\.(exe|cmd|bat)$/.test(base2) || NATIVE.has(base2) || classify(argv) !== null;
}
function lastBuildUserPwsh(script) {
  const user = splitStatements(script)?.findLast((s) => {
    const argv = firstCommand(s.text);
    return BLOCK.test(s.text) || (argv.length === 0 ? s.text.includes("(") : !ignoresBuild(argv));
  });
  return user?.start ?? -1;
}
function analyzePwsh(script) {
  const statements = splitStatements(script);
  if (statements === null) return { ok: false, message: "unbalanced quotes or brackets" };
  const verdicts = [];
  let nativePreference = false;
  statements.forEach((s, i) => {
    if (/^\$PSNativeCommandUseErrorActionPreference\s*=\s*\$true\b/i.test(s.text)) nativePreference = true;
    if (/^\$PSNativeCommandUseErrorActionPreference\s*=\s*\$false\b/i.test(s.text)) nativePreference = false;
    if (BLOCK.test(s.text)) {
      for (const line of s.text.split("\n")) {
        const argv = firstCommand(line.trim().replace(/^.*?\{\s*/, ""));
        const verdict2 = classify(argv);
        if (verdict2) verdicts.push({ verdict: verdict2, start: s.start, end: s.end, outcome: "undecided", detail: "inside a PowerShell block" });
      }
      return;
    }
    const verdict = classify(firstCommand(s.text));
    if (!verdict) return;
    const push = (outcome, detail = "") => verdicts.push({ verdict, start: s.start, end: s.end, outcome, detail });
    if (nativePreference) {
      push("reaches");
      return;
    }
    if (/&&|\|\|/.test(s.text)) {
      push("undecided", "part of a PowerShell chain");
      return;
    }
    for (const later of statements.slice(i + 1)) {
      if (/\$LASTEXITCODE|\$\?/i.test(later.text)) {
        push("handled");
        return;
      }
      if (/^(exit|return|throw)\b/i.test(later.text)) {
        push(/^exit\s+0\s*$/i.test(later.text) ? "masked" : "undecided", "the script ends with `exit 0`");
        return;
      }
      if (BLOCK.test(later.text)) {
        if (/\b(exit|throw)\b/i.test(later.text)) {
          push("undecided", "a later block may fail the step");
          return;
        }
        if (later.text.split(/[\n;{}]/).some((l) => isNative(firstCommand(l.trim())))) {
          push("undecided", "a later block may replace $LASTEXITCODE");
          return;
        }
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

// src/registry.ts
var rule = (id, name, severity, summary, help) => ({ id, name, severity, summary, help });
var RULES = [
  rule(
    "VL101",
    "pipe-discards-verdict",
    "error",
    "A pipe replaces the command's exit status, so the step passes when the command fails.",
    "Set `shell: bash` on the step (GitHub then adds `-o pipefail`), or start the script with `set -o pipefail`."
  ),
  rule(
    "VL102",
    "and-list-discards-verdict",
    "error",
    "A failure on the left of `&&` does not stop the script, and later commands replace the status.",
    "Put the command on its own line instead of joining it with `&&`."
  ),
  rule(
    "VL103",
    "status-overwritten",
    "error",
    "Another command's status replaces the failure before anything reads it.",
    "Run the command on its own line with `-e` in effect, or save `$?` and exit with it."
  ),
  rule(
    "VL104",
    "fallback-discards-verdict",
    "warning",
    "`|| true` or `set +e` discards the command's result.",
    "If the check is advisory, document it with `# verdictlint: ignore VL104 -- reason`. Otherwise remove the fallback."
  ),
  rule(
    "VL105",
    "native-status-overwritten",
    "error",
    "In PowerShell only the last native exit code fails the step, and a later native command replaces this one.",
    "Check `$LASTEXITCODE` after the command, set `$PSNativeCommandUseErrorActionPreference = $true` (PowerShell 7.4 or later), or split the step."
  ),
  rule(
    "VL106",
    "tolerated-verdict-unread",
    "warning",
    "`continue-on-error: true` hides the failure and nothing reads the step's outcome.",
    "Read `steps.<id>.outcome` in a later step, or remove `continue-on-error`."
  ),
  rule(
    "VL201",
    "conclusion-check-is-constant",
    "error",
    "`conclusion` is always `success` when a step with `continue-on-error: true` fails, so this test never matches.",
    "Use `steps.<id>.outcome`, which keeps the real result."
  ),
  rule(
    "VL202",
    "gate-skipped-on-failure",
    "warning",
    "When a needed job fails this job is skipped, and branch protection accepts a skipped check.",
    "Add `if: always()` and fail when any `needs.*.result` is not `success`."
  ),
  rule(
    "VL203",
    "gate-cannot-fail",
    "error",
    "This job always runs, does nothing that can fail, and never reads the results of the jobs it needs.",
    "Fail the job when any `needs.*.result` is not `success`."
  ),
  rule(
    "VL204",
    "gate-omits-need",
    "error",
    "This gate checks some of the jobs it needs by name but leaves one out.",
    "Check `needs.*.result`, or add the missing job."
  ),
  rule(
    "VL205",
    "required-check-hole",
    "error",
    "This job can fail while every required check in its workflow stays green or skipped.",
    "Make the job a required check, or have a required job run with `if: always()` and check its result."
  ),
  rule(
    "VL206",
    "gate-misses-abandoned",
    "warning",
    "GitHub gives a job that never got a runner the undocumented result `abandoned`, and this gate does not test for it.",
    "Fail when any `needs.*.result` is not `success`, or test for `abandoned` as well."
  )
];
var BY_ID = new Map(RULES.map((r) => [r.id, r]));
function ruleById(id) {
  const r = BY_ID.get(id);
  if (!r) throw new Error(`unknown rule ${id}`);
  return r;
}

// src/version.ts
var VERSION = "1.0.0";

// src/analyze.ts
var MAX_FILE_BYTES = 2 * 1024 * 1024;
var MAX_VERDICTS_PER_SCRIPT = 300;
var MAX_RESCAN = 5e7;
var CAUSE_RULE = { pipe: "VL101", "and-list": "VL102", overwritten: "VL103", fallback: "VL104" };
var IGNORE = /#\s{0,8}verdictlint:\s{0,8}ignore\s{1,8}(VL\d{3}(?:\s?,\s?VL\d{3}){0,20})\s{1,8}--\s{1,8}\S/;
function lastBuildUser(ast) {
  let last = -1;
  walk(ast, (c) => {
    if (c.type === "test" || c.type === "simple" && !ignoresBuild(argvOf(c))) last = Math.max(last, c.start);
  });
  return last;
}
var FileAnalysis = class {
  constructor(path, src, report, propose) {
    this.path = path;
    this.src = src;
    this.report = report;
    this.propose = propose;
  }
  path;
  src;
  report;
  propose;
  found = [];
  residual(offset, reason) {
    this.report.residual.push({ file: this.path, line: this.src.position(offset).line, reason });
  }
  job(job) {
    this.report.coverage.jobs++;
    if (job.uses !== null) {
      this.report.coverage.reusableCalls++;
      this.residual(job.keyOffset, "calls a reusable workflow, which is analysed only if its file is in the input");
    }
    job.steps.forEach((step, i) => {
      if (step.run === null) return;
      if (step.assumedShell) this.report.coverage.assumedShell++;
      const seen = /* @__PURE__ */ new Set();
      const os = step.shells.length > 1 ? osCondition(step.ifText) : "any";
      for (const shell of step.shells) {
        if (os === "posix" && shell.kind === "pwsh" || os === "windows" && shell.kind === "posix") continue;
        const before = this.found.length;
        this.script(job, step, i, step.run, shell, os === "unknown");
        for (const f of this.found.splice(before)) {
          const key = `${f.rule}:${f.start}`;
          if (!seen.has(key)) {
            seen.add(key);
            this.found.push(f);
          }
        }
      }
    });
    this.constantConclusions(job);
  }
  script(job, step, index, run, shell, uncertainOs) {
    const c = this.report.coverage;
    const start = run.range?.[0] ?? 0;
    c.scripts++;
    if (shell.kind === "unsupported") {
      c.unsupportedShell++;
      this.residual(start, `\`shell: ${shell.name.replace(/`/g, "'")}\` is not analysed`);
      return;
    }
    const value = String(run.value);
    const map2 = this.src.offsetMap(run) ?? (() => start);
    const text = maskExpressions(value);
    const alreadyRed = onlyAfterFailure(step.ifText);
    const firstFound = this.found.length;
    const tolerated = [];
    let undecided = 0;
    const count = (kind) => {
      c.verdictCommands++;
      c[kind]++;
      if (kind === "undecided") undecided++;
    };
    const snippet = (from, to) => value.slice(from, to).replace(/(?:\\?\s)+/g, " ").trim().slice(0, 200);
    if (shell.kind === "pwsh") {
      const result = analyzePwsh(text);
      if (!result.ok) {
        c.unparsed++;
        this.residual(start, `PowerShell script not parsed: ${result.message}`);
        return;
      }
      const lastUser = lastBuildUserPwsh(text);
      for (const v of result.verdicts) {
        const at = { start: map2(v.start), end: map2(v.end), command: snippet(v.start, v.end), logs: [] };
        if (alreadyRed) {
          count("handled");
          continue;
        }
        if (v.outcome === "masked" && uncertainOs) {
          count("undecided");
          this.residual(at.start, `${quote(v.verdict.label)}: masked under PowerShell, but the step's \`if:\` may exclude Windows`);
        } else if (v.outcome === "masked") {
          count("masked");
          const lost2 = this.lostBuild(v.verdict.kind, job, index, v.end <= lastUser);
          this.found.push({
            rule: "VL105",
            ...at,
            job,
            step,
            severity: lost2.severity,
            message: `If ${quote(v.verdict.label)} fails, the step still passes: ${v.detail}.${lost2.note}`,
            trace: [`${quote(v.verdict.label)} fails and sets \`$LASTEXITCODE\``, v.detail, "the step is green"],
            fixes: !this.propose ? [] : pwshFixes(this.src, step, run, v.end)
          });
        } else {
          count(v.outcome === "reaches" ? "reachesStep" : v.outcome);
          if (v.outcome === "undecided") this.residual(at.start, `${quote(v.verdict.label)}: ${v.detail}`);
          if (v.outcome === "reaches") tolerated.push(at);
        }
      }
    } else {
      const parsed = parseShell(text);
      if (!parsed.ok) {
        c.unparsed++;
        this.residual(map2(parsed.offset), `shell script not parsed: ${parsed.message}`);
        return;
      }
      const lastUser = lastBuildUser(parsed.ast);
      const targets = [];
      walk(parsed.ast, (x) => {
        if (x.type === "simple" && classify(argvOf(x)) !== null) targets.push(x);
      });
      targets.forEach((target, n) => {
        const { label = "", kind = "test" } = classify(argvOf(target)) ?? {};
        const at = { start: map2(target.start), end: map2(target.end), command: snippet(target.start, target.end), logs: [] };
        if (alreadyRed) {
          count("handled");
          return;
        }
        if (n >= MAX_VERDICTS_PER_SCRIPT) {
          count("undecided");
          if (n === MAX_VERDICTS_PER_SCRIPT) this.residual(at.start, `only the first ${MAX_VERDICTS_PER_SCRIPT} commands of this script were simulated`);
          return;
        }
        const outcome = simulate(parsed.ast, target, shell.mode);
        at.logs = [...outcome.logs, ...reportFiles(target)];
        if (outcome.kind === "undecided") {
          count("undecided");
          this.residual(at.start, `${quote(label)}: ${outcome.reason}`);
          return;
        }
        if (outcome.kind === "handled" || outcome.kind === "masked" && this.readLater(job, index, at.logs)) {
          count("handled");
          return;
        }
        if (outcome.kind === "reaches") {
          count("reachesStep");
          tolerated.push(at);
          return;
        }
        count("masked");
        const rule2 = CAUSE_RULE[outcome.cause];
        const lost2 = rule2 === "VL104" ? { severity: void 0, note: "" } : this.lostBuild(kind, job, index, target.end <= lastUser);
        this.found.push({
          rule: rule2,
          start: at.start,
          end: at.end,
          command: at.command,
          job,
          step,
          severity: lost2.severity,
          message: `If ${quote(label)} fails, the step still passes: ${outcome.detail}.${lost2.note}`,
          trace: [`${quote(label)} fails`, ...rule2 === "VL101" ? [shell.why] : [], outcome.detail, "the step is green"],
          fixes: !this.propose ? [] : posixFixes(this.src, step, run, shell, rule2, parsed.ast, target)
        });
      });
    }
    if (undecided > 0) c.inconclusive++;
    else c.analyzed++;
    if (!step.toleratesFailure || this.readsOutcome(job, step)) return;
    const lost = this.found.splice(firstFound).map((f) => ({ start: f.start, end: f.end, command: f.command ?? "" }));
    const first = [...tolerated.filter((t) => !this.readLater(job, index, t.logs)), ...lost].sort((a, b) => a.start - b.start)[0];
    if (first) this.found.push({
      rule: "VL106",
      start: first.start,
      end: first.end,
      command: first.command,
      job,
      step,
      message: `This step runs ${quote(first.command)} with \`continue-on-error: true\`, and nothing in the job reads its \`outcome\`, so a failure is only visible in the log.`,
      trace: [`${quote(first.command)} fails`, "`continue-on-error` turns the step's conclusion into `success`", "nothing reads `outcome`", "the job is green"],
      fixes: []
    });
  }
  /** A lost build is only a warning if a later command could fail because of it. */
  lostBuild(kind, job, index, usedInScript) {
    if (kind !== "build" || !(usedInScript || job.steps.slice(index + 1).some((s) => this.usesBuild(s)))) return { severity: "error", note: "" };
    return { severity: "warning", note: " A later command may still fail because of it." };
  }
  buildUsers = /* @__PURE__ */ new Map();
  usesBuild(step) {
    const known = this.buildUsers.get(step);
    if (known !== void 0) return known;
    const text = maskExpressions(String(step.run?.value ?? ""));
    const users = (shell) => {
      if (shell.kind === "pwsh") return lastBuildUserPwsh(text) >= 0 || !analyzePwsh(text).ok;
      const parsed = shell.kind === "posix" ? parseShell(text) : null;
      return !parsed?.ok || lastBuildUser(parsed.ast) >= 0;
    };
    const out = !onlyAfterFailure(step.ifText) && (step.run ? step.shells.some(users) : step.uses !== null && !/^actions\/(upload-artifact|cache)\b/.test(step.uses));
    this.buildUsers.set(step, out);
    return out;
  }
  readsOutcome(job, step) {
    const texts = this.src.scalars(job.node);
    if (texts.some((t) => /toJSON\(\s?steps\s?\)/i.test(t))) return true;
    const { id } = step;
    return id !== null && texts.some((t) => t.includes(`steps.${id}.outcome`) || t.includes(`steps['${id}'].outcome`));
  }
  /** A later step inspects the file this command wrote. Uploading or printing it is not inspecting it. */
  readLater(job, index, logs) {
    const files = logs.map((l) => l.replace(/^\.\//, "")).filter((l) => l.length >= 5 && !l.startsWith("$"));
    if (files.length === 0) return false;
    return job.steps.slice(index + 1).some((s) => {
      if (s.uses !== null) return !/upload-artifact|\/cache/.test(s.uses) && this.src.scalars(this.src.get(s.node, "with")).some((t) => files.some((f) => t.includes(f)));
      if (s.run === null) return false;
      return String(s.run.value).split("\n").some((line) => files.some((f) => line.includes(f)) && !/^\s*(cat|echo|tail|head|ls|rm|mv|cp|printf)\b[^|;&]*$/.test(line.slice(0, 2e3)));
    });
  }
  constantConclusions(job) {
    const range = job.node.range;
    if (!range) return;
    const tolerant = new Map(job.steps.filter((s) => s.id !== null && s.toleratesFailure).map((s) => [s.id, s]));
    if (tolerant.size === 0) return;
    const text = this.src.text.slice(range[0], range[1]);
    for (const m of text.matchAll(/\bsteps\.([\w-]{1,100})\.(conclusion)\s{0,8}(?:\}\}["']?\s{0,8})?(?:==|=|-eq)\s{0,8}["']?failure\b/g)) {
      const step = tolerant.get(m[1] ?? "");
      if (!step) continue;
      const start = range[0] + m.index;
      const lineStart = this.src.text.lastIndexOf("\n", start) + 1;
      if (/^\s*#/.test(this.src.text.slice(lineStart, start))) continue;
      const eol = this.src.text.indexOf("\n", start);
      if (/\.conclusion\s{0,8}==\s{0,8}'success'/.test(this.src.text.slice(lineStart, eol < 0 ? void 0 : eol).slice(0, 4e3))) continue;
      const word = start + m[0].indexOf(".conclusion") + 1;
      this.found.push({
        rule: "VL201",
        start,
        end: start + m[0].length,
        command: null,
        job,
        step,
        message: `Step ${quote(step.label)} has \`continue-on-error: true\`, so its \`conclusion\` is \`success\` even when it fails, and this comparison is never true.`,
        trace: [`step ${quote(step.label)} fails`, "GitHub sets `outcome: failure` but `conclusion: success`", "the comparison is false"],
        fixes: [{ description: "Compare `outcome`, which is not affected by `continue-on-error`.", edits: [{ start: word, end: word + "conclusion".length, text: "outcome" }], requires: null }]
      });
    }
  }
};
function reportFiles(c) {
  return c.words.slice(1).flatMap((w) => {
    const v = (w.lit ?? "").split("=").pop() ?? "";
    return /\.(xml|json|sarif|txt|log|html)$/.test(v) ? [v] : [];
  });
}
function emptyCoverage() {
  return {
    files: 0,
    unparsedFiles: 0,
    jobs: 0,
    scripts: 0,
    analyzed: 0,
    inconclusive: 0,
    unsupportedShell: 0,
    unparsed: 0,
    verdictCommands: 0,
    reachesStep: 0,
    handled: 0,
    masked: 0,
    undecided: 0,
    assumedShell: 0,
    reusableCalls: 0,
    unmatchedRequired: [],
    suppressed: 0
  };
}
var compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
var identity = (f) => JSON.stringify([f.rule, f.job, f.step, f.command]);
function tally(findings) {
  const out = /* @__PURE__ */ new Map();
  for (const f of findings) out.set(identity(f), (out.get(identity(f)) ?? 0) + 1);
  return out;
}
function chooseFixes(file, before, candidates, required) {
  let budget = MAX_RESCAN;
  const rescans = /* @__PURE__ */ new Map();
  const rescan = (c) => {
    const key = JSON.stringify(c.edits);
    const known = rescans.get(key);
    if (known !== void 0) return known;
    const allowed = budget > 0;
    budget -= file.text.length * (1 + before.coverage.verdictCommands);
    const after = !allowed ? null : scan([{ path: file.path, text: applyFix(file.text, c) }], required && c.requires ? [...required, c.requires] : required, false);
    rescans.set(key, after);
    return after;
  };
  const had = tally(before.findings);
  const open = (r) => r.coverage.undecided + r.coverage.unparsed + r.coverage.unsupportedShell;
  for (const [finding, options] of candidates) {
    const id = identity(finding);
    const good = options.find((c) => {
      const after = rescan(c);
      if (after === null || after.errors.length > 0 || open(after) > open(before)) return false;
      const has = tally(after.findings);
      return (has.get(id) ?? 0) < (had.get(id) ?? 0) && [...has].every(([k, n]) => n <= (had.get(k) ?? 0));
    });
    if (good) finding.fix = { description: good.description, edits: good.edits, changes: changes(file.text, good.edits), requires: good.requires };
  }
}
function analyze(files, options = {}) {
  return scan(files, options.required ?? null, true);
}
function scan(files, required, propose) {
  const report = { tool: "verdictlint", version: VERSION, schema: 1, findings: [], errors: [], residual: [], coverage: emptyCoverage() };
  const c = report.coverage;
  const matched = /* @__PURE__ */ new Set();
  for (const { path, text } of [...files].sort((a, b) => compare(a.path, b.path) || compare(a.text, b.text))) {
    c.files++;
    const fail = (message, line = null) => {
      c.unparsedFiles++;
      report.errors.push({ file: path, line, message });
    };
    if (text.length > MAX_FILE_BYTES) {
      fail(`larger than ${MAX_FILE_BYTES} characters`);
      continue;
    }
    let src;
    let workflow;
    try {
      src = new Source(text);
      const error = src.doc.errors[0];
      if (error) {
        fail(`invalid YAML (${error.code})`, src.position(error.pos[0]).line);
        continue;
      }
      workflow = readWorkflow(src);
    } catch (e) {
      fail(`the YAML could not be read (${e instanceof Error ? e.name : "error"})`);
      continue;
    }
    if (typeof workflow === "string") {
      fail(workflow);
      continue;
    }
    const analysis = new FileAnalysis(path, src, report, propose);
    for (const job of workflow.jobs) analysis.job(job);
    const gates = gateFindings(src, workflow, required, path);
    for (const m of gates.matched) matched.add(m);
    if (gates.skipped) report.residual.push({ file: path, line: 1, reason: gates.skipped });
    for (const g of gates.findings) analysis.found.push({ ...g, start: g.job.keyOffset, end: g.job.keyOffset + g.job.id.length, step: null, command: null });
    const lines = text.split("\n");
    const own = /* @__PURE__ */ new Map();
    for (const f of analysis.found) {
      const from = src.position(f.start);
      const to = src.position(Math.max(f.end, f.start));
      const ignored = [lines[from.line - 1], /^\s*#/.test(lines[from.line - 2] ?? "") ? lines[from.line - 2] : ""].some((l) => IGNORE.exec((l ?? "").slice(0, 2e3))?.[1]?.includes(f.rule));
      if (ignored) {
        c.suppressed++;
        continue;
      }
      const finding = {
        rule: f.rule,
        severity: f.severity ?? ruleById(f.rule).severity,
        file: path,
        line: from.line,
        column: from.column,
        endLine: to.line,
        endColumn: to.column,
        job: f.job.id,
        step: f.step?.label ?? null,
        command: f.command,
        message: f.message,
        trace: f.trace,
        fix: null
      };
      report.findings.push(finding);
      if (f.fixes.length > 0) own.set(finding, f.fixes);
    }
    if (propose && own.size > 0) chooseFixes({ path, text }, files.length === 1 ? report : scan([{ path, text }], required, false), own, required);
  }
  c.unmatchedRequired = [...new Set(required ?? [])].filter((r) => !matched.has(r)).sort(compare);
  report.findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line || a.column - b.column || compare(a.rule, b.rule));
  report.residual.sort((a, b) => compare(a.file, b.file) || a.line - b.line || compare(a.reason, b.reason));
  return report;
}

// src/report.ts
var FIXED = /* @__PURE__ */ new Set([
  "-e",
  "&&",
  "||",
  "set +e",
  "$?",
  "$LASTEXITCODE",
  "exit 0",
  "outcome",
  "conclusion",
  "success",
  "continue-on-error",
  "continue-on-error: true",
  "outcome: failure",
  "conclusion: success",
  "if:",
  "bash -e",
  "sh -e",
  "shell: bash",
  "shell: sh",
  "shell: pwsh",
  "shell: powershell",
  "-e -o pipefail",
  "head",
  "tee",
  "cat",
  "tail",
  "sed",
  "pwsh",
  "-o pipefail"
]);
function fingerprint(...parts) {
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(parts.map((p) => p ?? "").join("\0"))) h = (h ^ BigInt(byte)) * 0x100000001b3n & 0xffffffffffffffffn;
  return h.toString(16).padStart(16, "0");
}
function redact(report) {
  const text = (s) => s.replace(/`([^`]*)`/g, (whole, inner) => FIXED.has(inner) ? whole : "`[redacted]`");
  const value = (s) => s === null ? null : "[redacted]";
  return {
    ...report,
    findings: report.findings.map((f) => ({
      ...f,
      job: value(f.job),
      step: value(f.step),
      command: value(f.command),
      message: text(f.message),
      trace: f.trace.map(text),
      fix: f.fix && { ...f.fix, description: text(f.fix.description), edits: [], changes: [] }
    })),
    errors: report.errors.map((e) => ({ ...e, message: text(e.message) })),
    residual: report.residual.map((r) => ({ ...r, reason: text(r.reason) })),
    coverage: { ...report.coverage, unmatchedRequired: report.coverage.unmatchedRequired.map(() => "[redacted]") }
  };
}
var toJson = (report) => `${JSON.stringify(report, null, 2)}
`;
var clean = (s) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "\uFFFD");
function toHuman(report) {
  const out = [];
  for (const e of report.errors) out.push(`${e.file}${e.line === null ? "" : `:${e.line}`}  input error  ${e.message}`);
  const shown = /* @__PURE__ */ new Map();
  for (const f of report.findings) {
    out.push(`${f.file}:${f.line}:${f.column}  ${f.severity}  ${f.rule}  ${f.message}`);
    if (f.command !== null) out.push(`    ${f.command}`);
    if (!f.fix) continue;
    const key = `${f.file}\0${JSON.stringify(f.fix.edits)}`;
    const earlier = f.fix.edits.length > 0 ? shown.get(key) : void 0;
    if (earlier !== void 0) {
      out.push(`    fix: the same change as for line ${earlier}`);
      continue;
    }
    shown.set(key, f.line);
    out.push(`    fix: ${f.fix.description}`);
    for (const { line, remove, add } of f.fix.changes) {
      const last = line + remove.length - 1;
      out.push(remove.length === 0 ? `    insert ${line === 1 ? "before line 1" : `after line ${line - 1}`}:` : `    replace ${last > line ? `lines ${line}-${last}` : `line ${line}`} with:`, "", ...add, "");
    }
  }
  if (out.length > 0 && out[out.length - 1] !== "") out.push("");
  const c = report.coverage;
  const n = (k, one, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
  const errors = report.findings.filter((f) => f.severity === "error").length;
  out.push(`${n(errors, "error")}, ${n(report.findings.length - errors, "warning")}${c.suppressed > 0 ? `, ${c.suppressed} suppressed` : ""}`);
  out.push(`Inspected ${n(c.files, "file")}, ${n(c.jobs, "job")}, ${n(c.scripts, "script")}. ${n(c.verdictCommands, "test, lint or build command")}: ${c.reachesStep} fail the step, ${c.handled} read by the script, ${c.masked} masked, ${c.undecided} undecided.`);
  const gaps = [
    c.unparsedFiles > 0 ? n(c.unparsedFiles, "unreadable file") : "",
    c.unparsed > 0 ? n(c.unparsed, "unparsed script") : "",
    c.unsupportedShell > 0 ? `${n(c.unsupportedShell, "script")} in unsupported shells` : "",
    c.inconclusive > 0 ? n(c.inconclusive, "inconclusive script") : "",
    c.assumedShell > 0 ? `${n(c.assumedShell, "script")} with an assumed Linux runner` : "",
    c.reusableCalls > 0 ? n(c.reusableCalls, "reusable workflow call") : "",
    c.unmatchedRequired.length > 0 ? `required checks not found: ${c.unmatchedRequired.join(", ")}` : ""
  ].filter((g) => g !== "");
  if (gaps.length > 0) out.push(`Not decided: ${gaps.join("; ")}. Use --json for the list.`);
  return `${out.map(clean).join("\n")}
`;
}
function toSarif(report) {
  const uri = (path) => path.split(/[\\/]/).map(encodeURIComponent).join("/");
  const sarif = {
    $schema: "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [{
      tool: { driver: {
        name: "verdictlint",
        version: report.version,
        semanticVersion: report.version,
        rules: RULES.map((r) => ({
          id: r.id,
          name: r.name,
          shortDescription: { text: r.summary },
          fullDescription: { text: r.summary },
          help: { text: r.help, markdown: r.help },
          defaultConfiguration: { level: r.severity },
          properties: { tags: ["reliability", "ci"] }
        }))
      } },
      columnKind: "utf16CodeUnits",
      invocations: [{
        executionSuccessful: report.errors.length === 0,
        toolExecutionNotifications: [
          ...report.errors.map((e) => ({
            level: "error",
            message: { text: e.message },
            locations: [{ physicalLocation: { artifactLocation: { uri: uri(e.file) }, ...e.line === null ? {} : { region: { startLine: e.line } } } }]
          })),
          ...report.residual.map((r) => ({
            level: "note",
            message: { text: r.reason },
            locations: [{ physicalLocation: { artifactLocation: { uri: uri(r.file) }, region: { startLine: r.line } } }]
          }))
        ]
      }],
      results: report.findings.map((f) => ({
        ruleId: f.rule,
        ruleIndex: RULES.findIndex((r) => r.id === f.rule),
        level: f.severity,
        message: { text: f.fix ? `${f.message} Fix: ${f.fix.description}` : f.message },
        locations: [{
          physicalLocation: {
            artifactLocation: { uri: uri(f.file) },
            region: { startLine: f.line, startColumn: f.column, endLine: f.endLine, endColumn: Math.max(f.endColumn, f.endLine === f.line ? f.column + 1 : 1) }
          }
        }],
        partialFingerprints: { "verdictlint/v1": fingerprint(f.rule, f.file, f.job, f.step, f.command) }
      })),
      properties: { coverage: report.coverage }
    }]
  };
  return `${JSON.stringify(sarif, null, 2)}
`;
}

// src/cli.ts
var HELP = `verdictlint ${VERSION}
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
var UsageError = class extends Error {
};
function isDirectory(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    throw new UsageError(`cannot read ${path}`);
  }
}
function list(dir) {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}
function collect(path) {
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
function readdirSafe(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).map((e) => ({ name: e.name, directory: e.isDirectory() }));
  } catch {
    return [];
  }
}
function read(path) {
  let text;
  try {
    if (statSync(path).size > MAX_FILE_BYTES * 4) throw new UsageError(`${path} is too large`);
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw e instanceof UsageError ? e : new UsageError(`cannot read ${path}`);
  }
  const rel = relative(process.cwd(), path);
  return { path: (rel.startsWith("..") || rel === "" ? path : rel).split(sep).join("/"), text: text.replace(/^\uFEFF/, "") };
}
function main(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        required: { type: "string", multiple: true },
        strict: { type: "boolean" },
        json: { type: "boolean" },
        sarif: { type: "boolean" },
        output: { type: "string" },
        redact: { type: "boolean" },
        version: { type: "boolean" },
        help: { type: "boolean", short: "h" }
      }
    });
  } catch (e) {
    throw new UsageError(e instanceof Error ? e.message : "bad arguments");
  }
  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}
`);
    return 0;
  }
  if (values.json && values.sarif) throw new UsageError("choose one of --json and --sarif");
  const paths = [...new Set((positionals.length > 0 ? positionals : ["."]).flatMap(collect))];
  const required = values.required?.flatMap((r) => r.split("\n")).map((r) => r.trim()).filter((r) => r !== "");
  const full = analyze(paths.map(read), required && required.length > 0 ? { required } : {});
  const report = values.redact ? redact(full) : full;
  const text = values.sarif ? toSarif(report) : values.json ? toJson(report) : toHuman(report);
  if (values.output === void 0) process.stdout.write(text);
  else {
    try {
      writeFileSync(values.output, text);
    } catch {
      throw new UsageError(`cannot write ${values.output}`);
    }
    process.stdout.write(toHuman(report));
  }
  if (report.errors.length > 0) return 2;
  return report.findings.some((f) => values.strict || f.severity === "error") ? 1 : 0;
}
try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  if (!(e instanceof UsageError)) throw e;
  process.stderr.write(`verdictlint: ${e.message}
`);
  process.exitCode = 2;
}
