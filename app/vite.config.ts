import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf-8")) as { version: string };

// In a plain browser (dev only) the UI talks to the engine's localhost HTTP
// bridge through this proxy. Inside Tauri it uses the stdio sidecar instead.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    host: "127.0.0.1",
    proxy: { "/rpc": "http://127.0.0.1:8765" },
    fs: { allow: [".."] }, // CHANGELOG.md at the repository root
  },
  build: { target: "es2022", chunkSizeWarningLimit: 1200 },
});
