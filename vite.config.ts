import { defineConfig } from "vite";
import { readFileSync } from "node:fs";

const archiveAssets = ["worker-bundle.js", "libarchive.wasm"];

export default defineConfig({
  base: "./",
  plugins: [
    {
      name: "local-archive-worker",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const name = req.url?.split("?")[0]?.split("/").pop();
          if (
            !req.url?.includes("/archive/") ||
            !archiveAssets.includes(name || "")
          )
            return next();
          res.setHeader(
            "Content-Type",
            name!.endsWith("wasm")
              ? "application/wasm"
              : "application/javascript"
          );
          res.end(
            readFileSync(
              new URL(
                `./node_modules/libarchive.js/dist/${name}`,
                import.meta.url
              )
            )
          );
        });
      },
      generateBundle() {
        for (const name of archiveAssets)
          this.emitFile({
            type: "asset",
            fileName: `archive/${name}`,
            source: readFileSync(
              new URL(
                `./node_modules/libarchive.js/dist/${name}`,
                import.meta.url
              )
            ),
          });
      },
    },
  ],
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
