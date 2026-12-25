// `yaml` ships CommonJS for Node and ES modules for browsers. Bundling the latter everywhere keeps the
// CLI free of a require shim and makes the browser workbench run exactly the same code.
export const bundleOptions = {
  bundle: true, format: "esm", legalComments: "inline", logLevel: "warning",
  alias: { yaml: "./node_modules/yaml/browser/index.js" },
};
