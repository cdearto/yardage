// The app normally runs on a Node host. STATIC_SITE=1 builds the pages that
// need no server (ball tracker, swing, games) as plain files, for hosting a
// test copy somewhere like GitHub Pages; NEXT_PUBLIC_BASE_PATH is the folder
// it is served from.
const staticSite = process.env.STATIC_SITE === "1";

/** @type {import('next').NextConfig} */
const nextConfig = staticSite
  ? { output: "export", basePath: process.env.NEXT_PUBLIC_BASE_PATH || "", trailingSlash: true }
  : {};
export default nextConfig;
