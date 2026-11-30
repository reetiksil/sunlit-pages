"use client";

import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from "recharts";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import {
  BookOpen,
  FileText,
  Users,
  Eye,
  Plus,
  Trash2,
  ShieldAlert,
  ArrowUp,
  ArrowDown,
  Edit2,
  Inbox,
  CheckCircle,
  XCircle,
  Upload,
  Image as ImageIcon,
  Check,
  Ban,
  UserCheck,
  UserX,
  Star,
  Layers,
  MessageSquare,
  AlertTriangle,
  RefreshCw,
  Megaphone,
  Pin,
  Flag,
} from "lucide-react";
import { useAuthStore } from "@/stores/useAuthStore";
import Link from "next/link";
import {
  getAllBooks,
  deleteBook,
  upsertBook,
  getUsers,
  saveChapter,
  deleteChapter,
  reorderChapters,
  getChapters,
  getAdminRequests,
  updateBookRequestStatus,
  getGenres,
  clearAdminRequests,
  banUser,
  warnUser,
  deleteUser,
  getUserActivity,
  deleteComment,
  getAdminAnalytics,
  getAnnouncements,
  adminCreateAnnouncement,
  adminUpdateAnnouncement,
  adminDeleteAnnouncement,
  getAdminCommentReports,
  updateCommentReportStatus,
  deleteCommentReport,
} from "@/services/api";
import {
  AdminUserComment,
  AnnouncementPriority,
  Book,
  Chapter,
  CommentReport,
  CommentReportStatus,
  GenreSlug,
  BookRequest,
  User,
  Review,
} from "@/types";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { CommentsSection } from "@/components/social/CommentsSection";

export default function AdminDashboardPage() {
  const user = useAuthStore((s) => s.user);
  const status = useAuthStore((s) => s.status);
  const isAdmin = user?.role === "admin";
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<"overview" | "books" | "editor" | "requests" | "users" | "announcements" | "reports">("overview");
  const { data: books = [] } = useQuery({ queryKey: ["books-all"], queryFn: getAllBooks, enabled: isAdmin });
  const { data: users = [], refetch: refetchUsers, isFetching: isFetchingUsers } = useQuery({
    queryKey: ["users"],
    queryFn: getUsers,
    enabled: isAdmin,
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: tab === "users" ? 15_000 : false,
  });
  const { data: requests = [] } = useQuery({ queryKey: ["admin-requests"], queryFn: getAdminRequests, enabled: isAdmin });
  const { data: genres = [] } = useQuery({ queryKey: ["genres"], queryFn: getGenres });
  const { data: announcements = [] } = useQuery({
    queryKey: ["announcements"],
    queryFn: getAnnouncements,
    enabled: isAdmin,
  });
  const { data: commentReports = [] } = useQuery({
    queryKey: ["admin-comment-reports"],
    queryFn: getAdminCommentReports,
    enabled: isAdmin,
  });
  const openReportsCount = commentReports.filter((r) => r.status === "open").length;
  const { data: analytics } = useQuery({
    queryKey: ["admin-analytics"],
    queryFn: getAdminAnalytics,
    enabled: isAdmin,
    staleTime: 30_000,
  });
  const [chartMode, setChartMode] = useState<"activity" | "books">("activity");
  const [search, setSearch] = useState("");
  const [flash, setFlash] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [annTitle, setAnnTitle] = useState("");
  const [annMessage, setAnnMessage] = useState("");
  const [annPriority, setAnnPriority] = useState<AnnouncementPriority>("info");
  const [annPinned, setAnnPinned] = useState(true);
  const [expandedAnnReplies, setExpandedAnnReplies] = useState<string | null>(null);

  // User Profile Modal State
  const [selectedUserForProfile, setSelectedUserForProfile] = useState<User | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search).get("tab");
      if (p === "books" || p === "editor" || p === "requests" || p === "users" || p === "overview" || p === "announcements" || p === "reports") {
        setTab(p);
      }
    }
  }, []);

  // Book Form State (Create / Edit)
  const [editingBookId, setEditingBookId] = useState<string | null>(null);
  const [bookTitle, setBookTitle] = useState("");
  const [bookAuthor, setBookAuthor] = useState("");
  const [bookBlurb, setBookBlurb] = useState("");
  const [bookDesc, setBookDesc] = useState("");
  const [bookGenres, setBookGenres] = useState<GenreSlug[]>(["fantasy"]);
  const [bookStatus, setBookStatus] = useState<"ongoing" | "completed">("ongoing");
  const [bookLanguage, setBookLanguage] = useState("English");
  const [bookCoverUrl, setBookCoverUrl] = useState("");

  // Chapter Editor State
  const [selectedBookId, setSelectedBookId] = useState("");
  const [editingChapterId, setEditingChapterId] = useState<string | null>(null);
  const [chapterTitle, setChapterTitle] = useState("Chapter One");
  const [chapterNumber, setChapterNumber] = useState(1);

  // Fetch chapters for selected book
  const { data: bookChapters = [], refetch: refetchChapters } = useQuery({
    queryKey: ["admin-chapters", selectedBookId],
    queryFn: () => getChapters(selectedBookId),
    enabled: !!selectedBookId,
  });

  // Fetch activity for selected user in profile modal
  const [extraUserComments, setExtraUserComments] = useState<AdminUserComment[]>([]);
  const [loadingMoreComments, setLoadingMoreComments] = useState(false);

  useEffect(() => {
    setExtraUserComments([]);
  }, [selectedUserForProfile?.id]);

  const { data: userActivity, isLoading: isLoadingActivity } = useQuery({
    queryKey: ["user-activity", selectedUserForProfile?.id],
    enabled: !!selectedUserForProfile?.id,
    queryFn: () => getUserActivity(selectedUserForProfile!.id, { commentsOffset: 0, commentsLimit: 15 }),
  });

  const handleLoadMoreUserComments = async () => {
    if (!selectedUserForProfile || loadingMoreComments) return;
    const loaded = (userActivity?.comments?.items.length ?? 0) + extraUserComments.length;
    setLoadingMoreComments(true);
    try {
      const next = await getUserActivity(selectedUserForProfile.id, {
        commentsOffset: loaded,
        commentsLimit: 15,
      });
      setExtraUserComments((prev) => {
        const seen = new Set([
          ...(userActivity?.comments?.items.map((c) => c.id) ?? []),
          ...prev.map((c) => c.id),
        ]);
        return [...prev, ...next.comments.items.filter((c) => !seen.has(c.id))];
      });
    } catch (err) {
      setFlash({ kind: "err", text: err instanceof Error ? err.message : "Could not load more comments." });
    } finally {
      setLoadingMoreComments(false);
    }
  };

  const deleteUserCommentMutation = useMutation({
    mutationFn: (c: AdminUserComment) => deleteComment(c.targetType, c.targetId, c.id),
    onSuccess: (_res, deleted) => {
      setExtraUserComments((prev) => prev.filter((c) => c.id !== deleted.id));
      queryClient.invalidateQueries({ queryKey: ["user-activity", selectedUserForProfile?.id] });
      setFlash({ kind: "ok", text: "Comment deleted." });
    },
    onError: (e: unknown) =>
      setFlash({ kind: "err", text: e instanceof Error ? e.message : "Could not delete comment." }),
  });

  const combinedUserComments = [...(userActivity?.comments?.items ?? []), ...extraUserComments];
  const totalUserComments = userActivity?.comments?.total ?? combinedUserComments.length;
  const hasMoreUserComments = combinedUserComments.length < totalUserComments;

  const editor = useEditor({
    extensions: [StarterKit],
    content: "<p>Write or paste your chapter prose here…</p>",
  });

  const onError = (e: unknown) =>
    setFlash({ kind: "err", text: e instanceof Error ? e.message : "Something went wrong." });

  // Mutations
  const removeBookMutation = useMutation({
    mutationFn: deleteBook,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["books-all"] });
      setFlash({ kind: "ok", text: "Book removed successfully." });
    },
    onError,
  });

  const upsertBookMutation = useMutation({
    mutationFn: upsertBook,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["books-all"] });
      resetBookForm();
      setFlash({ kind: "ok", text: editingBookId ? "Book updated." : "Book created." });
    },
    onError,
  });

  const saveChapterMutation = useMutation({
    mutationFn: ({ bookId, chapter }: { bookId: string; chapter: Chapter }) => saveChapter(bookId, chapter),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["books-all"] });
      refetchChapters();
      setFlash({ kind: "ok", text: "Chapter saved successfully." });
    },
    onError,
  });

  const deleteChapterMutation = useMutation({
    mutationFn: ({ bookId, chapterId }: { bookId: string; chapterId: string }) => deleteChapter(bookId, chapterId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["books-all"] });
      refetchChapters();
      setFlash({ kind: "ok", text: "Chapter deleted." });
    },
    onError,
  });

  const reorderMutation = useMutation({
    mutationFn: ({ bookId, chapterIds }: { bookId: string; chapterIds: string[] }) =>
      reorderChapters(bookId, chapterIds),
    onSuccess: () => {
      refetchChapters();
      setFlash({ kind: "ok", text: "Chapters reordered." });
    },
    onError,
  });

  const updateRequestMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "pending" | "seen" | "fulfilled" | "rejected" }) =>
      updateBookRequestStatus(id, status),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-requests"] });
      setFlash({ kind: "ok", text: "Request status updated." });
    },
    onError,
  });

  const clearRequestsMutation = useMutation({
    mutationFn: (onlyResolved?: boolean) => clearAdminRequests(onlyResolved),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["admin-requests"] });
      setFlash({ kind: "ok", text: `Cleared ${data.cleared} book requests.` });
    },
    onError,
  });

  const banUserMutation = useMutation({
    mutationFn: ({ userId, isBanned }: { userId: string; isBanned: boolean }) => banUser(userId, isBanned),
    onSuccess: (res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      if (selectedUserForProfile && selectedUserForProfile.id === vars.userId) {
        setSelectedUserForProfile({
          ...selectedUserForProfile,
          isBanned: vars.isBanned,
          warnings: res.user?.warnings ?? (vars.isBanned ? selectedUserForProfile.warnings : 0),
        });
      }
      setFlash({ kind: "ok", text: vars.isBanned ? "User account has been banned." : "User ban has been lifted." });
    },
    onError,
  });

  const warnUserMutation = useMutation({
    mutationFn: (userId: string) => warnUser(userId),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      if (selectedUserForProfile && selectedUserForProfile.id === res.user.id) {
        setSelectedUserForProfile(res.user);
      }
      setFlash({
        kind: "ok",
        text: res.autoBanned
          ? `Warning ${res.user.warnings ?? 3}/3 issued — user automatically banned.`
          : `Warning ${res.user.warnings ?? 1}/3 issued to user.`,
      });
    },
    onError,
  });

  const deleteUserMutation = useMutation({
    mutationFn: (userId: string) => deleteUser(userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
      setSelectedUserForProfile(null);
      setFlash({ kind: "ok", text: "User account removed." });
    },
    onError,
  });

  const createAnnouncementMutation = useMutation({
    mutationFn: () =>
      adminCreateAnnouncement({
        title: annTitle,
        message: annMessage,
        priority: annPriority,
        pinned: annPinned,
      }),
    onSuccess: () => {
      setAnnTitle("");
      setAnnMessage("");
      setAnnPriority("info");
      setAnnPinned(true);
      queryClient.invalidateQueries({ queryKey: ["announcements"] });
      setFlash({ kind: "ok", text: "Announcement published to home page." });
    },
    onError,
  });

  const toggleAnnouncementPinMutation = useMutation({
    mutationFn: ({ id, pinned }: { id: string; pinned: boolean }) =>
      adminUpdateAnnouncement(id, { pinned }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["announcements"] });
    },
    onError,
  });

  const deleteAnnouncementMutation = useMutation({
    mutationFn: (id: string) => adminDeleteAnnouncement(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["announcements"] });
      setFlash({ kind: "ok", text: "Announcement deleted." });
    },
    onError,
  });

  const updateReportStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: CommentReportStatus }) =>
      updateCommentReportStatus(id, status),
    onSuccess: (_res, vars) => {
      queryClient.invalidateQueries({ queryKey: ["admin-comment-reports"] });
      setFlash({ kind: "ok", text: `Report marked as ${vars.status}.` });
    },
    onError,
  });

  const deleteReportMutation = useMutation({
    mutationFn: (id: string) => deleteCommentReport(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-comment-reports"] });
      setFlash({ kind: "ok", text: "Report entry removed." });
    },
    onError,
  });

  const deleteReportedCommentMutation = useMutation({
    mutationFn: async (report: CommentReport) => {
      try {
        await deleteComment(report.targetType, report.targetId, report.commentId);
      } catch {
        // Comment may have already been removed; still resolve the report
      }
      return updateCommentReportStatus(report.id, "resolved");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-comment-reports"] });
      queryClient.invalidateQueries({ queryKey: ["comments"] });
      setFlash({ kind: "ok", text: "Reported comment removed and report resolved." });
    },
    onError,
  });

  const resetBookForm = () => {
    setEditingBookId(null);
    setBookTitle("");
    setBookAuthor("");
    setBookBlurb("");
    setBookDesc("");
    setBookGenres(["fantasy"]);
    setBookStatus("ongoing");
    setBookLanguage("English");
    setBookCoverUrl("");
  };

  const startEditBook = (b: Book) => {
    setEditingBookId(b.id);
    setBookTitle(b.title);
    setBookAuthor(b.author);
    setBookBlurb(b.blurb);
    setBookDesc(b.description);
    setBookGenres(b.genres);
    setBookStatus(b.status);
    setBookLanguage(b.language || "English");
    setBookCoverUrl(b.coverImageUrl || "");
    setTab("books");
  };

  const handleCoverUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setFlash({ kind: "err", text: "Cover image must be under 2MB." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setBookCoverUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveBook = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookTitle.trim() || !bookAuthor.trim()) return;

    const slug =
      editingBookId && books.find((b) => b.id === editingBookId)?.slug
        ? books.find((b) => b.id === editingBookId)!.slug
        : bookTitle.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || `book-${Date.now()}`;

    const bookData: Book = {
      id: editingBookId || `book-${Date.now()}`,
      slug,
      title: bookTitle.trim(),
      author: bookAuthor.trim(),
      blurb: bookBlurb.trim() || "A serene and contemplative tale.",
      description: bookDesc.trim() || bookBlurb.trim() || "A serene and contemplative tale.",
      status: bookStatus,
      genres: bookGenres.length ? bookGenres : ["fantasy"],
      rating: editingBookId ? (books.find((b) => b.id === editingBookId)?.rating ?? 0) : 0,
      views: editingBookId ? (books.find((b) => b.id === editingBookId)?.views ?? 0) : 0,
      language: bookLanguage,
      coverImageUrl: bookCoverUrl || undefined,
      chapterCount: editingBookId ? (books.find((b) => b.id === editingBookId)?.chapterCount ?? 1) : 0,
      coverStyle: {
        gradientFrom: "#FCE7B2",
        gradientTo: "#A8DCC3",
        accentColor: "#2F3B4A",
        motif: "sun",
      },
      updatedAt: new Date().toISOString(),
      createdAt: editingBookId ? (books.find((b) => b.id === editingBookId)?.createdAt ?? new Date().toISOString()) : new Date().toISOString(),
    };

    upsertBookMutation.mutate(bookData);
  };

  const handleMoveChapter = (index: number, direction: "up" | "down") => {
    if (!selectedBookId || !bookChapters.length) return;
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= bookChapters.length) return;

    const list = [...bookChapters];
    const [moved] = list.splice(index, 1);
    list.splice(targetIndex, 0, moved);

    reorderMutation.mutate({
      bookId: selectedBookId,
      chapterIds: list.map((c) => c.id),
    });
  };

  const pendingRequestsCount = requests.filter((r) => r.status === "pending").length;

  if (status === "loading") {
    return <p className="px-4 py-24 text-center text-sm text-text-muted" role="status">Checking your access…</p>;
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-xl space-y-5 px-4 py-24 text-center">
        <ShieldAlert className="mx-auto h-12 w-12 text-primary" aria-hidden />
        <h1 className="font-serif text-3xl font-semibold">Curator Studio Access Required</h1>
        <p className="text-sm text-text-muted">
          {user
            ? "Your account currently has reader access. Only predetermined administrators may access this studio."
            : "Please sign in with administrator credentials."}
        </p>
        <Link href={user ? "/" : "/login?next=/admin"} className="btn btn-primary">
          {user ? "Back to Library" : "Sign In"}
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8 space-y-8">
      {/* Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/70 pb-6">
        <div>
          <div className="flex items-center gap-2 text-primary">
            <span className="text-xs uppercase tracking-widest font-bold">Royal Salon Administration</span>
          </div>
          <h1 className="font-serif text-3xl sm:text-4xl font-semibold tracking-tight">Curator Studio</h1>
          <p className="text-xs text-text-muted">Publish literature, manage chapters, and fulfill reader acquisition requests.</p>
        </div>

        <div className="flex flex-wrap rounded-2xl border border-border bg-surface p-1 shadow-sm gap-1">
          {(
            [
              { id: "overview", label: "Overview" },
              { id: "books", label: "Book Management" },
              { id: "editor", label: "Chapter Studio" },
              { id: "requests", label: "Requests", badge: pendingRequestsCount },
              { id: "users", label: "Users" },
              { id: "announcements", label: "Announcements" },
              { id: "reports", label: "Reports", badge: openReportsCount },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`relative rounded-xl px-4 py-2 text-xs font-semibold transition-all ${
                tab === item.id ? "bg-primary text-primary-fg shadow-sm" : "text-text-muted hover:text-text"
              }`}
            >
              {item.label}
              {"badge" in item && item.badge > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-danger text-white">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {flash && (
        <div
          role={flash.kind === "err" ? "alert" : "status"}
          className={`rounded-2xl px-4 py-3 text-sm font-medium flex items-center justify-between border ${
            flash.kind === "err" ? "bg-accent-blush/25 border-accent-blush/40 text-danger" : "bg-accent-mint/25 border-accent-mint/40 text-text"
          }`}
        >
          <span>{flash.text}</span>
          <button type="button" onClick={() => setFlash(null)} className="text-xs font-bold ml-2">✕</button>
        </div>
      )}

      {/* Overview Tab */}
      {tab === "overview" && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
            {[
              { label: "Total Book Views", value: analytics?.summary.totalViews ?? books.reduce((n, b) => n + (b.views ?? 0), 0), icon: Eye },
              { label: "Catalog Books", value: analytics?.summary.totalBooks ?? books.length, icon: BookOpen },
              { label: "Published Chapters", value: analytics?.summary.totalChapters ?? books.reduce((n, b) => n + b.chapterCount, 0), icon: FileText },
              { label: "Comments (7d)", value: analytics?.summary.recentComments7d ?? 0, icon: MessageSquare },
              {
                label: `Readers (${analytics?.summary.verifiedUsers ?? users.filter((u) => u.isVerified).length} verified)`,
                value: analytics?.summary.totalUsers ?? users.length,
                icon: Users,
              },
            ].map((stat) => (
              <div key={stat.label} className="card p-5 space-y-2 border border-border">
                <stat.icon className="h-5 w-5 text-primary" />
                <p className="font-serif text-2xl font-bold">{stat.value.toLocaleString()}</p>
                <p className="text-xs text-text-muted">{stat.label}</p>
              </div>
            ))}
          </div>

          <div className="card p-6 border border-border space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-lg font-semibold">Reading Salon Traffic &amp; Trends</h2>
                <p className="text-xs text-text-muted">
                  {chartMode === "activity"
                    ? "Live 7-day community activity (comments, new registrations, and proposals)."
                    : "Most-read catalog titles ranked by total reader views."}
                </p>
              </div>
              <div className="inline-flex rounded-full border border-border bg-surface-soft p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setChartMode("activity")}
                  className={`rounded-full px-3 py-1 font-semibold transition-colors ${
                    chartMode === "activity" ? "bg-primary text-primary-fg" : "text-text-muted hover:text-text"
                  }`}
                >
                  7-Day Activity
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode("books")}
                  className={`rounded-full px-3 py-1 font-semibold transition-colors ${
                    chartMode === "books" ? "bg-primary text-primary-fg" : "text-text-muted hover:text-text"
                  }`}
                >
                  Top Books by Views
                </button>
              </div>
            </div>

            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === "activity" ? (
                  <AreaChart data={analytics?.dailyTrends ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(154,166,189,0.2)" />
                    <XAxis dataKey="day" stroke="#9AA6BD" fontSize={12} />
                    <YAxis allowDecimals={false} stroke="#9AA6BD" fontSize={12} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="comments"
                      name="Comments"
                      stroke="#F6B94C"
                      fill="#F6B94C"
                      fillOpacity={0.25}
                    />
                    <Area
                      type="monotone"
                      dataKey="newUsers"
                      name="New Users"
                      stroke="#8EC9E8"
                      fill="#8EC9E8"
                      fillOpacity={0.2}
                    />
                    <Area
                      type="monotone"
                      dataKey="proposals"
                      name="Proposals"
                      stroke="#A8DCC3"
                      fill="#A8DCC3"
                      fillOpacity={0.2}
                    />
                  </AreaChart>
                ) : (
                  <BarChart data={analytics?.topBooks ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(154,166,189,0.2)" />
                    <XAxis dataKey="name" stroke="#9AA6BD" fontSize={11} />
                    <YAxis allowDecimals={false} stroke="#9AA6BD" fontSize={12} />
                    <Tooltip />
                    <Bar dataKey="views" name="Total Views" fill="#F6B94C" radius={[8, 8, 0, 0]} />
                  </BarChart>
                )}
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}

      {/* Books Tab (Add, Edit, Delete Books) */}
      {tab === "books" && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Book Form (Create / Edit) */}
          <form onSubmit={handleSaveBook} className="card p-6 space-y-4 border border-border lg:col-span-5 shadow-sm">
            <div className="flex items-center justify-between border-b border-border/60 pb-3">
              <h2 className="font-serif text-xl font-bold">
                {editingBookId ? "Edit Book" : "Add New Book"}
              </h2>
              {editingBookId && (
                <button type="button" onClick={resetBookForm} className="text-xs text-primary hover:underline">
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="field">
              <label className="label">Book Title *</label>
              <input
                type="text"
                required
                value={bookTitle}
                onChange={(e) => setBookTitle(e.target.value)}
                placeholder="Title"
                className="input"
              />
            </div>

            <div className="field">
              <label className="label">Author *</label>
              <input
                type="text"
                required
                value={bookAuthor}
                onChange={(e) => setBookAuthor(e.target.value)}
                placeholder="Author Name"
                className="input"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="field">
                <label className="label">Status</label>
                <CustomSelect
                  value={bookStatus}
                  onChange={(val) => setBookStatus(val as "ongoing" | "completed")}
                  options={[
                    { value: "ongoing", label: "Ongoing" },
                    { value: "completed", label: "Completed" },
                  ]}
                />
              </div>
              <div className="field">
                <label className="label">Language</label>
                <input
                  type="text"
                  value={bookLanguage}
                  onChange={(e) => setBookLanguage(e.target.value)}
                  placeholder="English"
                  className="input"
                />
              </div>
            </div>

            <div className="field">
              <label className="label">Genres (Multi-select)</label>
              <div className="flex flex-wrap gap-1.5 p-2 rounded-xl border border-border bg-bg/50">
                {genres.map((g) => {
                  const active = bookGenres.includes(g.slug);
                  return (
                    <button
                      type="button"
                      key={g.id}
                      onClick={() =>
                        setBookGenres((prev) =>
                          active ? prev.filter((s) => s !== g.slug) : [...prev, g.slug]
                        )
                      }
                      className={`px-2.5 py-1 rounded-full text-xs font-medium transition-all ${
                        active
                          ? "bg-primary text-primary-fg font-semibold shadow-xs"
                          : "border border-border/60 hover:bg-surface-soft"
                      }`}
                    >
                      {g.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="field">
              <label className="label">Short Blurb</label>
              <input
                type="text"
                value={bookBlurb}
                onChange={(e) => setBookBlurb(e.target.value)}
                placeholder="One-sentence teaser"
                className="input"
              />
            </div>

            <div className="field">
              <label className="label">Full Description</label>
              <textarea
                rows={3}
                value={bookDesc}
                onChange={(e) => setBookDesc(e.target.value)}
                placeholder="Full synopsis…"
                className="input py-2 h-auto resize-none"
              />
            </div>

            {/* Cover Image Upload / URL */}
            <div className="field">
              <label className="label">Cover Image</label>
              <div className="flex items-center gap-3">
                {bookCoverUrl ? (
                  <div className="relative h-16 w-12 rounded-lg overflow-hidden border border-border flex-shrink-0">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={bookCoverUrl} alt="Cover preview" className="h-full w-full object-cover" />
                  </div>
                ) : (
                  <div className="h-16 w-12 rounded-lg border border-dashed border-border flex items-center justify-center bg-surface-soft flex-shrink-0">
                    <ImageIcon className="h-5 w-5 text-text-muted" />
                  </div>
                )}
                <div className="flex-1 space-y-1">
                  <label className="btn btn-ghost btn-sm cursor-pointer inline-flex items-center gap-1.5">
                    <Upload className="h-3.5 w-3.5" /> Upload File
                    <input type="file" accept="image/*" onChange={handleCoverUpload} className="hidden" />
                  </label>
                  <input
                    type="url"
                    value={bookCoverUrl}
                    onChange={(e) => setBookCoverUrl(e.target.value)}
                    placeholder="Or paste image URL"
                    className="input h-8 text-xs"
                  />
                </div>
              </div>
            </div>

            <button type="submit" disabled={upsertBookMutation.isPending} className="btn btn-primary w-full shadow-md">
              {upsertBookMutation.isPending ? "Saving…" : editingBookId ? "Update Book" : "Create Book"}
            </button>
          </form>

          {/* Book Catalog Table */}
          <div className="card p-5 sm:p-6 space-y-4 border border-border lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-serif text-xl font-bold">Books in Catalog ({books.length})</h2>
              <input
                type="search"
                placeholder="Search catalog…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="input h-9 w-full sm:w-48 text-xs"
              />
            </div>

            <div className="divide-y divide-border/70 overflow-hidden">
              {books
                .filter((b) => b.title.toLowerCase().includes(search.toLowerCase()))
                .map((b) => (
                  <div key={b.id} className="flex flex-wrap items-center justify-between py-3.5 gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {b.coverImageUrl ? (
                        <div className="h-12 w-9 rounded overflow-hidden flex-shrink-0 border border-border">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={b.coverImageUrl} alt={b.title} className="h-full w-full object-cover" />
                        </div>
                      ) : (
                        <div
                          className="h-12 w-9 rounded flex-shrink-0 flex items-center justify-center text-[9px] font-bold text-white uppercase text-center p-0.5"
                          style={{ background: `linear-gradient(135deg, ${b.coverStyle.gradientFrom}, ${b.coverStyle.gradientTo})` }}
                        >
                          {b.title.slice(0, 3)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-serif font-medium truncate">{b.title}</p>
                        <p className="text-xs text-text-muted truncate">
                          {b.author} · {b.status} · {b.chapterCount} chapters
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedBookId(b.id);
                          setTab("editor");
                        }}
                        className="btn btn-ghost btn-sm text-xs"
                      >
                        Chapters
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditBook(b)}
                        className="p-2 text-text-muted hover:text-text rounded-lg"
                        title="Edit Book"
                      >
                        <Edit2 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Delete "${b.title}" and its chapters?`)) {
                            removeBookMutation.mutate(b.id);
                          }
                        }}
                        className="p-2 text-danger hover:bg-accent-blush/20 rounded-lg"
                        title="Delete Book"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Chapter Studio Tab (Add, Edit, Reorder, Delete Chapters) */}
      {tab === "editor" && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Chapter Composer */}
          <div className="card p-6 space-y-4 border border-border lg:col-span-7">
            <h2 className="font-serif text-xl font-bold">Chapter Composer</h2>
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
              <div className="field">
                <label className="label">Target Book *</label>
                <CustomSelect
                  searchable={true}
                  placeholder="Search or choose a book…"
                  value={selectedBookId}
                  onChange={(val) => {
                    setSelectedBookId(val);
                    setEditingChapterId(null);
                  }}
                  options={[
                    { value: "", label: "Choose a book…" },
                    ...books.map((b) => ({
                      value: b.id,
                      label: b.title,
                      sublabel: b.author,
                    })),
                  ]}
                />
              </div>
              <div className="field">
                <label className="label">Chapter #</label>
                <input
                  type="number"
                  min={0}
                  className="input"
                  value={chapterNumber}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setChapterNumber(Number.isInteger(val) && val >= 0 ? val : 0);
                  }}
                />
              </div>
            </div>

            <div className="field">
              <label className="label">Chapter Title *</label>
              <input
                type="text"
                value={chapterTitle}
                onChange={(e) => setChapterTitle(e.target.value)}
                placeholder="e.g. Chapter 1: The Gathering Dawn"
                className="input font-serif"
              />
            </div>

            <div className="field">
              <label className="label">Prose Content</label>
              <div className="min-h-[260px] rounded-2xl border border-border bg-bg p-4 prose max-w-none text-text">
                <EditorContent editor={editor} />
              </div>
            </div>

            <div className="flex gap-2">
              {editingChapterId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingChapterId(null);
                    setChapterTitle("Chapter Next");
                    setChapterNumber((bookChapters.length || 0) + 1);
                    editor?.commands.setContent("<p>Write chapter text here…</p>");
                  }}
                  className="btn btn-ghost"
                >
                  Cancel Edit
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary flex-1 shadow-md"
                disabled={!selectedBookId || !chapterTitle.trim() || saveChapterMutation.isPending}
                onClick={() => {
                  const text = editor?.getText({ blockSeparator: "\n\n" }) ?? "";
                  const content = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
                  if (!content.length) {
                    setFlash({ kind: "err", text: "Please write some chapter content." });
                    return;
                  }
                  saveChapterMutation.mutate({
                    bookId: selectedBookId,
                    chapter: {
                      id: editingChapterId || `${selectedBookId}-ch-${chapterNumber}-${Date.now()}`,
                      bookId: selectedBookId,
                      number: chapterNumber,
                      title: chapterTitle.trim(),
                      content,
                      wordCount: content.join(" ").split(/\s+/).length,
                      publishedAt: new Date().toISOString(),
                      status: "published",
                    },
                  });
                }}
              >
                {saveChapterMutation.isPending ? "Saving…" : editingChapterId ? "Update Chapter" : "Save Chapter"}
              </button>
            </div>
          </div>

          {/* Chapters Reorder & Delete List */}
          <div className="card p-6 space-y-4 border border-border lg:col-span-5">
            <h2 className="font-serif text-xl font-bold">
              Existing Chapters ({bookChapters.length})
            </h2>
            {!selectedBookId ? (
              <p className="text-xs text-text-muted">Select a book on the left to inspect and reorder its chapters.</p>
            ) : bookChapters.length === 0 ? (
              <p className="text-xs text-text-muted">No chapters published for this book yet.</p>
            ) : (
              <div className="divide-y divide-border/60">
                {bookChapters.map((ch, idx) => (
                  <div key={ch.id} className="flex items-center justify-between py-3 gap-2">
                    <div className="min-w-0">
                      <p className="font-serif font-medium text-sm truncate">
                        {ch.number}. {ch.title}
                      </p>
                      <p className="text-[11px] text-text-muted">{ch.wordCount.toLocaleString()} words</p>
                    </div>

                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0 || reorderMutation.isPending}
                        onClick={() => handleMoveChapter(idx, "up")}
                        className="p-1 rounded hover:bg-surface-soft disabled:opacity-30"
                        title="Move Up"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === bookChapters.length - 1 || reorderMutation.isPending}
                        onClick={() => handleMoveChapter(idx, "down")}
                        className="p-1 rounded hover:bg-surface-soft disabled:opacity-30"
                        title="Move Down"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingChapterId(ch.id);
                          setChapterTitle(ch.title);
                          setChapterNumber(ch.number);
                          const escapeHtml = (s: string) =>
                            s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
                          editor?.commands.setContent(
                            ch.content.map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br />")}</p>`).join("")
                          );
                        }}
                        className="p-1 text-text-muted hover:text-text rounded"
                        title="Edit Chapter"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Delete chapter "${ch.title}"?`)) {
                            deleteChapterMutation.mutate({ bookId: selectedBookId, chapterId: ch.id });
                          }
                        }}
                        className="p-1 text-danger hover:bg-accent-blush/20 rounded"
                        title="Delete Chapter"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Book Requests Tab (Notifications, Review, Fulfill/Reject & Clear) */}
      {tab === "requests" && (
        <div className="card p-6 space-y-5 border border-border shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
            <div>
              <h2 className="font-serif text-xl font-bold">Reader Book Requests</h2>
              <p className="text-xs text-text-muted">Review book proposals from verified readers.</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs px-3 py-1 rounded-full bg-primary/20 text-text font-semibold">
                {pendingRequestsCount} Pending
              </span>
              {requests.length > 0 && (
                <div className="flex items-center gap-1.5 ml-2">
                  <button
                    type="button"
                    disabled={clearRequestsMutation.isPending}
                    onClick={() => {
                      if (window.confirm("Clear all fulfilled and rejected requests?")) {
                        clearRequestsMutation.mutate(true);
                      }
                    }}
                    className="btn btn-ghost btn-sm text-xs"
                    title="Clear resolved requests"
                  >
                    Clear Resolved
                  </button>
                  <button
                    type="button"
                    disabled={clearRequestsMutation.isPending}
                    onClick={() => {
                      if (window.confirm("Are you sure you want to clear ALL requests?")) {
                        clearRequestsMutation.mutate(false);
                      }
                    }}
                    className="btn btn-danger btn-sm text-xs inline-flex items-center gap-1"
                    title="Clear all requests"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Clear All
                  </button>
                </div>
              )}
            </div>
          </div>

          {requests.length === 0 ? (
            <p className="py-12 text-center text-sm text-text-muted">No reader requests submitted yet.</p>
          ) : (
            <div className="divide-y divide-border/60">
              {requests.map((req) => (
                <div key={req.id} className="py-4 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <h3 className="font-serif font-semibold text-base text-text">
                        {req.title} <span className="font-normal text-text-muted">by {req.author}</span>
                      </h3>
                      <p className="text-xs text-text-muted">
                        Requested by <strong>{req.userName}</strong> ({req.userEmail}) · {new Date(req.createdAt).toLocaleDateString()}
                      </p>
                      {req.note && (
                        <p className="mt-1 text-xs italic bg-surface-soft p-2 rounded-lg border border-border/40">
                          &ldquo;{req.note}&rdquo;
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span
                        className={`text-xs px-2.5 py-1 rounded-full font-semibold uppercase tracking-wider text-[10px] ${
                          req.status === "fulfilled"
                            ? "bg-accent-mint/30 text-green-700 dark:text-green-300"
                            : req.status === "rejected"
                            ? "bg-accent-blush/30 text-danger"
                            : req.status === "seen"
                            ? "bg-accent-sky/30 text-accent-sky-fg"
                            : "bg-primary/25 text-primary-fg"
                        }`}
                      >
                        {req.status}
                      </span>

                      {req.status === "pending" && (
                        <button
                          type="button"
                          onClick={() => updateRequestMutation.mutate({ id: req.id, status: "seen" })}
                          className="btn btn-ghost btn-sm text-xs"
                        >
                          Mark Seen
                        </button>
                      )}

                      {req.status !== "fulfilled" && (
                        <button
                          type="button"
                          onClick={() => updateRequestMutation.mutate({ id: req.id, status: "fulfilled" })}
                          className="btn btn-primary btn-sm text-xs inline-flex items-center gap-1"
                        >
                          <CheckCircle className="h-3.5 w-3.5" /> Fulfill
                        </button>
                      )}

                      {req.status !== "rejected" && (
                        <button
                          type="button"
                          onClick={() => updateRequestMutation.mutate({ id: req.id, status: "rejected" })}
                          className="btn btn-danger btn-sm text-xs inline-flex items-center gap-1"
                        >
                          <XCircle className="h-3.5 w-3.5" /> Reject
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Users Tab with Profile View, Ban, and Delete */}
      {tab === "users" && (
        <div className="card p-6 border border-border space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
            <div>
              <h2 className="font-serif text-xl font-bold">Registered Community Members ({users.length})</h2>
              <p className="text-xs text-text-muted">Manage readers, inspect activity profiles, and handle moderation.</p>
            </div>
            <button
              type="button"
              onClick={() => refetchUsers()}
              disabled={isFetchingUsers}
              className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetchingUsers ? "animate-spin" : ""}`} />
              {isFetchingUsers ? "Refreshing…" : "Refresh"}
            </button>
          </div>
          <div className="divide-y divide-border/60">
            {users.map((u) => (
              <div key={u.id} className="flex flex-wrap items-center justify-between py-3.5 text-sm gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {u.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={u.avatarUrl}
                      alt={u.name}
                      className="h-9 w-9 rounded-full object-cover border border-border shrink-0"
                    />
                  ) : (
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-primary/15 text-primary font-serif font-bold text-sm shrink-0">
                      {u.name.charAt(0).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-text">{u.name}</p>
                      {u.isVerified ? (
                        <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          Verified
                        </span>
                      ) : (
                        <span className="rounded-full bg-surface-soft border border-border px-2 py-0.5 text-[10px] font-medium text-text-muted">
                          Unverified
                        </span>
                      )}
                      {(u.warnings ?? 0) > 0 && (
                        <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300">
                          Warnings: {u.warnings}/3
                        </span>
                      )}
                      {u.isBanned && (
                        <span className="rounded-full bg-danger/20 border border-danger/40 px-2 py-0.5 text-[10px] font-bold text-danger">
                          Banned
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-text-muted">{u.email}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-3 py-0.5 text-xs font-semibold capitalize ${
                      u.role === "admin" ? "bg-primary text-primary-fg" : "bg-surface-soft text-text"
                    }`}
                  >
                    {u.role}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedUserForProfile(u)}
                    className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5"
                  >
                    <Users className="h-3.5 w-3.5 text-primary" /> View Profile & Activity
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Announcements Tab */}
      {tab === "announcements" && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createAnnouncementMutation.mutate();
            }}
            className="card p-6 space-y-4 border border-border lg:col-span-5 h-fit"
          >
            <h2 className="font-serif text-xl font-bold flex items-center gap-2">
              <Megaphone className="h-5 w-5 text-primary" /> Post Announcement
            </h2>
            <div className="field">
              <label className="label">Title *</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="e.g. Scheduled Maintenance or New Anthology"
                className="input"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="field">
                <label className="label">Priority</label>
                <CustomSelect
                  ariaLabel="Announcement priority"
                  variant="input"
                  size="sm"
                  value={annPriority}
                  onChange={(val) => setAnnPriority(val as AnnouncementPriority)}
                  options={[
                    { value: "info", label: "Info / General" },
                    { value: "important", label: "Important" },
                    { value: "maintenance", label: "Maintenance" },
                    { value: "feature", label: "New Feature (Login Popup)" },
                  ]}
                />
              </div>
              <div className="field justify-end">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-text cursor-pointer py-2.5">
                  <input
                    type="checkbox"
                    checked={annPinned}
                    onChange={(e) => setAnnPinned(e.target.checked)}
                    className="h-4 w-4 rounded accent-primary"
                  />
                  Pin to top
                </label>
              </div>
            </div>
            {annPriority === "feature" && (
              <p className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                Shows as a one-time popup window to each signed-in user on login.
              </p>
            )}
            <div className="field">
              <label className="label">Announcement Message *</label>
              <textarea
                rows={4}
                required
                minLength={4}
                maxLength={2000}
                value={annMessage}
                onChange={(e) => setAnnMessage(e.target.value)}
                placeholder="Write an announcement visible in the Announcements page (and one-time popup for New Feature)…"
                className="input py-2.5 h-auto resize-y text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={createAnnouncementMutation.isPending}
              className="btn btn-primary w-full"
            >
              {createAnnouncementMutation.isPending ? "Publishing…" : "Publish Announcement"}
            </button>
          </form>

          <div className="card p-6 space-y-4 border border-border lg:col-span-7">
            <h2 className="font-serif text-xl font-bold">Published Announcements ({announcements.length})</h2>
            {announcements.length === 0 ? (
              <p className="text-xs text-text-muted italic py-8 text-center">
                No announcements published yet.
              </p>
            ) : (
              <div className="space-y-3">
                {announcements.map((ann) => (
                  <div
                    key={ann.id}
                    className="rounded-2xl border border-border bg-surface-soft/30 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {ann.pinned && <Pin className="h-3.5 w-3.5 text-primary shrink-0" />}
                        <h3 className="font-serif font-bold text-sm text-text truncate">{ann.title}</h3>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            ann.priority === "feature"
                              ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                              : ann.priority === "maintenance"
                              ? "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                              : ann.priority === "important"
                              ? "bg-primary/20 text-text"
                              : "bg-surface-soft text-text-muted"
                          }`}
                        >
                          {ann.priority === "feature" ? "New Feature" : ann.priority}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedAnnReplies((prev) => (prev === ann.id ? null : ann.id))
                          }
                          className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1"
                        >
                          <MessageSquare className="h-3.5 w-3.5 text-primary" />
                          Replies ({ann.replyCount ?? 0})
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            toggleAnnouncementPinMutation.mutate({ id: ann.id, pinned: !ann.pinned })
                          }
                          className="btn btn-ghost btn-sm text-xs"
                        >
                          {ann.pinned ? "Unpin" : "Pin"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm("Remove this announcement?")) {
                              deleteAnnouncementMutation.mutate(ann.id);
                            }
                          }}
                          className="p-1.5 rounded-lg text-danger hover:bg-danger/10"
                          title="Delete announcement"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-text-muted whitespace-pre-line">{ann.message}</p>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
                      <span>
                        Posted by {ann.authorName} · {new Date(ann.createdAt).toLocaleString()}
                      </span>
                      <Link
                        href={`/announcements?announcement=${encodeURIComponent(ann.id)}`}
                        className="font-semibold text-primary hover:underline"
                      >
                        Open public thread →
                      </Link>
                    </div>
                    {expandedAnnReplies === ann.id && (
                      <div className="mt-3 pt-3 border-t border-border/60">
                        <CommentsSection
                          targetType="announcement"
                          targetId={ann.id}
                          heading="Reader Replies"
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: COMMENT REPORTS */}
      {tab === "reports" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-xl font-bold flex items-center gap-2">
                <Flag className="h-5 w-5 text-amber-600" />
                Comment Moderation Reports ({openReportsCount} open)
              </h2>
              <p className="text-xs text-text-muted">
                Review comments flagged by readers, jump to context, warn or ban authors, or remove offending comments.
              </p>
            </div>
          </div>

          {commentReports.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-border p-12 text-center space-y-2">
              <Flag className="mx-auto h-10 w-10 text-text-muted opacity-40" />
              <p className="text-sm text-text-muted">No reported comments yet. The salon discussion is calm.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {commentReports.map((r) => (
                <div key={r.id} className="rounded-3xl border border-border bg-surface p-5 space-y-3 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase ${
                          r.status === "open"
                            ? "bg-amber-500/20 text-amber-800 dark:text-amber-300"
                            : r.status === "resolved"
                            ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                            : "bg-surface-soft text-text-muted"
                        }`}
                      >
                        {r.status}
                      </span>
                      <span className="rounded-full border border-border bg-surface-soft/70 px-2.5 py-0.5 text-[11px] font-semibold capitalize">
                        {r.reason.replace("_", " ")}
                      </span>
                      {r.targetLabel && (
                        <span className="text-xs text-text-muted">in {r.targetLabel}</span>
                      )}
                    </div>
                    <span className="text-[11px] text-text-muted">
                      {new Date(r.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <div className="rounded-2xl border border-border/70 bg-surface-soft/45 p-3 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-text">
                        Author: {r.commentAuthorName}
                      </span>
                      <span className="text-text-muted">
                        Reported by {r.reporterName}
                      </span>
                    </div>
                    <p className="text-sm italic text-text-main">&ldquo;{r.commentExcerpt}&rdquo;</p>
                    {r.details && (
                      <p className="text-xs text-text-muted pt-1 border-t border-border/50">
                        Reporter note: {r.details}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {r.targetHref && (
                        <Link
                          href={r.targetHref}
                          className="btn btn-ghost btn-sm rounded-full text-xs"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View Comment
                        </Link>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Delete this comment by ${r.commentAuthorName}?`)) {
                            deleteReportedCommentMutation.mutate(r);
                          }
                        }}
                        disabled={deleteReportedCommentMutation.isPending}
                        className="btn btn-sm rounded-full bg-danger/15 text-danger hover:bg-danger/25 text-xs"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete Comment
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Issue a formal warning to ${r.commentAuthorName}?`)) {
                            warnUserMutation.mutate(r.commentAuthorId);
                          }
                        }}
                        disabled={warnUserMutation.isPending}
                        className="btn btn-sm rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 hover:bg-amber-500/25 text-xs"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Warn Author
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm(`Ban ${r.commentAuthorName} from commenting?`)) {
                            banUserMutation.mutate({ userId: r.commentAuthorId, isBanned: true });
                          }
                        }}
                        disabled={banUserMutation.isPending}
                        className="btn btn-sm rounded-full bg-danger/10 text-danger hover:bg-danger/20 text-xs"
                      >
                        <Ban className="h-3.5 w-3.5" />
                        Ban Author
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {r.status === "open" ? (
                        <>
                          <button
                            type="button"
                            onClick={() => updateReportStatusMutation.mutate({ id: r.id, status: "resolved" })}
                            className="btn btn-ghost btn-sm text-xs"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Resolve
                          </button>
                          <button
                            type="button"
                            onClick={() => updateReportStatusMutation.mutate({ id: r.id, status: "dismissed" })}
                            className="btn btn-ghost btn-sm text-xs"
                          >
                            Dismiss
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => updateReportStatusMutation.mutate({ id: r.id, status: "open" })}
                          className="btn btn-ghost btn-sm text-xs"
                        >
                          Reopen
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          if (window.confirm("Remove this report entry?")) {
                            deleteReportMutation.mutate(r.id);
                          }
                        }}
                        title="Remove report entry"
                        className="p-1.5 rounded-lg text-text-muted hover:text-danger hover:bg-danger/10"
                      >
                        <XCircle className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* User Profile & Activity Modal */}
      {mounted &&
        selectedUserForProfile &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            className="modal-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
            onClick={() => setSelectedUserForProfile(null)}
          >
          <div
            className="modal-panel-in w-full max-w-2xl rounded-3xl border border-border bg-surface p-6 sm:p-8 space-y-6 shadow-2xl max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-border/60 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-serif text-2xl font-bold text-text">{selectedUserForProfile.name}</h3>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${
                      selectedUserForProfile.role === "admin"
                        ? "bg-primary text-primary-fg"
                        : "bg-surface-soft text-text"
                    }`}
                  >
                    {selectedUserForProfile.role}
                  </span>
                  {selectedUserForProfile.isBanned ? (
                    <span className="rounded-full bg-danger/20 border border-danger/40 px-2 py-0.5 text-xs font-bold text-danger">
                      Banned
                    </span>
                  ) : (
                    <span className="rounded-full bg-accent-mint/30 px-2 py-0.5 text-xs font-medium text-text">
                      Active
                    </span>
                  )}
                  {selectedUserForProfile.role !== "admin" && (
                    <span className="rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                      Warnings: {selectedUserForProfile.warnings ?? 0}/3
                    </span>
                  )}
                </div>
                <p className="text-xs text-text-muted mt-0.5">{selectedUserForProfile.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserForProfile(null)}
                className="text-text-muted hover:text-text p-1 text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {/* Moderation Controls (Ban / Unban / Remove) */}
            {selectedUserForProfile.role !== "admin" && (
              <div className="rounded-2xl border border-border/70 bg-surface-soft/60 p-4 flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs font-semibold text-text">Account Moderation:</span>
                <div className="flex flex-wrap items-center gap-2">
                  {!selectedUserForProfile.isBanned && (
                    <button
                      type="button"
                      disabled={warnUserMutation.isPending}
                      onClick={() => {
                        const nextCount = (selectedUserForProfile.warnings ?? 0) + 1;
                        if (
                          window.confirm(
                            nextCount >= 3
                              ? `Issue warning 3/3 to "${selectedUserForProfile.name}"? This will automatically ban the user.`
                              : `Issue warning ${nextCount}/3 to "${selectedUserForProfile.name}"?`
                          )
                        ) {
                          warnUserMutation.mutate(selectedUserForProfile.id);
                        }
                      }}
                      className="btn btn-sm text-xs inline-flex items-center gap-1.5 border border-amber-600/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
                    >
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Issue Warning ({selectedUserForProfile.warnings ?? 0}/3)
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={banUserMutation.isPending}
                    onClick={() =>
                      banUserMutation.mutate({
                        userId: selectedUserForProfile.id,
                        isBanned: !selectedUserForProfile.isBanned,
                      })
                    }
                    className={`btn btn-sm text-xs inline-flex items-center gap-1.5 ${
                      selectedUserForProfile.isBanned
                        ? "btn-primary"
                        : "border border-amber-600/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10"
                    }`}
                  >
                    {selectedUserForProfile.isBanned ? (
                      <>
                        <UserCheck className="h-3.5 w-3.5" /> Lift Ban
                      </>
                    ) : (
                      <>
                        <Ban className="h-3.5 w-3.5" /> Ban User
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={deleteUserMutation.isPending}
                    onClick={() => {
                      if (window.confirm(`Permanently remove user "${selectedUserForProfile.name}"?`)) {
                        deleteUserMutation.mutate(selectedUserForProfile.id);
                      }
                    }}
                    className="btn btn-danger btn-sm text-xs inline-flex items-center gap-1.5"
                  >
                    <UserX className="h-3.5 w-3.5" /> Remove User
                  </button>
                </div>
              </div>
            )}

            {/* User Activity: Reviews & Book Requests */}
            <div className="space-y-6">
              {/* User Reviews */}
              <div className="space-y-3">
                <h4 className="font-serif text-base font-bold text-text flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-primary" />
                  Reader Reflections & Reviews ({userActivity?.reviews.length ?? 0})
                </h4>
                {isLoadingActivity ? (
                  <p className="text-xs text-text-muted">Loading activity…</p>
                ) : !userActivity?.reviews.length ? (
                  <p className="text-xs text-text-muted italic bg-surface-soft/40 p-3 rounded-xl border border-border/40">
                    No book reflections submitted by this user yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {userActivity.reviews.map((rev) => {
                      const matchedBook = books.find((b) => b.id === rev.bookId);
                      const resolvedBookTitle = rev.bookTitle || matchedBook?.title || "Unknown Book";
                      const resolvedBookSlug = rev.bookSlug || matchedBook?.slug;
                      return (
                        <div key={rev.id} className="rounded-xl border border-border/60 bg-surface-soft/30 p-3 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-text flex items-center gap-1.5">
                              <span className="text-amber-500">{"★".repeat(rev.rating)}</span>
                              <span>{rev.title || "Reflection"}</span>
                            </span>
                            <span className="text-text-muted text-[11px]">{new Date(rev.createdAt).toLocaleDateString()}</span>
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-text-muted">
                            <BookOpen className="h-3 w-3 text-primary shrink-0" />
                            <span>Book:</span>
                            {resolvedBookSlug ? (
                              <Link
                                href={`/book/${resolvedBookSlug}`}
                                onClick={() => setSelectedUserForProfile(null)}
                                className="font-semibold text-primary hover:underline truncate"
                              >
                                {resolvedBookTitle}
                              </Link>
                            ) : (
                              <span className="font-semibold text-text truncate">{resolvedBookTitle}</span>
                            )}
                          </div>
                          <p className="text-xs text-text-muted whitespace-pre-line">{rev.content}</p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* User Posted Comments */}
              <div className="space-y-3 border-t border-border/60 pt-4">
                <h4 className="font-serif text-base font-bold text-text flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-primary" />
                  Posted Comments ({totalUserComments})
                </h4>
                {isLoadingActivity ? (
                  <p className="text-xs text-text-muted">Loading comments…</p>
                ) : combinedUserComments.length === 0 ? (
                  <p className="text-xs text-text-muted italic bg-surface-soft/40 p-3 rounded-xl border border-border/40">
                    No book or chapter comments posted by this user yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {combinedUserComments.map((cmt) => (
                      <div key={cmt.id} className="rounded-xl border border-border/60 bg-surface-soft/30 p-3 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="uppercase tracking-wider font-bold text-[10px] px-1.5 py-0.5 rounded bg-surface-soft border border-border/60 shrink-0">
                              {cmt.targetType}
                            </span>
                            {cmt.targetHref ? (
                              <Link
                                href={cmt.targetHref}
                                onClick={() => setSelectedUserForProfile(null)}
                                className="font-semibold text-primary hover:underline truncate"
                              >
                                {cmt.targetLabel || cmt.targetId}
                              </Link>
                            ) : (
                              <span className="font-semibold text-text truncate">
                                {cmt.targetLabel || cmt.targetId}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span>{new Date(cmt.createdAt).toLocaleDateString()}</span>
                            <button
                              type="button"
                              disabled={deleteUserCommentMutation.isPending}
                              onClick={() => {
                                if (window.confirm("Remove this comment?")) {
                                  deleteUserCommentMutation.mutate(cmt);
                                }
                              }}
                              className="p-1 rounded text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 transition-colors"
                              title="Delete comment"
                              aria-label="Delete comment"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-text whitespace-pre-line break-words">{cmt.content}</p>
                        <div className="flex items-center gap-3 text-[11px] text-text-muted pt-0.5">
                          <span>👍 {cmt.likeCount}</span>
                          <span>👎 {cmt.dislikeCount}</span>
                        </div>
                      </div>
                    ))}
                    {hasMoreUserComments && (
                      <div className="pt-1 flex justify-center">
                        <button
                          type="button"
                          onClick={handleLoadMoreUserComments}
                          disabled={loadingMoreComments}
                          className="btn btn-ghost btn-sm text-xs"
                        >
                          {loadingMoreComments
                            ? "Loading…"
                            : `Load More Comments (${totalUserComments - combinedUserComments.length} remaining)`}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* User Book Requests */}
              <div className="space-y-3 border-t border-border/60 pt-4">
                <h4 className="font-serif text-base font-bold text-text flex items-center gap-2">
                  <BookOpen className="h-4 w-4 text-primary" />
                  Submitted Book Proposals ({userActivity?.requests.length ?? 0})
                </h4>
                {isLoadingActivity ? (
                  <p className="text-xs text-text-muted">Loading proposals…</p>
                ) : !userActivity?.requests.length ? (
                  <p className="text-xs text-text-muted italic bg-surface-soft/40 p-3 rounded-xl border border-border/40">
                    No book requests submitted by this user yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {userActivity.requests.map((req) => (
                      <div key={req.id} className="rounded-xl border border-border/60 bg-surface-soft/30 p-3 space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-text">
                            {req.title} <span className="font-normal text-text-muted">by {req.author}</span>
                          </span>
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-surface-soft border border-border/60">
                            {req.status}
                          </span>
                        </div>
                        {req.note && <p className="text-xs italic text-text-muted">&ldquo;{req.note}&rdquo;</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
