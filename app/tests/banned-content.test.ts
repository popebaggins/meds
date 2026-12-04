import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertNoBannedContent, bannedContentMatches } from "./banned-content-checker";

const appDir = fileURLToPath(new URL("../", import.meta.url));
const publicDir = `${appDir}public/`;
const sourceDir = `${appDir}src/`;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}${entry.name}`;
    return entry.isDirectory() ? sourceFiles(`${path}/`) : [path];
  });
}

function scannedFiles(): Array<{ path: string; displayName: string }> {
  const htmlFiles = readdirSync(publicDir)
    .filter((name) => name.endsWith(".html"))
    .map((name) => ({ path: `${publicDir}${name}`, displayName: name }));
  const scripts = readdirSync(publicDir)
    .filter((name) => name.endsWith(".js"))
    .map((name) => ({ path: `${publicDir}${name}`, displayName: name }));
  const apiText = sourceFiles(sourceDir).map((path) => ({
    path,
    displayName: path.slice(sourceDir.length),
  }));
  return [...htmlFiles, ...scripts, ...apiText];
}

describe("banned-content check", () => {
  it("scans user-visible HTML, app strings, and API text", () => {
    for (const file of scannedFiles()) {
      assertNoBannedContent(readFileSync(file.path, "utf8"), file.displayName);
    }
  });

  it("fails when a banned phrase is present", () => {
    expect(() => assertNoBannedContent("you should consult this", "app.js"))
      .toThrow(/banned content: you should/i);
    expect(bannedContentMatches("The label says it causes nausea.", "app.js"))
      .toEqual(["causes"]);
  });

  it("allows the specifically scoped disclaimer wording only inside its plain information statement", () => {
    const statement = "The phrase “talk to your doctor before” is permitted only as an informational note on this disclaimer page.";
    expect(bannedContentMatches(statement, "disclaimer.html")).toEqual([]);
    expect(bannedContentMatches(statement, "index.html")).toEqual(["talk to your doctor before"]);
    expect(bannedContentMatches("talk to your doctor before making a choice", "disclaimer.html"))
      .toEqual(["talk to your doctor before"]);
  });
});
