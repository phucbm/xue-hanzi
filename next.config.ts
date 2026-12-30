import type { NextConfig } from "next";
import withSerwistInit from "@serwist/next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const withSerwist = withSerwistInit({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  // Disable service worker in development (Turbopack doesn't support serwist's webpack plugin)
  disable: process.env.NODE_ENV !== "production",
});

const nextConfig: NextConfig = {
  // Empty turbopack config silences the "no turbopack config" error in dev
  turbopack: {},
};

export default withSerwist(nextConfig);

// Gives `next dev` the Worker bindings of wrangler.jsonc (local D1, rate limit).
initOpenNextCloudflareForDev();
