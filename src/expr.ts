// Reads the parts of GitHub expressions the rules need. String literals are blanked first.

const blankStrings = (text: string) => text.replace(/'[^'\n]*'/g, "''");

/** True if an `if:` lets the job or step start after a needed job failed. `!failure()` rules that out. */
export function runsAfterFailure(condition: string | null): boolean {
  if (condition === null) return false;
  const c = blankStrings(condition);
  if (/!\s{0,4}failure\s{0,4}\(/.test(c)) return false;
  return /\balways\s{0,4}\(/.test(c) || /!\s{0,4}cancelled\s{0,4}\(/.test(c) || /\bfailure\s{0,4}\(/.test(c);
}

/** True if the step only runs once the job has already failed. */
export function onlyAfterFailure(condition: string | null): boolean {
  if (condition === null) return false;
  const c = blankStrings(condition);
  return /\bfailure\s{0,4}\(/.test(c) && !/!\s{0,4}failure|\|\|/.test(c);
}

/** Which runner families a step's `if:` allows. "unknown" means it depends on the matrix in a way not modelled. */
export function osCondition(condition: string | null): "any" | "windows" | "posix" | "unknown" {
  if (condition === null || !/\b(matrix|runner)\b/.test(condition)) return "any";
  const c = condition.toLowerCase();
  if (/\|\|/.test(c)) return "unknown";
  if (/!=\s{0,4}'windows/.test(c) || /!\s{0,4}(startswith|contains)\([^()]{0,100},\s{0,4}'windows/.test(c)) return "posix";
  if (/==\s{0,4}'windows/.test(c) || /(startswith|contains)\([^()]{0,100},\s{0,4}'windows/.test(c)) return "windows";
  if (/!\s{0,4}(startswith|contains)/.test(c)) return "unknown";
  if (/==\s{0,4}'(linux|macos|ubuntu)/.test(c) || /(startswith|contains)\([^()]{0,100},\s{0,4}'(ubuntu|linux|macos)/.test(c)) return "posix";
  return "unknown";
}

export interface NeedsUse {
  /** Reads all results: `needs.*.result` or `toJSON(needs)`. */
  all: boolean;
  /** Jobs whose result is read by name. */
  results: Set<string>;
  outputs: Set<string>;
  /** Some test treats anything but success as failure, so a skipped job counts too. */
  strict: boolean;
}

export function needsUse(texts: string[]): NeedsUse {
  const use: NeedsUse = { all: false, results: new Set(), outputs: new Set(), strict: false };
  for (const t of texts) {
    if (/\btoJSON\s{0,4}\(\s{0,4}needs\s{0,4}\)/i.test(t)) { use.all = true; use.strict = true; }
    for (const m of t.matchAll(/\bneeds\s?(?:\.\s?([\w-]{1,100}|\*)|\[\s?['"]([\w-]{1,100})['"]\s?\])\s?\.\s?(result|outputs)\b/g)) {
      const job = m[1] ?? m[2] ?? "";
      if (m[3] === "outputs") use.outputs.add(job);
      else if (job === "*") use.all = true;
      else use.results.add(job);
    }
    // `needs[matrix.lane].result`: which job is read is only known at run time.
    if (/\bneeds\s?\[\s?[^'"\]\s][^\]]{0,200}\]\s?\.\s?result\b/.test(t)) use.all = true;
  }
  // The comparison may sit in a script that gets the result through `env:`, so every text of the job counts.
  if ((use.all || use.results.size > 0) && texts.some((t) => /\b(success|skipped)\b/.test(t.replace(/\bsuccess\s{0,4}\(/g, "")))) use.strict = true;
  return use;
}
