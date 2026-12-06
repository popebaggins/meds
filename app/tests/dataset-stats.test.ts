import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const scriptPath = fileURLToPath(new URL("../scripts/test_dataset_stats.py", import.meta.url));

describe("dataset stats helpers", () => {
  it("rank, quartile and bucket correctly (scripts/dataset_stats.py)", () => {
    const output = execFileSync("python3", [scriptPath], { encoding: "utf8" });
    expect(output.trim()).toBe("OK");
  });
});
