// Which commands carry a verdict in their exit status. Matches parsed arguments, never raw text.

export type Kind = "test" | "lint" | "types" | "build" | "scan";
export interface Verdict { label: string; kind: Kind }
/** Literal argument values; null where the value is only known at run time. */
export type Argv = (string | null)[];

const SCRIPT_NAME = /(^|[:_-])(tests?|e2e|unit|integration|spec|coverage|lint|eslint|stylelint|types?|typecheck|type-check|tsc|build|compile|check|verify|validate)($|[:_-])/;
const DIRECT = new Map<string, Kind>(Object.entries({
  pytest: "test", "py.test": "test", tox: "test", nox: "test", jest: "test", vitest: "test", mocha: "test", ava: "test",
  rspec: "test", phpunit: "test", ctest: "test", nextest: "test", gotestsum: "test", bats: "test", unittest: "test",
  mypy: "types", pyright: "types", tsc: "types", "vue-tsc": "types", pyre: "types", basedpyright: "types",
  flake8: "lint", pylint: "lint", eslint: "lint", stylelint: "lint", "golangci-lint": "lint", rubocop: "lint",
  shellcheck: "lint", hadolint: "lint", actionlint: "lint", yamllint: "lint", ansible_lint: "lint", "ansible-lint": "lint",
  markdownlint: "lint", "markdownlint-cli2": "lint", codespell: "lint", staticcheck: "lint", ktlint: "lint", detekt: "lint", oxlint: "lint",
  bandit: "scan", "pip-audit": "scan", govulncheck: "scan", gitleaks: "scan", "cargo-audit": "scan", zizmor: "scan", checkov: "scan", tfsec: "scan",
  msbuild: "build", ninja: "build", webpack: "build", xcodebuild: "build",
} satisfies Record<string, Kind>));
/** command → first positional argument → kind */
const SUB = new Map<string, Record<string, Kind>>(Object.entries({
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
  docker: { build: "build" },
} satisfies Record<string, Record<string, Kind>>));
const RUNNERS = new Map([["npm", ["run", "run-script"]], ["yarn", ["run"]], ["pnpm", ["run"]], ["bun", ["run"]]]);
const NOT_MAKE_TARGETS = /(^|[-_:.])(clean|distclean|help|install|uninstall|up|down|stop|start|logs|print|version|fmt|format|fix)$|^(print|echo|list|show|stop|start|clean|install|setup|fmt|format|fix)[-_:.]|(^|[-_:.])get[-_:.]/;
/** Scripts that start something and leave it running. `test:server` is not one: it tests the server. */
const SERVER_SCRIPT = /^(start|serve|watch)($|[:_-])|^[^:]*-server($|:)/;
const TARGET_KINDS: [RegExp, Kind][] = [
  [/(^|[-_:.])(lint|eslint|stylelint)($|[-_:.])/, "lint"],
  [/(^|[-_:.])(types?|typecheck|tsc)($|[-_:.])/, "types"],
  [/(^|[-_:.])(tests?|e2e|unit|integration|spec|coverage|check|verify|validate)($|[-_:.])/, "test"],
];
const FIXER_SCRIPT = /(^|[:_-])(fix|write)($|[:_-])/;
/** Invocations that print information or rewrite files instead of judging them. */
const NOT_A_CHECK = new Set(["--version", "-version", "-V", "--help", "-h", "--fix", "--write", "--fix-only", "--autocorrect"]);

/** Exit 0 whatever they read. */
const PASS_THROUGH = new Set(["tee", "cat", "tail", "head", "sed", "sort", "uniq", "tr", "cut", "ts", "nl", "column", "fold"]);

/** Fallbacks and follow-ups that report success and record nothing. */
export const BENIGN = new Set(["echo", "printf", "true", ":", "cat", "sleep", "ls", "touch"]);

/** Cannot fail because an earlier build did: other checks, output, and shell housekeeping. */
export function ignoresBuild(argv: Argv): boolean {
  const verdict = classify(argv);
  if (verdict) return verdict.kind !== "test" && !argv.includes("--no-build");
  const name = argv[0];
  return name === undefined || (name !== null && (BENIGN.has(name) || HOUSEKEEPING.has(name.toLowerCase()) || isPassThrough(argv)));
}
const HOUSEKEEPING = new Set(["cd", "export", "set", "exit", "write-host", "write-output"]);

export function isPassThrough(argv: Argv): boolean {
  const args = unwrap(argv);
  const name = base(args[0]);
  if (name === "awk" || name === "gawk") return args.every((a) => a !== null && !/\bexit\b/.test(a));
  if (name === "sed") return args.every((a) => a === null || !/(^|[;\s}])[qQ]\s*[1-9]/.test(a));
  return PASS_THROUGH.has(name);
}

function base(name: string | null | undefined): string {
  if (!name) return "";
  return (name.split(/[\\/]/).pop() ?? "").replace(/\.(exe|cmd|bat)$/i, "");
}

/** Drops wrappers whose exit status is that of the wrapped command. */
export function unwrap(argv: Argv): Argv {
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
    while (a.length > 0 && a[0] !== null && a[0] !== undefined && (a[0].startsWith("-") || /^[A-Za-z_]\w*=/.test(a[0]))) a = a.slice(1);
  }
  return a;
}

export function classify(argv: Argv): Verdict | null {
  const a = unwrap(argv);
  const name = base(a[0]);
  if (name === "" || a.some((x) => x !== null && (NOT_A_CHECK.has(x) || /^[-/]{1,2}getProperty:/i.test(x)))) return null;
  const positional = a.slice(1).filter((x): x is string => x !== null && !x.startsWith("-") && !x.startsWith("+"));
  const first = positional[0];

  if (name === "make" || name === "gmake" || name === "just") {
    if (positional.some((t) => NOT_MAKE_TARGETS.test(t)) || a.includes("-n") || a.includes("--dry-run")) return null;
    return { label: first ? `${name} ${first}` : name, kind: TARGET_KINDS.find(([p]) => positional.some((t) => p.test(t)))?.[1] ?? "build" };
  }
  if (["mvn", "mvnw", "gradle", "gradlew"].includes(name)) {
    const goal = positional.find((t) => /(^|:)(test|check|verify|build|assemble|package|install|compile|lint|integrationTest)/.test(t));
    if (!goal) return null;
    const skipsTests = a.some((x, i) => x !== null && (/^-D(skipTests|maven\.test\.skip)(=true)?$/.test(x) || (x === "test" && a[i - 1] === "-x")));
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

  const runners = RUNNERS.get(name);
  if (runners && first !== undefined && runners.includes(first)) {
    const script = positional[1];
    if (script === undefined || !SCRIPT_NAME.test(script) || FIXER_SCRIPT.test(script) || SERVER_SCRIPT.test(script)) return null;
    return { label: `${name} run ${script}`, kind: /lint/.test(script) ? "lint" : /typ|tsc/.test(script) ? "types" : /build|compile/.test(script) ? "build" : "test" };
  }
  if (name === "cargo" && first === "deny" && ["list", "init", "fetch"].includes(positional[1] ?? "")) return null;
  const subs = SUB.get(name);
  const sub = name === "cargo" ? positional.find((p) => !p.startsWith("+")) : first;
  if (subs && sub !== undefined && Object.hasOwn(subs, sub)) return { label: `${name} ${sub}`, kind: subs[sub] ?? "test" };
  if ((name === "yarn" || name === "pnpm") && first !== undefined && /^(tests?|lint|typecheck|type-check|build|check|e2e)([:_-]|$)/.test(first)) return { label: `${name} ${first}`, kind: /lint/.test(first) ? "lint" : /build/.test(first) ? "build" : "test" };
  const direct = DIRECT.get(name);
  return direct ? { label: name, kind: direct } : null;
}
