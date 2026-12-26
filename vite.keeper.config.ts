import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import { copyKeeperPackages } from "./scripts/keeper-build.ts";

const root = fileURLToPath(new URL(".", import.meta.url));

// The keeper's entry, beside the backend that starts it, with the packages it loads at run time. Built before the backend, which knows its version.
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: "src/keeper/entry.ts",
    outDir: "dist/backend",
    emptyOutDir: false,
    target: "node22",
    minify: false,
    rollupOptions: {
      output: { format: "es", entryFileNames: "keeper.mjs", inlineDynamicImports: true },
    },
  },
  plugins: [{ name: "keeper-packages", closeBundle: () => copyKeeperPackages(root, `${root}dist`) }],
});
