// src/stores/useBookshelfStore.ts
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { ReadingProgress, ShelfCategory } from "@/types";

interface BookshelfState {
  ownerId: string | null;
  shelf: Record<string, ShelfCategory>; // bookId -> category
  progress: Record<string, ReadingProgress>; // bookId -> progress
  serverSyncEnabled: boolean;
  setShelfCategory: (bookId: string, category: ShelfCategory | null) => void;
  updateProgress: (data: {
    bookId: string;
    bookSlug: string;
    chapterNumber: number;
    totalChapters: number;
    scrollPercentage: number;
  }) => void;
  syncWithServer: (userId: string) => Promise<void>;
  resetLocalShelf: (nextOwnerId?: string | null) => void;
}

let syncTimeout: ReturnType<typeof setTimeout> | null = null;
function cancelScheduledSync() {
  if (syncTimeout) {
    clearTimeout(syncTimeout);
    syncTimeout = null;
  }
}

function clearLegacyStorageOnce() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem("sunlit-bookshelf-store");
  } catch {}
}

function scheduleServerSync(
  shelf: Record<string, ShelfCategory>,
  progress: Record<string, ReadingProgress>,
  enabled: boolean,
  ownerId: string | null
) {
  if (!enabled || !ownerId || typeof window === "undefined") return;
  cancelScheduledSync();
  syncTimeout = setTimeout(async () => {
    try {
      await fetch("/api/user/bookshelf", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ shelf, progress }),
      });
    } catch {}
  }, 1000);
}

export const useBookshelfStore = create<BookshelfState>()(
  persist(
    (set, get) => ({
      ownerId: null,
      shelf: {},
      progress: {},
      serverSyncEnabled: false,
      resetLocalShelf: (nextOwnerId = null) => {
        clearLegacyStorageOnce();
        cancelScheduledSync();
        set({ ownerId: nextOwnerId, shelf: {}, progress: {}, serverSyncEnabled: false });
      },
      syncWithServer: async (userId: string) => {
        clearLegacyStorageOnce();
        try {
          const res = await fetch("/api/user/bookshelf", {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!res.ok) return;
          const data = await res.json();
          const current = get();
          const sameOwner = current.ownerId === userId;

          if (data?.initialized) {
            set({
              ownerId: userId,
              shelf: data.shelf || {},
              progress: sameOwner ? { ...current.progress, ...(data.progress || {}) } : { ...(data.progress || {}) },
              serverSyncEnabled: true,
            });
          } else {
            // Newly registered or uninitialized accounts must never inherit leftover browser shelf data
            set({
              ownerId: userId,
              shelf: sameOwner ? current.shelf : {},
              progress: sameOwner ? current.progress : {},
              serverSyncEnabled: true,
            });
          }
        } catch {}
      },
      setShelfCategory: (bookId, category) =>
        set((state) => {
          const next = { ...state.shelf };
          if (!category) delete next[bookId];
          else next[bookId] = category;
          scheduleServerSync(next, state.progress, state.serverSyncEnabled, state.ownerId);
          return { shelf: next };
        }),
      updateProgress: ({ bookId, bookSlug, chapterNumber, totalChapters, scrollPercentage }) =>
        set((state) => {
          const existing = state.progress[bookId];
          const readSet = new Set(existing?.readChapters ?? []);
          readSet.add(chapterNumber);

          const nextShelf = {
            ...state.shelf,
            [bookId]: state.shelf[bookId] ?? "reading",
          };
          const nextProgress = {
            ...state.progress,
            [bookId]: {
              bookId,
              bookSlug,
              lastChapter: chapterNumber,
              totalChapters,
              scrollPercentage,
              readChapters: Array.from(readSet),
              updatedAt: new Date().toISOString(),
            },
          };

          scheduleServerSync(nextShelf, nextProgress, state.serverSyncEnabled, state.ownerId);

          return {
            shelf: nextShelf,
            progress: nextProgress,
          };
        }),
    }),
    {
      name: "sunlit-bookshelf-store-v2",
      version: 2,
      partialize: (state) => ({
        ownerId: state.ownerId,
        shelf: state.shelf,
        progress: state.progress,
      }),
    }
  )
);
