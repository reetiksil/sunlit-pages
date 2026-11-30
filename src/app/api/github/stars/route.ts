import { json } from "@/lib/server/guard";
import { siteConfig } from "@/config/site";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const repoUrl = siteConfig.links.github;
  const match = repoUrl.match(/github\.com\/([^/]+)\/([^/]+)/i);
  if (!match) {
    return json({ stars: null, repoUrl });
  }

  const [, owner, repo] = match;
  const cleanRepo = repo.replace(/\.git$/i, "");
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "sunlit-pages-app",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }

  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${cleanRepo}`, {
      headers,
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return json({ stars: null, repoUrl });
    }
    const data = (await res.json()) as { stargazers_count?: unknown };
    const stars = typeof data.stargazers_count === "number" ? data.stargazers_count : null;
    return json({ stars, repoUrl });
  } catch {
    return json({ stars: null, repoUrl });
  }
}
