import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const PARENT_IMPORT_PATTERN = {
  group: ["../*"],
  message: 'Import from "#src/..." instead of a parent-relative path.',
};

const NODE_IO_MODULES = [
  "node:fs",
  "node:fs/promises",
  "node:http",
  "node:https",
  "node:net",
  "node:child_process",
];

function boundary(files, { patterns = [], paths = [] }) {
  return {
    files,
    rules: {
      "no-restricted-imports": ["error", { patterns: [PARENT_IMPORT_PATTERN, ...patterns], paths }],
    },
  };
}

const ioModules = (message) => NODE_IO_MODULES.map((name) => ({ name, message }));

export default defineConfig([
  { ignores: ["**/dist/**", "**/coverage/**"] },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
    ],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/naming-convention": [
        "error",
        { selector: "default", format: ["camelCase"] },
        { selector: "import", format: ["camelCase", "PascalCase"] },
        { selector: "variable", format: ["camelCase", "PascalCase", "UPPER_CASE"] },
        { selector: "function", format: ["camelCase", "PascalCase"] },
        { selector: "parameter", format: ["camelCase"], leadingUnderscore: "allow" },
        { selector: "typeLike", format: ["PascalCase"] },
        {
          selector: ["variable", "parameter"],
          types: ["boolean"],
          format: ["PascalCase"],
          prefix: ["is", "has", "can", "should"],
        },
        { selector: ["objectLiteralProperty", "typeProperty"], format: null },
      ],
      "no-restricted-imports": ["error", { patterns: [PARENT_IMPORT_PATTERN] }],
    },
  },
  boundary(["packages/core/**/*.ts"], {
    patterns: [
      {
        group: ["@payasyouask/*"],
        message: "packages/core must not import another workspace package.",
      },
    ],
    paths: ioModules("packages/core performs no I/O: pass the data in."),
  }),
  boundary(["packages/fiber/**/*.ts"], {
    patterns: [
      {
        group: ["@payasyouask/*", "!@payasyouask/core"],
        message: "packages/fiber may depend on @payasyouask/core only.",
      },
    ],
    paths: [{ name: "react", message: "packages/fiber knows nothing of the user interface." }],
  }),
  boundary(["apps/service/**/*.ts", "apps/reseller/**/*.ts"], {
    patterns: [
      {
        group: ["@payasyouask/web", "@payasyouask/web/*"],
        message: "Server code never imports the user app.",
      },
    ],
    paths: [
      { name: "react", message: "Server code has no user interface." },
      { name: "react-dom", message: "Server code has no user interface." },
      {
        name: "@nervosnetwork/fiber-js",
        message:
          "Servers reach their own fnn over JSON-RPC (@payasyouask/fiber), never the in-page node.",
      },
    ],
  }),
  boundary(["apps/web/src/**/*.{ts,tsx}"], {
    patterns: [
      {
        group: [
          "@payasyouask/service",
          "@payasyouask/service/*",
          "@payasyouask/reseller",
          "@payasyouask/reseller/*",
        ],
        message: "The user app never imports server code.",
      },
    ],
    paths: ioModules("Browser code cannot use Node I/O."),
  }),
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat["recommended-latest"]],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
]);
