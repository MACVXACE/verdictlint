// Builds the static workbench into docs/ for GitHub Pages.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { bundleOptions } from "./bundle-options.mjs";
const CSP = "default-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
rmSync("docs", { recursive: true, force: true });
mkdirSync("docs");
await build({ ...bundleOptions, platform: "browser", target: "es2022", minify: true, legalComments: "none", entryPoints: ["web/app.ts"], outfile: "docs/app.js" });
const html = readFileSync("web/index.html", "utf8");
if (!html.includes("<!--CSP-->")) throw new Error("CSP placeholder missing");
writeFileSync("docs/index.html", html.replace("<!--CSP-->", `<meta http-equiv="Content-Security-Policy" content="${CSP}">`));
for (const f of ["style.css", "icon.svg"]) copyFileSync(`web/${f}`, `docs/${f}`);
writeFileSync("docs/.nojekyll", "");
