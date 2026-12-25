// The simulator against real shells. Slower samples and other seeds: see scripts/verify-oracles.ts.
import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { bashVariants, compare, shVariant } from "./differential.ts";

const bash = process.env.VERDICTLINT_BASH ?? "bash";

test("exit-status predictions match bash and sh on 300 generated scripts", async () => {
  execFileSync(bash, ["-c", "true"]);
  const { checked, mismatches } = await compare(300, 20261225, [...bashVariants(bash), shVariant]);
  expect(mismatches).toEqual([]);
  expect(checked.masked).toBeGreaterThan(80);
  expect(checked.reaches).toBeGreaterThan(40);
  expect(checked.neverRan).toBeLessThan(15);
}, 60_000);
