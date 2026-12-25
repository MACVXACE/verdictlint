import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { analyze, applyFix, RULES } from "../src/index.ts";

interface Case { id: string; why: string; workflow: string[]; expect: { rule: string; at: string }[]; required?: string[]; suppressed?: number; error?: boolean }
const { cases } = JSON.parse(readFileSync(new URL("./parity/spec.json", import.meta.url), "utf8")) as { cases: Case[] };

describe("hand-written specification", () => {
  test.each(cases)("$id: $why", (c) => {
    const text = c.workflow.join("\n");
    const options = c.required ? { required: c.required } : {};
    const report = analyze([{ path: "w.yml", text }], options);
    const line = (at: string) => c.workflow.findIndex((l) => l.includes(at)) + 1;
    const key = (rule: string, l: number) => `${rule}@${l}`;
    expect(report.findings.map((f) => key(f.rule, f.line)).sort()).toEqual(c.expect.map((e) => key(e.rule, line(e.at))).sort());
    expect(report.errors.length > 0).toBe(c.error === true);
    expect(report.coverage.suppressed).toBe(c.suppressed ?? 0);
    // A proposed fix must remove its finding and introduce no other.
    for (const f of report.findings) {
      if (!f.fix) continue;
      const after = analyze([{ path: "w.yml", text: applyFix(text, f.fix) }], options);
      expect(after.errors).toEqual([]);
      expect(after.findings.length).toBeLessThan(report.findings.length);
      expect(after.findings.filter((x) => x.rule === f.rule && x.command === f.command)).toEqual([]);
    }
  });

  test("every rule has a triggering case, and there are clean cases", () => {
    const covered = new Set(cases.flatMap((c) => c.expect.map((e) => e.rule)));
    expect([...covered].sort()).toEqual(RULES.map((r) => r.id));
    expect(cases.filter((c) => c.expect.length === 0).length).toBeGreaterThanOrEqual(25);
  });
});
