import { MetadataRoute } from "next";
import { siteConfig } from "@/config/site";
import { listBooks } from "@/lib/server/catalog";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticRoutes = ["", "/browse", "/bookshelf", "/read-your-own", "/login", "/register"].map(
    (route) => ({
      url: `${siteConfig.url}${route}`,
      lastModified: new Date(),
    })
  );

  const books = await listBooks().catch(() => []);
  const bookRoutes = books.map((book) => ({
    url: `${siteConfig.url}/book/${book.slug}`,
    lastModified: new Date(book.updatedAt),
  }));

  return [...staticRoutes, ...bookRoutes];
}