// node scripts/check-sarif.mjs <file> <findings>: valid against the official 2.1.0 schema, with that many results?
import { readFileSync } from "node:fs";
import Ajv from "ajv-draft-04";
import addFormats from "ajv-formats";

const [file, expected] = process.argv.slice(2);
const ajv = new Ajv.default({ strict: false, allErrors: true });
addFormats.default(ajv);
const valid = ajv.compile(JSON.parse(readFileSync(new URL("../tests/schemas/sarif-schema-2.1.0.json", import.meta.url), "utf8")));
const report = JSON.parse(readFileSync(file, "utf8"));
const ok = valid(report);
const count = ok ? report.runs[0].results.length : null;
console.log(`${file}: ${ok ? `valid SARIF ${report.version}, ${count} result(s)` : JSON.stringify(valid.errors, null, 1)}`);
process.exitCode = ok && count === Number(expected) ? 0 : 1;
