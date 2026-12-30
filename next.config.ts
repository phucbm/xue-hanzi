import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const nextConfig: NextConfig = {};

export default nextConfig;

// Gives `next dev` the Worker bindings of wrangler.jsonc (local D1, rate limit).
initOpenNextCloudflareForDev();
