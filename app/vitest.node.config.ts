import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/banned-content.test.ts", "tests/fixtures.test.ts"],
    environment: "node",
  },
});
