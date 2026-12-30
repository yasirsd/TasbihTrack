/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // NOTE: `motion` intentionally omitted. Next 15's optimizePackageImports
    // barrel-rewrites imports from "motion/react" into deep paths that the
    // dev webpack chunker occasionally fails to re-emit after HMR, producing
    // `Cannot find module './vendor-chunks/motion.js'` at runtime. Motion's
    // own bundle is small enough that this optimization is not worth the
    // stability cost. `lucide-react` remains — it is well-supported here.
    optimizePackageImports: ["lucide-react"],
  },
  // Ensure the Supabase CA certificate is bundled into serverless functions
  // that touch the database (Server Actions live under /app).
  outputFileTracingIncludes: {
    "/**/*": ["./certs/**/*"],
  },
  async headers() {
    // Next.js injects inline bootstrap scripts, and the appearance prepaint
    // script is inline by design. A nonce would force dynamic rendering on
    // every request and would not match HTML cached by the service worker.
    // `unsafe-inline` is therefore required for scripts and styles.
    // Local HTTP verification stays on http, so the policy does not upgrade requests.
    const contentSecurityPolicy = [
      "default-src 'self'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self'",
      "connect-src 'self'",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "media-src 'self'",
    ].join("; ");
    const baseline = [
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      {
        key: "Permissions-Policy",
        value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
      },
      { key: "Content-Security-Policy", value: contentSecurityPolicy },
    ];
    // Production HTTPS only. Browsers ignore HSTS on local HTTP. No preload.
    if (process.env.NODE_ENV === "production") {
      baseline.push({
        key: "Strict-Transport-Security",
        value: "max-age=31536000; includeSubDomains",
      });
    }
    return [
      {
        source: "/:path*",
        headers: baseline,
      },
      {
        source: "/recover",
        headers: [
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      {
        source: "/recover/:path*",
        headers: [
          { key: "Cache-Control", value: "no-store" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        /* 1011 curated avatar PNGs — versioned URL, immutable content.
         * Safe to hand a one-year immutable cache: bumping the asset
         * set version (see lib/avatar/manifest.ts AVATAR_ASSET_SET_VERSION)
         * changes the URL segment so old assets stop being referenced
         * and new ones fetch fresh. */
        source: "/avatar-assets/:version/:character/:file",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
};

export default nextConfig;
