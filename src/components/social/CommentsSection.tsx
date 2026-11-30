"use client";

import React, { Suspense, useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MessageSquare, Send, Trash2, Edit3, Lock, Loader2, User as UserIcon, AlertTriangle, Ban, Reply, Flag } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { banUser, deleteComment, editComment, getComments, postComment, reportComment, warnUser } from "@/services/api";
import { formatMentionHandle } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";
import { ReactionButtons } from "@/components/social/ReactionButtons";
import type { Comment, CommentReportReason, CommentSortOption, CommentTargetType } from "@/types";

const REPORT_REASONS: { value: CommentReportReason; label: string }[] = [
  { value: "spam", label: "Spam or unwanted promotion" },
  { value: "harassment", label: "Harassment or disrespect" },
  { value: "spoilers", label: "Unmarked plot spoilers" },
  { value: "inappropriate", label: "Inappropriate or abusive content" },
  { value: "other", label: "Other issue" },
];

interface DeepLinkTarget {
  commentId?: string;
  findUser?: string;
  findText?: string;
  scrollToSection: boolean;
}

function readDeepLinkFromLocation(): DeepLinkTarget {
  if (typeof window === "undefined") {
    return { scrollToSection: false };
  }
  const sp = new URLSearchParams(window.location.search);
  const fromQuery = sp.get("comment")?.trim();
  const hash = window.location.hash;
  const fromHash = hash.startsWith("#comment-") ? hash.slice("#comment-".length).trim() : "";
  const commentId = (fromQuery || fromHash || "").trim() || undefined;
  const findUser = sp.get("findUser")?.trim() || undefined;
  const findText = sp.get("findText")?.trim() || undefined;
  const scrollToSection = hash === "#comments-section";
  return { commentId, findUser, findText, scrollToSection };
}

function computeCenteredScrollTop(el: HTMLElement): number {
  const rect = el.getBoundingClientRect();
  const headerOffset = 104;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const desiredTop =
    window.scrollY +
    rect.top -
    Math.max(headerOffset, (window.innerHeight - Math.min(rect.height, window.innerHeight * 0.55)) / 2);
  return Math.min(maxScroll, Math.max(0, desiredTop));
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Single continuous cubic-eased rAF scroll toward `el`. Dynamically tracks minor
 * height adjustments mid-flight without cancelling/restarting native smooth scroll.
 */
function smoothScrollToElement(el: HTMLElement): () => void {
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const root = document.documentElement;
  const prevBehavior = root.style.scrollBehavior;

  if (reducedMotion) {
    root.style.scrollBehavior = "auto";
    window.scrollTo(0, computeCenteredScrollTop(el));
    root.style.scrollBehavior = prevBehavior;
    return () => undefined;
  }

  let rafId = 0;
  let cancelled = false;
  const startY = window.scrollY;
  const initialTargetY = computeCenteredScrollTop(el);
  const distance = Math.abs(initialTargetY - startY);
  if (distance < 12) return () => undefined;

  const duration = Math.min(820, Math.max(420, Math.round(distance * 0.28 + 320)));
  let startTime: number | null = null;
  root.style.scrollBehavior = "auto";

  const cleanup = () => {
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
    root.style.scrollBehavior = prevBehavior;
    window.removeEventListener("wheel", cleanup);
    window.removeEventListener("touchstart", cleanup);
    window.removeEventListener("pointerdown", cleanup);
  };

  window.addEventListener("wheel", cleanup, { passive: true, once: true });
  window.addEventListener("touchstart", cleanup, { passive: true, once: true });
  window.addEventListener("pointerdown", cleanup, { passive: true, once: true });

  const step = (now: number) => {
    if (cancelled) return;
    if (startTime === null) startTime = now;
    const progress = Math.min(1, (now - startTime) / duration);
    const liveTargetY = computeCenteredScrollTop(el);
    const nextY = startY + (liveTargetY - startY) * easeInOutCubic(progress);
    window.scrollTo(0, nextY);
    if (progress < 1) {
      rafId = requestAnimationFrame(step);
    } else {
      cleanup();
    }
  };

  rafId = requestAnimationFrame(step);
  return cleanup;
}

function CommentsUrlSync({ onUrlChange }: { onUrlChange: (target: DeepLinkTarget) => void }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams.toString();
  const prevKeyRef = useRef<string | null>(null);
  const callbackRef = useRef(onUrlChange);
  callbackRef.current = onUrlChange;

  useEffect(() => {
    const nextKey = `${pathname}?${searchKey}`;
    if (prevKeyRef.current !== null && prevKeyRef.current !== nextKey) {
      callbackRef.current(readDeepLinkFromLocation());
    }
    prevKeyRef.current = nextKey;
  }, [pathname, searchKey]);

  return null;
}

interface CommentsSectionProps {
  targetType: CommentTargetType;
  targetId: string;
  heading?: string;
  variant?: "default" | "reader";
}

const PAGE_LIMIT = 20;

export function CommentsSection({
  targetType,
  targetId,
  heading,
  variant = "default",
}: CommentsSectionProps) {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();

  const [content, setContent] = useState("");
  const [replyingTo, setReplyingTo] = useState<Comment | null>(null);
  const [replyContent, setReplyContent] = useState("");
  const [editingComment, setEditingComment] = useState<Comment | null>(null);
  const [editContent, setEditContent] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [modNotice, setModNotice] = useState<string | null>(null);
  const [extraComments, setExtraComments] = useState<Comment[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [sort, setSort] = useState<CommentSortOption>("newest");
  const [deepLink, setDeepLink] = useState<DeepLinkTarget>(() => readDeepLinkFromLocation());
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [reportingCommentId, setReportingCommentId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState<CommentReportReason>("spam");
  const [reportDetails, setReportDetails] = useState("");
  const scrolledForKeyRef = useRef<string | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);

  const highlightTargetId = deepLink.commentId;

  // Detect notification deep-link (?comment=<id>, #comment-<id>, legacy ?findText=, or #comments-section)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const detectOnEvent = () => {
      scrolledForKeyRef.current = null;
      setDeepLink(readDeepLinkFromLocation());
    };
    setDeepLink(readDeepLinkFromLocation());
    window.addEventListener("hashchange", detectOnEvent);
    window.addEventListener("popstate", detectOnEvent);
    return () => {
      window.removeEventListener("hashchange", detectOnEvent);
      window.removeEventListener("popstate", detectOnEvent);
    };
  }, [targetType, targetId]);

  // Reset paginated list & inline forms if target, sort, or signed-in user changes
  useEffect(() => {
    setExtraComments([]);
    setEditingComment(null);
    setReplyingTo(null);
    setErrorMsg(null);
  }, [targetType, targetId, user?.id, sort]);

  const queryKey = ["comments", targetType, targetId, user?.id ?? "guest", sort, highlightTargetId ?? ""];

  const { data, isLoading } = useQuery({
    queryKey,
    enabled: !!targetId,
    queryFn: () => getComments(targetType, targetId, 0, PAGE_LIMIT, sort, highlightTargetId),
  });

  const postMutation = useMutation({
    mutationFn: ({ text, parentId }: { text: string; parentId?: string | null }) =>
      postComment(targetType, targetId, text, parentId),
    onSuccess: (created, vars) => {
      if (vars.parentId) {
        setReplyContent("");
        setReplyingTo(null);
      } else {
        setContent("");
      }
      setErrorMsg(null);
      setExtraComments([]);
      queryClient.setQueryData<{ comments: Comment[]; total: number; hasMore: boolean }>(
        queryKey,
        (old) => {
          if (!old) return { comments: [created], total: 1, hasMore: false };
          return {
            comments: [created, ...old.comments],
            total: old.total + 1,
            hasMore: old.hasMore,
          };
        }
      );
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      queryClient.invalidateQueries({ queryKey: ["user-notifications"] });
      if (targetType === "announcement") {
        queryClient.invalidateQueries({ queryKey: ["announcements"] });
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Could not post comment.");
    },
  });

  const editMutation = useMutation({
    mutationFn: ({ commentId, text }: { commentId: string; text: string }) =>
      editComment(targetType, targetId, commentId, text),
    onSuccess: (updated) => {
      setEditingComment(null);
      setEditContent("");
      setErrorMsg(null);
      setExtraComments((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
      queryClient.setQueryData<{ comments: Comment[]; total: number; hasMore: boolean }>(
        queryKey,
        (old) =>
          old
            ? {
                ...old,
                comments: old.comments.map((c) => (c.id === updated.id ? updated : c)),
              }
            : old
      );
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Could not update comment.");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (commentId: string) => deleteComment(targetType, targetId, commentId),
    onSuccess: (_res, deletedId) => {
      setExtraComments((prev) => prev.filter((c) => c.id !== deletedId && c.parentId !== deletedId));
      queryClient.invalidateQueries({ queryKey: ["comments", targetType, targetId] });
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      if (targetType === "announcement") {
        queryClient.invalidateQueries({ queryKey: ["announcements"] });
      }
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Could not delete comment.");
    },
  });

  const warnMutation = useMutation({
    mutationFn: (c: Comment) => warnUser(c.userId),
    onSuccess: (res, c) => {
      setErrorMsg(null);
      const count = res.user.warnings ?? 0;
      setModNotice(
        res.autoBanned
          ? `Warning ${count}/3 issued to ${c.userName}. They have been automatically banned.`
          : `Warning ${count}/3 issued to ${c.userName}.`
      );
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Could not warn user.");
    },
  });

  const banMutation = useMutation({
    mutationFn: (c: Comment) => banUser(c.userId, true),
    onSuccess: (_res, c) => {
      setErrorMsg(null);
      setModNotice(`${c.userName} has been banned from the community.`);
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : "Could not ban user.");
    },
  });

  const handleLoadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await getComments(
        targetType,
        targetId,
        loadedTopCount,
        PAGE_LIMIT,
        sort,
        highlightTargetId
      );
      setExtraComments((prev) => {
        const seen = new Set([
          ...(data?.comments.map((c) => c.id) ?? []),
          ...prev.map((c) => c.id),
        ]);
        const uniqueNext = next.comments.filter((c) => !seen.has(c.id));
        return [...prev, ...uniqueNext];
      });
    } catch {
      setErrorMsg("Could not load older comments right now.");
    } finally {
      setLoadingMore(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = content.trim();
    if (!trimmed || postMutation.isPending) return;
    setErrorMsg(null);
    postMutation.mutate({ text: trimmed });
  };

  const handleReplySubmit = (e: React.FormEvent, parentId: string) => {
    e.preventDefault();
    const trimmed = replyContent.trim();
    if (!trimmed || postMutation.isPending) return;
    setErrorMsg(null);
    postMutation.mutate({ text: trimmed, parentId });
  };

  const handleEditSubmit = (e: React.FormEvent, commentId: string) => {
    e.preventDefault();
    const trimmed = editContent.trim();
    if (trimmed.length < 2 || editMutation.isPending) return;
    setErrorMsg(null);
    editMutation.mutate({ commentId, text: trimmed });
  };

  const combinedComments = useMemo(
    () => [...(data?.comments ?? []), ...extraComments],
    [data?.comments, extraComments]
  );
  const topLevelIds = new Set(combinedComments.filter((c) => !c.parentId).map((c) => c.id));
  const repliesByParent = new Map<string, Comment[]>();
  const topLevelComments: Comment[] = [];
  for (const c of combinedComments) {
    if (c.parentId && topLevelIds.has(c.parentId)) {
      const list = repliesByParent.get(c.parentId) ?? [];
      list.push(c);
      repliesByParent.set(c.parentId, list);
    } else {
      topLevelComments.push(c);
    }
  }
  const renderCommentText = (text: string) => {
    const parts = text.split(/(@[a-zA-Z0-9._-]{2,40})/g);
    return parts.map((part, idx) =>
      part.startsWith("@") ? (
        <span key={idx} className="font-semibold text-primary">
          {part}
        </span>
      ) : (
        <React.Fragment key={idx}>{part}</React.Fragment>
      )
    );
  };
  const reportMutation = useMutation({
    mutationFn: (payload: { commentId: string; reason: CommentReportReason; details: string }) =>
      reportComment({
        targetType,
        targetId,
        commentId: payload.commentId,
        reason: payload.reason,
        details: payload.details.trim() || undefined,
      }),
    onSuccess: (res) => {
      setReportingCommentId(null);
      setReportDetails("");
      setReportReason("spam");
      setErrorMsg(null);
      setModNotice(res.message || "Comment reported to the moderators.");
    },
    onError: (err: Error) => {
      setErrorMsg(err.message || "Could not submit report.");
    },
  });

  const totalCount = data?.total ?? combinedComments.length;
  const loadedTopCount = topLevelComments.filter((c) => !c.parentId).length;
  const canLoadMore = loadedTopCount < totalCount;

  useEffect(() => {
    if (isLoading) return;
    const hasHint = Boolean(deepLink.commentId || deepLink.findText || deepLink.findUser || deepLink.scrollToSection);
    if (!hasHint) return;

    const scrollKey = JSON.stringify(deepLink);
    if (scrolledForKeyRef.current === scrollKey) return;

    let resolvedCommentId = deepLink.commentId;
    if (!resolvedCommentId && (deepLink.findText || deepLink.findUser) && combinedComments.length > 0) {
      const needleText = (deepLink.findText ?? "").toLowerCase();
      const needleUser = (deepLink.findUser ?? "").toLowerCase();
      const match =
        (needleUser && needleText
          ? combinedComments.find(
              (c) =>
                c.userName.toLowerCase() === needleUser &&
                c.content.toLowerCase().startsWith(needleText)
            )
          : undefined) ||
        (needleUser && needleText
          ? combinedComments.find(
              (c) =>
                c.userName.toLowerCase() === needleUser &&
                c.content.toLowerCase().includes(needleText)
            )
          : undefined) ||
        (needleText
          ? combinedComments.find((c) => c.content.toLowerCase().includes(needleText))
          : undefined) ||
        (needleUser
          ? combinedComments.find((c) => c.userName.toLowerCase() === needleUser)
          : undefined);
      if (match) resolvedCommentId = match.id;
    }

    let cancelled = false;
    let stopScrollAnimation: (() => void) | null = null;
    let waitTimer: ReturnType<typeof setTimeout> | null = null;
    let rafHandle = 0;

    const runWhenTargetReady = (attempt = 0) => {
      if (cancelled) return;
      const targetEl = resolvedCommentId
        ? document.getElementById(`comment-${resolvedCommentId}`)
        : deepLink.scrollToSection || deepLink.findText || deepLink.findUser
        ? sectionRef.current
        : null;

      if (!targetEl) {
        if (attempt < 8) {
          waitTimer = setTimeout(() => runWhenTargetReady(attempt + 1), 80);
        }
        return;
      }

      scrolledForKeyRef.current = scrollKey;
      if (resolvedCommentId) {
        setActiveHighlightId(resolvedCommentId);
      }

      // Let two paint frames settle layout before running a single continuous scroll curve
      rafHandle = requestAnimationFrame(() => {
        if (cancelled) return;
        rafHandle = requestAnimationFrame(() => {
          if (cancelled) return;
          stopScrollAnimation = smoothScrollToElement(targetEl);
        });
      });
    };

    waitTimer = setTimeout(() => runWhenTargetReady(0), 60);

    return () => {
      cancelled = true;
      if (waitTimer) clearTimeout(waitTimer);
      if (rafHandle) cancelAnimationFrame(rafHandle);
      stopScrollAnimation?.();
    };
  }, [deepLink, isLoading, combinedComments]);

  useEffect(() => {
    if (!activeHighlightId) return;
    const t = setTimeout(() => setActiveHighlightId(null), 7000);
    return () => clearTimeout(t);
  }, [activeHighlightId]);

  const isReader = variant === "reader";
  const boxStyle = isReader
    ? {
        backgroundColor: "var(--reader-surface)",
        borderColor: "var(--reader-border)",
        color: "var(--reader-text)",
      }
    : undefined;

  const getCommentContainerStyle = (highlighted: boolean, baseStyle?: React.CSSProperties): React.CSSProperties | undefined => {
    if (!highlighted) return baseStyle;
    return {
      ...baseStyle,
      backgroundColor: "rgba(245, 158, 11, 0.16)",
      borderColor: "#f59e0b",
      boxShadow: "0 0 0 3px rgba(245, 158, 11, 0.35)",
    };
  };

  const renderReportForm = (commentId: string) => {
    if (reportingCommentId !== commentId) return null;
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          reportMutation.mutate({
            commentId,
            reason: reportReason,
            details: reportDetails,
          });
        }}
        className="mt-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 space-y-2.5 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
            <Flag className="h-3.5 w-3.5" />
            Report comment to moderators
          </span>
          <button
            type="button"
            onClick={() => {
              setReportingCommentId(null);
              setReportDetails("");
            }}
            className="text-[11px] opacity-75 hover:opacity-100 underline"
          >
            Cancel
          </button>
        </div>
        <select
          value={reportReason}
          onChange={(e) => setReportReason(e.target.value as CommentReportReason)}
          aria-label="Report reason"
          className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-text-main focus:outline-none focus:ring-2 focus:ring-primary/30"
        >
          {REPORT_REASONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <textarea
          rows={2}
          maxLength={500}
          value={reportDetails}
          onChange={(e) => setReportDetails(e.target.value)}
          placeholder="Optional details for the moderator..."
          className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs text-text-main placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary/30 resize-y"
        />
        <div className="flex justify-end gap-2">
          <button
            type="submit"
            disabled={reportMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-full bg-amber-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
          >
            {reportMutation.isPending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Flag className="h-3 w-3" />}
            Submit Report
          </button>
        </div>
      </form>
    );
  };

  return (
    <section
      ref={sectionRef}
      id="comments-section"
      aria-label={heading || "Comments"}
      onClick={isReader ? (e) => e.stopPropagation() : undefined}
      onDoubleClick={isReader ? (e) => e.stopPropagation() : undefined}
      className={isReader ? "space-y-6 font-sans" : "space-y-6"}
    >
      <Suspense fallback={null}>
        <CommentsUrlSync
          onUrlChange={(nextTarget) => {
            scrolledForKeyRef.current = null;
            setDeepLink(nextTarget);
          }}
        />
      </Suspense>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-serif text-xl sm:text-2xl font-semibold flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-primary" />
          <span>
            {heading ||
              (targetType === "chapter"
                ? "Chapter Discussion"
                : targetType === "announcement"
                ? "Replies"
                : "Reader Comments")}
          </span>
          <span className="text-sm font-sans font-medium opacity-70">({totalCount})</span>
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Sort comments" className="inline-flex rounded-full border border-border bg-surface-soft/60 p-0.5 text-[11px]">
            {(
              [
                { id: "top", label: "Top Comments" },
                { id: "newest", label: "Newest" },
                { id: "oldest", label: "Oldest" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSort(opt.id)}
                className={`rounded-full px-3 py-1 font-semibold transition-colors ${
                  sort === opt.id
                    ? "bg-primary text-primary-fg shadow-xs"
                    : "opacity-75 hover:opacity-100"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] opacity-65">Max 5 comments / min</span>
        </div>
      </div>

      {/* Comment Composer (Registered Users Only) */}
      {user ? (
        <form
          onSubmit={handleSubmit}
          style={boxStyle}
          className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
            isReader ? "" : "border-border bg-surface shadow-xs"
          }`}
        >
          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-700 dark:text-rose-300"
            >
              {errorMsg}
            </div>
          )}

          {modNotice && (
            <div
              role="status"
              className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2"
            >
              <span>{modNotice}</span>
              <button type="button" onClick={() => setModNotice(null)} className="underline text-[11px]">
                Dismiss
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor={`comment-${targetType}-${targetId}`} className="text-xs font-semibold opacity-80 block">
              Posting as {user.name} <span className="font-normal opacity-75">(@{formatMentionHandle(user.name)})</span>
            </label>
            <textarea
              id={`comment-${targetType}-${targetId}`}
              rows={3}
              required
              minLength={2}
              maxLength={1500}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={
                targetType === "chapter"
                  ? "Share your thoughts on this chapter (mention with @FirstLast, e.g. @JohnDoe)…"
                  : targetType === "announcement"
                  ? "Reply to this announcement (mention with @FirstLast, e.g. @ReetikSil)…"
                  : "Share a comment about this book (mention with @FirstLast, e.g. @ReetikSil)…"
              }
              style={
                isReader
                  ? {
                      borderColor: "var(--reader-border)",
                      color: "var(--reader-text)",
                      backgroundColor: "transparent",
                    }
                  : undefined
              }
              className={`w-full rounded-xl border px-3.5 py-2.5 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/50 resize-y ${
                isReader
                  ? "placeholder:opacity-50"
                  : "border-border bg-bg text-text placeholder:text-text-muted"
              }`}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] opacity-65 tabular-nums">
              {content.length} / 1,500 characters
            </span>
            <button
              type="submit"
              disabled={postMutation.isPending || content.trim().length < 2}
              className="btn btn-primary btn-sm inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {postMutation.isPending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Posting…
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" /> {targetType === "announcement" ? "Post Reply" : "Post Comment"}
                </>
              )}
            </button>
          </div>
        </form>
      ) : (
        <div
          style={boxStyle}
          className={`rounded-2xl border p-5 flex flex-wrap items-center justify-between gap-4 ${
            isReader ? "" : "border-border bg-surface-soft/50"
          }`}
        >
          <div className="space-y-1">
            <p className="font-serif font-semibold text-sm flex items-center gap-2">
              <Lock className="h-4 w-4 text-primary" /> Join the conversation
            </p>
            <p className="text-xs opacity-75">
              Only registered readers can post comments, reviews, and likes/dislikes.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/login" className="btn btn-ghost btn-sm text-xs">
              Sign in
            </Link>
            <Link href="/register" className="btn btn-primary btn-sm text-xs">
              Register
            </Link>
          </div>
        </div>
      )}

      {/* Comments List */}
      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-20 animate-pulse rounded-2xl border opacity-40"
              style={boxStyle}
            />
          ))}
        </div>
      ) : combinedComments.length === 0 ? (
        <div
          style={boxStyle}
          className={`rounded-2xl border p-8 text-center text-xs opacity-75 ${
            isReader ? "" : "border-border bg-surface/60"
          }`}
        >
          {targetType === "announcement"
            ? "No replies yet. Start the conversation below!"
            : "No comments yet. Be the first registered reader to leave a note!"}
        </div>
      ) : (
        <div className="space-y-3">
          {topLevelComments.map((c) => {
            const isOwner = Boolean(user && user.id === c.userId);
            const canDelete = Boolean(user && (isOwner || user.role === "admin"));
            const canAdminModerate = Boolean(user?.role === "admin" && !isOwner);
            const replies = (repliesByParent.get(c.id) ?? []).slice().reverse();
            return (
              <article
                key={c.id}
                id={`comment-${c.id}`}
                style={getCommentContainerStyle(activeHighlightId === c.id, boxStyle)}
                className={`rounded-2xl border p-4 sm:p-5 space-y-2.5 transition-all duration-300 ${
                  activeHighlightId === c.id
                    ? isReader
                      ? ""
                      : "border-primary bg-primary/10 shadow-md"
                    : isReader
                    ? ""
                    : "border-border bg-surface shadow-xs"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {c.userAvatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={c.userAvatarUrl}
                        alt={c.userName}
                        className="h-7 w-7 rounded-full object-cover border border-border shrink-0"
                      />
                    ) : (
                      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-primary/20 text-primary shrink-0">
                        <UserIcon className="h-3.5 w-3.5" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate flex items-center gap-2">
                        <span className="truncate">{c.userName}</span>{" "}
                        <span className="font-normal text-[11px] opacity-65 shrink-0">
                          @{formatMentionHandle(c.userName)}
                        </span>
                        {activeHighlightId === c.id && (
                          <span className="rounded-full bg-amber-500/25 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 shrink-0">
                            Highlighted
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] opacity-65">
                        {new Date(c.createdAt).toLocaleDateString(undefined, {
                          year: "numeric",
                          month: "short",
                          day: "numeric",
                        })}
                      </p>
                    </div>
                  </div>

                  {(canDelete || isOwner || canAdminModerate) && (
                    <div className="flex items-center gap-1 shrink-0">
                      {canAdminModerate && (
                        <>
                          <button
                            type="button"
                            disabled={warnMutation.isPending}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Issue a warning to ${c.userName}? (After 3 warnings the user is automatically banned.)`
                                )
                              ) {
                                warnMutation.mutate(c);
                              }
                            }}
                            className="p-1.5 rounded-lg text-amber-700 dark:text-amber-300 hover:bg-amber-500/15 transition-colors"
                            title="Warn user (3 warnings = auto-ban)"
                            aria-label={`Warn ${c.userName}`}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={banMutation.isPending}
                            onClick={() => {
                              if (
                                window.confirm(
                                  `Ban ${c.userName} immediately from commenting, reviewing, and reacting?`
                                )
                              ) {
                                banMutation.mutate(c);
                              }
                            }}
                            className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors"
                            title="Ban user"
                            aria-label={`Ban ${c.userName}`}
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => {
                            if (editingComment?.id === c.id) {
                              setEditingComment(null);
                              setEditContent("");
                            } else {
                              setEditingComment(c);
                              setEditContent(c.content);
                            }
                          }}
                          className="p-1.5 rounded-lg opacity-75 hover:opacity-100 hover:bg-surface-soft transition-colors"
                          title="Edit comment"
                          aria-label="Edit comment"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          disabled={deleteMutation.isPending}
                          onClick={() => {
                            if (window.confirm("Remove this comment?")) {
                              deleteMutation.mutate(c.id);
                            }
                          }}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors"
                          title="Delete comment"
                          aria-label="Delete comment"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {editingComment?.id === c.id ? (
                  <form onSubmit={(e) => handleEditSubmit(e, c.id)} className="space-y-2">
                    <textarea
                      rows={3}
                      required
                      minLength={2}
                      maxLength={1500}
                      value={editContent}
                      onChange={(e) => setEditContent(e.target.value)}
                      className={`w-full rounded-xl border px-3 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                        isReader ? "bg-transparent" : "border-border bg-bg text-text"
                      }`}
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingComment(null);
                          setEditContent("");
                        }}
                        className="btn btn-ghost btn-sm text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={editMutation.isPending || editContent.trim().length < 2}
                        className="btn btn-primary btn-sm text-xs"
                      >
                        {editMutation.isPending ? "Saving…" : "Save Edit"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="text-sm leading-relaxed whitespace-pre-line break-words">
                    {renderCommentText(c.content)}
                  </p>
                )}

                <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                  <ReactionButtons
                    targetType="comment"
                    targetId={c.id}
                    initialLikeCount={c.likeCount}
                    initialDislikeCount={c.dislikeCount}
                    initialUserReaction={c.userReaction}
                    variant={variant}
                    size="sm"
                  />

                  {user && (
                    <button
                      type="button"
                      onClick={() => {
                        if (replyingTo?.id === c.id) {
                          setReplyingTo(null);
                          setReplyContent("");
                        } else {
                          setReplyingTo(c);
                          setReplyContent(`@${formatMentionHandle(c.userName)} `);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold opacity-75 hover:opacity-100 hover:bg-surface-soft transition-colors"
                    >
                      <Reply className="h-3 w-3" />
                      {replyingTo?.id === c.id ? "Cancel" : "Reply"}
                    </button>
                  )}
                  {user && user.id !== c.userId && (
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMsg(null);
                        setReportingCommentId((prev) => (prev === c.id ? null : c.id));
                      }}
                      title="Report comment"
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold opacity-70 hover:opacity-100 hover:text-amber-600 hover:bg-amber-500/10 transition-colors"
                    >
                      <Flag className="h-3 w-3" />
                      Report
                    </button>
                  )}
                </div>
                {renderReportForm(c.id)}

                {/* Inline Reply Composer */}
                {user && replyingTo?.id === c.id && (
                  <form
                    onSubmit={(e) => handleReplySubmit(e, c.parentId || c.id)}
                    className="mt-2 pl-4 border-l-2 border-primary/40 space-y-2"
                  >
                    <textarea
                      rows={2}
                      required
                      minLength={2}
                      maxLength={1500}
                      value={replyContent}
                      onChange={(e) => setReplyContent(e.target.value)}
                      placeholder={`Reply using @${formatMentionHandle(c.userName)}…`}
                      className={`w-full rounded-xl border px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                        isReader ? "bg-transparent" : "border-border bg-bg text-text"
                      }`}
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="submit"
                        disabled={postMutation.isPending || replyContent.trim().length < 2}
                        className="btn btn-primary btn-sm text-xs inline-flex items-center gap-1"
                      >
                        <Send className="h-3 w-3" /> Post Reply
                      </button>
                    </div>
                  </form>
                )}

                {/* Nested Replies */}
                {replies.length > 0 && (
                  <div className="mt-3 pl-4 border-l-2 border-border/70 space-y-2.5">
                    {replies.map((r) => {
                      const isReplyOwner = Boolean(user && user.id === r.userId);
                      const canDelReply = Boolean(user && (isReplyOwner || user.role === "admin"));
                      return (
                        <div
                          key={r.id}
                          id={`comment-${r.id}`}
                          style={getCommentContainerStyle(activeHighlightId === r.id)}
                          className={`rounded-xl p-3 space-y-1.5 transition-all duration-300 ${
                            activeHighlightId === r.id
                              ? isReader
                                ? "border"
                                : "border border-primary bg-primary/15 shadow-sm"
                              : "bg-surface-soft/35"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-semibold min-w-0">
                              {r.userAvatarUrl && (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={r.userAvatarUrl}
                                  alt={r.userName}
                                  className="h-5 w-5 rounded-full object-cover border border-border shrink-0"
                                />
                              )}
                              <span className="truncate">{r.userName}</span>{" "}
                              <span className="font-normal text-[11px] opacity-65 shrink-0">
                                @{formatMentionHandle(r.userName)}
                              </span>
                              {activeHighlightId === r.id && (
                                <span className="rounded-full bg-amber-500/25 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300 shrink-0">
                                  Highlighted
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] opacity-65">
                                {new Date(r.createdAt).toLocaleDateString()}
                              </span>
                              {isReplyOwner && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (editingComment?.id === r.id) {
                                      setEditingComment(null);
                                      setEditContent("");
                                    } else {
                                      setEditingComment(r);
                                      setEditContent(r.content);
                                    }
                                  }}
                                  className="p-1 rounded opacity-75 hover:opacity-100 hover:bg-surface-soft"
                                  title="Edit reply"
                                  aria-label="Edit reply"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </button>
                              )}
                              {canDelReply && (
                                <button
                                  type="button"
                                  disabled={deleteMutation.isPending}
                                  onClick={() => {
                                    if (window.confirm("Remove this reply?")) {
                                      deleteMutation.mutate(r.id);
                                    }
                                  }}
                                  className="p-1 rounded text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                                  aria-label="Delete reply"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                          {editingComment?.id === r.id ? (
                            <form onSubmit={(e) => handleEditSubmit(e, r.id)} className="space-y-2 pt-1">
                              <textarea
                                rows={2}
                                required
                                minLength={2}
                                maxLength={1500}
                                value={editContent}
                                onChange={(e) => setEditContent(e.target.value)}
                                className={`w-full rounded-xl border px-3 py-2 text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-primary/50 ${
                                  isReader ? "bg-transparent" : "border-border bg-bg text-text"
                                }`}
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingComment(null);
                                    setEditContent("");
                                  }}
                                  className="btn btn-ghost btn-sm text-xs"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={editMutation.isPending || editContent.trim().length < 2}
                                  className="btn btn-primary btn-sm text-xs"
                                >
                                  {editMutation.isPending ? "Saving…" : "Save Edit"}
                                </button>
                              </div>
                            </form>
                          ) : (
                            <p className="text-xs leading-relaxed whitespace-pre-line break-words">
                              {renderCommentText(r.content)}
                            </p>
                          )}
                          <div className="flex items-center justify-between gap-2">
                            <ReactionButtons
                              targetType="comment"
                              targetId={r.id}
                              initialLikeCount={r.likeCount}
                              initialDislikeCount={r.dislikeCount}
                              initialUserReaction={r.userReaction}
                              variant={variant}
                              size="sm"
                            />
                            {user && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReplyingTo(c);
                                  setReplyContent(`@${formatMentionHandle(r.userName)} `);
                                }}
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold opacity-75 hover:opacity-100 hover:bg-surface-soft transition-colors"
                              >
                                <Reply className="h-3 w-3" />
                                Reply
                              </button>
                            )}
                            {user && user.id !== r.userId && (
                              <button
                                type="button"
                                onClick={() => {
                                  setErrorMsg(null);
                                  setReportingCommentId((prev) => (prev === r.id ? null : r.id));
                                }}
                                title="Report reply"
                                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold opacity-70 hover:opacity-100 hover:text-amber-600 hover:bg-amber-500/10 transition-colors"
                              >
                                <Flag className="h-3 w-3" />
                                Report
                              </button>
                            )}
                          </div>
                          {renderReportForm(r.id)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}

          {canLoadMore && (
            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
                style={boxStyle}
                className={`btn btn-sm text-xs ${
                  isReader ? "border hover:opacity-80" : "btn-ghost"
                }`}
              >
                {loadingMore ? "Loading…" : `Load More Comments (${Math.max(0, totalCount - loadedTopCount)} remaining)`}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
