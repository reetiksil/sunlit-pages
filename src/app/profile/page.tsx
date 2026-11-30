"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  BookHeart,
  BookOpen,
  CheckCheck,
  Edit3,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
  Reply,
  Send,
  ShieldAlert,
  Star,
  Trash2,
  User as UserIcon,
} from "lucide-react";
import { useAuthStore } from "@/stores/useAuthStore";
import { useBookshelfStore } from "@/stores/useBookshelfStore";
import {
  deleteComment,
  editComment,
  getAllBooks,
  getUserNotifications,
  getUserProfile,
  markNotificationsRead,
  postComment,
  updateUserProfile,
} from "@/services/api";
import { formatMentionHandle } from "@/lib/utils";
import type { AdminUserComment, CommentTargetType } from "@/types";

type ProfileTab = "info" | "library" | "comments" | "reviews" | "notifications";

function ProfileContent() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const logout = useAuthStore((s) => s.logout);
  const refreshAuth = useAuthStore((s) => s.refresh);
  const { shelf, progress } = useBookshelfStore();

  const [tab, setTab] = useState<ProfileTab>("info");
  const [editingProfile, setEditingProfile] = useState(false);
  const [editName, setEditName] = useState("");
  const [editBio, setEditBio] = useState("");
  const [editAvatarUrl, setEditAvatarUrl] = useState("");
  const [profileMsg, setProfileMsg] = useState<string | null>(null);

  const [replyingComment, setReplyingComment] = useState<AdminUserComment | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [editingComment, setEditingComment] = useState<AdminUserComment | null>(null);
  const [editCommentText, setEditCommentText] = useState("");
  const [commentActionError, setCommentActionError] = useState<string | null>(null);
  const [extraComments, setExtraComments] = useState<AdminUserComment[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search).get("tab");
      if (p === "info" || p === "library" || p === "comments" || p === "reviews" || p === "notifications") {
        setTab(p);
      }
    }
  }, []);

  const { data: profileData, isLoading } = useQuery({
    queryKey: ["user-profile"],
    queryFn: () => getUserProfile({ commentsOffset: 0, commentsLimit: 20 }),
  });

  const { data: notifData } = useQuery({
    queryKey: ["user-notifications"],
    queryFn: () => getUserNotifications(0, 30),
    refetchInterval: 30_000,
  });

  const { data: allBooks = [] } = useQuery({
    queryKey: ["books-all"],
    queryFn: getAllBooks,
    enabled: tab === "library",
  });

  useEffect(() => {
    if (profileData?.user) {
      setEditName(profileData.user.name);
      setEditBio(profileData.user.bio ?? "");
      setEditAvatarUrl(profileData.user.avatarUrl ?? "");
    }
  }, [profileData?.user]);

  const handleAvatarFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setProfileMsg("Please choose an image file (PNG, JPG, WebP, or GIF).");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setProfileMsg("Please select an image smaller than 5MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const img = new window.Image();
      img.onload = () => {
        const maxSize = 256;
        const scale = Math.min(1, maxSize / Math.max(img.width || maxSize, img.height || maxSize));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          const dataUrl = canvas.toDataURL("image/webp", 0.85);
          setEditAvatarUrl(dataUrl);
          setProfileMsg(null);
        }
      };
      img.onerror = () => setProfileMsg("Could not process this image file.");
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const updateMutation = useMutation({
    mutationFn: () => updateUserProfile({ name: editName, bio: editBio, avatarUrl: editAvatarUrl }),
    onSuccess: async () => {
      setEditingProfile(false);
      setProfileMsg("Profile updated successfully.");
      await refreshAuth();
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      queryClient.invalidateQueries({ queryKey: ["comments"] });
      queryClient.invalidateQueries({ queryKey: ["reviews"] });
    },
    onError: (e: unknown) => {
      setProfileMsg(e instanceof Error ? e.message : "Could not update profile.");
    },
  });

  const markReadMutation = useMutation({
    mutationFn: (id?: string) => markNotificationsRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["user-notifications"] });
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
    },
  });

  const replyMutation = useMutation({
    mutationFn: ({ targetType, targetId, parentId, text }: {
      targetType: CommentTargetType;
      targetId: string;
      parentId: string;
      text: string;
    }) => postComment(targetType, targetId, text, parentId),
    onSuccess: () => {
      setReplyingComment(null);
      setReplyText("");
      setReplyError(null);
      setExtraComments([]);
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      queryClient.invalidateQueries({ queryKey: ["user-notifications"] });
      queryClient.invalidateQueries({ queryKey: ["comments"] });
    },
    onError: (e: unknown) => {
      setReplyError(e instanceof Error ? e.message : "Could not post reply.");
    },
  });

  const editMyCommentMutation = useMutation({
    mutationFn: ({ c, text }: { c: AdminUserComment; text: string }) =>
      editComment(c.targetType, c.targetId, c.id, text),
    onSuccess: (updated) => {
      setEditingComment(null);
      setEditCommentText("");
      setCommentActionError(null);
      setExtraComments((prev) => prev.map((item) => (item.id === updated.id ? { ...item, content: updated.content } : item)));
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      queryClient.invalidateQueries({ queryKey: ["comments"] });
    },
    onError: (e: unknown) => {
      setCommentActionError(e instanceof Error ? e.message : "Could not edit comment.");
    },
  });

  const deleteMyCommentMutation = useMutation({
    mutationFn: (c: AdminUserComment) => deleteComment(c.targetType, c.targetId, c.id),
    onSuccess: (_res, deleted) => {
      setCommentActionError(null);
      setExtraComments((prev) => prev.filter((item) => item.id !== deleted.id));
      queryClient.invalidateQueries({ queryKey: ["user-profile"] });
      queryClient.invalidateQueries({ queryKey: ["comments"] });
    },
    onError: (e: unknown) => {
      setCommentActionError(e instanceof Error ? e.message : "Could not delete comment.");
    },
  });

  const handleLoadMoreComments = async () => {
    if (loadingMore) return;
    const loaded = (profileData?.comments.items.length ?? 0) + extraComments.length;
    setLoadingMore(true);
    try {
      const next = await getUserProfile({ commentsOffset: loaded, commentsLimit: 20 });
      setExtraComments((prev) => {
        const seen = new Set([
          ...(profileData?.comments.items.map((c) => c.id) ?? []),
          ...prev.map((c) => c.id),
        ]);
        return [...prev, ...next.comments.items.filter((c) => !seen.has(c.id))];
      });
    } finally {
      setLoadingMore(false);
    }
  };

  if (isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-14">
        <div className="h-64 animate-pulse rounded-3xl bg-surface-soft" />
      </div>
    );
  }

  if (!profileData?.user) {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center space-y-4">
        <h1 className="font-serif text-2xl font-semibold">Sign in to view your profile</h1>
        <Link href="/login?next=/profile" className="btn btn-primary">
          Sign in
        </Link>
      </div>
    );
  }

  const u = profileData.user;
  const stats = profileData.stats;
  const unreadCount = notifData?.unreadCount ?? profileData.unreadNotifications ?? 0;
  const combinedComments = [...profileData.comments.items, ...extraComments];
  const canLoadMoreComments = combinedComments.length < profileData.comments.total;
  const shelfIds = Object.keys(shelf);
  const booksReadCount = Object.keys(progress).length;

  const tabs: Array<{ id: ProfileTab; label: string; badge?: number }> = [
    { id: "info", label: "Info" },
    { id: "library", label: "Library" },
    { id: "comments", label: "Comments" },
    { id: "reviews", label: "Reviews" },
    { id: "notifications", label: "Notifications", badge: unreadCount },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Header Identity Card */}
      <div className="card p-6 border border-border flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          {u.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={u.avatarUrl}
              alt={u.name}
              className="h-16 w-16 rounded-2xl object-cover border border-border shrink-0"
            />
          ) : (
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/20 text-primary font-serif text-2xl font-bold shrink-0">
              {u.name.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-serif text-2xl font-bold text-text">{u.name}</h1>
              <span className="rounded-full bg-surface-soft px-2.5 py-0.5 text-xs font-semibold capitalize text-text">
                {u.role}
              </span>
              {u.isBanned && (
                <span className="rounded-full bg-danger/20 border border-danger/40 px-2.5 py-0.5 text-xs font-bold text-danger">
                  Banned
                </span>
              )}
            </div>
            <p className="text-xs text-text-muted flex items-center gap-1.5">
              <Mail className="h-3.5 w-3.5" /> {u.email}
            </p>
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-xl px-4 py-2.5 text-xs font-semibold transition-all flex items-center justify-center gap-1.5 border ${
              tab === t.id
                ? "bg-primary text-primary-fg border-primary shadow-xs"
                : "bg-surface border-border text-text-muted hover:text-text hover:bg-surface-soft"
            }`}
          >
            <span>{t.label}</span>
            {typeof t.badge === "number" && t.badge > 0 && (
              <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* TAB 1: INFO + ACTIVITY STATS */}
      {tab === "info" && (
        <div className="space-y-6">
          <div className="card p-6 border border-border space-y-5">
            <div className="flex items-center justify-between border-b border-border/60 pb-3">
              <h2 className="font-serif text-lg font-bold">Profile</h2>
              {profileMsg && <span className="text-xs text-primary font-medium">{profileMsg}</span>}
            </div>

            {editingProfile ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  updateMutation.mutate();
                }}
                className="space-y-4"
              >
                <div className="field">
                  <label className="label">Profile Picture</label>
                  <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-border bg-surface-soft/40 p-3.5">
                    {editAvatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={editAvatarUrl}
                        alt="Avatar preview"
                        className="h-14 w-14 rounded-2xl object-cover border border-border shrink-0"
                      />
                    ) : (
                      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/20 text-primary font-serif text-xl font-bold shrink-0">
                        {(editName || u.name).charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="flex-1 min-w-[200px] space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="btn btn-ghost btn-sm text-xs cursor-pointer">
                          Upload Image
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            onChange={handleAvatarFileChange}
                            className="sr-only"
                          />
                        </label>
                        {editAvatarUrl && (
                          <button
                            type="button"
                            onClick={() => setEditAvatarUrl("")}
                            className="btn btn-ghost btn-sm text-xs text-danger"
                          >
                            Remove Photo
                          </button>
                        )}
                      </div>
                      <input
                        type="url"
                        value={editAvatarUrl.startsWith("data:") ? "" : editAvatarUrl}
                        onChange={(e) => setEditAvatarUrl(e.target.value)}
                        placeholder="…or paste an https:// image URL"
                        className="input h-9 text-xs"
                      />
                    </div>
                  </div>
                </div>
                <div className="field">
                  <label className="label">User Name</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={60}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="input"
                  />
                </div>
                <div className="field">
                  <label className="label">About</label>
                  <textarea
                    rows={3}
                    maxLength={400}
                    value={editBio}
                    onChange={(e) => setEditBio(e.target.value)}
                    placeholder="Tell fellow readers a bit about your favorite genres…"
                    className="input py-2 h-auto resize-none"
                  />
                </div>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={updateMutation.isPending}
                    className="btn btn-primary btn-sm"
                  >
                    {updateMutation.isPending ? "Saving…" : "Save Changes"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingProfile(false)}
                    className="btn btn-ghost btn-sm"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <dl className="divide-y divide-border/50 text-sm">
                  <div className="grid grid-cols-3 py-2.5">
                    <dt className="text-text-muted font-medium">User Name</dt>
                    <dd className="col-span-2 font-semibold text-text">{u.name}</dd>
                  </div>
                  <div className="grid grid-cols-3 py-2.5">
                    <dt className="text-text-muted font-medium">Mention Handle</dt>
                    <dd className="col-span-2 font-mono text-xs text-primary">@{formatMentionHandle(u.name)}</dd>
                  </div>
                  <div className="grid grid-cols-3 py-2.5">
                    <dt className="text-text-muted font-medium">Role</dt>
                    <dd className="col-span-2 capitalize text-text">{u.role}</dd>
                  </div>
                  <div className="grid grid-cols-3 py-2.5">
                    <dt className="text-text-muted font-medium">E-mail</dt>
                    <dd className="col-span-2 text-text break-all">{u.email}</dd>
                  </div>
                  <div className="grid grid-cols-3 py-2.5">
                    <dt className="text-text-muted font-medium">About</dt>
                    <dd className="col-span-2 text-text-muted whitespace-pre-line">
                      {u.bio || "—"}
                    </dd>
                  </div>
                  <div className="grid grid-cols-3 py-2.5">
                    <dt className="text-text-muted font-medium">Warnings</dt>
                    <dd className="col-span-2 text-text">{u.warnings ?? 0} / 3</dd>
                  </div>
                  <div className="grid grid-cols-3 py-2.5">
                    <dt className="text-text-muted font-medium">Registered</dt>
                    <dd className="col-span-2 text-text">
                      {new Date(u.joinedAt).toLocaleString()}
                    </dd>
                  </div>
                </dl>

                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await logout();
                      router.push("/");
                      router.refresh();
                    }}
                    className="btn btn-ghost btn-sm inline-flex items-center gap-1.5"
                  >
                    <LogOut className="h-3.5 w-3.5" /> Sign Out
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMsg(null);
                      setEditingProfile(true);
                    }}
                    className="btn btn-primary btn-sm inline-flex items-center gap-1.5"
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Update Profile
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Activity Stats */}
          <div className="card p-6 border border-border space-y-5">
            <h2 className="font-serif text-lg font-bold border-b border-border/60 pb-3">Activity Stats</h2>

            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-text-muted mb-2">
                  Comment Stats
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Comments</p>
                    <p className="font-serif text-xl font-bold mt-1">{stats.comments}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Likes</p>
                    <p className="font-serif text-xl font-bold mt-1">{stats.commentLikes}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Dislikes</p>
                    <p className="font-serif text-xl font-bold mt-1">{stats.commentDislikes}</p>
                  </div>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-text-muted mb-2">
                  Review Stats
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Reviews</p>
                    <p className="font-serif text-xl font-bold mt-1">{stats.reviews}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Likes</p>
                    <p className="font-serif text-xl font-bold mt-1">{stats.reviewLikes}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Dislikes</p>
                    <p className="font-serif text-xl font-bold mt-1">{stats.reviewDislikes}</p>
                  </div>
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-text-muted mb-2">
                  Book Stats
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Bookmarked</p>
                    <p className="font-serif text-xl font-bold mt-1">{shelfIds.length}</p>
                  </div>
                  <div className="rounded-2xl border border-border bg-surface-soft/50 p-3.5">
                    <p className="text-xs text-text-muted">Books Read</p>
                    <p className="font-serif text-xl font-bold mt-1">{booksReadCount}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: LIBRARY */}
      {tab === "library" && (
        <div className="card p-6 border border-border space-y-4">
          <div className="flex items-center justify-between border-b border-border/60 pb-3">
            <h2 className="font-serif text-lg font-bold flex items-center gap-2">
              <BookHeart className="h-4 w-4 text-primary" /> Saved Bookshelf ({shelfIds.length})
            </h2>
            <Link href="/bookshelf" className="text-xs font-semibold text-primary hover:underline">
              Open Full Bookshelf →
            </Link>
          </div>
          {shelfIds.length === 0 ? (
            <p className="text-xs text-text-muted italic py-6 text-center">
              Your bookshelf is currently empty. Browse the catalog to add books.
            </p>
          ) : (
            <div className="divide-y divide-border/60">
              {shelfIds.map((id) => {
                const b = allBooks.find((item) => item.id === id);
                if (!b) return null;
                const prog = progress[b.id];
                const totalCh = Math.max(prog?.totalChapters || b.chapterCount || 1, 1);
                const pct = prog ? Math.min(100, Math.round((prog.lastChapter / totalCh) * 100)) : 0;
                return (
                  <div key={b.id} className="flex flex-wrap items-center justify-between py-3.5 gap-3">
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <Link
                        href={`/book/${b.slug}`}
                        className="font-serif font-semibold text-sm text-text hover:text-primary truncate block"
                      >
                        {b.title}
                      </Link>
                      <p className="text-xs text-text-muted capitalize">
                        {shelf[id].replace(/-/g, " ")}
                        {prog
                          ? ` · Chapter ${prog.lastChapter} of ${totalCh} (${pct}% · ${prog.readChapters.length}/${totalCh} read)`
                          : ` · ${b.chapterCount} chapters (Not started)`}
                      </p>
                      {prog && (
                        <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-surface-soft">
                          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                        </div>
                      )}
                    </div>
                    <Link
                      href={prog ? `/book/${b.slug}/chapter/${prog.lastChapter}` : `/book/${b.slug}`}
                      className="btn btn-ghost btn-sm text-xs shrink-0"
                    >
                      {prog ? "Continue" : "Open"}
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: USER COMMENTS (WITH EDIT, DELETE & INLINE REPLY) */}
      {tab === "comments" && (
        <div className="card p-6 border border-border space-y-4">
          <h2 className="font-serif text-lg font-bold flex items-center gap-2 border-b border-border/60 pb-3">
            <MessageSquare className="h-4 w-4 text-primary" /> My Comments ({profileData.comments.total})
          </h2>
          {commentActionError && (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {commentActionError}
            </p>
          )}
          {combinedComments.length === 0 ? (
            <p className="text-xs text-text-muted italic py-6 text-center">
              You haven&apos;t posted any comments yet.
            </p>
          ) : (
            <div className="space-y-3">
              {combinedComments.map((c) => (
                <div key={c.id} className="rounded-2xl border border-border bg-surface-soft/30 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {c.targetHref ? (
                      <Link href={c.targetHref} className="font-semibold text-primary hover:underline truncate">
                        {c.targetLabel || c.targetId}
                      </Link>
                    ) : (
                      <span className="font-semibold text-text">{c.targetLabel || c.targetId}</span>
                    )}
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-text-muted">
                        {new Date(c.createdAt).toLocaleDateString()}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCommentActionError(null);
                          if (editingComment?.id === c.id) {
                            setEditingComment(null);
                            setEditCommentText("");
                          } else {
                            setEditingComment(c);
                            setEditCommentText(c.content);
                          }
                        }}
                        className="p-1 rounded text-text-muted hover:text-text hover:bg-surface-soft"
                        title="Edit comment"
                        aria-label="Edit comment"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={deleteMyCommentMutation.isPending}
                        onClick={() => {
                          if (window.confirm("Remove this comment?")) {
                            deleteMyCommentMutation.mutate(c);
                          }
                        }}
                        className="p-1 rounded text-danger hover:bg-danger/10"
                        title="Delete comment"
                        aria-label="Delete comment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  {editingComment?.id === c.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (editCommentText.trim().length < 2) return;
                        editMyCommentMutation.mutate({ c, text: editCommentText.trim() });
                      }}
                      className="space-y-2 pt-1"
                    >
                      <textarea
                        rows={2}
                        required
                        minLength={2}
                        maxLength={1500}
                        value={editCommentText}
                        onChange={(e) => setEditCommentText(e.target.value)}
                        className="w-full rounded-xl border border-border bg-bg px-3 py-2 text-xs text-text focus:outline-none focus:ring-2 focus:ring-primary/50"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingComment(null);
                            setEditCommentText("");
                          }}
                          className="btn btn-ghost btn-sm text-xs"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={editMyCommentMutation.isPending}
                          className="btn btn-primary btn-sm text-xs"
                        >
                          {editMyCommentMutation.isPending ? "Saving…" : "Save Edit"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <p className="text-sm text-text whitespace-pre-line break-words">{c.content}</p>
                  )}
                  <div className="flex items-center justify-between text-xs text-text-muted pt-1">
                    <div className="flex items-center gap-3">
                      <span>👍 {c.likeCount}</span>
                      <span>👎 {c.dislikeCount}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setReplyError(null);
                        if (replyingComment?.id === c.id) {
                          setReplyingComment(null);
                          setReplyText("");
                        } else {
                          setReplyingComment(c);
                          setReplyText("");
                        }
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                    >
                      <Reply className="h-3.5 w-3.5" />
                      {replyingComment?.id === c.id ? "Cancel" : "Reply"}
                    </button>
                  </div>

                  {replyingComment?.id === c.id && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (replyText.trim().length < 2) return;
                        replyMutation.mutate({
                          targetType: c.targetType,
                          targetId: c.targetId,
                          parentId: c.parentId || c.id,
                          text: replyText.trim(),
                        });
                      }}
                      className="mt-2 pt-2 border-t border-border/50 space-y-2"
                    >
                      <textarea
                        rows={2}
                        required
                        minLength={2}
                        maxLength={1500}
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        placeholder="Write a follow-up reply (mention with @FirstLast, e.g. @ReetikSil)…"
                        className="w-full rounded-xl border border-border bg-bg px-3 py-2 text-xs text-text focus:outline-none focus:ring-2 focus:ring-primary/50"
                      />
                      {replyError && (
                        <p role="alert" className="text-xs font-medium text-danger">
                          {replyError}
                        </p>
                      )}
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={replyMutation.isPending}
                          className="btn btn-primary btn-sm text-xs inline-flex items-center gap-1"
                        >
                          {replyMutation.isPending ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          Post Reply
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              ))}
              {canLoadMoreComments && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={handleLoadMoreComments}
                    disabled={loadingMore}
                    className="btn btn-ghost btn-sm text-xs"
                  >
                    {loadingMore
                      ? "Loading…"
                      : `Load More (${profileData.comments.total - combinedComments.length} remaining)`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: REVIEWS */}
      {tab === "reviews" && (
        <div className="card p-6 border border-border space-y-4">
          <h2 className="font-serif text-lg font-bold flex items-center gap-2 border-b border-border/60 pb-3">
            <Star className="h-4 w-4 text-primary" /> My Reviews ({profileData.reviews.length})
          </h2>
          {profileData.reviews.length === 0 ? (
            <p className="text-xs text-text-muted italic py-6 text-center">
              You haven&apos;t posted any book reviews yet.
            </p>
          ) : (
            <div className="space-y-3">
              {profileData.reviews.map((r) => (
                <div key={r.id} className="rounded-2xl border border-border bg-surface-soft/30 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <Link
                      href={`/book/${r.bookSlug || r.bookId}`}
                      className="font-semibold text-primary hover:underline flex items-center gap-1.5"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      {r.bookTitle || "View Book"}
                    </Link>
                    <span className="text-amber-500 font-semibold">{"★".repeat(r.rating)}</span>
                  </div>
                  {r.title && <p className="font-serif font-semibold text-sm text-text">{r.title}</p>}
                  <p className="text-sm text-text-muted whitespace-pre-line">{r.content}</p>
                  <div className="flex items-center gap-3 text-xs text-text-muted pt-1">
                    <span>👍 {r.likeCount ?? 0}</span>
                    <span>👎 {r.dislikeCount ?? 0}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 5: NOTIFICATIONS (REPLIES, @MENTIONS, ADMIN WARNINGS) */}
      {tab === "notifications" && (
        <div className="card p-6 border border-border space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
            <h2 className="font-serif text-lg font-bold flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" /> Notifications ({unreadCount} unread)
            </h2>
            <div className="flex items-center gap-2">
              <Link href="/announcements" className="btn btn-ghost btn-sm text-xs">
                Announcements →
              </Link>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => markReadMutation.mutate(undefined)}
                  disabled={markReadMutation.isPending}
                  className="btn btn-ghost btn-sm text-xs inline-flex items-center gap-1.5"
                >
                  <CheckCheck className="h-3.5 w-3.5" /> Mark all as read
                </button>
              )}
            </div>
          </div>

          {!notifData?.notifications.length ? (
            <p className="text-xs text-text-muted italic py-8 text-center">
              No notifications yet. Replies, @mentions, and curator notices will appear here.
            </p>
          ) : (
            <div className="space-y-2.5">
              {notifData.notifications.map((n) => {
                let resolvedHref = n.href;
                if (
                  n.href &&
                  (n.type === "reply" || n.type === "mention") &&
                  !n.href.includes("#comment-")
                ) {
                  const snippetMatch = n.message.match(/:\s*"([\s\S]+?)"\s*$/);
                  const findParams = new URLSearchParams();
                  if (n.actorName) findParams.set("findUser", n.actorName);
                  if (snippetMatch?.[1]) findParams.set("findText", snippetMatch[1]);
                  const qs = findParams.toString();

                  if (n.href.includes("/chapter/") || n.href.includes("/announcements")) {
                    resolvedHref = `${n.href}${qs ? `${n.href.includes("?") ? "&" : "?"}${qs}` : ""}#comments-section`;
                  } else {
                    const tabPrefix = `${n.href}${n.href.includes("?") ? "&" : "?"}tab=comments`;
                    resolvedHref = `${tabPrefix}${qs ? `&${qs}` : ""}#comments-section`;
                  }
                }
                return (
                <div
                  key={n.id}
                  onClick={() => {
                    if (!n.read) markReadMutation.mutate(n.id);
                  }}
                  className={`rounded-2xl border p-4 space-y-1.5 transition-colors ${
                    n.type === "warning"
                      ? "border-amber-500/50 bg-amber-500/10"
                      : n.read
                      ? "border-border bg-surface-soft/20 opacity-80"
                      : "border-primary/40 bg-primary/5"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-text flex items-center gap-1.5">
                      {n.type === "warning" ? (
                        <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      ) : n.type === "reply" ? (
                        <Reply className="h-3.5 w-3.5 text-primary shrink-0" />
                      ) : (
                        <UserIcon className="h-3.5 w-3.5 text-primary shrink-0" />
                      )}
                      {n.title}
                      {!n.read && (
                        <span className="inline-block h-2 w-2 rounded-full bg-primary" title="Unread" />
                      )}
                    </span>
                    <span className="text-[11px] text-text-muted">
                      {new Date(n.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-xs text-text-muted leading-relaxed">{n.message}</p>
                  {resolvedHref && (
                    <Link
                      href={resolvedHref}
                      scroll={false}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!n.read) markReadMutation.mutate(n.id);
                      }}
                      className="inline-block text-xs font-semibold text-primary hover:underline pt-0.5"
                    >
                      View →
                    </Link>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ProfilePage() {
  return (
    <Suspense fallback={<div className="mx-auto max-w-4xl p-8 text-center text-text-muted">Loading profile…</div>}>
      <ProfileContent />
    </Suspense>
  );
}
