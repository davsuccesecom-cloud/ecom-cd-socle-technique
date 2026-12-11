import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function prependServiceWorkerPlugin() {
  return {
    name: "prepend-sw-import",
    apply: "build" as const,
    closeBundle() {
      const swPath = path.resolve(__dirname, "dist/sw.js");
      if (fs.existsSync(swPath)) {
        let content = fs.readFileSync(swPath, "utf-8");
        const importStatement = 'importScripts("/firebase-messaging-sw.js");\n';
        if (!content.startsWith(importStatement)) {
          fs.writeFileSync(swPath, importStatement + content, "utf-8");
          console.log("[PWA Build Admin] Synchronous importScripts('/firebase-messaging-sw.js') prepended to dist/sw.js");
        }
      }
    },
  };
}

// Voir architecture section 3.1 — manifest + service worker générés
// automatiquement, condition pour que Chrome propose une VRAIE installation.
// Thème sombre ici (contrairement à closeuse/livreur) pour matcher la
// maquette validée par l'utilisateur pour l'app Admin.
export default defineConfig({
  plugins: [
    react(),
    prependServiceWorkerPlugin(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "notification-ping.mp3"],
      manifest: {
        id: "/",
        start_url: "/",
        scope: "/",
        name: "WariTrack — Cockpit Admin",
        short_name: "WariTrack",
        description: "Cash & Logistics Operating System for Africa",
        theme_color: "#07090F",
        background_color: "#07090F",
        display: "standalone",
        display_override: ["standalone"],
        launch_handler: {
          client_mode: ["focus-existing", "auto"],
        },
        handle_links: "preferred",
        icons: [
          { src: "icons/waritrack-3d-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "icons/waritrack-3d-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "icons/waritrack-3d-maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "icons/waritrack-3d-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        cacheId: "waritrack-admin-v19-onglets-analyse-logistique",
        globPatterns: ["**/*.{js,css,html,png,svg,ico,woff2,mp3}"],
        globIgnores: ["**/firebase-messaging-sw.js"],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/__/, /^\/firebase-messaging-sw\.js$/, /\/api\//, /^\/zone-intelligence\.html$/],
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/react-dom") || id.includes("/node_modules/react/")) {
            return "vendor-react";
          }
          if (id.includes("/node_modules/firebase/") || id.includes("/node_modules/@firebase/")) {
            return "vendor-firebase";
          }
          if (id.includes("/node_modules/recharts") || id.includes("/node_modules/recharts/")) {
            return "vendor-recharts";
          }
          if (id.includes("/node_modules/lucide-react")) {
            return "vendor-lucide";
          }
        },
      },
    },
  },
});
