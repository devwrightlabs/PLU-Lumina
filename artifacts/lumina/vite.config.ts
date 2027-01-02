import fs from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

const rawPort = process.env.PORT;

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH;

if (!basePath) {
  throw new Error(
    "BASE_PATH environment variable is required but was not provided.",
  );
}

const apiOrigin = process.env.VITE_LUMINA_API_URL?.replace(/\/$/, "") ?? "";
const connectSrc = ["'self'", "https://socialchain.app", "https://sdk.minepi.com", apiOrigin]
  .filter(Boolean)
  .join(" ");
const frameAncestors = "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://*.piappengine.com https://*.staging.piappengine.com";
const prodCsp = `default-src 'self'; script-src 'self' https://sdk.minepi.com; connect-src ${connectSrc}; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; ${frameAncestors}; base-uri 'self'; form-action 'self'`;
const devCsp = `default-src 'self'; script-src 'self' 'unsafe-inline' https://sdk.minepi.com; connect-src ${connectSrc} ws: wss:; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; ${frameAncestors}; base-uri 'self'; form-action 'self'`;
const pagesHeaders = `/*
  Content-Security-Policy: ${prodCsp}
  Referrer-Policy: strict-origin-when-cross-origin
  X-Content-Type-Options: nosniff
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`;

export default defineConfig({
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
    runtimeErrorOverlay(),
    {
      name: "pinet-pages-headers",
      apply: "build",
      generateBundle() {
        const publicHeaders = fs.readFileSync(path.resolve(import.meta.dirname, "public/_headers"), "utf8");
        const staticRules = publicHeaders.split(/\r?\n\s*\r?\n/).slice(1).map((rule) => rule.trim()).filter(Boolean).join("\n\n");
        this.emitFile({ type: "asset", fileName: "_headers", source: pagesHeaders + (staticRules ? "\n" + staticRules + "\n" : "") });
      },
    },
    ...(process.env.NODE_ENV !== "production" &&
    process.env.REPL_ID !== undefined
      ? [
          await import("@replit/vite-plugin-cartographer").then((m) =>
            m.cartographer({
              root: path.resolve(import.meta.dirname, ".."),
            }),
          ),
          await import("@replit/vite-plugin-dev-banner").then((m) =>
            m.devBanner(),
          ),
        ]
      : []),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@assets": path.resolve(import.meta.dirname, "..", "..", "attached_assets"),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    port,
    strictPort: true,
    host: "0.0.0.0",
    allowedHosts: true,
    fs: {
      strict: true,
    },
    headers: {
      "Content-Security-Policy": devCsp,
    },
    proxy: {
      "/api": "http://127.0.0.1:4311",
    },
  },
  preview: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
    headers: {
      "Content-Security-Policy": prodCsp,
    },
  },
});
