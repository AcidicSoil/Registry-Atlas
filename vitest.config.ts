import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ["tests/**/*.{test,spec}.{ts,tsx,js,mjs}", "services/ask-atlas/tests/**/*.test.ts"],
      exclude: ["**/.worktrees/**"],
      maxWorkers: 4,
    },
  }),
);
