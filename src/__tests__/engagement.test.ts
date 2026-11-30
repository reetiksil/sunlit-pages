import { describe, it, expect, beforeEach, afterAll } from "vitest";
import os from "os";
import path from "path";
import { promises as fs } from "fs";
import {
  _resetEngagementStoreForTests,
  addComment,
  deleteComment,
  deleteEngagementForTargets,
  flushEngagementStore,
  getReactionSummaries,
  getReactionSummary,
  getUserCommentStats,
  listComments,
  listUserComments,
  toggleReaction,
  updateComment,
} from "@/lib/server/engagement";
import { postgrestQuote } from "@/lib/supabase/admin";
import { rateLimitCheck } from "@/lib/server/rateLimit";
import { formatMentionHandle } from "@/lib/utils";
import {
  createAnnouncement,
  deleteAnnouncement,
  listAnnouncements,
  updateAnnouncement,
} from "@/lib/server/announcements";
import {
  getSeenAnnouncementIds,
  markAnnouncementsSeen,
} from "@/lib/server/announcementReads";
import {
  createCommentReport,
  deleteCommentReport,
  listCommentReports,
  updateCommentReportStatus,
} from "@/lib/server/commentReports";

const tempDir = path.join(os.tmpdir(), `sunlit-engagement-test-${Date.now()}`);

describe("Engagement Store (Comments, Likes/Dislikes, Concurrency & Rate Limits)", () => {
  beforeEach(async () => {
    process.env.DATA_DIR = tempDir;
    _resetEngagementStoreForTests();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    _resetEngagementStoreForTests();
    await fs.rm(tempDir, { recursive: true, force: true });
    delete process.env.DATA_DIR;
  });

  it("supports book and chapter comments with pagination", async () => {
    await addComment({
      id: "c1",
      targetType: "book",
      targetId: "book-1",
      userId: "u1",
      userName: "Alice",
      content: "First comment on this book!",
    });
    await addComment({
      id: "c2",
      targetType: "book",
      targetId: "book-1",
      userId: "u2",
      userName: "Bob",
      content: "Second comment on this book!",
    });
    await addComment({
      id: "c3",
      targetType: "chapter",
      targetId: "ch-1",
      userId: "u1",
      userName: "Alice",
      content: "Great chapter ending.",
    });

    const page1 = await listComments("book", "book-1", "u1", { limit: 1, offset: 0 });
    expect(page1.total).toBe(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.comments).toHaveLength(1);
    expect(page1.comments[0].id).toBe("c2");

    const chList = await listComments("chapter", "ch-1");
    expect(chList.total).toBe(1);
    expect(chList.comments[0].content).toBe("Great chapter ending.");
  });

  it("handles like/dislike toggling and switching cleanly across chapters, comments, and reviews", async () => {
    // User 1 likes chapter 1
    let sum = await toggleReaction("chapter", "ch-1", "u1", "like");
    expect(sum).toEqual({ likeCount: 1, dislikeCount: 0, userReaction: "like" });

    // User 1 switches to dislike
    sum = await toggleReaction("chapter", "ch-1", "u1", "dislike");
    expect(sum).toEqual({ likeCount: 0, dislikeCount: 1, userReaction: "dislike" });

    // User 2 likes the same chapter
    const sumU2 = await toggleReaction("chapter", "ch-1", "u2", "like");
    expect(sumU2).toEqual({ likeCount: 1, dislikeCount: 1, userReaction: "like" });

    // Clicking like again removes user 2's like
    const sumRemoved = await toggleReaction("chapter", "ch-1", "u2", "like");
    expect(sumRemoved).toEqual({ likeCount: 0, dislikeCount: 1, userReaction: null });

    // Works on reviews & comments too
    await toggleReaction("review", "rev-1", "u1", "like");
    await toggleReaction("comment", "c1", "u1", "dislike");
    const reviewSummary = await getReactionSummary("review", "rev-1", "u1");
    expect(reviewSummary).toEqual({ likeCount: 1, dislikeCount: 0, userReaction: "like" });

    const batch = await getReactionSummaries("comment", ["c1", "missing"], "u1");
    expect(batch["c1"]).toEqual({ likeCount: 0, dislikeCount: 1, userReaction: "dislike" });
    expect(batch["missing"]).toEqual({ likeCount: 0, dislikeCount: 0, userReaction: null });
  });

  it("survives high concurrency burst of simultaneous comments and reactions without crashing or dropping writes", async () => {
    const commentJobs = Array.from({ length: 80 }, (_, idx) =>
      addComment({
        id: `burst-c-${idx}`,
        targetType: "book",
        targetId: "book-burst",
        userId: `user-${idx % 20}`,
        userName: `Reader ${idx % 20}`,
        content: `Concurrent comment payload #${idx}`,
      })
    );

    const reactionJobs = Array.from({ length: 80 }, (_, idx) =>
      toggleReaction("chapter", "ch-burst", `user-${idx}`, idx % 2 === 0 ? "like" : "dislike")
    );

    await Promise.all([...commentJobs, ...reactionJobs]);
    await flushEngagementStore();

    const stored = await listComments("book", "book-burst", null, { limit: 100, offset: 0 });
    expect(stored.total).toBe(80);
    expect(stored.comments).toHaveLength(80);

    const chSummary = await getReactionSummary("chapter", "ch-burst");
    expect(chSummary.likeCount).toBe(40);
    expect(chSummary.dislikeCount).toBe(40);
  });

  it("enforces owner/admin checks on delete and cleans up orphaned reactions", async () => {
    await addComment({
      id: "c-del",
      targetType: "book",
      targetId: "book-2",
      userId: "author-1",
      userName: "Author",
      content: "Comment to remove",
    });
    await toggleReaction("comment", "c-del", "user-x", "like");

    const forbidden = await deleteComment("book", "book-2", "c-del", "stranger", false);
    expect(forbidden).toBe("forbidden");

    const ok = await deleteComment("book", "book-2", "c-del", "author-1", false);
    expect(ok).toBe("deleted");

    const reactionsAfter = await getReactionSummary("comment", "c-del");
    expect(reactionsAfter.likeCount).toBe(0);
  });

  it("enforces comment rate limiting with retryAfter seconds", () => {
    const key = `test-limit-${Date.now()}`;
    expect(rateLimitCheck(key, 3, 60_000).allowed).toBe(true);
    expect(rateLimitCheck(key, 3, 60_000).allowed).toBe(true);
    expect(rateLimitCheck(key, 3, 60_000).allowed).toBe(true);

    const blocked = rateLimitCheck(key, 3, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
  });

  it("lists paginated comments for a specific user across books and chapters with reaction counts", async () => {
    await addComment({
      id: "uc-1",
      targetType: "book",
      targetId: "book-a",
      userId: "target-user",
      userName: "Target",
      content: "Book comment 1",
    });
    await new Promise((r) => setTimeout(r, 5));
    await addComment({
      id: "uc-2",
      targetType: "chapter",
      targetId: "ch-a-1",
      userId: "target-user",
      userName: "Target",
      content: "Chapter comment 2",
    });
    await addComment({
      id: "uc-3",
      targetType: "book",
      targetId: "book-b",
      userId: "other-user",
      userName: "Other",
      content: "Should not appear",
    });
    await toggleReaction("comment", "uc-2", "reader-1", "like");

    const page1 = await listUserComments("target-user", { limit: 1, offset: 0 });
    expect(page1.total).toBe(2);
    expect(page1.hasMore).toBe(true);
    expect(page1.comments).toHaveLength(1);
    expect(page1.comments[0].id).toBe("uc-2");
    expect(page1.comments[0].likeCount).toBe(1);

    const page2 = await listUserComments("target-user", { limit: 1, offset: 1 });
    expect(page2.total).toBe(2);
    expect(page2.hasMore).toBe(false);
    expect(page2.comments).toHaveLength(1);
    expect(page2.comments[0].id).toBe("uc-1");
  });

  it("cascades deleteComment to child replies and cleans up target engagement", async () => {
    await addComment({
      id: "parent-1",
      targetType: "chapter",
      targetId: "ch-del-1",
      userId: "u1",
      userName: "Alice",
      content: "Parent note",
    });
    await addComment({
      id: "reply-1",
      targetType: "chapter",
      targetId: "ch-del-1",
      parentId: "parent-1",
      userId: "u2",
      userName: "Bob",
      content: "Child reply",
    });
    await toggleReaction("comment", "reply-1", "u1", "like");
    await toggleReaction("chapter", "ch-del-1", "u1", "like");

    const delOutcome = await deleteComment("chapter", "ch-del-1", "parent-1", "u1", false);
    expect(delOutcome).toBe("deleted");

    const remaining = await listComments("chapter", "ch-del-1");
    expect(remaining.total).toBe(0);
    expect((await getReactionSummary("comment", "reply-1")).likeCount).toBe(0);

    await addComment({
      id: "ch-c1",
      targetType: "chapter",
      targetId: "ch-del-1",
      userId: "u1",
      userName: "Alice",
      content: "Remaining chapter note",
    });
    await toggleReaction("comment", "ch-c1", "u2", "dislike");
    await deleteEngagementForTargets("chapter", ["ch-del-1"]);
    expect((await listComments("chapter", "ch-del-1")).total).toBe(0);
    expect((await getReactionSummary("chapter", "ch-del-1")).likeCount).toBe(0);
    expect((await getReactionSummary("comment", "ch-c1")).dislikeCount).toBe(0);
  });

  it("aggregates user comment likes/dislikes across more than 50 comments", async () => {
    for (let i = 0; i < 55; i++) {
      const id = `bulk-c-${i}`;
      await addComment({
        id,
        targetType: "book",
        targetId: "book-bulk",
        userId: "prolific-user",
        userName: "Prolific",
        content: `Comment #${i}`,
      });
      await toggleReaction("comment", id, "voter-1", i % 2 === 0 ? "like" : "dislike");
    }

    const stats = await getUserCommentStats("prolific-user");
    expect(stats.totalComments).toBe(55);
    expect(stats.totalLikes).toBe(28);
    expect(stats.totalDislikes).toBe(27);
  });

  it("quotes PostgREST filter values safely for emails and slugs", () => {
    expect(postgrestQuote("user+test@example.com")).toBe('"user+test@example.com"');
    expect(postgrestQuote('a,"b"(c)\\d')).toBe('"a,\\"b\\"(c)\\\\d"');
  });

  it("enforces owner-only comment editing and formats @FirstLast mention handles", async () => {
    await addComment({
      id: "edit-1",
      targetType: "book",
      targetId: "book-edit",
      userId: "owner-1",
      userName: "Reetik Sil",
      content: "Original text",
    });

    const denied = await updateComment("book", "book-edit", "edit-1", "other-or-admin", "Tampered");
    expect(denied.status).toBe("forbidden");

    const updated = await updateComment("book", "book-edit", "edit-1", "owner-1", "Updated text");
    expect(updated.status).toBe("updated");
    if (updated.status === "updated") {
      expect(updated.comment.content).toBe("Updated text");
    }

    expect(formatMentionHandle("Reetik Sil")).toBe("ReetikSil");
    expect(formatMentionHandle("  Mary Jane Watson ")).toBe("MaryJaneWatson");
  });

  it("supports book reactions, top/oldest/newest comment sorting, and highlightId lookup", async () => {
    const bookLike = await toggleReaction("book", "book-99", "u1", "like");
    expect(bookLike).toEqual({ likeCount: 1, dislikeCount: 0, userReaction: "like" });

    await addComment({
      id: "s-1",
      targetType: "book",
      targetId: "book-sort",
      userId: "u1",
      userName: "First User",
      content: "Oldest comment",
    });
    await new Promise((r) => setTimeout(r, 5));
    await addComment({
      id: "s-2",
      targetType: "book",
      targetId: "book-sort",
      userId: "u2",
      userName: "Second User",
      content: "Most liked middle comment",
    });
    await new Promise((r) => setTimeout(r, 5));
    await addComment({
      id: "s-3",
      targetType: "book",
      targetId: "book-sort",
      userId: "u3",
      userName: "Third User",
      content: "Newest comment",
    });
    await toggleReaction("comment", "s-2", "u1", "like");
    await toggleReaction("comment", "s-2", "u3", "like");

    const topPage = await listComments("book", "book-sort", null, { limit: 1, offset: 0, sort: "top" });
    expect(topPage.comments[0].id).toBe("s-2");
    expect(topPage.comments[0].likeCount).toBe(2);

    const oldestPage = await listComments("book", "book-sort", null, { limit: 1, offset: 0, sort: "oldest" });
    expect(oldestPage.comments[0].id).toBe("s-1");

    const newestWithHighlight = await listComments("book", "book-sort", null, {
      limit: 1,
      offset: 0,
      sort: "newest",
      highlightId: "s-1",
    });
    expect(newestWithHighlight.comments.map((c) => c.id)).toContain("s-3");
    expect(newestWithHighlight.comments.map((c) => c.id)).toContain("s-1");
  });

  it("creates, pins, updates, lists, and deletes site announcements", async () => {
    const a1 = await createAnnouncement({
      title: "Maintenance Window",
      message: "Brief maintenance tonight.",
      priority: "maintenance",
      pinned: true,
      authorId: "admin-1",
      authorName: "Head Curator",
    });
    const list1 = await listAnnouncements();
    expect(list1.length).toBe(1);
    expect(list1[0].title).toBe("Maintenance Window");
    expect(list1[0].pinned).toBe(true);

    const updated = await updateAnnouncement(a1.id, { pinned: false, priority: "info" });
    expect(updated?.pinned).toBe(false);
    expect(updated?.priority).toBe("info");

    expect(await deleteAnnouncement(a1.id)).toBe(true);
    expect(await listAnnouncements()).toHaveLength(0);
  });

  it("creates comment reports, blocks duplicates per reporter, updates status, and deletes reports", async () => {
    const created = await createCommentReport({
      commentId: "cmt-101",
      targetType: "chapter",
      targetId: "ch-1",
      commentAuthorId: "user-author",
      commentAuthorName: "Reader One",
      commentExcerpt: "Spoiler alert near the ending",
      reporterId: "user-reporter",
      reporterName: "Reader Two",
      reason: "spoilers",
      details: "Needs spoiler warning",
    });

    expect(created.status).toBe("open");
    expect(created.reason).toBe("spoilers");

    await expect(
      createCommentReport({
        commentId: "cmt-101",
        targetType: "chapter",
        targetId: "ch-1",
        commentAuthorId: "user-author",
        commentAuthorName: "Reader One",
        commentExcerpt: "Spoiler alert near the ending",
        reporterId: "user-reporter",
        reporterName: "Reader Two",
        reason: "spam",
      })
    ).rejects.toThrow("You have already reported this comment.");

    const listed = await listCommentReports();
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe(created.id);

    const resolved = await updateCommentReportStatus(created.id, "resolved");
    expect(resolved?.status).toBe("resolved");

    expect(await deleteCommentReport(created.id)).toBe(true);
    expect(await listCommentReports()).toHaveLength(0);
  });

  it("tracks feature announcement replies, one-time read receipts, and cascading cleanup", async () => {
    const featureAnn = await createAnnouncement({
      title: "Dark Sepia Reader Mode",
      message: "Try the new paper theme inside any chapter.",
      priority: "feature",
      pinned: false,
      authorId: "admin-1",
      authorName: "Head Curator",
    });

    await addComment({
      id: "ann-cmt-1",
      targetType: "announcement",
      targetId: featureAnn.id,
      userId: "reader-1",
      userName: "Reader One",
      content: "Love the new feature!",
    });
    await addComment({
      id: "ann-cmt-2",
      targetType: "announcement",
      targetId: featureAnn.id,
      parentId: "ann-cmt-1",
      userId: "admin-1",
      userName: "Head Curator",
      content: "Glad you enjoy it @ReaderOne!",
    });
    await flushEngagementStore();

    const listWithReplies = await listAnnouncements();
    expect(listWithReplies).toHaveLength(1);
    expect(listWithReplies[0].priority).toBe("feature");
    expect(listWithReplies[0].replyCount).toBe(2);

    const thread = await listComments("announcement", featureAnn.id, "reader-1");
    expect(thread.comments).toHaveLength(2);

    expect(await getSeenAnnouncementIds("reader-1")).toEqual([]);
    const seenOnce = await markAnnouncementsSeen("reader-1", [featureAnn.id, featureAnn.id]);
    expect(seenOnce).toEqual([featureAnn.id]);
    expect(await getSeenAnnouncementIds("reader-1")).toEqual([featureAnn.id]);

    expect(await deleteAnnouncement(featureAnn.id)).toBe(true);
    expect(await getSeenAnnouncementIds("reader-1")).toEqual([]);
    const afterDeleteComments = await listComments("announcement", featureAnn.id, null);
    expect(afterDeleteComments.comments).toHaveLength(0);
  });
});
