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

## Next command
Gate 2: write SPEC.md and tests/parity/spec.json, before any engine code.
