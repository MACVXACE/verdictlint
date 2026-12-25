import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { analyze } from "../src/index.ts";
import { EXAMPLES } from "../web/examples.ts";

const files = readdirSync("docs");
const html = readFileSync("docs/index.html", "utf8");

test("built page: strict CSP, no inline script or style, no external resource", () => {
  expect(files.sort()).toEqual([".nojekyll", "app.js", "icon.svg", "index.html", "style.css"]);
  expect(html).toMatch(/Content-Security-Policy" content="default-src 'self'; connect-src 'none';/);
  expect(html).not.toMatch(/unsafe-|<style|\sstyle=|\son\w+=/);
  expect([...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])).toEqual([""]);
  for (const f of ["index.html", "style.css", "app.js"]) {
    const text = readFileSync(`docs/${f}`, "utf8");
    // The SARIF schema address is data inside the report, not a request.
    const urls = [...text.matchAll(/(?:https?:)?\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s"'`)]*/gi)].map((m) => m[0]).filter((u) => !u.startsWith("https://docs.oasis-open.org/sarif/"));
    expect(urls, f).toEqual([]);
    expect(text, f).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|\beval\(|new Function/);
  }
});

test("each example shows what its name says", () => {
  const found = EXAMPLES.map((e) => analyze([{ path: "w.yml", text: e.text }], e.required ? { required: [e.required] } : {}).findings.map((f) => f.rule));
  expect(found).toEqual([["VL101"], ["VL205", "VL205"], ["VL206"], ["VL102", "VL102"], ["VL105"], []]);
});
