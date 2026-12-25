# STATE — verdictlint sprint

Resume: read "Next command" at the bottom. All tool runs need `source scripts/env.sh`.

## Gate 0 — research (done 2026-12-25)

Question the product answers: **"If this test/lint/build command fails, does the check that guards the merge actually go red?"**

### Evidence of pain
- arXiv 2509.14347 (silent failures in industrial CI, TELUS GitLab data + 92 public issues): ignored non-zero exit codes are the third most common of 11 categories (18%); 11% of successful jobs were rerun. Setting is GitLab, not GitHub Actions.
- GitHub docs: unspecified shell runs `bash -e {0}` (no pipefail); `shell: bash` runs `-eo pipefail`. Confirmed in actions/runner `ScriptHandlerHelpers.cs`.
- GitHub docs: "Successful check statuses are success, skipped, and neutral"; a job depending on a failed job "is skipped and may not block merging".
- GitHub docs: a failed `continue-on-error` step has `outcome: failure` but `conclusion: success`.
- actions/runner #2347 (allow-failure): 1586 reactions, 195 comments when read.
- Merged fixes of this exact bug: apache/pulsar-client-go #1367, plus many small-repo PRs.

### Competitors, read 2026-12-25
| Tool | Covers | Mentions exit-code masking / skipped gates? |
|---|---|---|
| zizmor 1.33.1 (43 audits) | workflow security | No. Issue #288 (use `shell: bash`) open since 2024-12-13; maintainer open to a pedantic/auditor-level audit |
| actionlint 1.7.12 (38 checks) | syntax, types, shellcheck passthrough | No |
| shellcheck 0.12.0 | shell scripts, no workflow context | #1022 (pipelines under `set -e`) open since 2017-10-06 |
| ghalint | security policies; requires `shell` in composite actions | No |
| vinicq/falsegreen | tests that assert nothing (Python/JS source) | Different layer (test source, not workflows) |
| F0Rextasy/cigate | CI minutes waste | No |
| re-actors/alls-green | runtime action that fixes one gate shape | Fix, not detector |
poutine, KICS, Checkov, Semgrep rule catalogues: not read in full `[UNVERIFIED]`.

### Five candidates
1. **MCP/tool-schema scanner — killed.** mcp-scan (Snyk), Cisco mcp-scanner, mcp-security-guard, mcpscan, bawbel and others; several already claim pinning + SARIF. Prompt-injection detection is heuristic.
2. **LLM structured-output schema portability — killed.** schemafit and schemalint already do this with SARIF and CI exit codes. Ground truth needs paid API calls.
3. **Parquet/Arrow cross-library parity — killed.** Real divergence, mostly documented behaviour; no natural CI artifact to lint, weak buyer trigger.
4. **Kubernetes/Terraform cross-resource lint — killed.** Datadog IaC rules, kube-linter, Checkov, KICS already cover HPA/PDB pairs.
5. **CI verdict-flow analysis — locked.**

### Feasibility probe (150 top repos, 143 with workflows, 2816 files; regex, exploratory only)
Build/test piped to `tee` in 15 repos, but most already set pipefail or read PIPESTATUS. A grep rule would be mostly noise, so exact exit-status analysis is the product.

## Gate 1 — lock

| Criterion | Verdict flow | Schema portability | MCP scanner |
|---|---|---|---|
| Pain / budget | 8 — hits every team using required checks; budget is platform/DevEx time, not a security line item | 6 | 9 |
| Verified gap | 8 — open requests in zizmor and shellcheck; risk of partial absorption | 2 | 2 |
| Determinism | 9 — exit status is executable, real bash/pwsh are oracles | 6 | 3 |
| Finishable | 8 | 8 | 6 |
| Breakout signal | 7 — "your required check cannot go red" is checkable in seconds | 4 | 4 |

**Winner: `verdictlint`** (npm, PyPI, GitHub name search empty on 2026-12-25). TypeScript: one engine for CLI and browser. One runtime dependency (`yaml`, itself dependency-free).

### Ten-point pre-mortem
| # | Risk | Guardrail |
|---|---|---|
| 1 | Silent false negatives | Every `run:` ends in a counted state (analyzed / inconclusive / unsupported shell / unparsed). Never "clean" without the coverage line |
| 2 | False-positive noise | Flag only if *every* modelled path where the command fails still exits 0, and nobody reads the status. Deliberate constructs (`|| true`, `continue-on-error`) are warnings, not errors |
| 3 | Malformed-input crashes | Parse errors are values, exit 2, fuzzed with a fixed seed |
| 4 | Performance | Hand-written linear lexer, no backtracking regex on input, caps on path count, size and nesting; cap hit = inconclusive |
| 5 | Semantics/spec drift | Shell invocation table pinned to runner source; SARIF schema vendored |
| 6 | Sampling bias | State the sampling frame; report popular and long-tail strata separately |
| 7 | Disclosure | Public outputs hold aggregates and opaque ids only; named cases go to `UPSTREAM.md` drafts, reviewed before anything is sent |
| 8 | CI friction | Offline, no token, warnings do not fail by default, inline suppression with a reason |
| 9 | Workbench CSP | Same engine bundled, no WASM, no inline script, `connect-src 'none'` |
| 10 | Overclaiming | `tests/claims.test.ts` ties every number to `results/*.json` |

### Gate 1 red team
1. **Weakest:** whether a job is a *required* check is not in the YAML. → Accept `--required` and simulate the merge gate; census reads the public branch/ruleset API. Without it, only no-op gate jobs are reported, as warnings.
2. **Kill mode:** "`|| true` is on purpose, this is a nag." → severity split above; only accidental constructs fail the build by default.
3. **Hidden edge:** the piped log is grepped later and the step fails by hand. → log-consumed-later exclusion, in the spec matrix.
4. **Upgrade:** differential test of the exit-status model against real bash and pwsh, and of the parser against shfmt's AST.

## Gate 2: specification (done)
`SPEC.md` and `tests/parity/spec.json` were committed before any engine code (`1e8f0bc`). Every later rule change added its case first.

### Gate 2 red team
1. **Weakest component:** the shell model. It is compared with real bash, sh and PowerShell on generated scripts.
2. **Kill mode:** noise on deliberate `|| true`. Those are warnings and do not fail a build without `--strict`.
3. **Hidden edge:** a log that is checked after `| tee`. Counted as handled.
4. **Upgrade:** a second parser (shfmt) as an oracle on real scripts.

## Gate 3: engine, CLI, Action (done)
Verify: `npm run typecheck && npm run lint && npm run build && npm test`

### Gate 3 red team
1. **Weakest component:** the PowerShell model had no large differential test. Adding one found two bugs: quoted strings read as commands, and native commands in later blocks ignored. Both fixed.
2. **Kill mode:** errors on commands that check nothing (`make stop-x`, `lint-fix`, `cargo deny list`). Excluded, with cases.
3. **Hidden edge:** a custom shell that wraps the script (`bash retry.sh {0}`). Now reported as not analysed.
4. **Upgrade:** precision on repositories fetched after tuning, instead of on the tuning set.

## Gate 4: census and workbench (done)
Reproduce: `python3 study/fetch.py`, then `npm run study`. Gate check on real runs: `python3 study/verify_gates.py`. Page: `npm run web && node scripts/check-web.mjs`.
All numbers are in `results/`. `study/raw` holds repository names and is not tracked.

### Gate 4 red team
1. **Weakest component:** `VL205`. The first version was often wrong: a skipped matrix job is reported under its plain name, so a required matrix leg stays pending and blocks. Found by comparing with real runs. Also fixed: results passed through `env`, outputs or artifacts, and filters that fail open.
2. **Kill mode:** a wrong report to a maintainer. One draft about a firewall job was wrong and was dropped when its gate was read again.
3. **Hidden edge:** an API rate limit produced "0 runs" that looked like a result. The script now stops on such errors.
4. **Upgrade:** maintainers confirming findings. This needs contact with them, so it waits for a go-ahead.

### Open risks
- Findings were reviewed by the AI assistant that helped build the tool. No maintainer has confirmed one.
- The sample is ranked by GitHub search and is not random. The gate holes counted depend on publicly readable branch rules.

## Gate 5: verification (done 2026-12-25)
Clean clone on macOS, Node 22: `npm ci`, typecheck, lint, build, all tests, `verify_results.py`, headless page check. Rebuilt `dist`, `docs` and README were identical to the committed ones.

### Gate 5 red team
1. **Weakest component:** CI had never run. The first push showed that three stress inputs took 6 to 12 seconds on GitHub's Linux runners, against a limit of 5. The limit stayed. The simulator now computes the facts about a script once instead of once per command, and reports on all sampled repositories are byte-identical to before.
2. **Kill mode:** an outdated `dist/`, which the Action runs. CI rebuilds it and fails on a difference.
3. **Hidden edge:** the commits contained a personal email address, which a push would have published. Rewritten to the GitHub no-reply address before the push.
4. **Upgrade:** confirmation by maintainers.

After pruning, `.cache/tools` is gone. `scripts/verify-oracles.ts` and `study/compare.ts` need those binaries again (`VERDICTLINT_TOOLS`).

## Hardening pass (2026-12-25)
1. **Precision on the released rules.** The rules were committed as final first, then run on a third sample nobody had looked at (`python3 study/fetch.py unseen`). No rule was changed because of it. The review standard became stricter: a finding is wrong if the step would go red anyway.
2. **Parser against shfmt.** Four of the six differences were real gaps: substitutions in heredocs (two scripts) and in `case` patterns, and `time VAR=x cmd` in the comparison itself. Fixed, with cases. The other two are PowerShell scripts that both parsers reject.
3. **Fixes.** Every error-level rule proposes a change. The engine scans the patched file before showing one. Tests also run the scripts in a real bash with a failing stub.
4. **Packaging.** The packed tarball, installed in an empty directory, finds nothing in this repository's own workflows.
5. **Disclosure drafts.** Checked again against the live files. Two points were dropped.

### Red team
1. **Weakest component:** a step where a later command needs the output of the failed one goes red by itself. This is most of what the unseen sample got wrong. A rule for `--no-build` and missing files would help, and would need a new sample to measure.
2. **Kill mode:** a fix that is correct for the exit status and wrong for the author. The first fix for retry loops removed the retries and still passed the scan. Found by reading the fixes for real findings. It now keeps them, and a test counts the attempts.
3. **Hidden edge:** two edits at one place, checking fixes for thousands of commands, and two workflows that would both have got a job called `verdict-gate`. All fixed, with tests.
4. **Gate blind spot, seen in our own CI:** in run 51704449140, a macOS job never got a runner and was cancelled, and `ci-ok` passed, because no result it listed matched. `ci-ok` now asks for `success` and prints what it was given. The next run (51706600468) had the same outage, went red as it should, and showed the value: `abandoned`. The proposed gate steps now test for it too.
5. **Known wrong finding, left in:** `$(make path) --version`. When `make` fails there is no command to run and the step goes red. Changing the rule now would make the measurement describe another build.
6. **Upgrade:** confirmation by maintainers.

## Finishing pass (2026-12-25)
1. **Why half of the correct findings were not worth fixing.** Almost none were informational commands. They were builds whose failure a later command shows. So the level now depends on the job: a lost build is an error only when nothing later uses its output (SPEC, "Lost builds"). Server scripts are not checks any more.
2. **Measured twice.** On the 564 repositories that led to the split, and on 549 fetched after commit a52570f had frozen it. The second number is lower and is the one to quote. Both are in the README, with what the split costs.
3. **`VL206`** reports gates that miss `abandoned`.
4. **CI** installs without install scripts, runs the action and the CLI on this repository, and checks both reports against the SARIF schema.
5. **Speed** was measured four times while other programs were using the machine. The second run is kept: its typical-file time is the median of the four. The slowest runs took about twice as long.
6. **Drafts:** four left of seven. One had been fixed by somebody else the day before.

### Red team
1. **Weakest component:** the labels. One reviewer, who also built the tool. The two samples differ a lot in how many lost builds count as correct, which shows how much depends on the reading.
2. **Known wrong findings, left in** because the rules were frozen: `make && ...` where the next line reads the result file, and gate findings for jobs whose `if:` excludes pull requests.
3. **Gate findings repeat.** One broken gate gives one finding per job behind it, which inflates both counts. The README therefore also counts repositories.
4. **Upgrade:** follow `if:` conditions on the event when simulating the merge gate. This needs a new sample.

## Release 1.0.0 (2026-12-25)
1. **`VL104` proposed `|| exit 1 || true`,** although SPEC says it proposes nothing. The test skipped cases that had only advisory findings, so it never looked. Fixed, and the test now covers every case.
2. **`strict: yes` and `redact: yes` were taken as "no"** by the action, without a word. For `redact` this would have put commands in a public log. Now only true and false are accepted.
3. **No change in findings.** The 1,200 census repositories were analysed again with the final build. Only the version string in the results differs. The timings are from the build before these fixes; the machine was too busy to measure again.
4. **A stress test was close to its limit** and failed on a CI runner. The simulator and the fixes went through the whole script once per command. They no longer do, which halves the time for 3,000 substitutions; the reports for all sampled files are byte-identical. The test now counts CPU time, with the same limit.
5. **The action from outside:** a branch with none of this code calls it by commit on Ubuntu, Windows, macOS, with Node 20 and in a container, without `npm ci`.

## Next command
None. Left to the owner: `npm publish` and the drafts in `UPSTREAM.md`. After changing `action.yml` or `dist/`, move the `v1` tag with the release.
