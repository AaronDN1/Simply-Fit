import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/privacy", "/terms", "/cookies", "/medical"].map((path) => ({
    url: new URL(path, "https://www.smplyfit.com").toString(),
  }));
}
