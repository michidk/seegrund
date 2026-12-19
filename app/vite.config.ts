import { defineConfig } from "vite";

// The app is built into ../output/app and reads each lake's files from ../output/<slug>/ (written by pipeline.sh).
// In dev the whole output folder is served at /, so the same files are at /<slug>/.
export default defineConfig(({ command }) => ({
  base: "./",
  publicDir: command === "serve" ? "../output" : false,
  server: { fs: { allow: [".."] } },
  build: { outDir: "../output/app", emptyOutDir: true, chunkSizeWarningLimit: 4000, rollupOptions: { input: ["index.html", "data.html", "spec.html"] } },
}));
