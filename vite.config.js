import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// Four entry pages: the portal chooser, the Kunta Content admin portal, the client portal,
// and the read-only page that campaign share links open.
// base "./" keeps asset paths relative so the build works from any path (GitHub Pages included).
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        admin: resolve(__dirname, "admin/index.html"),
        client: resolve(__dirname, "client/index.html"),
        share: resolve(__dirname, "share/index.html"),
      },
    },
  },
});
