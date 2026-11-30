"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Bug, ExternalLink, Loader2, Mail, Send, Star, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { siteConfig } from "@/config/site";
import { useAuthStore } from "@/stores/useAuthStore";
import { getGithubRepoStars, reportAppIssue, sendContactMessage } from "@/services/api";
import { CustomSelect } from "@/components/ui/CustomSelect";

export function Footer() {
  const user = useAuthStore((s) => s.user);
  const [mounted, setMounted] = useState(false);

  const [contactOpen, setContactOpen] = useState(false);
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactSubject, setContactSubject] = useState("");
  const [contactMsg, setContactMsg] = useState("");
  const [contactLoading, setContactLoading] = useState(false);
  const [contactNotice, setContactNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [reportOpen, setReportOpen] = useState(false);
  const [issueTitle, setIssueTitle] = useState("");
  const [issueCategory, setIssueCategory] = useState<"bug" | "ui" | "performance" | "feature" | "other">("bug");
  const [issueDesc, setIssueDesc] = useState("");
  const [issueEmail, setIssueEmail] = useState("");
  const [issueLoading, setIssueLoading] = useState(false);
  const [issueNotice, setIssueNotice] = useState<{
    kind: "ok" | "err";
    text: string;
    link?: string;
    linkLabel?: string;
  } | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (user) {
      setContactName((prev) => prev || user.name);
      setContactEmail((prev) => prev || user.email);
      setIssueEmail((prev) => prev || user.email);
    }
  }, [user]);

  const isAdmin = mounted && user?.role === "admin";
  const { data: repoStats } = useQuery({
    queryKey: ["github-repo-stars"],
    queryFn: getGithubRepoStars,
    enabled: mounted && !isAdmin,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setContactLoading(true);
    setContactNotice(null);
    try {
      const res = await sendContactMessage({
        name: contactName,
        email: contactEmail,
        subject: contactSubject,
        message: contactMsg,
      });
      setContactNotice({ kind: "ok", text: res.message });
      setContactSubject("");
      setContactMsg("");
    } catch (err) {
      setContactNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not send message.",
      });
    } finally {
      setContactLoading(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIssueLoading(true);
    setIssueNotice(null);
    try {
      const res = await reportAppIssue({
        title: issueTitle,
        category: issueCategory,
        description: issueDesc,
        pageUrl: typeof window !== "undefined" ? window.location.href : undefined,
        reporterEmail: issueEmail || undefined,
      });
      setIssueNotice({
        kind: "ok",
        text: res.message,
        link: res.issueUrl || res.fallbackIssueUrl,
        linkLabel: res.createdOnGithub ? `View Issue #${res.issueNumber} on GitHub` : "Open Issue on GitHub",
      });
      setIssueTitle("");
      setIssueDesc("");
    } catch (err) {
      setIssueNotice({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not submit issue report.",
      });
    } finally {
      setIssueLoading(false);
    }
  };

  return (
    <footer className="site-footer mt-24 border-t border-border/80 bg-surface/40 backdrop-blur-sm">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-12 md:gap-8">
          {/* Brand Column */}
          <div className="space-y-3 md:col-span-5">
            <Link href="/" className="inline-flex items-center gap-2 font-serif text-xl tracking-tight text-text hover:text-primary transition-colors">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-primary/15 text-primary text-sm" aria-hidden="true">
                ☀
              </span>
              <span>
                <span className="italic font-medium">Sunlit</span>{" "}
                <span className="font-semibold">Pages</span>
              </span>
            </Link>
            <p className="max-w-sm text-sm leading-relaxed text-text-muted">
              {siteConfig.tagline}
            </p>
            <p className="text-xs text-text-muted/80">
              Quiet typography, personal EPUB &amp; PDF reading, and distraction-free chapters.
            </p>
          </div>

          {/* Navigation Column */}
          <div className={`space-y-3 ${isAdmin ? "md:col-span-4" : "md:col-span-3"}`}>
            <p className="text-[11px] font-bold uppercase tracking-widest text-text-muted">
              {isAdmin ? "Administration" : "Explore"}
            </p>
            <nav aria-label="Footer" className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm md:grid-cols-1">
              {isAdmin ? (
                <>
                  <Link href="/admin" className="text-text-muted hover:text-primary transition-colors">
                    Curator Studio
                  </Link>
                  <Link href="/admin?tab=requests" className="text-text-muted hover:text-primary transition-colors">
                    Proposals Salon
                  </Link>
                  <Link href="/admin?tab=users" className="text-text-muted hover:text-primary transition-colors">
                    Community Members
                  </Link>
                  <Link href="/announcements" className="text-text-muted hover:text-primary transition-colors">
                    Announcements
                  </Link>
                </>
              ) : (
                <>
                  <Link href="/browse" className="text-text-muted hover:text-primary transition-colors">
                    Browse Catalog
                  </Link>
                  <Link href="/bookshelf" className="text-text-muted hover:text-primary transition-colors">
                    Your Bookshelf
                  </Link>
                  <Link href="/read-your-own" className="text-text-muted hover:text-primary transition-colors">
                    Personal Reader
                  </Link>
                  <Link href="/announcements" className="text-text-muted hover:text-primary transition-colors">
                    Announcements
                  </Link>
                </>
              )}
            </nav>
          </div>

          {/* Community & Support Column */}
          {isAdmin ? (
            <div className="space-y-3 md:col-span-3">
              <p className="text-[11px] font-bold uppercase tracking-widest text-text-muted">
                Curator Mode
              </p>
              <div className="rounded-2xl border border-border/80 bg-surface/70 p-4 space-y-1.5">
                <p className="text-xs font-semibold text-text">Signed in as Administrator</p>
                <p className="text-xs leading-relaxed text-text-muted">
                  Manage catalog entries, moderation reports, and announcements from Curator Studio.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-3 md:col-span-4">
              <p className="text-[11px] font-bold uppercase tracking-widest text-text-muted">
                Community &amp; Support
              </p>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setContactNotice(null);
                    setContactOpen(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-border/80 bg-surface/75 px-3.5 py-2 text-xs font-medium text-text-muted hover:border-primary/50 hover:bg-surface-soft hover:text-text transition-all"
                >
                  <Mail className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span>Contact Developer</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIssueNotice(null);
                    setReportOpen(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-border/80 bg-surface/75 px-3.5 py-2 text-xs font-medium text-text-muted hover:border-primary/50 hover:bg-surface-soft hover:text-text transition-all"
                >
                  <Bug className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                  <span>Report Issue</span>
                </button>
                <a
                  href={siteConfig.links.github}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-xl border border-border/80 bg-surface/75 px-3.5 py-2 text-xs font-medium text-text-muted hover:border-primary/50 hover:bg-surface-soft hover:text-text transition-all"
                  title="Star Sunlit Pages on GitHub"
                >
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400 shrink-0" />
                  <span>Star Repo</span>
                  {typeof repoStats?.stars === "number" && (
                    <span className="rounded-full bg-surface-soft px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-text">
                      {repoStats.stars}
                    </span>
                  )}
                </a>
              </div>
            </div>
          )}
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-6 text-xs text-text-muted">
          <p>&copy; {new Date().getFullYear()} {siteConfig.name}. All rights reserved.</p>
          <p>Crafted for calm, unhurried reading.</p>
        </div>
      </div>

      {/* Contact Developer Modal */}
      {mounted &&
        !isAdmin &&
        contactOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Contact Developer"
            className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
            onClick={() => setContactOpen(false)}
          >
            <div
              className="modal-panel-in card w-full max-w-lg p-6 sm:p-8 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between border-b border-border/60 pb-3">
                <div>
                  <h2 className="font-serif text-2xl font-bold text-text flex items-center gap-2">
                    <Mail className="h-5 w-5 text-primary" /> Contact Developer
                  </h2>
                  <p className="text-xs text-text-muted mt-1">
                    Send feedback or reach out directly at{" "}
                    <a href={`mailto:${siteConfig.links.developerEmail}`} className="text-primary hover:underline">
                      {siteConfig.links.developerEmail}
                    </a>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setContactOpen(false)}
                  aria-label="Close contact dialog"
                  className="p-1 text-text-muted hover:text-text"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleContactSubmit} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="field">
                    <label className="label">Your Name *</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={80}
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      className="input h-10 text-xs"
                    />
                  </div>
                  <div className="field">
                    <label className="label">Your Email *</label>
                    <input
                      type="email"
                      required
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                      className="input h-10 text-xs"
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="label">Subject *</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={140}
                    value={contactSubject}
                    onChange={(e) => setContactSubject(e.target.value)}
                    placeholder="Feedback, partnership, or general inquiry…"
                    className="input h-10 text-xs"
                  />
                </div>
                <div className="field">
                  <label className="label">Message *</label>
                  <textarea
                    rows={4}
                    required
                    minLength={10}
                    maxLength={3000}
                    value={contactMsg}
                    onChange={(e) => setContactMsg(e.target.value)}
                    placeholder="Write your message to the developer…"
                    className="input py-2.5 text-xs resize-y"
                  />
                </div>

                {contactNotice && (
                  <p
                    role={contactNotice.kind === "err" ? "alert" : "status"}
                    className={`rounded-xl px-3.5 py-2 text-xs font-medium border ${
                      contactNotice.kind === "err"
                        ? "border-danger/30 bg-danger/10 text-danger"
                        : "border-accent-mint/40 bg-accent-mint/20 text-text"
                    }`}
                  >
                    {contactNotice.text}
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={() => setContactOpen(false)} className="btn btn-ghost btn-sm">
                    Close
                  </button>
                  <button type="submit" disabled={contactLoading} className="btn btn-primary btn-sm inline-flex items-center gap-1.5">
                    {contactLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                    {contactLoading ? "Sending…" : "Send Message"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}

      {/* Report Issue Modal -> GitHub Issues */}
      {mounted &&
        !isAdmin &&
        reportOpen &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Report an Issue"
            className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
            onClick={() => setReportOpen(false)}
          >
            <div
              className="modal-panel-in card w-full max-w-lg p-6 sm:p-8 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between border-b border-border/60 pb-3">
                <div>
                  <h2 className="font-serif text-2xl font-bold text-text flex items-center gap-2">
                    <Bug className="h-5 w-5 text-rose-500" /> Report an App Issue
                  </h2>
                  <p className="text-xs text-text-muted mt-1">
                    Reports are submitted directly to the Sunlit Pages GitHub Issues tracker.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  aria-label="Close report dialog"
                  className="p-1 text-text-muted hover:text-text"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <form onSubmit={handleReportSubmit} className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="field">
                    <label className="label">Issue Category</label>
                    <CustomSelect
                      ariaLabel="Issue Category"
                      variant="input"
                      size="sm"
                      value={issueCategory}
                      onChange={(val) => setIssueCategory(val as typeof issueCategory)}
                      options={[
                        { value: "bug", label: "Bug / Broken Behavior" },
                        { value: "ui", label: "Visual / Layout Issue" },
                        { value: "performance", label: "Slow / Performance" },
                        { value: "feature", label: "Feature Suggestion" },
                        { value: "other", label: "Other" },
                      ]}
                    />
                  </div>
                  <div className="field">
                    <label className="label">Your Email (optional)</label>
                    <input
                      type="email"
                      value={issueEmail}
                      onChange={(e) => setIssueEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="input h-10 text-xs"
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="label">Issue Title *</label>
                  <input
                    type="text"
                    required
                    minLength={4}
                    maxLength={140}
                    value={issueTitle}
                    onChange={(e) => setIssueTitle(e.target.value)}
                    placeholder="Short summary of what went wrong…"
                    className="input h-10 text-xs"
                  />
                </div>
                <div className="field">
                  <label className="label">Details & Steps to Reproduce *</label>
                  <textarea
                    rows={4}
                    required
                    minLength={10}
                    maxLength={4000}
                    value={issueDesc}
                    onChange={(e) => setIssueDesc(e.target.value)}
                    placeholder="What happened, what you expected, and which page/browser you used…"
                    className="input py-2.5 text-xs resize-y"
                  />
                </div>

                {issueNotice && (
                  <div
                    role={issueNotice.kind === "err" ? "alert" : "status"}
                    className={`rounded-xl px-3.5 py-2.5 text-xs font-medium border space-y-2 ${
                      issueNotice.kind === "err"
                        ? "border-danger/30 bg-danger/10 text-danger"
                        : "border-accent-mint/40 bg-accent-mint/20 text-text"
                    }`}
                  >
                    <p>{issueNotice.text}</p>
                    {issueNotice.link && (
                      <a
                        href={issueNotice.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                      >
                        {issueNotice.linkLabel} <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={() => setReportOpen(false)} className="btn btn-ghost btn-sm">
                    Close
                  </button>
                  <button type="submit" disabled={issueLoading} className="btn btn-primary btn-sm inline-flex items-center gap-1.5">
                    {issueLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bug className="h-3.5 w-3.5" />}
                    {issueLoading ? "Submitting…" : "Submit Issue"}
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body
        )}
    </footer>
  );
}
