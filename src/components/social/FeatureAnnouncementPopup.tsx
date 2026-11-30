"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Megaphone, Send, Sparkles, X } from "lucide-react";
import { useAuthStore } from "@/stores/useAuthStore";
import {
  getAnnouncements,
  getSeenAnnouncementIds,
  markAnnouncementsSeen,
  postComment,
} from "@/services/api";
import type { Announcement } from "@/types";

const localSeenKey = (userId: string) => `sunlit_seen_feature_announcements:${userId}`;

function readLocalSeen(userId: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(localSeenKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeLocalSeen(userId: string, ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    const merged = Array.from(new Set([...readLocalSeen(userId), ...ids]));
    window.localStorage.setItem(localSeenKey(userId), JSON.stringify(merged));
  } catch {
    // ignore storage quota / privacy mode failures
  }
}

export function FeatureAnnouncementPopup() {
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const status = useAuthStore((s) => s.status);

  const [mounted, setMounted] = useState(false);
  const [activeFeature, setActiveFeature] = useState<Announcement | null>(null);
  const [earlierCount, setEarlierCount] = useState(0);
  const [replyText, setReplyText] = useState("");
  const [replyBusy, setReplyBusy] = useState(false);
  const [replyFeedback, setReplyFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const handledForUserRef = useRef<{ userId: string; seenIds: Set<string> } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Reset modal & session lock whenever auth user switches or logs out
  useEffect(() => {
    if (!user?.id) {
      handledForUserRef.current = null;
      setActiveFeature(null);
      setEarlierCount(0);
      setReplyText("");
      setReplyFeedback(null);
      return;
    }
    if (handledForUserRef.current && handledForUserRef.current.userId !== user.id) {
      handledForUserRef.current = null;
      setActiveFeature(null);
      setEarlierCount(0);
      setReplyText("");
      setReplyFeedback(null);
    }
  }, [user?.id]);

  const isAuthReady = mounted && status === "authenticated" && Boolean(user?.id);
  const isSuppressedRoute =
    pathname.startsWith("/admin") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/forbidden") ||
    pathname.includes("/chapter/");

  const { data: announcements = [], isFetched: announcementsFetched } = useQuery({
    queryKey: ["announcements"],
    queryFn: getAnnouncements,
    enabled: isAuthReady && !isSuppressedRoute,
    staleTime: 30_000,
  });

  const { data: seenData, isFetched: seenFetched } = useQuery({
    queryKey: ["seen-feature-announcements", user?.id ?? "guest"],
    queryFn: getSeenAnnouncementIds,
    enabled: isAuthReady && !isSuppressedRoute,
    staleTime: 0,
  });

  const featureAnnouncements = useMemo(
    () =>
      announcements
        .filter((a) => a.priority === "feature")
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [announcements]
  );

  useEffect(() => {
    if (!isAuthReady || !user || isSuppressedRoute) return;
    if (!announcementsFetched || !seenFetched || !seenData) return;
    if (activeFeature) return;

    if (!handledForUserRef.current || handledForUserRef.current.userId !== user.id) {
      handledForUserRef.current = {
        userId: user.id,
        seenIds: new Set(readLocalSeen(user.id)),
      };
    }

    const mergedSeen = new Set<string>([
      ...handledForUserRef.current.seenIds,
      ...(seenData.seenIds ?? []),
    ]);

    const unseen = featureAnnouncements.filter((a) => !mergedSeen.has(a.id));
    if (unseen.length === 0) return;

    const unseenIds = unseen.map((a) => a.id);
    unseenIds.forEach((id) => handledForUserRef.current?.seenIds.add(id));
    writeLocalSeen(user.id, unseenIds);

    queryClient.setQueryData<{ seenIds: string[] }>(
      ["seen-feature-announcements", user.id],
      { seenIds: Array.from(new Set([...(seenData.seenIds ?? []), ...unseenIds])) }
    );
    void markAnnouncementsSeen(unseenIds).catch(() => undefined);

    setEarlierCount(Math.max(0, unseen.length - 1));
    setReplyText("");
    setReplyFeedback(null);
    setActiveFeature(unseen[0]);
  }, [
    isAuthReady,
    user,
    isSuppressedRoute,
    announcementsFetched,
    seenFetched,
    seenData,
    featureAnnouncements,
    activeFeature,
    queryClient,
  ]);

  useEffect(() => {
    if (!activeFeature) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveFeature(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [activeFeature]);

  const handleQuickReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFeature || replyBusy) return;
    const trimmed = replyText.trim();
    if (trimmed.length < 2) return;

    setReplyBusy(true);
    setReplyFeedback(null);
    try {
      await postComment("announcement", activeFeature.id, trimmed);
      setReplyText("");
      setReplyFeedback({ kind: "ok", text: "Your reply has been sent to the announcement thread!" });
      queryClient.invalidateQueries({ queryKey: ["comments", "announcement", activeFeature.id] });
      queryClient.invalidateQueries({ queryKey: ["announcements"] });
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      queryClient.invalidateQueries({ queryKey: ["user-notifications"] });
    } catch (err) {
      setReplyFeedback({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not send reply.",
      });
    } finally {
      setReplyBusy(false);
    }
  };

  if (!mounted || !activeFeature) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="feature-popup-title"
      className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={() => setActiveFeature(null)}
    >
      <div
        className="modal-panel-in card w-full max-w-lg p-6 sm:p-7 space-y-4 shadow-2xl border border-primary/40 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border/60 pb-3">
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-primary">
              <Sparkles className="h-3.5 w-3.5" /> New Feature Announcement
            </span>
            <h2 id="feature-popup-title" className="font-serif text-xl sm:text-2xl font-bold text-text">
              {activeFeature.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setActiveFeature(null)}
            aria-label="Close announcement"
            className="p-1 rounded-lg text-text-muted hover:text-text hover:bg-surface-soft"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-sm leading-relaxed text-text whitespace-pre-line">
          {activeFeature.message}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
          <span>
            From <strong className="text-text">{activeFeature.authorName}</strong> ·{" "}
            {new Date(activeFeature.createdAt).toLocaleDateString()}
          </span>
          {earlierCount > 0 && (
            <Link
              href="/announcements"
              onClick={() => setActiveFeature(null)}
              className="text-primary hover:underline font-semibold"
            >
              +{earlierCount} more update{earlierCount > 1 ? "s" : ""} in Announcements
            </Link>
          )}
        </div>

        <form onSubmit={handleQuickReply} className="space-y-2.5 rounded-2xl border border-border/70 bg-surface-soft/35 p-3.5">
          <label htmlFor="feature-popup-reply" className="text-xs font-semibold text-text block">
            Send a quick reply (optional)
          </label>
          <textarea
            id="feature-popup-reply"
            rows={2}
            maxLength={1500}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Share feedback or ask the admin about this feature..."
            className="input py-2 text-xs resize-y"
          />
          {replyFeedback && (
            <p
              role={replyFeedback.kind === "err" ? "alert" : "status"}
              className={`text-xs font-medium ${
                replyFeedback.kind === "err" ? "text-danger" : "text-emerald-700 dark:text-emerald-300"
              }`}
            >
              {replyFeedback.text}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <Link
              href={`/announcements?announcement=${encodeURIComponent(activeFeature.id)}`}
              onClick={() => setActiveFeature(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
            >
              <Megaphone className="h-3.5 w-3.5" /> View in Announcements
            </Link>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveFeature(null)}
                className="btn btn-ghost btn-sm text-xs"
              >
                Got it
              </button>
              <button
                type="submit"
                disabled={replyBusy || replyText.trim().length < 2}
                className="btn btn-primary btn-sm text-xs inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {replyBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Reply
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
