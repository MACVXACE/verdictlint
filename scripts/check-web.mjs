// Opens the built page in headless Chromium: no console errors, no requests beyond its own files, no overflow, working demo.
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import Ajv from "ajv-draft-04";
import addFormats from "ajv-formats";
import { chromium } from "playwright";
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml" };
const server = createServer((req, res) => {
  const f = req.url === "/" ? "index.html" : req.url.slice(1);
  if (!/^[a-z]+\.(html|js|css|svg)$/.test(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": TYPES[f.split(".")[1]] }).end(readFileSync(`docs/${f}`));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const origin = `http://127.0.0.1:${server.address().port}`;
const problems = [];
const check = (ok, what) => { if (!ok) problems.push(what); };
const ajv = new Ajv.default({ strict: false });
addFormats.default(ajv);
const validSarif = ajv.compile(JSON.parse(readFileSync("tests/schemas/sarif-schema-2.1.0.json", "utf8")));
const browser = await chromium.launch();
let checks = 0;
for (const [width, height, scheme] of [[1440, 900, "light"], [1440, 900, "dark"], [768, 1024, "light"], [390, 844, "light"], [320, 640, "light"]]) {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: scheme });
  const requests = [];
  page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.push(`${width}: console ${m.text()}`); });
  page.on("pageerror", (e) => problems.push(`${width}: ${e.message}`));
  page.on("request", (r) => requests.push(r.url()));
  await page.goto(origin, { waitUntil: "networkidle" });
  const loaded = requests.length;
  check(requests.every((u) => u.startsWith(`${origin}/`)), `${width}: request to another origin`);
  const overflow = async (what) => {
    const wide = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      const scrolls = (e) => { for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) return true; return false; };
      return { page: document.documentElement.scrollWidth > w, items: [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > w + 1 && !scrolls(e)).slice(0, 3).map((e) => e.outerHTML.slice(0, 90)) };
    });
    check(!wide.page && wide.items.length === 0, `${width}: overflow in ${what}: ${wide.items.join(" ; ")}`);
  };
  const names = await page.locator("#examples button").allTextContents();
  check(names.length === 6, `${width}: ${names.length} examples`);
  for (const name of names) {
    await page.locator("#examples button", { hasText: name }).click();
    check((await page.locator("#status").textContent()) !== "", `${width}: no status for ${name}`);
    await overflow(name);
    checks++;
  }
  await page.locator("#examples button").first().click();
  check((await page.locator("#backdrop .hit, #backdrop .active").count()) === 1, `${width}: offending line not highlighted`);
  check((await page.locator("#findings .trace li").count()) >= 2, `${width}: no trace`);
  if (width === 1440 && scheme === "light") {
    await page.getByRole("button", { name: "Apply fix" }).click();
    check((await page.locator("#status").textContent()) === "No findings", "applying the fix did not clear the finding");
    // Every other example with findings can also be cleared with its own fixes.
    for (const name of names) {
      await page.locator("#examples button", { hasText: name }).click();
      const found = await page.locator("#findings > li:not(.empty)").count();
      check((found === 0) === (name === "Clean"), `${name}: ${found} findings`);
      check((await page.locator("#findings .diff").count()) === found, `${name}: a finding without a fix`);
      check(found === 0 || (await page.locator("#backdrop .hit").count()) > 0, `${name}: no line highlighted`);
      const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#sarif").click()]);
      const sarif = JSON.parse(readFileSync(await download.path(), "utf8"));
      check(validSarif(sarif) && sarif.runs[0].results.length === found, `${name}: SARIF download: ${JSON.stringify(validSarif.errors)}`);
      for (let i = 0; i < 10 && (await page.getByRole("button", { name: "Apply fix" }).count()) > 0; i++) await page.getByRole("button", { name: "Apply fix" }).first().click();
      check((await page.locator("#status").textContent()) === "No findings", `${name}: findings left after applying the fixes`);
    }
    await page.locator("#examples button").first().click();
    check((await page.locator(".diff ins").allTextContents()).every((l) => !l.startsWith("+")), "copied lines would contain diff signs");
    await page.locator("#source").fill("on: push\njobs:\n  a: [<img src=x onerror=alert(1)>");
    await page.waitForFunction(() => document.querySelector("#status").textContent === "Not checked");
    check((await page.locator("main img").count()) === 0, "input was rendered as HTML");
    await page.locator("#examples button").first().click();
  }
  check((await page.locator("#census-body table").count()) > 0, `${width}: census missing`);
  check(requests.length === loaded, `${width}: ${requests.length - loaded} requests after load`);
  const small = await page.evaluate(() => [...document.querySelectorAll("button,input:not([type=file]),a")].filter((e) => e.getClientRects().length && !(e.textContent?.trim() || e.getAttribute("aria-label") || e.labels?.length)).length);
  check(small === 0, `${width}: ${small} controls without a name`);
  if (process.argv[2]) { mkdirSync(process.argv[2], { recursive: true }); await page.screenshot({ path: `${process.argv[2]}/${width}-${scheme}.png`, fullPage: true }); }
  await page.close();
}
await browser.close();
server.close();
console.log(problems.length ? problems.join("\n") : `OK: 5 viewports, ${checks} example runs, 0 console errors, 0 overflows, 0 requests after load`);
process.exit(problems.length ? 1 : 0);
