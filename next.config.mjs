/** @type {import("next").NextConfig} */
const nextConfig = {
  devIndicators: false,
  // Lets the dev server be opened through a temporary Cloudflare tunnel (for testing).
  allowedDevOrigins: ["*.trycloudflare.com"],
};
export default nextConfig;
