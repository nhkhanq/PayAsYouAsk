import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Manifest = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const ALLOWED_WORKSPACE_PACKAGES = ["@payasyouask/core"];
const USER_INTERFACE_PACKAGES = ["react", "react-dom"];
const PROVIDER_SDK_NAMES = ["openai", "replicate", "groq-sdk", "together-ai"];
const PROVIDER_SDK_PREFIXES = [
  "@anthropic-ai/",
  "@google/genai",
  "@google/generative-ai",
  "@mistralai/",
  "@fal-ai/",
  "@ai-sdk/",
];

const manifest = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as Manifest;

const declared = [
  manifest.dependencies,
  manifest.devDependencies,
  manifest.peerDependencies,
].flatMap((deps) => Object.entries(deps ?? {}));

const declaredNames = declared.map(([name]) => name);

describe("@payasyouask/fiber manifest", () => {
  it("pins every dependency to an exact version", () => {
    const offenders = declared
      .filter(
        ([, version]) => !/^\d+\.\d+\.\d+$/.test(version) && !version.startsWith("workspace:"),
      )
      .map(([name, version]) => `${name}@${version}`);
    expect(offenders).toEqual([]);
  });

  it("depends on no workspace package other than @payasyouask/core", () => {
    const offenders = declaredNames.filter(
      (name) => name.startsWith("@payasyouask/") && !ALLOWED_WORKSPACE_PACKAGES.includes(name),
    );
    expect(offenders).toEqual([]);
  });

  it("does not depend on a user interface or a model provider SDK", () => {
    const offenders = declaredNames.filter(
      (name) =>
        USER_INTERFACE_PACKAGES.includes(name) ||
        PROVIDER_SDK_NAMES.includes(name) ||
        PROVIDER_SDK_PREFIXES.some((prefix) => name.startsWith(prefix)),
    );
    expect(offenders).toEqual([]);
  });
});
