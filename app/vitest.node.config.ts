import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/banned-content.test.ts"],
    environment: "node",
  },
});
