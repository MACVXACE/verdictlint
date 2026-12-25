import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { analyze, RULES } from "../src/index.ts";

interface Case { id: string; why: string; workflow: string[]; expect: { rule: string; at: string; severity?: string }[]; required?: string[]; suppressed?: number; error?: boolean }
const { cases } = JSON.parse(readFileSync(new URL("./parity/spec.json", import.meta.url), "utf8")) as { cases: Case[] };

describe("hand-written specification", () => {
  test.each(cases)("$id: $why", (c) => {
    const text = c.workflow.join("\n");
    const options = c.required ? { required: c.required } : {};
    const report = analyze([{ path: "w.yml", text }], options);
    const line = (at: string) => c.workflow.findIndex((l) => l.includes(at)) + 1;
    const key = (rule: string, l: number, severity: string) => `${rule}@${l} ${severity}`;
    expect(report.findings.map((f) => key(f.rule, f.line, f.severity)).sort()).toEqual(c.expect.map((e) => key(e.rule, line(e.at), e.severity ?? RULES.find((r) => r.id === e.rule)?.severity ?? "")).sort());
    expect(report.errors.length > 0).toBe(c.error === true);
    expect(report.coverage.suppressed).toBe(c.suppressed ?? 0);
  });

  test("every rule has a triggering case, and there are clean cases", () => {
    const covered = new Set(cases.flatMap((c) => c.expect.map((e) => e.rule)));
    expect([...covered].sort()).toEqual(RULES.map((r) => r.id));
    expect(cases.filter((c) => c.expect.length === 0).length).toBeGreaterThanOrEqual(25);
  });
});
