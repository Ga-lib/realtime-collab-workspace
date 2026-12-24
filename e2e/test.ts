import { test as base } from "@playwright/test";

let visitor = 0;

/**
 * Each test comes from its own address, so the whole suite does not share one login limit.
 * Only the local server accepts this header. Cloudflare sets it itself on the live site.
 */
export const test = base.extend({
  extraHTTPHeaders: async ({}, use) => {
    visitor += 1;
    await use(process.env.BASE_URL ? {} : { "cf-connecting-ip": `10.0.${process.pid % 250}.${visitor}` });
  },
});
