// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CHANGELOG, CURRENT_VERSION } from "~/features/changelog/changelog";

const versionNumbers = (version: string) => version.split(".").map(Number);

describe("version history", () => {
  it("lists every release once, newest first by version and date", () => {
    const versions = CHANGELOG.map(({ version }) => version);
    expect(new Set(versions).size).toBe(versions.length);
    for (let index = 1; index < CHANGELOG.length; index += 1) {
      const newer = versionNumbers(CHANGELOG[index - 1]!.version);
      const older = versionNumbers(CHANGELOG[index]!.version);
      const order =
        newer[0]! - older[0]! || newer[1]! - older[1]! || newer[2]! - older[2]!;
      expect(order).toBeGreaterThan(0);
      expect(CHANGELOG[index - 1]!.date >= CHANGELOG[index]!.date).toBe(true);
    }
  });

  it("is the package version and fully translated", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      version: string;
    };
    expect(CURRENT_VERSION).toBe(pkg.version);
    for (const release of CHANGELOG) {
      expect(release.changes.length).toBeGreaterThan(0);
      for (const text of [release.title, ...release.changes]) {
        expect(text.de.trim()).not.toBe("");
        expect(text.en.trim()).not.toBe("");
      }
    }
  });
});
