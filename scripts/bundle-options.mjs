import { readFileSync } from "node:fs";

// `yaml` ships CommonJS for Node and ES modules for browsers. Bundling the latter everywhere keeps the
// CLI free of a require shim and makes the browser workbench run exactly the same code.
export const bundleOptions = {
  bundle: true, format: "esm", legalComments: "inline", logLevel: "warning",
  // The licence of the bundled library has to travel with every copy.
  banner: { js: `/*! Includes yaml ${JSON.parse(readFileSync("node_modules/yaml/package.json", "utf8")).version}, under this licence:\n${readFileSync("node_modules/yaml/LICENSE", "utf8").trim()}\n*/` },
  alias: { yaml: "./node_modules/yaml/browser/index.js" },
};
