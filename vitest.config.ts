import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: { TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations")) },
        // Every test request comes from one address, so the per-address limits are raised.
        ratelimits: {
          AUTH_LIMITER: { namespace_id: "1", simple: { limit: 10_000, period: 60 } },
          API_LIMITER: { namespace_id: "2", simple: { limit: 10_000, period: 60 } },
        },
      },
    })),
  ],
  test: { include: ["tests/**/*.test.ts"], setupFiles: ["./tests/setup.ts"], testTimeout: 20_000 },
});
