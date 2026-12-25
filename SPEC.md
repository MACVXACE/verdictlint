# verdictlint specification

Written before the engine. `tests/parity/spec.json` is the executable half of this document; where the two disagree, that is a bug in one of them and must be resolved by hand.

## 1. The question

For each command in a GitHub Actions workflow whose exit status is a *verdict* (tests, lint, type check, build, scan):

> If this command fails, does the step fail? If the step fails, does the job? If the job fails, does the check guarding the merge?

A finding means the answer is "no" on every path the model can see.

## 2. Files

| Path | Responsibility |
|---|---|
| `src/yaml.ts` | Parse YAML with positions; map script offsets to file lines |
| `src/model.ts` | Workflow or composite action → jobs, steps, effective shell |
| `src/expr.ts` | `${{ }}` scanning: status functions, `needs`/`steps` references |
| `src/shell/parse.ts` | Bash/sh subset lexer and parser → AST; refuses what it cannot parse |
| `src/shell/sim.ts` | Exit-status simulation of the AST |
| `src/pwsh.ts` | PowerShell statement scanner and `$LASTEXITCODE` model |
| `src/commands.ts` | Catalogue of verdict commands and pass-through sinks |
| `src/registry.ts` | Rule names, severities and help texts |
| `src/gates.ts` | Job-level rules |
| `src/fixes.ts` | Candidate fixes for each rule |
| `src/analyze.ts` | Entry point: text in, report out. No I/O, runs in a browser |
| `src/report.ts` | Human, JSON and SARIF 2.1.0 renderers, redaction |
| `src/cli.ts` | Files, flags, exit codes |

Runtime dependency: `yaml` (exact version pinned; no transitive dependencies).

## 3. Interfaces

```ts
type Severity = "error" | "warning";
interface Finding {
  rule: string; severity: Severity; file: string;
  line: number; column: number; endLine: number; endColumn: number;
  job: string | null; step: string | null; command: string | null;
  message: string; trace: string[]; fix: Fix | null;
}
interface Fix {
  description: string;
  edits: { start: number; end: number; text: string }[];       // offsets in the file
  changes: { line: number; remove: string[]; add: string[] }[]; // the same change as whole lines
  requires: string | null;                                      // a check that has to be made required as well
}
interface Coverage {
  files: number; unparsedFiles: number; jobs: number; scripts: number;
  analyzed: number; inconclusive: number; unsupportedShell: number; unparsed: number;
  verdictCommands: number; reachesStep: number; handled: number; masked: number; undecided: number;
  assumedShell: number; reusableCalls: number; unmatchedRequired: string[]; suppressed: number;
}
interface Report { tool: "verdictlint"; version: string; schema: 1; findings: Finding[]; errors: InputError[]; coverage: Coverage }
analyze(files: {path: string; text: string}[], options?: { required?: string[] }): Report
```

Invariants, checked in tests and under fuzzing:

- `scripts = analyzed + inconclusive + unsupportedShell + unparsed`
- `verdictCommands = reachesStep + handled + masked + undecided`
- Output is byte-identical across runs and independent of input file order.
- `analyze` never throws on any string input.

## 4. Exit codes

| Code | Meaning |
|---|---|
| 0 | No error-severity findings (with `--strict`: no findings at all) and every file parsed |
| 1 | Error-severity findings (with `--strict`: any finding) |
| 2 | Usage error, unreadable file, or a file that is not a parseable workflow. Takes precedence over 1; findings from other files are still printed |

No workflow files found is exit 2, not 0: an empty inspection is not a pass.

## 5. Effective shell

Order: `step.shell`, `job.defaults.run.shell`, `workflow.defaults.run.shell`, then the runner default.

| Shell value | Invocation (actions/runner `ScriptHandlerHelpers.cs`) | errexit | pipefail |
|---|---|---|---|
| unset, Linux/macOS | `bash -e {0}` | on | off |
| `bash` | `bash --noprofile --norc -e -o pipefail {0}` | on | on |
| `sh`, or unset in a `container:` job | `sh -e {0}` | on | off |
| `bash …{0}` / `sh …{0}` template | flags as written | from flags | from flags |
| `pwsh`, `powershell`, or unset on Windows | `$ErrorActionPreference = 'stop'` prepended; `exit $LASTEXITCODE` appended | n/a | n/a |
| `cmd`, `python`, anything else | — | counted as `unsupportedShell` | |

`runs-on` resolved from a literal, or from literal matrix values. If any matrix leg is Windows and no shell is set, the script is analysed for both shells. If `runs-on` cannot be resolved, a POSIX runner is assumed and counted in `assumedShell`.

## 6. Verdict commands

Matched on the parsed argument vector, never on raw text. Leading wrappers are stripped: assignments, `sudo`, `env`, `time`, `command`, `exec`, `nice`, `timeout N`, `xvfb-run`, `npx`, `bunx`, `pnpm exec`, `pnpm dlx`, `yarn exec`, `uv run`, `poetry run`, `pipenv run`, `hatch run`, `bundle exec`, `python -m`, `coverage run -m`.

Invocations with `--version`, `-version`, `-V`, `--help` or `-h` as an argument are not verdicts. Neither are fixers (`--fix`, `--write`), nor scanners that exit 0 on findings unless told otherwise (`trivy` without `--exit-code`, `semgrep` without `--error`).

Script names that start something and leave it running are not verdicts either: those beginning with `start`, `serve` or `watch`, and those whose part before the first `:` ends in `-server`. `test:server` is a test.

Every verdict has a kind: `test`, `lint`, `types`, `scan` or `build`. `make` and `just` targets are builds unless the target's name says test, lint or type check. Maven's `package`, `install` and `verify` and Gradle's `build` run the tests, so they are tests unless the command line skips them (`-DskipTests`, `-Dmaven.test.skip`, `-x test`).

**Pass-through sinks** exit 0 regardless of what they read: `tee`, `cat`, `tail`, `head`, `sed`, `sort`, `uniq`, `tr`, `cut`, `ts`, `nl`, `column`, `fold`, `awk` without an `exit`. Any other last stage may carry a verdict of its own, so the command is `undecided`, not a finding.

## 7. Exit-status model

For a verdict command *V*, simulate the script with V returning non-zero, every other command returning zero, and every condition not involving V taking both branches. V is:

- **reachesStep** if some path exits non-zero;
- **handled** if the script reads V's status or tests V on purpose: `$?`, `PIPESTATUS`, `V || rc=$?`, `V || FLAG=1`, `V && FLAG=1` if FLAG is tested later, `V && exit` outside a loop, `V && continue`, `if V`, `while V`, `wait $pid`, an `ERR`/`EXIT` trap, or a later statement that reads the log V was piped into;
- **undecided** if an unmodelled construct is involved (unknown sink, unknown `||` fallback, process substitution, an unrelated later `exit`, path limit);
- **masked** otherwise. Only masked commands produce findings.

Rules verified against bash 3.2 on 2026-12-25 and re-verified by the differential test:

| Construct under `-e` | Failure of `V` |
|---|---|
| `V \| tee f` | lost |
| `V && x` as the last statement | propagates |
| `V && x` followed by anything | lost |
| `{ V && x; }`, `if …; then V && x; fi`, `for …; do V && x; done`, then anything | lost |
| `( V && x )` or `f` whose body ends in `V && x`, then anything | propagates |
| `y=$(V)` | propagates |
| `y=$(V; x)` in bash (`$(…)` drops `-e`) | lost |
| `export y=$(V)`, `echo "$(V)"` | lost |
| `cat <<EOF` with `$(V)` in the body | lost; a quoted delimiter keeps the text literal |
| `V \|\| exit 1` | propagates |
| `V > >(tee f)` | propagates |
| `V & wait` | lost; `wait $!` propagates |

`${{ … }}` inside a script is replaced by an opaque word of equal length. An expression in command position makes that command opaque, never a verdict.

## 8. Rules

Accidental constructs are errors, except for some lost builds (see below). Constructs that a person writes on purpose are warnings and do not fail the build unless `--strict`.

| Rule | Severity | Trigger | Does not trigger |
|---|---|---|---|
| `VL101` pipe-discards-verdict | error | V masked, and V is a non-final pipeline stage without `pipefail`, every later stage a pass-through sink | `pipefail` in effect; `PIPESTATUS` read; log inspected later; unknown sink |
| `VL102` and-list-discards-verdict | error | V masked, and V is a non-final operand of `&&` whose status is dropped because the list is not the last statement | List is the last statement; list inside a subshell or function whose status propagates; list ends in `\|\|` |
| `VL103` status-overwritten | error | V masked by a substitution in a declaration or argument, a bare `wait`, or a shell template without `-e` | Status read afterwards; step runs only `if: failure()`, so the job is already red (applies to all step rules) |
| `VL104` fallback-discards-verdict | warning | V masked by `\|\| <command that succeeds>` or by an explicit `set +e` | Right side exits non-zero, assigns a variable, or reads `$?` |
| `VL105` native-status-overwritten | error | In pwsh/powershell, a native V is followed at top level by another native command, with no read of `$LASTEXITCODE` or `$?` between, and `$PSNativeCommandUseErrorActionPreference` not set to true | V is the last native command; only cmdlets follow; the step's `if:` excludes Windows |
| `VL106` tolerated-verdict-unread | warning | Step with literal `continue-on-error: true` runs a V, and nothing in the job reads `steps.<id>.outcome`. Replaces VL101 to VL105 in that step: the author already accepts that it fails | `outcome` is read; value is an expression |
| `VL201` conclusion-check-is-constant | error | `steps.X.conclusion == 'failure'` where step X has literal `continue-on-error: true`; GitHub reports `success` there | `outcome` is used; X has no `continue-on-error`; the same line also accepts `success` |
| `VL202` gate-skipped-on-failure | warning | Job with `needs`, no `if`, no `environment`, no `outputs`, and only no-op steps: when a need fails it is skipped, and a skipped check satisfies branch protection | Any real step; any `if`; the job uses `needs.*.outputs` |
| `VL203` gate-cannot-fail | error | Same shape but with `always()` or `!cancelled()`, and nothing in the job reads a `needs` result | Any reference to `needs.*.result`, `needs.X.result` or `toJSON(needs)` |
| `VL204` gate-omits-need | error | Gate made only of `run` steps, with `always()`/`!cancelled()`, that can `exit` non-zero and reads `needs.X.result` by name in a step, but never reads a listed need Y | Any `uses` step; results read only in the job's `if`; wildcard or `toJSON(needs)`; Y is an ancestor of a need that is checked for success |
| `VL205` required-check-hole | error | Only with `--required`, in workflows triggered by `pull_request*` or `merge_group`. Job J is upstream of a required job, J is not required, and J failing leaves every required job in that workflow green or skipped | A required gate reads the result; J has `continue-on-error`; the skipped job is required under a matrix-leg, templated or `caller / inner` name (GitHub then never reports that check, so it stays pending and blocks); a later job tests an output of J in a step, or downloads artifacts when J uploads one; J only supplies outputs and everything after it still runs |

| `VL206` gate-misses-abandoned | warning | Gate made only of `run` steps, with `always()`/`!cancelled()`, that can `exit` non-zero and compares `needs` results with `failure`, but mentions neither `success` nor `abandoned`. GitHub gives a job that never got a runner the undocumented result `abandoned` | The gate asks for `success`, tests `abandoned`, or uses `toJSON(needs)`; any `uses` step; with `--required`, a job that is not listed |

`VL202`, `VL203`, `VL204` and `VL206` apply only to workflows triggered by `pull_request*` or `merge_group`.

With `--required`, `VL202` is replaced by `VL205` for listed jobs and dropped for unlisted ones.

### Lost builds

VL101, VL102, VL103 and VL105 are reported as warnings when V is of kind `build` and something that runs after V in the job could fail because of it. A lost test or lint result is gone. A lost build usually is not: what comes next needs its output and fails.

"Could fail because of it" is any command after V in the script, or in a later step, except: another build, lint, type check or scan without `--no-build`; a command that only prints or filters (`echo`, `printf`, `cat`, `tee`, `Write-Host` and similar); `cd`, `export`, `set`, `exit`; an assignment without a substitution. A later step counts unless it runs only after a failure. A later `uses:` step counts unless it is `actions/upload-artifact` or `actions/cache`, which accept missing files. A script that cannot be parsed counts. The message then ends with "A later command may still fail because of it."

SARIF: `error` → `level: error`, `warning` → `level: warning`; rule metadata in `tool.driver.rules`; `partialFingerprints` from rule, path, job, step and command text, not line number, so findings survive unrelated edits.

Suppression: `# verdictlint: ignore VL104 -- reason` on the finding's line or the line above. A reason is mandatory; without one the comment has no effect. Suppressed findings are counted in the report.

### Fixes

Every error-level rule, `VL202` and `VL206` propose a fix. `VL104` and `VL106` do not: `|| true` and `continue-on-error` are written on purpose, and only the author knows whether the failure should count.

| Rule | Candidates, in order |
|---|---|
| `VL101` | `shell: bash` on the step, or `set -o pipefail` at the start of the script if the step has a custom shell |
| `VL102` | In a retry loop (`V && break`), a success flag tested after the loop; otherwise the command on its own line; `{ V \|\| exit 1; }` |
| `VL103` | `V \|\| exit 1`; `pid=$!` and `wait "$pid"`; the substitution moved into its own assignment |
| `VL105` | `if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` after the command; `shell: bash` if the step also runs on Linux or macOS |
| `VL201` | `outcome` in place of `conclusion` |
| `VL202`, `VL203`, `VL204` | `if: always()` and a first step that fails when a needed job failed, was cancelled, or never got a runner (`abandoned`) |
| `VL206` | `contains(needs.*.result, 'abandoned')` next to each `contains(needs.*.result, 'failure')`; otherwise the step above |
| `VL205` | The same in the required job, if that job does no work of its own; otherwise a new job `verdict-gate-<workflow file>`, which then has to be made a required check |

A candidate is shown only if the patched file, scanned again, no longer has the finding, has no new one, and has no more undecided or unparsed scripts than before. If none qualifies, the finding is reported without a fix. A skipped job is not treated as failed by the added step, because jobs are often skipped on purpose; `needs` is extended so that every job with a hole is tested directly.

## 9. Limits

| Limit | Value | When hit |
|---|---|---|
| File size | 2 MiB | input error, exit 2 |
| Shell nesting | 100 | script `unparsed` |
| Simulated paths per command | 256 | command `undecided`, script `inconclusive` |
| Work spent on checking fixes (characters × commands) | 50 million per file | later findings in that file have no fix |
| YAML alias expansion | library limit of 100 | input error, exit 2 |

## 10. Not inspected, and reported as such

Contents of scripts, Makefiles and package scripts that a workflow calls; third-party actions; `cmd` and `python` steps; reusable workflows in other repositories; whether a job is a required check (unless `--required` is given); whether a verdict command itself exits non-zero on problems.

## 11. Verification

| Oracle | What it checks |
|---|---|
| `tests/parity/spec.json` | Hand-written expected rules and lines |
| bash (local 3.2, 5.x on the Ubuntu runner) | Exit-status model, on generated scripts made only of stub functions |
| pwsh 7.7.1 | `$LASTEXITCODE` model, same method |
| shfmt 3.15.0 AST | Parser: same simple commands, on public workflow scripts |
| SARIF 2.1.0 JSON schema | Report format |
| Seeded mutation, `--seed 20261225` | No throws, coverage invariants hold, bounded time |
| Fix round trip | Applying a proposed fix removes the finding and adds none; applying all of them leaves no error |
| bash, on fixed scripts | A stub that fails: the original script exits 0, the fixed one does not |

No third-party script text is ever executed.

## Gate 2 red team

1. **Weakest:** the "all other commands succeed" assumption. It is what makes the claim precise ("V alone fails"), and it is stated in the README.
2. **Kill mode:** an unusual bash construct is misparsed and a real step is accused. → The parser refuses unknown syntax, and is compared with shfmt on real scripts.
3. **Hidden edge:** `V | tee log` followed by a manual check of `log`. → `handled`; three matrix cases cover it.
4. **Upgrade adopted:** proposed fixes are tested by re-running the engine on the patched file.
