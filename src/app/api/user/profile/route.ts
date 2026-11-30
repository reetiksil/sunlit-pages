import { z } from "zod";
import { getCurrentUser, json, sameOriginOrReject } from "@/lib/server/guard";
import { updateUserProfile } from "@/lib/server/users";
import {
  getReactionSummaries,
  getUserCommentStats,
  listUserComments,
} from "@/lib/server/engagement";
import { listUserReviews, resolveCommentTargets } from "@/lib/server/catalog";
import { listUserNotifications } from "@/lib/server/notifications";
import type { AdminUserComment } from "@/types";

export const dynamic = "force-dynamic";

const SAFE_AVATAR_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

const avatarUrlSchema = z
  .string()
  .trim()
  .max(450_000, "Profile picture is too large (max ~330KB).")
  .refine(
    (val) => {
      if (!val) return true;
      if (SAFE_AVATAR_DATA_URL.test(val)) return true;
      if (val.length <= 500 && (val.startsWith("https://") || val.startsWith("http://"))) {
        try {
          new URL(val);
          return true;
        } catch {
          return false;
        }
      }
      return false;
    },
    { message: "Profile picture must be an image upload or an http(s) image URL." }
  )
  .optional();

const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters.").max(60),
  bio: z.string().trim().max(400, "About section must be 400 characters or fewer.").optional().default(""),
  avatarUrl: avatarUrlSchema,
});

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return json({ error: "Authentication required." }, 401);

  const { searchParams } = new URL(req.url);
  const limitRaw = Number(searchParams.get("commentsLimit") ?? 20);
  const offsetRaw = Number(searchParams.get("commentsOffset") ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 20;
  const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0;

  const [reviews, commentPage, commentStats, notifPage] = await Promise.all([
    listUserReviews(user.id),
    listUserComments(user.id, { limit, offset }),
    getUserCommentStats(user.id),
    listUserNotifications(user.id, { limit: 1, offset: 0 }),
  ]);

  const [reviewReactions, targetMeta] = await Promise.all([
    getReactionSummaries("review", reviews.map((r) => r.id), user.id),
    resolveCommentTargets(
      commentPage.comments.map((c) => ({ targetType: c.targetType, targetId: c.targetId }))
    ),
  ]);

  let reviewLikes = 0;
  let reviewDislikes = 0;
  const enrichedReviews = reviews.map((r) => {
    const sum = reviewReactions[r.id] ?? { likeCount: 0, dislikeCount: 0, userReaction: null };
    reviewLikes += sum.likeCount;
    reviewDislikes += sum.dislikeCount;
    return { ...r, ...sum };
  });

  const enrichedComments: AdminUserComment[] = commentPage.comments.map((c) => {
    const meta = targetMeta[`${c.targetType}:${c.targetId}`];
    return {
      ...c,
      targetLabel: meta?.label,
      targetHref: meta?.href,
    };
  });

  return json({
    user,
    stats: {
      comments: commentStats.totalComments,
      commentLikes: commentStats.totalLikes,
      commentDislikes: commentStats.totalDislikes,
      reviews: enrichedReviews.length,
      reviewLikes,
      reviewDislikes,
    },
    reviews: enrichedReviews,
    comments: {
      items: enrichedComments,
      total: commentPage.total,
      hasMore: commentPage.hasMore,
    },
    unreadNotifications: notifPage.unreadCount,
  });
}

export async function PATCH(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) return json({ error: "Authentication required." }, 401);

  const body = await req.json().catch(() => null);
  const parsed = updateProfileSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const updated = await updateUserProfile(user.id, parsed.data);
  if (!updated) return json({ error: "Could not update profile." }, 404);
  return json({ user: updated });
}
