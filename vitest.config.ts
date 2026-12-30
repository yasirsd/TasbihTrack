import { defineConfig } from "vitest/config";
import path from "node:path";

const alias = {
  "@": path.resolve(__dirname, "."),
  // Force the same react instance across app + testing-library.
  react: path.resolve(__dirname, "node_modules/react"),
  "react-dom": path.resolve(__dirname, "node_modules/react-dom"),
};

export default defineConfig({
  resolve: { alias },
  test: {
    fileParallelism: false,
    // Vitest 4 removed environmentMatchGlobs. Projects keep component tests
    // on happy-dom and the remaining suite on node.
    projects: [
      {
        extends: true,
        resolve: { alias },
        test: {
          name: "happy-dom",
          environment: "happy-dom",
          fileParallelism: false,
          include: ["components/**/*.test.tsx"],
        },
      },
      {
        extends: true,
        resolve: { alias },
        test: {
          name: "node",
          environment: "node",
          fileParallelism: false,
          include: [
            "lib/**/*.test.ts",
            "lib/**/*.test.mts",
            "components/**/*.test.ts",
            "scripts/**/*.test.mjs",
          ],
        },
      },
    ],
  },
});
