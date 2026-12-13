import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["**/build/**", "**/node_modules/**", "apps/field/.expo/**"] },
  {
    files: ["packages/*/src/**/*.ts", "apps/*/src/**/*.{ts,tsx}"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["apps/web/src/**/*.{ts,tsx}", "apps/field/src/**/*.{ts,tsx}"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
    },
  },
  {
    // Core is shared by the console, a future server and the field app.
    files: ["packages/core/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react-dom", "react/*", "cesium"],
              message: "packages/core must stay free of UI and map libraries.",
            },
          ],
        },
      ],
    },
  },
  {
    // The field app will move to its own repository: it may use shared code
    // only through the core package, never another app's or package's files.
    files: ["apps/field/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["../../*", "**/apps/*", "**/packages/*"],
              message:
                "apps/field must import shared code as @recovery-console/core/... so it can move to its own repository.",
            },
          ],
        },
      ],
    },
  },
);
