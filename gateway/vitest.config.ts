import { defineConfig } from "vitest/config";

export default defineConfig({
  // Sign-ins hash passwords on purpose slowly; on the shared two-core runners, with test files in
  // parallel, a test with two sign-ins took over 5 s.
  test: { environment: "node", include: ["src/**/*.test.ts"], testTimeout: 20_000 },
});
