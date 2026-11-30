// src/stores/useBookshelfStore.ts
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { ReadingProgress, ShelfCategory } from "@/types";

interface BookshelfState {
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
  syncWithServer: () => Promise<void>;
  resetLocalShelf: () => void;
}

let syncTimeout: ReturnType<typeof setTimeout> | null = null;
function cancelScheduledSync() {
  if (syncTimeout) {
    clearTimeout(syncTimeout);
    syncTimeout = null;
  }
}

function scheduleServerSync(
  shelf: Record<string, ShelfCategory>,
  progress: Record<string, ReadingProgress>,
  enabled: boolean
) {
  if (!enabled || typeof window === "undefined") return;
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
      shelf: {},
      progress: {},
      serverSyncEnabled: false,
      resetLocalShelf: () => {
        cancelScheduledSync();
        set({ shelf: {}, progress: {}, serverSyncEnabled: false });
      },
      syncWithServer: async () => {
        try {
          const res = await fetch("/api/user/bookshelf", {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (res.ok) {
            const data = await res.json();
            if (data?.initialized) {
              set((state) => ({
                shelf: data.shelf || {},
                progress: { ...state.progress, ...(data.progress || {}) },
                serverSyncEnabled: true,
              }));
            } else {
              const current = get();
              const hasLocal =
                Object.keys(current.shelf).length > 0 || Object.keys(current.progress).length > 0;
              set({ serverSyncEnabled: true });
              if (hasLocal) {
                scheduleServerSync(current.shelf, current.progress, true);
              }
            }
          }
        } catch {}
      },
      setShelfCategory: (bookId, category) =>
        set((state) => {
          const next = { ...state.shelf };
          if (!category) delete next[bookId];
          else next[bookId] = category;
          scheduleServerSync(next, state.progress, state.serverSyncEnabled);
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

          scheduleServerSync(nextShelf, nextProgress, state.serverSyncEnabled);

          return {
            shelf: nextShelf,
            progress: nextProgress,
          };
        }),
    }),
    {
      name: "sunlit-bookshelf-store",
      partialize: (state) => ({ shelf: state.shelf, progress: state.progress }),
    }
  )
);
