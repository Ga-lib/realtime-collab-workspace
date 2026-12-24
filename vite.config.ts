import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Writes the service worker after the build, with the exact files it has to keep. */
function serviceWorker(): Plugin {
  const skip = /^(_headers|robots\.txt|share\.png|sw\.js|icon-(180|512)\.png)$|vietnamese/;
  return {
    name: "service-worker",
    apply: "build",
    closeBundle() {
      const root = join(import.meta.dirname, "dist");
      const files = readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile())
        .map((f) => relative(root, join(f.parentPath, f.name)).replaceAll("\\", "/"))
        .filter((f) => !skip.test(f))
        .sort();
      const hash = createHash("sha256");
      for (const file of files) hash.update(file).update(readFileSync(join(root, file)));
      const source = readFileSync(join(import.meta.dirname, "src/client/sw.js"), "utf8")
        .replace("__VERSION__", hash.digest("hex").slice(0, 12))
        .replace("__FILES__", JSON.stringify(files.map((f) => (f === "index.html" ? "/" : `/${f}`))));
      writeFileSync(join(root, "sw.js"), source);
    },
  };
}

export default defineConfig({
  plugins: [react(), serviceWorker()],
  build: { target: "es2022" },
  server: { proxy: { "/api": { target: "http://localhost:8787", ws: true } } },
});
