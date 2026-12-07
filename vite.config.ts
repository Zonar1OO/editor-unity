import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  server: {
    host: "0.0.0.0",
    port: 5173,
    // Allow the Arena preview host (e2b.app) and localhost to load the dev server.
    allowedHosts: [".e2b.app", "localhost"],
  },
  build: {
    target: "es2020",
    chunkSizeWarningLimit: 2000,
  },
});
