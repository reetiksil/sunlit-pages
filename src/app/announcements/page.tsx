"use client";

import React from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Megaphone, Pin } from "lucide-react";
import { getAnnouncements } from "@/services/api";

export default function AnnouncementsPage() {
  const { data: announcements = [], isLoading } = useQuery({
    queryKey: ["announcements"],
    queryFn: getAnnouncements,
  });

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
            Important library updates, new story additions, and maintenance notices.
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
        <div className="space-y-4">
          {announcements.map((ann) => (
            <article
              key={ann.id}
              className={`rounded-3xl border p-6 space-y-2.5 shadow-calm ${
                ann.priority === "maintenance"
                  ? "border-amber-500/50 bg-amber-500/10"
                  : ann.priority === "important"
                  ? "border-primary/50 bg-primary/10"
                  : "border-border bg-surface"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {ann.pinned && <Pin className="h-4 w-4 text-primary shrink-0" />}
                  <h2 className="font-serif text-lg font-bold text-text">{ann.title}</h2>
                </div>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                    ann.priority === "maintenance"
                      ? "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                      : ann.priority === "important"
                      ? "bg-primary/25 text-text"
                      : "bg-surface-soft text-text-muted"
                  }`}
                >
                  {ann.priority}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-text-muted whitespace-pre-line">{ann.message}</p>
              <p className="text-xs text-text-muted pt-1">
                Posted by <span className="font-semibold text-text">{ann.authorName}</span> ·{" "}
                {new Date(ann.createdAt).toLocaleString()}
              </p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
