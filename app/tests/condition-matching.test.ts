import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const scriptPath = fileURLToPath(new URL("../scripts/test_condition_matching.py", import.meta.url));

describe("condition edge name matching", () => {
  it("passes matched, unmatched and ambiguous cases (scripts/condition_matching.py)", () => {
    const output = execFileSync("python3", [scriptPath], { encoding: "utf8" });
    expect(output.trim()).toBe("OK");
  });
});
