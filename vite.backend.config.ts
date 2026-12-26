import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import { keeperVersion } from "./scripts/keeper-build.ts";

// The backend half of the build folder: one self-contained ES module. An installed copy of the
// app has only the keeper's node_modules, so every import — pomade-kit included — is bundled into the entry.
export default defineConfig(async () => ({
  publicDir: false as const,
  define: { KEEPER_VERSION: JSON.stringify(await keeperVersion(fileURLToPath(new URL("dist", import.meta.url)))) },
  ssr: { noExternal: true as const },
  build: {
    ssr: "src/backend/main.ts",
    outDir: "dist/backend",
    emptyOutDir: false,
    target: "node22",
    minify: false,
    rollupOptions: {
      output: { format: "es" as const, entryFileNames: "main.mjs", inlineDynamicImports: true },
    },
  },
}));
