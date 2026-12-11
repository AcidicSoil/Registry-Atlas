import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import { assistantFixturePlugin } from "./tests/support/assistantFixturePlugin";

export default defineConfig({
  base: "/Registry-Atlas/",
  plugins: [tailwindcss(), process.env.ASK_ATLAS_FIXTURE === "1" && assistantFixturePlugin()],
  build: {
    rollupOptions: {
      output: { manualChunks: { validation: ["zod"] } },
    },
  },
});
