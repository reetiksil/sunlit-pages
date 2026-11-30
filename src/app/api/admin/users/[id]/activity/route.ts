import { json, requireRole } from "@/lib/server/guard";
import { findUserById, toPublicUser } from "@/lib/server/users";
import { listUserReviews, resolveCommentTargets } from "@/lib/server/catalog";
import { listUserRequests } from "@/lib/server/requests";
import { listUserComments } from "@/lib/server/engagement";
import type { AdminUserComment } from "@/types";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: { id: string } }
) {
  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const user = await findUserById(params.id);
  if (!user) return json({ error: "User not found." }, 404);

  const { searchParams } = new URL(req.url);
  const limitRaw = Number(searchParams.get("commentsLimit") ?? 15);
  const offsetRaw = Number(searchParams.get("commentsOffset") ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 15;
  const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0;

  const [reviews, requests, commentPage] = await Promise.all([
    listUserReviews(user.id),
    listUserRequests(user.id, user.email),
    listUserComments(user.id, { limit, offset }),
  ]);

  const targetMeta = await resolveCommentTargets(
    commentPage.comments.map((c) => ({ targetType: c.targetType, targetId: c.targetId }))
  );

  const enrichedComments: AdminUserComment[] = commentPage.comments.map((c) => {
    const meta = targetMeta[`${c.targetType}:${c.targetId}`];
    return {
      ...c,
      targetLabel: meta?.label,
      targetHref: meta?.href,
    };
  });

  return json({
    user: toPublicUser(user),
    reviews,
    requests,
    comments: {
      items: enrichedComments,
      total: commentPage.total,
      hasMore: commentPage.hasMore,
    },
  });
}
