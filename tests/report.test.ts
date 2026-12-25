import { readFileSync } from "node:fs";
import { Ajv as AjvBase } from "ajv";
import AjvDraft04 from "ajv-draft-04";
import addFormatsModule from "ajv-formats";
import { expect, test } from "vitest";
import { analyze, redact, toHuman, toJson, toSarif, VERSION, type InputFile } from "../src/index.ts";
import { mutant, seeds } from "./mutate.ts";

const schema = JSON.parse(readFileSync(new URL("./schemas/sarif-schema-2.1.0.json", import.meta.url), "utf8")) as object;
// Both packages are CommonJS; under ESM their types put the export on `default`.
const Ajv = AjvDraft04 as unknown as typeof AjvBase;
const addFormats = addFormatsModule as unknown as (ajv: AjvBase) => void;
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
const validate = ajv.compile(schema);
const files: InputFile[] = seeds.map((text, i) => ({ path: `.github/workflows/case ${i}.yml`, text }));

test("SARIF output has no errors against the official 2.1.0 schema", () => {
  const inputs: InputFile[][] = [[], files, ...files.map((f) => [f]), ...Array.from({ length: 60 }, (_, i) => [{ path: `m${i}.yml`, text: mutant(i) }])];
  for (const input of inputs) for (const report of [analyze(input, { required: ["ci-ok"] }), redact(analyze(input))]) {
    validate(JSON.parse(toSarif(report)));
    expect(validate.errors ?? []).toEqual([]);
  }
});

test("the schema check can fail", () => {
  const broken = JSON.parse(toSarif(analyze(files))) as { runs: { results: { level: string }[] }[] };
  const result = broken.runs[0]?.results[0];
  if (result) result.level = "fatal";
  expect(validate(broken)).toBe(false);
});

test("fingerprints survive an unrelated edit above the finding", () => {
  const text = seeds[0] ?? "";
  const prints = (t: string) => (JSON.parse(toSarif(analyze([{ path: "w.yml", text: t }]))) as { runs: { results: { partialFingerprints: object }[] }[] }).runs[0]?.results.map((r) => r.partialFingerprints);
  expect(prints(`# a comment\n\n${text}`)).toEqual(prints(text));
  expect(prints(text)?.length).toBe(1);
});

test("redacted reports contain nothing copied from the workflow", () => {
  const secret = "hunter2-internal-host";
  const text = `on: pull_request\njobs:\n  ${secret}-lint:\n    runs-on: x\n    steps:\n      - name: ${secret}\n        id: ${secret}-id\n        continue-on-error: true\n        run: npm test -- --token ${secret}\n      - name: b\n        run: |\n          npm run test:${secret} | tee ${secret}.log\n          pytest ${secret} || true\n          X=$(${secret} \n  ${secret}-ok:\n    needs: ${secret}-lint\n    steps:\n      - run: echo ${secret}\n`;
  const text2 = text.replace(/\n {10}X=.*\n/, "\n");
  for (const t of [text, text2, `${text}\n: [${secret}`]) for (const required of [undefined, [`${secret}-ok`, `${secret}-gone`]]) {
    const report = analyze([{ path: "w.yml", text: t }], required ? { required } : {});
    // The unredacted report does contain it, except where the file could not be read at all.
    if (report.errors.length === 0) expect(toJson(report)).toContain(secret);
    const r = redact(report);
    for (const out of [toJson(r), toSarif(r), toHuman(r)]) expect(out).not.toContain(secret);
  }
});

test("terminal control characters are not passed through", () => {
  const out = toHuman(analyze([{ path: "w.yml", text: 'on: push\njobs:\n  t:\n    steps:\n      - run: "npm test \\e[2K\\u202e x | tee y"\n' }]));
  expect(out).toContain("VL101");
  expect(out).not.toMatch(/[\u001b\u202e]/);
});

test("version matches package.json", () => {
  expect((JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version).toBe(VERSION);
});
