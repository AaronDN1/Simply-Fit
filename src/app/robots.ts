import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  if (process.env.VERCEL_ENV === "preview") return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/admin", "/settings", "/billing/", "/onboarding", "/today", "/nutrition", "/training", "/activity", "/progress", "/plan", "/reset-password"],
    },
    sitemap: "https://www.smplyfit.com/sitemap.xml",
  };
}
