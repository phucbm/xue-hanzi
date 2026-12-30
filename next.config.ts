import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  // The AI prompts (public/prompts/) are imported as text: a Worker has no disk to read them from.
  turbopack: { rules: { "*.md": { type: "text" } } },
};

export default nextConfig;

// Gives `next dev` the Worker bindings of wrangler.jsonc (local D1, rate limit).
initOpenNextCloudflareForDev();
