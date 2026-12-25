// Bundles the CLI and the library. The CLI bundle has no install step, so the GitHub Action can run it directly.
import { build } from "esbuild";
import { chmodSync } from "node:fs";
import { bundleOptions } from "./bundle-options.mjs";
await build({ ...bundleOptions, platform: "node", target: "node20", entryPoints: ["src/cli.ts"], outfile: "dist/cli.js" });
await build({ ...bundleOptions, platform: "neutral", target: "es2022", entryPoints: ["src/index.ts"], outfile: "dist/index.js" });
chmodSync("dist/cli.js", 0o755);
