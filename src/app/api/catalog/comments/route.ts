import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { z } from "zod";
import { getCurrentUser, json, sameOriginOrReject } from "@/lib/server/guard";
import { getAnnouncementById } from "@/lib/server/announcements";
import { addComment, deleteComment, getCommentById, listComments, updateComment } from "@/lib/server/engagement";
import { buildCommentDeepLink, resolveCommentTargets } from "@/lib/server/catalog";
import { createNotifications, type CreateNotificationInput } from "@/lib/server/notifications";
import { listUsers } from "@/lib/server/users";
import { clientIp, rateLimitCheck } from "@/lib/server/rateLimit";
import { formatMentionHandle } from "@/lib/utils";
import type { CommentTargetType } from "@/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const commentContentSchema = z
  .string()
  .trim()
  .min(2, "Comment must be at least 2 characters.")
  .max(1500, "Comment must be 1,500 characters or fewer.");

const createCommentSchema = z.object({
  targetType: z.enum(["book", "chapter", "announcement"]),
  targetId: z.string().trim().min(1).max(120),
  parentId: z.string().trim().min(1).max(120).optional().nullable(),
  content: commentContentSchema,
});

const editCommentSchema = z.object({
  targetType: z.enum(["book", "chapter", "announcement"]),
  targetId: z.string().trim().min(1).max(120),
  commentId: z.string().trim().min(1).max(120),
  content: commentContentSchema,
});

function isValidTargetType(value: string | null): value is CommentTargetType {
  return value === "book" || value === "chapter" || value === "announcement";
}

function rateLimitResponse(message: string, retryAfterSec: number) {
  return NextResponse.json(
    { error: message, retryAfterSec },
    {
      status: 429,
      headers: {
        "Cache-Control": "no-store",
        "Retry-After": String(retryAfterSec),
      },
    }
  );
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const targetType = searchParams.get("targetType");
  const targetId = searchParams.get("targetId")?.trim();

  if (!isValidTargetType(targetType) || !targetId) {
    return json({ error: "Valid targetType and targetId are required." }, 400);
  }

  const limitRaw = Number(searchParams.get("limit") ?? 25);
  const offsetRaw = Number(searchParams.get("offset") ?? 0);
  const sortRaw = searchParams.get("sort");
  const sort = sortRaw === "oldest" || sortRaw === "top" ? sortRaw : "newest";
  const highlightId = searchParams.get("highlightId")?.trim() || undefined;
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 100) : 25;
  const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0;

  const user = await getCurrentUser();
  const data = await listComments(targetType, targetId, user?.id, { limit, offset, sort, highlightId });
  return json(data);
}

export async function POST(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) {
    return json({ error: "Only registered users can post comments. Please sign in or create an account." }, 401);
  }
  if (user.isBanned) {
    return json({ error: "Your account is not permitted to post comments." }, 403);
  }

  const body = await req.json().catch(() => null);
  const parsed = createCommentSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0].message }, 400);
  }

  // Enforce strict per-user cooldown + sliding window + IP flood protection
  const cooldown = rateLimitCheck(`comment-cd:${user.id}`, 1, 5_000);
  if (!cooldown.allowed) {
    return rateLimitResponse(
      `Please wait ${cooldown.retryAfterSec}s before posting another comment.`,
      cooldown.retryAfterSec
    );
  }

  const perMinute = rateLimitCheck(`comment-min:${user.id}`, 5, 60_000);
  if (!perMinute.allowed) {
    return rateLimitResponse(
      `Comment limit reached (max 5 comments per minute). Try again in ${perMinute.retryAfterSec}s.`,
      perMinute.retryAfterSec
    );
  }

  const ip = clientIp(req);
  const ipLimit = rateLimitCheck(`comment-ip:${ip}`, 25, 60_000);
  if (!ipLimit.allowed) {
    return rateLimitResponse(
      "Too many comments from this network right now. Please wait a moment.",
      ipLimit.retryAfterSec
    );
  }

  try {
    const announcement =
      parsed.data.targetType === "announcement"
        ? await getAnnouncementById(parsed.data.targetId)
        : null;
    if (parsed.data.targetType === "announcement" && !announcement) {
      return json({ error: "Announcement not found." }, 404);
    }

    const requestedParent = parsed.data.parentId
      ? await getCommentById(parsed.data.targetType, parsed.data.targetId, parsed.data.parentId)
      : null;
    const resolvedParentId = requestedParent ? requestedParent.parentId || requestedParent.id : null;

    const comment = await addComment({
      id: `cmt-${randomUUID()}`,
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      parentId: resolvedParentId,
      userId: user.id,
      userName: user.name,
      content: parsed.data.content,
    });

    // Await reply & @mention notifications before returning so serverless invocations complete delivery
    try {
      const notificationsToCreate: CreateNotificationInput[] = [];
      const notifiedIds = new Set<string>([user.id]);
      const targets = await resolveCommentTargets([
        { targetType: parsed.data.targetType, targetId: parsed.data.targetId },
      ]);
      const targetMeta = targets[`${parsed.data.targetType}:${parsed.data.targetId}`];
      const href = buildCommentDeepLink(parsed.data.targetType, targetMeta?.href, comment.id);
      const whereLabel = targetMeta?.label ?? "a discussion";

      if (requestedParent && !notifiedIds.has(requestedParent.userId)) {
        notifiedIds.add(requestedParent.userId);
        notificationsToCreate.push({
          userId: requestedParent.userId,
          type: "reply",
          actorId: user.id,
          actorName: user.name,
          title: `${user.name} replied to your comment`,
          message: `On ${whereLabel}: "${parsed.data.content.slice(0, 140)}"`,
          href,
        });
      }

      if (announcement && announcement.authorId && !notifiedIds.has(announcement.authorId)) {
        notifiedIds.add(announcement.authorId);
        notificationsToCreate.push({
          userId: announcement.authorId,
          type: "reply",
          actorId: user.id,
          actorName: user.name,
          title: `${user.name} replied to your announcement`,
          message: `On "${announcement.title}": "${parsed.data.content.slice(0, 140)}"`,
          href,
        });
      }

      const mentionMatches = Array.from(parsed.data.content.matchAll(/@([a-zA-Z0-9._-]{2,40})/g)).map(
        (m) => m[1].toLowerCase()
      );
      if (mentionMatches.length > 0) {
        const allUsers = await listUsers();
        for (const candidate of allUsers) {
          if (notifiedIds.has(candidate.id)) continue;
          const handle = formatMentionHandle(candidate.name).toLowerCase();
          if (handle.length >= 2 && mentionMatches.includes(handle)) {
            notifiedIds.add(candidate.id);
            notificationsToCreate.push({
              userId: candidate.id,
              type: "mention",
              actorId: user.id,
              actorName: user.name,
              title: `${user.name} mentioned you in a comment`,
              message: `On ${whereLabel}: "${parsed.data.content.slice(0, 140)}"`,
              href,
            });
          }
        }
      }

      if (notificationsToCreate.length > 0) {
        await createNotifications(notificationsToCreate);
      }
    } catch {
      // Non-blocking notification failure should never fail comment posting
    }

    return json(comment, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not post comment.";
    return json({ error: message }, message.includes("busy") ? 503 : 500);
  }
}

export async function PATCH(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) return json({ error: "Authentication required." }, 401);
  if (user.isBanned) return json({ error: "Your account is not permitted to edit comments." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = editCommentSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const editLimit = rateLimitCheck(`comment-edit:${user.id}`, 10, 60_000);
  if (!editLimit.allowed) {
    return rateLimitResponse(
      `Too many edits right now. Try again in ${editLimit.retryAfterSec}s.`,
      editLimit.retryAfterSec
    );
  }

  const outcome = await updateComment(
    parsed.data.targetType,
    parsed.data.targetId,
    parsed.data.commentId,
    user.id,
    parsed.data.content
  );

  if (outcome.status === "not_found") return json({ error: "Comment not found." }, 404);
  if (outcome.status === "forbidden") return json({ error: "You can only edit your own comment." }, 403);
  return json(outcome.comment);
}

export async function DELETE(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) {
    return json({ error: "Authentication required." }, 401);
  }

  const { searchParams } = new URL(req.url);
  const targetType = searchParams.get("targetType");
  const targetId = searchParams.get("targetId")?.trim();
  const commentId = searchParams.get("commentId")?.trim();

  if (!isValidTargetType(targetType) || !targetId || !commentId) {
    return json({ error: "targetType, targetId, and commentId are required." }, 400);
  }

  const outcome = await deleteComment(
    targetType,
    targetId,
    commentId,
    user.id,
    user.role === "admin"
  );

  if (outcome === "not_found") return json({ error: "Comment not found." }, 404);
  if (outcome === "forbidden") return json({ error: "Not authorized to delete this comment." }, 403);
  return json({ ok: true });
}
