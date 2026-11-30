import { describe, it, expect, beforeEach } from "vitest";
import { useBookshelfStore } from "@/stores/useBookshelfStore";

describe("Bookshelf Store", () => {
  beforeEach(() => {
    useBookshelfStore.getState().resetLocalShelf();
  });

  it("initializes with empty shelf and progress (no hardcoded books)", () => {
    const state = useBookshelfStore.getState();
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

    updated.resetLocalShelf();
    const afterReset = useBookshelfStore.getState();
    expect(afterReset.shelf).toEqual({});
    expect(afterReset.progress).toEqual({});
  });
});
