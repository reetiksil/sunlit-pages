import { json, requireRole } from "@/lib/server/guard";
import { listBooks } from "@/lib/server/catalog";
import { listUsers } from "@/lib/server/users";
import { listBookRequests } from "@/lib/server/requests";
import { listRecentCommentTimestamps } from "@/lib/server/engagement";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setUTCHours(0, 0, 0, 0);
  sevenDaysAgo.setUTCDate(sevenDaysAgo.getUTCDate() - 6);
  const sinceIso = sevenDaysAgo.toISOString();

  const [books, users, requests, commentTimestamps] = await Promise.all([
    listBooks(),
    listUsers(),
    listBookRequests(),
    listRecentCommentTimestamps(sinceIso),
  ]);

  // Build 7-day real activity buckets
  const dayBuckets = new Map<
    string,
    { day: string; comments: number; newUsers: number; proposals: number; totalActivity: number }
  >();

  for (let i = 0; i < 7; i++) {
    const d = new Date(sevenDaysAgo);
    d.setUTCDate(sevenDaysAgo.getUTCDate() + i);
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    dayBuckets.set(key, { day: label, comments: 0, newUsers: 0, proposals: 0, totalActivity: 0 });
  }

  for (const ts of commentTimestamps) {
    const key = ts.slice(0, 10);
    const bucket = dayBuckets.get(key);
    if (bucket) {
      bucket.comments += 1;
      bucket.totalActivity += 1;
    }
  }

  for (const u of users) {
    const key = (u.joinedAt || "").slice(0, 10);
    const bucket = dayBuckets.get(key);
    if (bucket) {
      bucket.newUsers += 1;
      bucket.totalActivity += 1;
    }
  }

  for (const r of requests) {
    const key = (r.createdAt || "").slice(0, 10);
    const bucket = dayBuckets.get(key);
    if (bucket) {
      bucket.proposals += 1;
      bucket.totalActivity += 1;
    }
  }

  const totalViews = books.reduce((sum, b) => sum + (b.views ?? 0), 0);
  const totalChapters = books.reduce((sum, b) => sum + (b.chapterCount ?? 0), 0);
  const verifiedUsers = users.filter((u) => u.isVerified).length;

  const topBooks = [...books]
    .sort((a, b) => (b.views ?? 0) - (a.views ?? 0))
    .slice(0, 6)
    .map((b) => ({
      name: b.title.length > 18 ? `${b.title.slice(0, 17)}…` : b.title,
      fullTitle: b.title,
      views: b.views ?? 0,
      chapters: b.chapterCount ?? 0,
      rating: b.rating ?? 0,
    }));

  return json({
    summary: {
      totalBooks: books.length,
      totalChapters,
      totalViews,
      totalUsers: users.length,
      verifiedUsers,
      recentComments7d: commentTimestamps.length,
      pendingRequests: requests.filter((r) => r.status === "pending").length,
    },
    dailyTrends: Array.from(dayBuckets.values()),
    topBooks,
  });
}
