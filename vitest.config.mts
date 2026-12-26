import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    setupFiles: ["./src/vitest.setup.ts"],
    // Only component tests pay for a jsdom window. A model test that needs one
    // opts in with `// @vitest-environment jsdom`.
    projects: [
      {
        extends: true,
        test: {
          name: "model",
          environment: "node",
          include: ["src/**/*.{test,spec}.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "component",
          environment: "jsdom",
          include: ["src/**/*.{test,spec}.tsx"],
        },
      },
    ],
  },
});
