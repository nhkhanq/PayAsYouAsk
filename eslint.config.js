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

const TEST_CODE_PATTERN = {
  regex: "^#(test|smoke)/",
  message: "Code in src never imports tests, fixtures or smoke scripts.",
};

// A later block replaces an earlier one for the same file, so each call passes every rule that applies.
function boundary(files, { patterns = [], paths = [] }) {
  return {
    files,
    rules: {
      "no-restricted-imports": ["error", { patterns: [PARENT_IMPORT_PATTERN, ...patterns], paths }],
    },
  };
}

// The same boundary for a whole package, with src also kept free of test code.
function packageBoundary(roots, { patterns = [], paths = [] }) {
  return [
    boundary(
      roots.map((root) => `${root}/**/*.{ts,tsx}`),
      { patterns, paths },
    ),
    boundary(
      roots.map((root) => `${root}/src/**/*.{ts,tsx}`),
      { patterns: [...patterns, TEST_CODE_PATTERN], paths },
    ),
  ];
}

const ioModules = (message) => NODE_IO_MODULES.map((name) => ({ name, message }));

// A pattern group, unlike a `paths` entry, also refuses subpaths such as react-dom/client.
const packages = (names, message) => ({
  group: names.flatMap((name) => [name, `${name}/*`]),
  message,
});

const WEB_PATTERNS = [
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
    message: "The user app never imports a model provider SDK: provider keys stay in the service.",
  },
];

const NO_APP_PATTERN = {
  regex: "^#src/app/",
  message: "Only main.tsx and app/ import app/: features and shared code sit below it.",
};
const NO_FEATURES_PATTERN = {
  regex: "^#src/features/",
  message:
    "shared/ knows nothing of the features: pass the value in, or move the code to a feature.",
};
const NO_UI_PATTERN = {
  regex: "^#src/.*/ui/",
  message: "Feature logic never imports a screen or component: only ui/ does.",
};

// Web layers: app -> features -> shared. Within a feature: ui -> logic.
function webLayer(root, patterns, files = "**/*.{ts,tsx}") {
  return boundary([`apps/web/${root}/${files}`], {
    patterns: [...WEB_PATTERNS, TEST_CODE_PATTERN, ...patterns],
    paths: ioModules("Browser code cannot use Node I/O."),
  });
}

const JSX_TEXT_MESSAGE = "User-facing text comes from the message catalogue: use t(...).";

// Attributes that carry no visible or spoken text; props ending in Key hold catalogue keys.
const NON_TEXT_ATTRIBUTES =
  "^(.+Key|className|key|ref|id|role|type|name|htmlFor|href|src|lang|dir|rel|target|value|translate|scope|tabIndex|style|autoComplete|inputMode|preload|variant|size|tone|as|icon|.+Icon|mood|placement|shape|mode|htmlType|footerPlacement|trigger|submitType|color|orientation|justify|status|activeKey|rootClassName|align|labelledBy|focusable|viewBox|xmlns|d|fill|stroke.*|stopColor|offset|gradientUnits|[xy][12]?|c[xy]|r[xy]?|width|height|data-.*|aria-(?!label$|description$|placeholder$|roledescription$|valuetext$).*)$";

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

const KEBAB_CASE_FILE = /^[a-z0-9]+(-[a-z0-9]+)*(\.[a-z0-9]+(-[a-z0-9]+)*)*\.[a-z]+$/;

const local = {
  rules: {
    "kebab-case-file": {
      meta: { type: "suggestion", schema: [] },
      create: (context) => ({
        Program(node) {
          const name = context.filename.split(/[\\/]/).at(-1) ?? "";
          if (!KEBAB_CASE_FILE.test(name)) {
            context.report({ node, message: `File name "${name}" must be kebab-case.` });
          }
        },
      }),
    },
  },
};

// Files already past the limit; split them before adding to them. The catalogue is one list on purpose.
const OVERSIZED_FILES = [
  "apps/service/src/config.ts",
  "apps/web/src/features/agent/ui/agent-screen.tsx",
  "apps/web/src/features/chat/chat-session.ts",
  "apps/web/src/features/chat/ui/chat-screen.tsx",
  "apps/web/src/features/landing/ui/landing-screen.tsx",
  "apps/web/src/features/redeem/redeem-setup.ts",
  "apps/web/src/features/workspaces/ui/workspace-screen.tsx",
  "apps/web/src/shared/i18n/messages/*.ts",
  "packages/fiber/src/fiber-rpc-client.ts",
  "packages/fiber/src/node-lifecycle.ts",
];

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
  {
    files: ["{apps,packages}/*/src/**/*.{ts,tsx}"],
    plugins: { local },
    rules: {
      "local/kebab-case-file": "error",
      "max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
      "max-params": ["error", 5],
      "max-depth": ["error", 4],
      "no-console": "error",
    },
  },
  { files: OVERSIZED_FILES, rules: { "max-lines": "off" } },
  ...packageBoundary(["packages/core"], {
    patterns: [
      {
        group: ["@payasyouask/*"],
        message: "packages/core must not import another workspace package.",
      },
    ],
    paths: ioModules("packages/core performs no I/O: pass the data in."),
  }),
  ...packageBoundary(["packages/fiber"], {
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
  ...packageBoundary(["apps/service", "apps/reseller", "apps/agent-cli"], {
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
  }),
  boundary(["apps/web/**/*.{ts,tsx}"], { patterns: WEB_PATTERNS }),
  webLayer("src", []),
  webLayer("src/features", [NO_APP_PATTERN]),
  webLayer("src/features/*", [NO_APP_PATTERN, NO_UI_PATTERN], "*.{ts,tsx}"),
  webLayer("src/shared", [NO_APP_PATTERN, NO_FEATURES_PATTERN]),
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat["recommended-latest"]],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ["apps/web/src/**/*.tsx"],
    ignores: ["apps/web/src/shared/i18n/**"],
    rules: { "no-restricted-syntax": ["error", ...HARDCODED_STRING_SELECTORS] },
  },
  {
    files: ["**/*.js"],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
  },
]);
