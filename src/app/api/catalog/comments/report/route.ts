import { z } from "zod";
import { getCurrentUser, json, sameOriginOrReject } from "@/lib/server/guard";
import { getCommentById } from "@/lib/server/engagement";
import { createCommentReport } from "@/lib/server/commentReports";
import { clientIp, rateLimitCheck } from "@/lib/server/rateLimit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reportCommentSchema = z.object({
  targetType: z.enum(["book", "chapter", "announcement"]),
  targetId: z.string().trim().min(1).max(120),
  commentId: z.string().trim().min(1).max(120),
  reason: z.enum(["spam", "harassment", "spoilers", "inappropriate", "other"]),
  details: z.string().trim().max(500).optional(),
});

export async function POST(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) return json({ error: "Please sign in to report a comment." }, 401);
  if (user.isBanned) return json({ error: "Your account is not permitted to perform this action." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = reportCommentSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const limit = rateLimitCheck(`cmt-report:${user.id}:${clientIp(req)}`, 5, 5 * 60_000);
  if (!limit.allowed) {
    return json({ error: `Please wait ${limit.retryAfterSec}s before reporting again.` }, 429);
  }

  const target = await getCommentById(
    parsed.data.targetType,
    parsed.data.targetId,
    parsed.data.commentId
  );
  if (!target) return json({ error: "Comment not found." }, 404);
  if (target.userId === user.id) {
    return json({ error: "You cannot report your own comment." }, 400);
  }

  try {
    const report = await createCommentReport({
      commentId: target.id,
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      commentAuthorId: target.userId,
      commentAuthorName: target.userName,
      commentExcerpt: target.content,
      reporterId: user.id,
      reporterName: user.name,
      reason: parsed.data.reason,
      details: parsed.data.details,
    });
    return json(
      { ok: true, report, message: "Thank you. This comment has been reported for moderator review." },
      201
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not submit comment report.";
    return json({ error: msg }, msg.includes("already reported") ? 409 : 400);
  }
}
