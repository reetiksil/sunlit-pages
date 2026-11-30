import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import type {
  Comment,
  CommentSortOption,
  CommentTargetType,
  ReactionSummary,
  ReactionTargetType,
  ReactionType,
} from "@/types";
import { dataDir, getUserAvatarsByIds } from "@/lib/server/users";
import { supabaseAdmin } from "@/lib/supabase/admin";

interface StoredComment {
  id: string;
  targetType: CommentTargetType;
  targetId: string;
  parentId?: string | null;
  userId: string;
  userName: string;
  content: string;
  createdAt: string;
}

interface EngagementState {
  comments: Record<string, StoredComment[]>; // `${targetType}:${targetId}` -> StoredComment[]
  reactions: Record<string, Record<string, ReactionType>>; // `${targetType}:${targetId}` -> { userId -> "like" | "dislike" }
}

const MAX_COMMENTS_PER_TARGET = 1000;
const MAX_PENDING_OPS = 300;
const FLUSH_DEBOUNCE_MS = 120;

const engagementFile = () => path.join(dataDir(), "engagement.json");

let state: EngagementState | null = null;
let loadPromise: Promise<EngagementState> | null = null;
let mutationQueue: Promise<unknown> = Promise.resolve();
let pendingOps = 0;

let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let activeFlush: Promise<void> | null = null;

function targetKey(targetType: string, targetId: string): string {
  return `${targetType}:${targetId}`;
}

async function load(): Promise<EngagementState> {
  if (state) return state;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const raw = JSON.parse(await fs.readFile(engagementFile(), "utf8")) as Partial<EngagementState>;
      state = {
        comments: raw.comments && typeof raw.comments === "object" ? raw.comments : {},
        reactions: raw.reactions && typeof raw.reactions === "object" ? raw.reactions : {},
      };
    } catch {
      state = { comments: {}, reactions: {} };
    }
    return state;
  })();

  try {
    return await loadPromise;
  } finally {
    loadPromise = null;
  }
}

async function renameWithRetry(src: string, dest: string, attempts = 3): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    try {
      await fs.rename(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === "EPERM" || code === "EBUSY") && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 25 * (i + 1)));
        continue;
      }
      throw err;
    }
  }
}

async function persistSnapshot(): Promise<void> {
  if (!state) return;
  const dir = dataDir();
  const target = engagementFile();
  const tmp = `${target}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;

  try {
    await fs.mkdir(dir, { recursive: true });
    // Take a serialized JSON snapshot synchronously before async disk write
    const payload = JSON.stringify(state);
    await fs.writeFile(tmp, payload, "utf8");
    await renameWithRetry(tmp, target);
  } catch (err) {
    try {
      await fs.unlink(tmp);
    } catch {
      // ignore temp cleanup failure
    }
    console.error("[EngagementStore] Failed to persist snapshot:", err);
  }
}

function runFlushLoop(): Promise<void> {
  if (activeFlush) return activeFlush;

  activeFlush = (async () => {
    try {
      while (dirty) {
        dirty = false;
        await persistSnapshot();
      }
    } finally {
      activeFlush = null;
      if (dirty) {
        void runFlushLoop();
      }
    }
  })();

  return activeFlush;
}

function scheduleFlush(): void {
  dirty = true;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void runFlushLoop();
  }, FLUSH_DEBOUNCE_MS);
}

/** Flush any coalesced pending writes to disk immediately (helpful for tests or shutdown). */
export async function flushEngagementStore(): Promise<void> {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  await runFlushLoop();
}

function mutate<T>(fn: (s: EngagementState) => T): Promise<T> {
  if (pendingOps >= MAX_PENDING_OPS) {
    return Promise.reject(new Error("Service is temporarily busy handling high traffic. Please retry in a moment."));
  }
  pendingOps++;

  const run = mutationQueue.then(async () => {
    const s = await load();
    const result = fn(s);
    scheduleFlush();
    return result;
  });

  mutationQueue = run.catch(() => undefined).finally(() => {
    pendingOps = Math.max(0, pendingOps - 1);
  });

  return run;
}

function computeSummary(
  map: Record<string, ReactionType> | undefined,
  currentUserId?: string | null
): ReactionSummary {
  if (!map) return { likeCount: 0, dislikeCount: 0, userReaction: null };
  let likeCount = 0;
  let dislikeCount = 0;
  for (const val of Object.values(map)) {
    if (val === "like") likeCount++;
    else if (val === "dislike") dislikeCount++;
  }
  const userReaction = currentUserId ? (map[currentUserId] ?? null) : null;
  return { likeCount, dislikeCount, userReaction };
}

interface SupabaseCommentRow {
  id: string;
  target_type: CommentTargetType;
  target_id: string;
  parent_id?: string | null;
  user_id: string;
  user_name: string;
  content: string;
  created_at: string;
}

interface SupabaseReactionRow {
  target_id: string;
  user_id: string;
  reaction: ReactionType;
}

function summarizeReactionRows(
  rows: Array<{ user_id: string; reaction: ReactionType }>,
  currentUserId?: string | null
): ReactionSummary {
  let likeCount = 0;
  let dislikeCount = 0;
  let userReaction: ReactionType | null = null;
  for (const row of rows) {
    if (row.reaction === "like") likeCount++;
    else if (row.reaction === "dislike") dislikeCount++;
    if (currentUserId && row.user_id === currentUserId) {
      userReaction = row.reaction;
    }
  }
  return { likeCount, dislikeCount, userReaction };
}

function mapSupabaseComment(
  row: SupabaseCommentRow,
  summary?: ReactionSummary,
  avatarUrl?: string
): Comment {
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    parentId: row.parent_id ?? null,
    userId: row.user_id,
    userName: row.user_name,
    userAvatarUrl: avatarUrl || undefined,
    content: row.content,
    createdAt: row.created_at,
    likeCount: summary?.likeCount ?? 0,
    dislikeCount: summary?.dislikeCount ?? 0,
    userReaction: summary?.userReaction ?? null,
  };
}

/* ===================================================================== */
/* REACTIONS (LIKE / DISLIKE ON CHAPTERS, COMMENTS & REVIEWS)            */
/* ===================================================================== */

export async function getReactionSummary(
  targetType: ReactionTargetType,
  targetId: string,
  currentUserId?: string | null
): Promise<ReactionSummary> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("reactions")
      .select("user_id, reaction")
      .eq("target_type", targetType)
      .eq("target_id", targetId);
    if (error) {
      console.error("[Supabase] getReactionSummary error:", error.message);
      throw new Error("Could not load reaction counts.");
    }
    return summarizeReactionRows(
      (data ?? []) as Array<{ user_id: string; reaction: ReactionType }>,
      currentUserId
    );
  }

  const s = await load();
  const key = targetKey(targetType, targetId);
  return computeSummary(s.reactions[key], currentUserId);
}

export async function getReactionSummaries(
  targetType: ReactionTargetType,
  targetIds: string[],
  currentUserId?: string | null
): Promise<Record<string, ReactionSummary>> {
  const uniqueIds = Array.from(new Set(targetIds.filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  if (supabaseAdmin) {
    const out: Record<string, ReactionSummary> = {};
    const chunkSize = 200;
    const grouped = new Map<string, Array<{ user_id: string; reaction: ReactionType }>>();

    for (let i = 0; i < uniqueIds.length; i += chunkSize) {
      const chunk = uniqueIds.slice(i, i + chunkSize);
      const { data, error } = await supabaseAdmin
        .from("reactions")
        .select("target_id, user_id, reaction")
        .eq("target_type", targetType)
        .in("target_id", chunk);
      if (error) {
        console.error("[Supabase] getReactionSummaries error:", error.message);
        throw new Error("Could not load reaction counts.");
      }
      for (const row of (data ?? []) as SupabaseReactionRow[]) {
        const list = grouped.get(row.target_id);
        if (list) list.push(row);
        else grouped.set(row.target_id, [row]);
      }
    }

    for (const id of uniqueIds) {
      out[id] = summarizeReactionRows(grouped.get(id) ?? [], currentUserId);
    }
    return out;
  }

  const s = await load();
  const out: Record<string, ReactionSummary> = {};
  for (const id of uniqueIds) {
    out[id] = computeSummary(s.reactions[targetKey(targetType, id)], currentUserId);
  }
  return out;
}

export async function toggleReaction(
  targetType: ReactionTargetType,
  targetId: string,
  userId: string,
  reaction: ReactionType
): Promise<ReactionSummary> {
  if (supabaseAdmin) {
    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from("reactions")
      .select("reaction")
      .eq("target_type", targetType)
      .eq("target_id", targetId)
      .eq("user_id", userId)
      .maybeSingle();

    if (fetchErr) {
      console.error("[Supabase] toggleReaction lookup error:", fetchErr.message);
      throw new Error("Could not update reaction.");
    }

    if (existing && (existing as { reaction: ReactionType }).reaction === reaction) {
      const { error: delErr } = await supabaseAdmin
        .from("reactions")
        .delete()
        .eq("target_type", targetType)
        .eq("target_id", targetId)
        .eq("user_id", userId);
      if (delErr) {
        console.error("[Supabase] toggleReaction delete error:", delErr.message);
        throw new Error("Could not update reaction.");
      }
    } else {
      const { error: upsertErr } = await supabaseAdmin.from("reactions").upsert(
        {
          target_type: targetType,
          target_id: targetId,
          user_id: userId,
          reaction,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "target_type,target_id,user_id" }
      );
      if (upsertErr) {
        console.error("[Supabase] toggleReaction upsert error:", upsertErr.message);
        throw new Error("Could not update reaction.");
      }
    }

    return getReactionSummary(targetType, targetId, userId);
  }

  return mutate((s) => {
    const key = targetKey(targetType, targetId);
    if (!s.reactions[key]) s.reactions[key] = {};
    const userMap = s.reactions[key];

    if (userMap[userId] === reaction) {
      delete userMap[userId];
    } else {
      userMap[userId] = reaction;
    }

    if (Object.keys(userMap).length === 0) {
      delete s.reactions[key];
    }

    return computeSummary(s.reactions[key], userId);
  });
}

/* ===================================================================== */
/* COMMENTS (BOOKS & CHAPTERS)                                           */
/* ===================================================================== */

function sortCommentList(list: Comment[], sort: CommentSortOption): Comment[] {
  const copy = [...list];
  if (sort === "oldest") {
    copy.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    return copy;
  }
  if (sort === "top") {
    copy.sort((a, b) => {
      if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
      const netA = a.likeCount - a.dislikeCount;
      const netB = b.likeCount - b.dislikeCount;
      if (netB !== netA) return netB - netA;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
    return copy;
  }
  copy.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return copy;
}

function paginateThreadsWithReplies(
  allComments: Comment[],
  offset: number,
  limit: number,
  sort: CommentSortOption,
  highlightId?: string
): { comments: Comment[]; total: number; hasMore: boolean } {
  const byId = new Map(allComments.map((c) => [c.id, c]));
  const topLevel: Comment[] = [];
  const repliesByParent = new Map<string, Comment[]>();

  for (const c of allComments) {
    if (c.parentId && byId.has(c.parentId)) {
      const list = repliesByParent.get(c.parentId) ?? [];
      list.push(c);
      repliesByParent.set(c.parentId, list);
    } else {
      topLevel.push(c);
    }
  }

  const sortedTop = sortCommentList(topLevel, sort);
  const selectedTop = sortedTop.slice(offset, offset + limit);
  const includedTopIds = new Set(selectedTop.map((c) => c.id));

  // Ensure a highlighted notification target (and its parent thread if reply) is always included
  if (highlightId) {
    const target = byId.get(highlightId);
    if (target) {
      const rootId = target.parentId && byId.has(target.parentId) ? target.parentId : target.id;
      if (!includedTopIds.has(rootId)) {
        const rootComment = byId.get(rootId);
        if (rootComment) {
          selectedTop.push(rootComment);
          includedTopIds.add(rootId);
        }
      }
    }
  }

  const result: Comment[] = [];
  for (const top of selectedTop) {
    result.push(top);
    const replies = repliesByParent.get(top.id);
    if (replies && replies.length > 0) {
      result.push(...replies);
    }
  }

  const hasMore = offset + Math.min(limit, sortedTop.length - offset) < sortedTop.length;
  return {
    comments: result,
    total: sortedTop.length,
    hasMore,
  };
}

export async function listComments(
  targetType: CommentTargetType,
  targetId: string,
  currentUserId?: string | null,
  options?: { limit?: number; offset?: number; sort?: CommentSortOption; highlightId?: string }
): Promise<{ comments: Comment[]; total: number; hasMore: boolean }> {
  const limit = Math.min(Math.max(options?.limit ?? 25, 1), 100);
  const offset = Math.max(options?.offset ?? 0, 0);
  const sort: CommentSortOption = options?.sort ?? "newest";
  const highlightId = options?.highlightId?.trim() || undefined;

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("comments")
      .select("id, target_type, target_id, parent_id, user_id, user_name, content, created_at")
      .eq("target_type", targetType)
      .eq("target_id", targetId)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[Supabase] listComments error:", error.message);
      throw new Error("Could not load comments.");
    }

    const rows = (data ?? []) as SupabaseCommentRow[];
    const [summaries, avatars] = await Promise.all([
      getReactionSummaries(
        "comment",
        rows.map((r) => r.id),
        currentUserId
      ),
      getUserAvatarsByIds(rows.map((r) => r.user_id)),
    ]);
    const mapped = rows.map((r) => mapSupabaseComment(r, summaries[r.id], avatars[r.user_id]));
    return paginateThreadsWithReplies(mapped, offset, limit, sort, highlightId);
  }

  const s = await load();
  const key = targetKey(targetType, targetId);
  const stored = s.comments[key] ?? [];
  const avatars = await getUserAvatarsByIds(stored.map((c) => c.userId));
  const allEnriched: Comment[] = stored.map((c) => {
    const summary = computeSummary(s.reactions[targetKey("comment", c.id)], currentUserId);
    return {
      ...c,
      userAvatarUrl: avatars[c.userId] || undefined,
      ...summary,
    };
  });

  return paginateThreadsWithReplies(allEnriched, offset, limit, sort, highlightId);
}

/** Count total comments (including replies) per targetId for a given targetType. */
export async function getCommentCountsByTargetIds(
  targetType: CommentTargetType,
  targetIds: string[]
): Promise<Record<string, number>> {
  const uniqueIds = Array.from(new Set(targetIds.filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  if (supabaseAdmin) {
    const out: Record<string, number> = {};
    for (let i = 0; i < uniqueIds.length; i += 200) {
      const { data, error } = await supabaseAdmin
        .from("comments")
        .select("target_id")
        .eq("target_type", targetType)
        .in("target_id", uniqueIds.slice(i, i + 200));
      if (error) {
        console.error("[Supabase] getCommentCountsByTargetIds error:", error.message);
        continue;
      }
      for (const row of (data ?? []) as Array<{ target_id: string }>) {
        out[row.target_id] = (out[row.target_id] ?? 0) + 1;
      }
    }
    return out;
  }

  const s = await load();
  const out: Record<string, number> = {};
  for (const tid of uniqueIds) {
    const list = s.comments[targetKey(targetType, tid)] ?? [];
    if (list.length > 0) out[tid] = list.length;
  }
  return out;
}

/**
 * Paginated lookup of all comments posted by a specific user (used by Admin User Management).
 */
export async function listUserComments(
  userId: string,
  options?: { limit?: number; offset?: number }
): Promise<{ comments: Comment[]; total: number; hasMore: boolean }> {
  const limit = Math.min(Math.max(options?.limit ?? 15, 1), 50);
  const offset = Math.max(options?.offset ?? 0, 0);

  if (supabaseAdmin) {
    const { data, count, error } = await supabaseAdmin
      .from("comments")
      .select("id, target_type, target_id, parent_id, user_id, user_name, content, created_at", {
        count: "exact",
      })
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      console.error("[Supabase] listUserComments error:", error.message);
      throw new Error("Could not load user comments.");
    }

    const rows = (data ?? []) as SupabaseCommentRow[];
    const summaries = await getReactionSummaries(
      "comment",
      rows.map((r) => r.id)
    );
    const total = count ?? rows.length;
    return {
      comments: rows.map((r) => mapSupabaseComment(r, summaries[r.id])),
      total,
      hasMore: offset + rows.length < total,
    };
  }

  const s = await load();
  const allUserComments: StoredComment[] = [];
  for (const list of Object.values(s.comments)) {
    for (const c of list) {
      if (c.userId === userId) allUserComments.push(c);
    }
  }
  allUserComments.sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const total = allUserComments.length;
  const slice = allUserComments.slice(offset, offset + limit);
  const enriched: Comment[] = slice.map((c) => ({
    ...c,
    ...computeSummary(s.reactions[targetKey("comment", c.id)]),
  }));

  return {
    comments: enriched,
    total,
    hasMore: offset + slice.length < total,
  };
}

export async function getCommentById(
  targetType: CommentTargetType,
  targetId: string,
  commentId: string
): Promise<Comment | null> {
  if (supabaseAdmin) {
    const { data } = await supabaseAdmin
      .from("comments")
      .select("id, target_type, target_id, parent_id, user_id, user_name, content, created_at")
      .eq("id", commentId)
      .eq("target_type", targetType)
      .eq("target_id", targetId)
      .maybeSingle();
    return data ? mapSupabaseComment(data as SupabaseCommentRow) : null;
  }

  const s = await load();
  const list = s.comments[targetKey(targetType, targetId)] ?? [];
  const found = list.find((c) => c.id === commentId);
  return found
    ? { ...found, ...computeSummary(s.reactions[targetKey("comment", found.id)]) }
    : null;
}

export async function getUserCommentStats(
  userId: string
): Promise<{ totalComments: number; totalLikes: number; totalDislikes: number }> {
  if (supabaseAdmin) {
    const { data, count, error } = await supabaseAdmin
      .from("comments")
      .select("id", { count: "exact" })
      .eq("user_id", userId);
    if (error) {
      console.error("[Supabase] getUserCommentStats error:", error.message);
      return { totalComments: 0, totalLikes: 0, totalDislikes: 0 };
    }
    const ids = ((data ?? []) as Array<{ id: string }>).map((r) => r.id);
    const summaries = await getReactionSummaries("comment", ids);
    let totalLikes = 0;
    let totalDislikes = 0;
    for (const id of ids) {
      const sum = summaries[id];
      if (sum) {
        totalLikes += sum.likeCount;
        totalDislikes += sum.dislikeCount;
      }
    }
    return { totalComments: count ?? ids.length, totalLikes, totalDislikes };
  }

  const s = await load();
  let totalComments = 0;
  let totalLikes = 0;
  let totalDislikes = 0;
  for (const list of Object.values(s.comments)) {
    for (const c of list) {
      if (c.userId !== userId) continue;
      totalComments += 1;
      const sum = computeSummary(s.reactions[targetKey("comment", c.id)]);
      totalLikes += sum.likeCount;
      totalDislikes += sum.dislikeCount;
    }
  }
  return { totalComments, totalLikes, totalDislikes };
}

export async function listRecentCommentTimestamps(sinceIso: string): Promise<string[]> {
  if (supabaseAdmin) {
    const { data } = await supabaseAdmin
      .from("comments")
      .select("created_at")
      .gte("created_at", sinceIso);
    return ((data ?? []) as Array<{ created_at: string }>).map((r) => r.created_at);
  }
  const s = await load();
  const out: string[] = [];
  for (const list of Object.values(s.comments)) {
    for (const c of list) {
      if (c.createdAt >= sinceIso) out.push(c.createdAt);
    }
  }
  return out;
}

export async function addComment(input: {
  id: string;
  targetType: CommentTargetType;
  targetId: string;
  parentId?: string | null;
  userId: string;
  userName: string;
  content: string;
}): Promise<Comment> {
  const createdAt = new Date().toISOString();
  const parentId = input.parentId ?? null;

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("comments")
      .insert({
        id: input.id,
        target_type: input.targetType,
        target_id: input.targetId,
        parent_id: parentId,
        user_id: input.userId,
        user_name: input.userName,
        content: input.content,
        created_at: createdAt,
      })
      .select("id, target_type, target_id, parent_id, user_id, user_name, content, created_at")
      .single();

    if (error || !data) {
      console.error("[Supabase] addComment error:", error?.message);
      throw new Error("Could not save comment.");
    }
    return mapSupabaseComment(data as SupabaseCommentRow);
  }

  return mutate((s) => {
    const key = targetKey(input.targetType, input.targetId);
    if (!s.comments[key]) s.comments[key] = [];

    const record: StoredComment = {
      id: input.id,
      targetType: input.targetType,
      targetId: input.targetId,
      parentId,
      userId: input.userId,
      userName: input.userName,
      content: input.content,
      createdAt,
    };

    const list = s.comments[key];
    list.unshift(record);

    // Prevent unbounded growth over prolonged traffic
    if (list.length > MAX_COMMENTS_PER_TARGET) {
      const removed = list.splice(MAX_COMMENTS_PER_TARGET);
      for (const old of removed) {
        delete s.reactions[targetKey("comment", old.id)];
      }
    }

    return {
      ...record,
      likeCount: 0,
      dislikeCount: 0,
      userReaction: null,
    };
  });
}

export async function updateComment(
  targetType: CommentTargetType,
  targetId: string,
  commentId: string,
  requesterId: string,
  content: string
): Promise<{ status: "updated"; comment: Comment } | { status: "not_found" } | { status: "forbidden" }> {
  if (supabaseAdmin) {
    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from("comments")
      .select("id, user_id")
      .eq("id", commentId)
      .eq("target_type", targetType)
      .eq("target_id", targetId)
      .maybeSingle();

    if (fetchErr) {
      console.error("[Supabase] updateComment lookup error:", fetchErr.message);
      throw new Error("Could not update comment.");
    }
    if (!existing) return { status: "not_found" };
    if ((existing as { user_id: string }).user_id !== requesterId) {
      return { status: "forbidden" };
    }

    const { data, error } = await supabaseAdmin
      .from("comments")
      .update({ content })
      .eq("id", commentId)
      .select("id, target_type, target_id, parent_id, user_id, user_name, content, created_at")
      .single();

    if (error || !data) {
      console.error("[Supabase] updateComment error:", error?.message);
      throw new Error("Could not update comment.");
    }

    const summary = await getReactionSummary("comment", commentId, requesterId);
    return { status: "updated", comment: mapSupabaseComment(data as SupabaseCommentRow, summary) };
  }

  return mutate((s) => {
    const key = targetKey(targetType, targetId);
    const list = s.comments[key];
    if (!list) return { status: "not_found" };

    const item = list.find((c) => c.id === commentId);
    if (!item) return { status: "not_found" };
    if (item.userId !== requesterId) return { status: "forbidden" };

    item.content = content;
    const summary = computeSummary(s.reactions[targetKey("comment", commentId)], requesterId);
    return { status: "updated", comment: { ...item, ...summary } };
  });
}

export async function deleteComment(
  targetType: CommentTargetType,
  targetId: string,
  commentId: string,
  requesterId: string,
  isAdmin: boolean
): Promise<"deleted" | "not_found" | "forbidden"> {
  if (supabaseAdmin) {
    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from("comments")
      .select("id, user_id")
      .eq("id", commentId)
      .eq("target_type", targetType)
      .eq("target_id", targetId)
      .maybeSingle();

    if (fetchErr) {
      console.error("[Supabase] deleteComment lookup error:", fetchErr.message);
      throw new Error("Could not delete comment.");
    }
    if (!existing) return "not_found";
    if ((existing as { user_id: string }).user_id !== requesterId && !isAdmin) {
      return "forbidden";
    }

    // Collect direct replies so deleting a parent doesn't orphan child replies
    const { data: childRows } = await supabaseAdmin
      .from("comments")
      .select("id")
      .eq("parent_id", commentId);
    const idsToDelete = [commentId, ...((childRows ?? []) as Array<{ id: string }>).map((r) => r.id)];

    // Clean up associated reactions and delete the comment(s)
    await supabaseAdmin
      .from("reactions")
      .delete()
      .eq("target_type", "comment")
      .in("target_id", idsToDelete);

    const { error: delErr } = await supabaseAdmin
      .from("comments")
      .delete()
      .in("id", idsToDelete);

    if (delErr) {
      console.error("[Supabase] deleteComment error:", delErr.message);
      throw new Error("Could not delete comment.");
    }
    return "deleted";
  }

  return mutate((s) => {
    const key = targetKey(targetType, targetId);
    const list = s.comments[key];
    if (!list) return "not_found";

    const idx = list.findIndex((c) => c.id === commentId);
    if (idx < 0) return "not_found";

    if (list[idx].userId !== requesterId && !isAdmin) {
      return "forbidden";
    }

    const removedIds = new Set<string>([commentId]);
    for (const item of list) {
      if (item.parentId === commentId) removedIds.add(item.id);
    }

    s.comments[key] = list.filter((c) => !removedIds.has(c.id));
    for (const removedId of removedIds) {
      delete s.reactions[targetKey("comment", removedId)];
    }
    if (s.comments[key].length === 0) {
      delete s.comments[key];
    }

    return "deleted";
  });
}

/** Remove all comments and reactions linked to deleted books, chapters, or reviews. */
export async function deleteEngagementForTargets(
  targetType: CommentTargetType | "review",
  targetIds: string[]
): Promise<void> {
  const uniqueIds = Array.from(new Set(targetIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  if (supabaseAdmin) {
    if (targetType === "book" || targetType === "chapter" || targetType === "announcement") {
      for (let i = 0; i < uniqueIds.length; i += 200) {
        const chunk = uniqueIds.slice(i, i + 200);
        const { data: cRows } = await supabaseAdmin
          .from("comments")
          .select("id")
          .eq("target_type", targetType)
          .in("target_id", chunk);
        const commentIds = ((cRows ?? []) as Array<{ id: string }>).map((r) => r.id);
        for (let j = 0; j < commentIds.length; j += 200) {
          await supabaseAdmin
            .from("reactions")
            .delete()
            .eq("target_type", "comment")
            .in("target_id", commentIds.slice(j, j + 200));
        }
        await supabaseAdmin
          .from("comments")
          .delete()
          .eq("target_type", targetType)
          .in("target_id", chunk);
      }
    }

    if (targetType === "chapter" || targetType === "review") {
      for (let i = 0; i < uniqueIds.length; i += 200) {
        await supabaseAdmin
          .from("reactions")
          .delete()
          .eq("target_type", targetType)
          .in("target_id", uniqueIds.slice(i, i + 200));
      }
    }
    return;
  }

  await mutate((s) => {
    for (const tid of uniqueIds) {
      const key = targetKey(targetType, tid);
      if (targetType === "book" || targetType === "chapter" || targetType === "announcement") {
        const comments = s.comments[key] ?? [];
        for (const c of comments) {
          delete s.reactions[targetKey("comment", c.id)];
        }
        delete s.comments[key];
      }
      delete s.reactions[key];
    }
  });
}

/** Reset cached in-memory state (used for isolated tests). */
export function _resetEngagementStoreForTests(): void {
  state = null;
  loadPromise = null;
  mutationQueue = Promise.resolve();
  pendingOps = 0;
  dirty = false;
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}
