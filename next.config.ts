import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {
  // The AI prompts (public/prompts/) are imported as text: a Worker has no disk to read them from.
  turbopack: { rules: { "*.md": { type: "text" } } },
  // The workers.dev test address stays out of search engines (public/_headers does the same for static files).
  async headers() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "(?<test>.*\\.workers\\.dev)" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
    ];
  },
};

export default nextConfig;

// Gives `next dev` the Worker bindings of wrangler.jsonc (local D1, rate limit).
initOpenNextCloudflareForDev();
