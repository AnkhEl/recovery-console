import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteStaticCopy } from "vite-plugin-static-copy";

// npm workspaces install cesium in the repository root's node_modules.
const cesiumSource = "../../node_modules/cesium/Build/Cesium";
const cesiumBaseUrl = "cesiumStatic";
const serverUrl = process.env.RECOVERY_SERVER_URL ?? "http://127.0.0.1:4000";
export default defineConfig({
  plugins: [
    react(),
    viteStaticCopy({
      targets: ["Workers", "ThirdParty", "Assets", "Widgets"].map((name) => ({
        src: `${cesiumSource}/${name}`,
        dest: cesiumBaseUrl,
      })),
    }),
  ],
  define: { CESIUM_BASE_URL: JSON.stringify(`/${cesiumBaseUrl}/`) },
  build: { outDir: "build" },
  // The incident server (npm run server); WebSocket streams included.
  server: { proxy: { "/v1": { target: serverUrl, ws: true } } },
  preview: { proxy: { "/v1": { target: serverUrl, ws: true } } },
});
