import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "tests/banned-content.test.ts",
      "tests/fixtures.test.ts",
      "tests/condition-matching.test.ts",
      "tests/condition-fixtures.test.ts",
      "tests/attribution.test.ts",
    ],
    environment: "node",
  },
});
