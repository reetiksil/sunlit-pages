import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { useBookshelfStore } from "@/stores/useBookshelfStore";

describe("Bookshelf Store", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    useBookshelfStore.getState().resetLocalShelf(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("initializes with empty shelf and progress (no hardcoded books)", () => {
    const state = useBookshelfStore.getState();
    expect(state.ownerId).toBeNull();
    expect(state.shelf).toEqual({});
    expect(state.progress).toEqual({});
  });

  it("tracks shelf categories, reading progress, and clears cleanly on logout reset", () => {
    const store = useBookshelfStore.getState();
    store.setShelfCategory("book-abc", "plan-to-read");
    store.updateProgress({
      bookId: "book-abc",
      bookSlug: "sample-story",
      chapterNumber: 4,
      totalChapters: 10,
      scrollPercentage: 62,
    });

    const updated = useBookshelfStore.getState();
    expect(updated.shelf["book-abc"]).toBe("plan-to-read");
    expect(updated.progress["book-abc"]?.lastChapter).toBe(4);
    expect(updated.progress["book-abc"]?.readChapters).toEqual([4]);

    updated.resetLocalShelf(null);
    const afterReset = useBookshelfStore.getState();
    expect(afterReset.shelf).toEqual({});
    expect(afterReset.progress).toEqual({});
  });

  it("never carries over previous or guest localStorage books to a newly created user", async () => {
    // Simulate stale local bookshelf from a previous user or guest session
    useBookshelfStore.getState().setShelfCategory("book-1", "reading");
    expect(useBookshelfStore.getState().shelf["book-1"]).toBe("reading");

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ shelf: {}, progress: {}, initialized: false }),
    }) as unknown as typeof fetch;

    await useBookshelfStore.getState().syncWithServer("brand-new-user-id");

    const synced = useBookshelfStore.getState();
    expect(synced.ownerId).toBe("brand-new-user-id");
    expect(synced.shelf).toEqual({});
    expect(synced.progress).toEqual({});
  });
});
