"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Bug, ExternalLink, Loader2, Mail, Send, Star, X } from "lucide-react";
import { siteConfig } from "@/config/site";
import { useAuthStore } from "@/stores/useAuthStore";
import { reportAppIssue, sendContactMessage } from "@/services/api";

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
    <footer className="site-footer mt-24 border-t border-border">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-10 sm:flex-row sm:items-end sm:justify-between sm:px-6 lg:px-8">
        <div className="max-w-sm space-y-2">
          <p className="font-serif text-lg font-semibold">{siteConfig.name}</p>
          <p className="text-sm leading-relaxed text-text-muted">{siteConfig.tagline}</p>
        </div>

        <div className="flex flex-col gap-4 sm:items-end">
          <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-medium text-text-muted">
            {isAdmin ? (
              <>
                <Link href="/admin" className="link-underline hover:text-text">
                  Curator Studio
                </Link>
                <Link href="/admin?tab=requests" className="link-underline hover:text-text">
                  Proposals Salon
                </Link>
                <Link href="/admin?tab=users" className="link-underline hover:text-text">
                  Community Members
                </Link>
                <Link href="/announcements" className="link-underline hover:text-text">
                  Announcements
                </Link>
              </>
            ) : (
              <>
                <Link href="/browse" className="link-underline hover:text-text">
                  Browse
                </Link>
                <Link href="/read-your-own" className="link-underline hover:text-text">
                  Read your own
                </Link>
                <Link href="/bookshelf" className="link-underline hover:text-text">
                  Bookshelf
                </Link>
                <Link href="/announcements" className="link-underline hover:text-text">
                  Announcements
                </Link>
              </>
            )}
          </nav>

          {!isAdmin && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setContactNotice(null);
                  setContactOpen(true);
                }}
                className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5"
              >
                <Mail className="h-3.5 w-3.5 text-primary" /> Contact Developer
              </button>
              <button
                type="button"
                onClick={() => {
                  setIssueNotice(null);
                  setReportOpen(true);
                }}
                className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5 border-rose-500/30 hover:border-rose-500/60"
              >
                <Bug className="h-3.5 w-3.5 text-rose-500" /> Report Issue
              </button>
              <a
                href={siteConfig.links.github}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5 border-amber-500/40 hover:border-amber-500"
                title="Support Sunlit Pages by starring the GitHub repository"
              >
                <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" /> Star Repo
              </a>
            </div>
          )}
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
            onClick={() => setContactOpen(false)}
          >
            <div
              className="card w-full max-w-lg p-6 sm:p-8 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto"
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
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
            onClick={() => setReportOpen(false)}
          >
            <div
              className="card w-full max-w-lg p-6 sm:p-8 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto"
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
                    <select
                      value={issueCategory}
                      onChange={(e) => setIssueCategory(e.target.value as typeof issueCategory)}
                      className="input h-10 text-xs"
                    >
                      <option value="bug">Bug / Broken Behavior</option>
                      <option value="ui">Visual / Layout Issue</option>
                      <option value="performance">Slow / Performance</option>
                      <option value="feature">Feature Suggestion</option>
                      <option value="other">Other</option>
                    </select>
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
