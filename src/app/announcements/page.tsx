"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ChevronDown, ChevronUp, Megaphone, MessageSquare, Pin, Sparkles } from "lucide-react";
import { getAnnouncements } from "@/services/api";
import { CommentsSection } from "@/components/social/CommentsSection";
import type { AnnouncementPriority } from "@/types";

function priorityBadgeLabel(priority: AnnouncementPriority): string {
  return priority === "feature" ? "New Feature" : priority;
}

function priorityCardClass(priority: AnnouncementPriority): string {
  if (priority === "maintenance") return "border-amber-500/50 bg-amber-500/10";
  if (priority === "feature") return "border-emerald-500/45 bg-emerald-500/10";
  if (priority === "important") return "border-primary/50 bg-primary/10";
  return "border-border bg-surface";
}

function priorityBadgeClass(priority: AnnouncementPriority): string {
  if (priority === "maintenance") return "bg-amber-500/20 text-amber-800 dark:text-amber-300";
  if (priority === "feature") return "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300";
  if (priority === "important") return "bg-primary/25 text-text";
  return "bg-surface-soft text-text-muted";
}

function AnnouncementsContent() {
  const searchParams = useSearchParams();
  const targetAnnouncementId = searchParams.get("announcement")?.trim() || null;
  const targetCommentId = searchParams.get("comment")?.trim() || null;

  const { data: announcements = [], isLoading } = useQuery({
    queryKey: ["announcements"],
    queryFn: getAnnouncements,
  });

  const [openReplies, setOpenReplies] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (announcements.length === 0) return;

    if (targetAnnouncementId) {
      setOpenReplies((prev) => ({ ...prev, [targetAnnouncementId]: true }));
      if (!targetCommentId) {
        const timer = setTimeout(() => {
          document
            .getElementById(`announcement-${targetAnnouncementId}`)
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        }, 120);
        return () => clearTimeout(timer);
      }
      return;
    }

    if (targetCommentId) {
      const allOpen: Record<string, boolean> = {};
      for (const a of announcements) allOpen[a.id] = true;
      setOpenReplies(allOpen);
    }
  }, [announcements, targetAnnouncementId, targetCommentId]);

  const toggleReplies = (id: string) => {
    setOpenReplies((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-10 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/70 pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-primary text-xs font-bold uppercase tracking-widest">
            <Megaphone className="h-4 w-4" />
            <span>Curator &amp; Developer Dispatches</span>
          </div>
          <h1 className="font-serif text-fluid-h1 font-semibold">Salon Announcements</h1>
          <p className="text-sm text-text-muted">
            Important library updates, new feature releases, and maintenance notices. Reply below any announcement to join the discussion.
          </p>
        </div>
        <Link href="/" className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5">
          <ArrowLeft className="h-3.5 w-3.5" /> Back Home
        </Link>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-2xl bg-surface-soft" />
          ))}
        </div>
      ) : announcements.length === 0 ? (
        <div className="rounded-3xl border border-border bg-surface p-12 text-center space-y-3 shadow-calm">
          <Megaphone className="mx-auto h-9 w-9 text-primary opacity-80" />
          <h2 className="font-serif text-xl font-semibold">All quiet in the reading salon</h2>
          <p className="text-sm text-text-muted max-w-md mx-auto">
            There are no active announcements from the curator or developer right now. Check back later for library updates.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {announcements.map((ann) => {
            const isRepliesOpen = Boolean(openReplies[ann.id]);
            const replyCount = ann.replyCount ?? 0;
            const isTargeted = targetAnnouncementId === ann.id;
            return (
              <article
                key={ann.id}
                id={`announcement-${ann.id}`}
                className={`rounded-3xl border p-6 space-y-3.5 shadow-calm transition-all ${priorityCardClass(ann.priority)} ${
                  isTargeted ? "ring-2 ring-primary/45" : ""
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {ann.pinned && <Pin className="h-4 w-4 text-primary shrink-0" />}
                    {ann.priority === "feature" && (
                      <Sparkles className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    )}
                    <h2 className="font-serif text-lg font-bold text-text">{ann.title}</h2>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${priorityBadgeClass(ann.priority)}`}
                  >
                    {priorityBadgeLabel(ann.priority)}
                  </span>
                </div>

                <p className="text-sm leading-relaxed text-text-muted whitespace-pre-line">{ann.message}</p>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-3">
                  <p className="text-xs text-text-muted">
                    Posted by <span className="font-semibold text-text">{ann.authorName}</span> ·{" "}
                    {new Date(ann.createdAt).toLocaleString()}
                  </p>
                  <button
                    type="button"
                    onClick={() => toggleReplies(ann.id)}
                    aria-expanded={isRepliesOpen}
                    className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5"
                  >
                    <MessageSquare className="h-3.5 w-3.5 text-primary" />
                    <span>
                      {isRepliesOpen
                        ? "Hide Replies"
                        : replyCount > 0
                        ? `Replies (${replyCount})`
                        : "Reply to Announcement"}
                    </span>
                    {isRepliesOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                </div>

                {isRepliesOpen && (
                  <div className="pt-3 border-t border-border/60">
                    <CommentsSection
                      targetType="announcement"
                      targetId={ann.id}
                      heading="Announcement Replies"
                    />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function AnnouncementsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6 lg:px-8 space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-28 animate-pulse rounded-2xl bg-surface-soft" />
          ))}
        </div>
      }
    >
      <AnnouncementsContent />
    </Suspense>
  );
}
