import type { Severity } from "./types.ts";

export interface Rule { id: string; name: string; severity: Severity; summary: string; help: string }

const rule = (id: string, name: string, severity: Severity, summary: string, help: string): Rule => ({ id, name, severity, summary, help });

export const RULES: readonly Rule[] = [
  rule("VL101", "pipe-discards-verdict", "error", "A pipe replaces the command's exit status, so the step passes when the command fails.",
    "Set `shell: bash` on the step (GitHub then adds `-o pipefail`), or start the script with `set -o pipefail`."),
  rule("VL102", "and-list-discards-verdict", "error", "A failure on the left of `&&` does not stop the script, and later commands replace the status.",
    "Put the command on its own line instead of joining it with `&&`."),
  rule("VL103", "status-overwritten", "error", "Another command's status replaces the failure before anything reads it.",
    "Run the command on its own line with `-e` in effect, or save `$?` and exit with it."),
  rule("VL104", "fallback-discards-verdict", "warning", "`|| true` or `set +e` discards the command's result.",
    "If the check is advisory, document it with `# verdictlint: ignore VL104 -- reason`. Otherwise remove the fallback."),
  rule("VL105", "native-status-overwritten", "error", "In PowerShell only the last native exit code fails the step, and a later native command replaces this one.",
    "Check `$LASTEXITCODE` after the command, set `$PSNativeCommandUseErrorActionPreference = $true` (PowerShell 7.4 or later), or split the step."),
  rule("VL106", "tolerated-verdict-unread", "warning", "`continue-on-error: true` hides the failure and nothing reads the step's outcome.",
    "Read `steps.<id>.outcome` in a later step, or remove `continue-on-error`."),
  rule("VL201", "conclusion-check-is-constant", "error", "`conclusion` is always `success` when a step with `continue-on-error: true` fails, so this test never matches.",
    "Use `steps.<id>.outcome`, which keeps the real result."),
  rule("VL202", "gate-skipped-on-failure", "warning", "When a needed job fails this job is skipped, and branch protection accepts a skipped check.",
    "Add `if: always()` and fail when any `needs.*.result` is not `success`."),
  rule("VL203", "gate-cannot-fail", "error", "This job always runs, does nothing that can fail, and never reads the results of the jobs it needs.",
    "Fail the job when any `needs.*.result` is not `success`."),
  rule("VL204", "gate-omits-need", "error", "This gate checks some of the jobs it needs by name but leaves one out.",
    "Check `needs.*.result`, or add the missing job."),
  rule("VL205", "required-check-hole", "error", "This job can fail while every required check in its workflow stays green or skipped.",
    "Make the job a required check, or have a required job run with `if: always()` and check its result."),
  rule("VL206", "gate-misses-abandoned", "warning", "GitHub gives a job that never got a runner the undocumented result `abandoned`, and this gate does not test for it.",
    "Fail when any `needs.*.result` is not `success`, or test for `abandoned` as well."),
];

const BY_ID = new Map(RULES.map((r) => [r.id, r]));
export function ruleById(id: string): Rule {
  const r = BY_ID.get(id);
  if (!r) throw new Error(`unknown rule ${id}`);
  return r;
}
