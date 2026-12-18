import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Manifest = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

const ALLOWED_WORKSPACE_PACKAGES = ["@payasyouask/core", "@payasyouask/fiber"];
const BROWSER_PACKAGES = [
  "react",
  "react-dom",
  "@payasyouask/web",
  "@nervosnetwork/fiber-js",
  "@ckb-ccc/connector-react",
  "@ckb-ccc/connector",
  "@ckb-ccc/ccc",
  "@joyid/ckb",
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

describe("@payasyouask/reseller manifest", () => {
  it("pins every dependency to an exact version", () => {
    const offenders = declared
      .filter(
        ([, version]) => !/^\d+\.\d+\.\d+$/.test(version) && !version.startsWith("workspace:"),
      )
      .map(([name, version]) => `${name}@${version}`);
    expect(offenders).toEqual([]);
  });

  it("depends on no workspace package other than @payasyouask/core and @payasyouask/fiber", () => {
    const offenders = declaredNames.filter(
      (name) => name.startsWith("@payasyouask/") && !ALLOWED_WORKSPACE_PACKAGES.includes(name),
    );
    expect(offenders).toEqual([]);
  });

  it("does not depend on browser code", () => {
    const offenders = declaredNames.filter((name) => BROWSER_PACKAGES.includes(name));
    expect(offenders).toEqual([]);
  });
});
