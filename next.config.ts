import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.printify.com" },
      { protocol: "https", hostname: "images.printifyusercontent.com" },
    ],
  },
};

export default nextConfig;
