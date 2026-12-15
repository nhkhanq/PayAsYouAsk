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

// Guessed until the service picks its providers: the provider integration adds its SDK here if it is missing.
const PROVIDER_SDK_PATTERNS = [
  "openai",
  "@anthropic-ai/*",
  "@google/genai",
  "@google/generative-ai",
  "@mistralai/*",
  "replicate",
  "@fal-ai/*",
  "groq-sdk",
  "together-ai",
  "@ai-sdk/*",
];

// Servers use @ckb-ccc/shell or @ckb-ccc/core; these connect a wallet in a browser.
const BROWSER_WALLET_MODULES = [
  "@ckb-ccc/connector-react",
  "@ckb-ccc/connector",
  "@ckb-ccc/ccc",
  "@joyid/ckb",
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

// A pattern group, unlike a `paths` entry, also refuses subpaths such as react-dom/client.
const packages = (names, message) => ({
  group: names.flatMap((name) => [name, `${name}/*`]),
  message,
});

const JSX_TEXT_MESSAGE = "User-facing text comes from the message catalogue: use t(...).";

// Attributes that carry no visible or spoken text (SVG geometry, icon and layout choices); props
// ending in Key hold catalogue keys.
// Every other attribute is checked.
const NON_TEXT_ATTRIBUTES =
  "^(.+Key|className|key|ref|id|role|type|name|htmlFor|href|src|lang|dir|rel|target|value|translate|tabIndex|style|autoComplete|inputMode|preload|variant|size|tone|as|icon|.+Icon|mood|placement|shape|mode|htmlType|footerPlacement|trigger|submitType|color|orientation|justify|status|activeKey|rootClassName|align|labelledBy|focusable|viewBox|xmlns|d|fill|stroke.*|stopColor|offset|gradientUnits|[xy][12]?|c[xy]|r[xy]?|width|height|data-.*|aria-(?!label$|description$|placeholder$|roledescription$|valuetext$).*)$";

const STRING_LITERAL = "Literal[value=type(string)][value=/\\S/]";

const VALUE_ROOTS = [
  "JSXElement > JSXExpressionContainer",
  "JSXFragment > JSXExpressionContainer",
  `JSXAttribute:not([name.name=/${NON_TEXT_ATTRIBUTES}/]) > JSXExpressionContainer`,
];

// Nodes a string can sit in on its way to the screen: branches, concatenation, arrays and objects.
const CARRIERS = [
  "ConditionalExpression",
  "LogicalExpression",
  'BinaryExpression[operator="+"]',
  "ArrayExpression",
  "ObjectExpression > Property",
  "CallExpression > MemberExpression > ArrayExpression",
];

function carrierChains(maxDepth) {
  let chains = [""];
  let layer = [""];
  for (let depth = 0; depth < maxDepth; depth += 1) {
    layer = layer.flatMap((chain) => CARRIERS.map((carrier) => `${chain} > ${carrier}`));
    chains = chains.concat(layer);
  }
  return chains;
}

const CHAINS = carrierChains(2);

export const HARDCODED_STRING_SELECTORS = [
  "JSXText[value=/\\S/]",
  `JSXAttribute:not([name.name=/${NON_TEXT_ATTRIBUTES}/]) > ${STRING_LITERAL}`,
  ...VALUE_ROOTS.flatMap((root) =>
    CHAINS.flatMap((chain) => [
      `${root}${chain} > ${STRING_LITERAL}`,
      `${root}${chain} > TemplateLiteral`,
    ]),
  ),
].map((selector) => ({ selector, message: JSX_TEXT_MESSAGE }));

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
  boundary(["packages/core/**/*.{ts,tsx}"], {
    patterns: [
      {
        group: ["@payasyouask/*"],
        message: "packages/core must not import another workspace package.",
      },
    ],
    paths: ioModules("packages/core performs no I/O: pass the data in."),
  }),
  boundary(["packages/fiber/**/*.{ts,tsx}"], {
    patterns: [
      {
        group: ["@payasyouask/*", "!@payasyouask/core"],
        message: "packages/fiber may depend on @payasyouask/core only.",
      },
      {
        group: PROVIDER_SDK_PATTERNS,
        message: "packages/fiber knows nothing of the model providers.",
      },
      {
        group: ["@payasyouask/core"],
        importNamePattern: "[Vv]oucher|VOUCHER",
        message: "packages/fiber knows nothing of vouchers.",
      },
      packages(["react", "react-dom"], "packages/fiber knows nothing of the user interface."),
    ],
  }),
  boundary(
    ["apps/service/**/*.{ts,tsx}", "apps/reseller/**/*.{ts,tsx}", "apps/agent-cli/**/*.{ts,tsx}"],
    {
      patterns: [
        {
          group: ["@payasyouask/web", "@payasyouask/web/*"],
          message: "Server code never imports the user app.",
        },
        {
          group: ["@payasyouask/*", "!@payasyouask/core", "!@payasyouask/fiber"],
          message:
            "apps/service, apps/reseller and apps/agent-cli may depend on @payasyouask/core and @payasyouask/fiber only.",
        },
        packages(["react", "react-dom"], "Server code has no user interface."),
        packages(
          ["@nervosnetwork/fiber-js"],
          "Servers reach their own fnn over JSON-RPC (@payasyouask/fiber), never the in-page node.",
        ),
        packages(
          BROWSER_WALLET_MODULES,
          "Server code never imports browser wallet connectors; use @ckb-ccc/shell.",
        ),
      ],
    },
  ),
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
      {
        group: PROVIDER_SDK_PATTERNS,
        message:
          "The user app never imports a model provider SDK: provider keys stay in the service.",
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
    files: ["apps/web/src/**/*.tsx"],
    ignores: ["apps/web/src/i18n/**", "apps/web/src/**/*.test.tsx"],
    rules: { "no-restricted-syntax": ["error", ...HARDCODED_STRING_SELECTORS] },
  },
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
]);
