import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.{js,mjs}"],
    exclude: ["node_modules/**", "tests/e2e/**", "vendor/**"],
    testTimeout: 20000,
    hookTimeout: 25000,
    fileParallelism: false,
  },
});
