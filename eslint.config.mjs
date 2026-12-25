import tseslint from "typescript-eslint";
export default tseslint.config(
  { ignores: ["dist/", "docs/", "node_modules/", ".cache/", ".tmp/"] },
  ...tseslint.configs.strict,
  { rules: { "@typescript-eslint/no-non-null-assertion": "error" } },
);
