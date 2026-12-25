export type Severity = "error" | "warning";
export interface Edit { start: number; end: number; text: string }
/** Whole lines. `line` is where `remove` starts, or where `add` is inserted if `remove` is empty. */
export interface Change { line: number; remove: string[]; add: string[] }
/** `requires` names a check that has to be made required for the fix to work. */
export interface Fix { description: string; edits: Edit[]; changes: Change[]; requires: string | null }
export interface Finding {
  rule: string;
  severity: Severity;
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  job: string | null;
  step: string | null;
  command: string | null;
  message: string;
  trace: string[];
  fix: Fix | null;
}
export interface InputError { file: string; line: number | null; message: string }
export interface Coverage {
  files: number;
  unparsedFiles: number;
  jobs: number;
  scripts: number;
  analyzed: number;
  inconclusive: number;
  unsupportedShell: number;
  unparsed: number;
  verdictCommands: number;
  reachesStep: number;
  handled: number;
  masked: number;
  undecided: number;
  assumedShell: number;
  reusableCalls: number;
  unmatchedRequired: string[];
  suppressed: number;
}
/** A place the engine looked at and did not decide. */
export interface Residual { file: string; line: number; reason: string }
export interface Report {
  tool: "verdictlint";
  version: string;
  schema: 1;
  findings: Finding[];
  errors: InputError[];
  residual: Residual[];
  coverage: Coverage;
}
export interface InputFile { path: string; text: string }
export interface Options {
  /** Names of required status checks, as shown in branch protection. */
  required?: string[];
}
