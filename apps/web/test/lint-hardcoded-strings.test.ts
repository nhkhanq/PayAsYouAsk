import { fileURLToPath, pathToFileURL } from "node:url";
import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

type Selector = { readonly selector: string; readonly message: string };
type RootConfig = { readonly HARDCODED_STRING_SELECTORS: readonly Selector[] };

const configPath = fileURLToPath(new URL("../../../eslint.config.js", import.meta.url));
const { HARDCODED_STRING_SELECTORS } = (await import(pathToFileURL(configPath).href)) as RootConfig;

function lint(source: string): readonly string[] {
  const messages = new Linter().verify(
    source,
    [
      {
        files: ["**/*.tsx"],
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { ecmaFeatures: { jsx: true } },
        },
        rules: { "no-restricted-syntax": ["error", ...HARDCODED_STRING_SELECTORS] },
      },
    ],
    { filename: "component.tsx" },
  );
  return messages.map((message) => message.ruleId ?? "parse-error");
}

const REJECTED: readonly (readonly [string, string])[] = [
  ["text between tags", "<p>Hello</p>"],
  ["a literal in aria-label", '<button aria-label="Close" />'],
  ["a literal in title", '<p title="Tip" />'],
  ["a literal in a custom prop", '<Card label="x" />'],
  ["a string expression", '<p>{"Hello"}</p>'],
  ["a template literal", "<p>{`Hello ${name}`}</p>"],
  ["both branches of a conditional", '<p>{ok ? "Yes" : "No"}</p>'],
  ["a logical right side", '<p>{ok && "Saved"}</p>'],
  ["a nullish fallback", '<p>{name ?? "Anonymous"}</p>'],
  ["a conditional in an attribute", '<button aria-label={c ? "a" : "b"} />'],
  ["a conditional in a custom prop", '<Card label={c ? "a" : "b"} />'],
  ["concatenation", '<p>{"Hello " + name}</p>'],
  ["nested branches", '<p>{a ? (b ? "x" : y) : z}</p>'],
  ["an array of strings", '<ul>{["a", "b"].map((item) => <li key={item}>{item}</li>)}</ul>'],
  ["an array in a prop", '<Menu items={["a", "b"]} />'],
  ["an object property", '<Menu items={{ label: "x" }} />'],
  ["a template literal in a title", "<p title={`a ${b}`} />"],
];

const ACCEPTED: readonly (readonly [string, string])[] = [
  ["text from the catalogue", '<p title={t("help.title")}>{t("help.title")}</p>'],
  ["catalogue keys chosen by a condition", '<p>{t(ok ? "nav.chat" : "nav.help")}</p>'],
  ["whitespace-only text", '<p>{" "}</p>'],
  ["a number", "<p>{0}</p>"],
  ["a comparison", '<p>{kind === "a" && <b />}</p>'],
  ["className as a literal", '<p className="x" />'],
  ["className as a template", "<p className={`a ${b}`} />"],
  ["className as a conditional", '<p className={c ? "a" : "b"} />'],
  ["key as a string expression", '<li key={"x"} />'],
  ["data attributes", '<p data-id="x" />'],
  [
    "href, id, role, type, name and htmlFor",
    '<a href="#/x" id="i" role="note" type="button" name="n" htmlFor="f" />',
  ],
  ["a style object", '<p style={{ color: "red" }} />'],
  ["aria attributes that carry no text", '<svg aria-hidden="true" aria-current="page" />'],
];

describe("hard-coded string rule", () => {
  it.each(REJECTED)("rejects %s", (_name, jsx) => {
    expect(lint(`export const a = ${jsx};`)).toContain("no-restricted-syntax");
  });

  it.each(ACCEPTED)("accepts %s", (_name, jsx) => {
    expect(lint(`export const a = ${jsx};`)).toEqual([]);
  });
});
