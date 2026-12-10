import type { NextConfig } from "next";

// Baseline security headers (a nonce-based Content-Security-Policy is planned for B8 because the theme bootstrap is an inline script).
const secureOrigin = (process.env.APP_ORIGIN ?? "").startsWith("https://");
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(secureOrigin ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // Server-only database and queue libraries stay external to the bundle.
  serverExternalPackages: ["pg", "pg-boss"],
  // Lets the sidebar image list find your photos in serverless deployments.
  outputFileTracingIncludes: {
    "/*": ["./certs/aiven-ca.pem"],
    "/api/sidebar-images": ["./public/sidebar-images/**/*"],
  },
};

export default nextConfig;
