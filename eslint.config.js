import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      ".tmp",
      "dist",
      "coverage",
      "node_modules",
      "docs",
      "src-tauri/target",
      ".agents",
      ".claude",
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
);
