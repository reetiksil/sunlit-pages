import { getCurrentUser, json } from "@/lib/server/guard";
import { listChapters } from "@/lib/server/catalog";
import { getReactionSummaries } from "@/lib/server/engagement";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const bookId = new URL(req.url).searchParams.get("bookId");
  if (!bookId) return json({ error: "bookId is required." }, 400);

  const [chapters, user] = await Promise.all([listChapters(bookId), getCurrentUser()]);
  const summaries = await getReactionSummaries(
    "chapter",
    chapters.map((c) => c.id),
    user?.id
  );
  return json(
    chapters.map((ch) => ({
      ...ch,
      likeCount: summaries[ch.id]?.likeCount ?? 0,
      dislikeCount: summaries[ch.id]?.dislikeCount ?? 0,
    }))
  );
}
