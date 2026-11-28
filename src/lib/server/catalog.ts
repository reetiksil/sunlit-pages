import { promises as fs } from "fs";
import path from "path";
import { SEED_BOOKS, SEED_CHAPTERS, GENRES as SEED_GENRES } from "@/data/seed";
import type { Book, Chapter, Genre, Review, ShelfCategory, ReadingProgress } from "@/types";
import { dataDir } from "@/lib/server/users";
import { supabaseAdmin } from "@/lib/supabase/admin";

interface UserBookshelfData {
  shelf: Record<string, ShelfCategory>;
  progress: Record<string, ReadingProgress>;
}

interface CatalogState {
  books: Book[];
  chapters: Record<string, Chapter[]>;
  genres: Genre[];
  reviews: Record<string, Review[]>; // bookId -> Review[]
  viewIps: Record<string, Record<string, number>>; // bookId -> { ip -> timestamp }
  userBookshelves: Record<string, UserBookshelfData>; // userId -> UserBookshelfData
}

const file = () => path.join(dataDir(), "catalog.json");
let state: CatalogState | null = null;
let queue: Promise<unknown> = Promise.resolve();

async function load(): Promise<CatalogState> {
  if (state) return state;
  try {
    const raw = JSON.parse(await fs.readFile(file(), "utf8")) as Partial<CatalogState>;
    state = {
      books: raw.books ?? structuredClone(SEED_BOOKS),
      chapters: raw.chapters ?? structuredClone(SEED_CHAPTERS),
      genres: raw.genres && raw.genres.length > 0 ? raw.genres : structuredClone(SEED_GENRES),
      reviews: raw.reviews ?? {},
      viewIps: raw.viewIps ?? {},
      userBookshelves: raw.userBookshelves ?? {},
    };
  } catch {
    state = {
      books: structuredClone(SEED_BOOKS),
      chapters: structuredClone(SEED_CHAPTERS),
      genres: structuredClone(SEED_GENRES),
      reviews: {},
      viewIps: {},
      userBookshelves: {},
    };
  }
  return state;
}

async function persist(s: CatalogState) {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${file()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(s, null, 2));
  await fs.rename(tmp, file());
}

function mutate<T>(fn: (s: CatalogState) => T): Promise<T> {
  const run = queue.then(async () => {
    const s = await load();
    const result = fn(s);
    await persist(s);
    return result;
  });
  queue = run.catch(() => undefined);
  return run;
}

/* ===================================================================== */
/* BOOKS & CHAPTERS                                                      */
/* ===================================================================== */

export async function listBooks(): Promise<Book[]> {
  return [...(await load()).books];
}

export async function listChapters(bookId: string): Promise<Chapter[]> {
  return [...((await load()).chapters[bookId] ?? [])].sort((a, b) => a.number - b.number);
}

export function upsertBook(book: Book): Promise<Book> {
  return mutate((s) => {
    const idx = s.books.findIndex((b) => b.id === book.id);
    if (idx >= 0) s.books[idx] = book;
    else {
      if (s.books.some((b) => b.slug === book.slug)) throw new Error("A book with this slug already exists.");
      s.books.unshift(book);
      s.chapters[book.id] = [];
    }
    return book;
  });
}

export function deleteBook(id: string): Promise<void> {
  return mutate((s) => {
    s.books = s.books.filter((b) => b.id !== id);
    delete s.chapters[id];
    delete s.reviews[id];
    delete s.viewIps[id];
  });
}

export function saveChapter(bookId: string, chapter: Chapter): Promise<Chapter> {
  return mutate((s) => {
    const book = s.books.find((b) => b.id === bookId);
    if (!book) throw new Error("Book not found.");
    const list = s.chapters[bookId] ?? [];
    const idx = list.findIndex((c) => c.id === chapter.id || c.number === chapter.number);
    if (idx >= 0) list[idx] = chapter;
    else list.push(chapter);
    s.chapters[bookId] = list;
    book.chapterCount = list.length;
    book.updatedAt = new Date().toISOString();
    return chapter;
  });
}

export function deleteChapter(bookId: string, chapterId: string): Promise<void> {
  return mutate((s) => {
    const book = s.books.find((b) => b.id === bookId);
    if (!book) throw new Error("Book not found.");
    const existing = s.chapters[bookId] ?? [];
    const startsWithZero = existing.some((c) => c.number === 0);
    const list = existing.filter((c) => c.id !== chapterId);
    const baseNumber = startsWithZero ? 0 : 1;
    list.forEach((c, idx) => {
      c.number = idx + baseNumber;
    });
    s.chapters[bookId] = list;
    book.chapterCount = list.length;
    book.updatedAt = new Date().toISOString();
  });
}

export function reorderChapters(bookId: string, chapterIds: string[]): Promise<Chapter[]> {
  return mutate((s) => {
    const book = s.books.find((b) => b.id === bookId);
    if (!book) throw new Error("Book not found.");
    const currentList = s.chapters[bookId] ?? [];
    const startsWithZero = currentList.some((c) => c.number === 0);
    const baseNumber = startsWithZero ? 0 : 1;
    const map = new Map(currentList.map((c) => [c.id, c]));
    const reordered: Chapter[] = [];
    chapterIds.forEach((id, index) => {
      const ch = map.get(id);
      if (ch) {
        ch.number = index + baseNumber;
        reordered.push(ch);
        map.delete(id);
      }
    });
    for (const remaining of map.values()) {
      remaining.number = reordered.length + baseNumber;
      reordered.push(remaining);
    }
    s.chapters[bookId] = reordered;
    book.chapterCount = reordered.length;
    book.updatedAt = new Date().toISOString();
    return reordered;
  });
}

/* ===================================================================== */
/* REAL VIEW COUNTING (IP-TRACKED & GUEST-ENABLED)                       */
/* ===================================================================== */

export function recordBookView(bookId: string, ip: string): Promise<number> {
  return mutate((s) => {
    const book = s.books.find((b) => b.id === bookId || b.slug === bookId);
    if (!book) return 0;

    const bookKey = book.id;
    if (!s.viewIps[bookKey]) s.viewIps[bookKey] = {};

    const cleanIp = ip.replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 45) || "anonymous";
    const now = Date.now();
    const lastViewed = s.viewIps[bookKey][cleanIp] || 0;

    // Rate-limit by IP: 1 view count per book per IP every 30 minutes
    if (now - lastViewed > 30 * 60 * 1000) {
      s.viewIps[bookKey][cleanIp] = now;
      book.views = (book.views || 0) + 1;
    }

    return book.views;
  });
}

/* ===================================================================== */
/* GENRES MANAGEMENT                                                     */
/* ===================================================================== */

export async function listGenres(): Promise<Genre[]> {
  return [...(await load()).genres];
}

export function createGenre(genre: Genre): Promise<Genre> {
  return mutate((s) => {
    const exists = s.genres.some(
      (g) => g.slug.toLowerCase() === genre.slug.toLowerCase() || g.name.toLowerCase() === genre.name.toLowerCase()
    );
    if (exists) throw new Error("A genre with this name or slug already exists.");
    s.genres.push(genre);
    return genre;
  });
}

export function deleteGenre(idOrSlug: string): Promise<void> {
  return mutate((s) => {
    s.genres = s.genres.filter((g) => g.id !== idOrSlug && g.slug !== idOrSlug);
  });
}

/* ===================================================================== */
/* USER REVIEWS (WRITE, EDIT, VIEW, DELETE)                              */
/* ===================================================================== */

interface SupabaseReviewRow {
  id: string;
  book_id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  rating: number;
  title: string | null;
  content: string;
  created_at: string;
  updated_at: string;
}

function mapSupabaseReview(row: SupabaseReviewRow): Review {
  return {
    id: row.id,
    bookId: row.book_id,
    userId: row.user_id,
    userName: row.user_name,
    userEmail: row.user_email,
    rating: Number(row.rating),
    title: row.title ?? undefined,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function syncBookRatingFromSupabase(bookId: string): Promise<void> {
  if (!supabaseAdmin) return;
  const { data } = await supabaseAdmin
    .from("reviews")
    .select("rating")
    .eq("book_id", bookId);
  const ratings = (data ?? []) as Array<{ rating: number }>;
  const avg =
    ratings.length > 0
      ? Math.round((ratings.reduce((sum, r) => sum + Number(r.rating), 0) / ratings.length) * 10) / 10
      : 0;
  await mutate((s) => {
    const book = s.books.find((b) => b.id === bookId);
    if (book) book.rating = avg;
  });
}

export async function resolveCommentTargets(
  targets: Array<{ targetType: "book" | "chapter"; targetId: string }>
): Promise<Record<string, { label: string; href: string }>> {
  const s = await load();
  const bookById = new Map(s.books.map((b) => [b.id, b]));
  const chapterById = new Map<string, { book: Book; chapter: Chapter }>();
  for (const [bookId, list] of Object.entries(s.chapters)) {
    const book = bookById.get(bookId);
    if (!book) continue;
    for (const ch of list) {
      chapterById.set(ch.id, { book, chapter: ch });
    }
  }

  const out: Record<string, { label: string; href: string }> = {};
  for (const t of targets) {
    const key = `${t.targetType}:${t.targetId}`;
    if (t.targetType === "book") {
      const book = bookById.get(t.targetId) ?? s.books.find((b) => b.slug === t.targetId);
      if (book) {
        out[key] = { label: `Book: ${book.title}`, href: `/book/${book.slug}` };
      }
    } else {
      const match = chapterById.get(t.targetId);
      if (match) {
        out[key] = {
          label: `${match.book.title} • Ch. ${match.chapter.number}: ${match.chapter.title}`,
          href: `/book/${match.book.slug}/chapter/${match.chapter.number}`,
        };
      }
    }
  }
  return out;
}

export async function listReviews(bookId: string): Promise<Review[]> {
  const s = await load();
  const book = s.books.find((b) => b.id === bookId || b.slug === bookId);
  if (!book) return [];

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("reviews")
      .select("id, book_id, user_id, user_name, user_email, rating, title, content, created_at, updated_at")
      .eq("book_id", book.id)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listReviews error:", error.message);
      throw new Error("Could not load reviews.");
    }
    return ((data ?? []) as SupabaseReviewRow[]).map(mapSupabaseReview);
  }

  const list = s.reviews[book.id] ?? [];
  return [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function listUserReviews(userId: string): Promise<Array<Review & { bookTitle: string; bookSlug: string }>> {
  const s = await load();
  const bookById = new Map(s.books.map((b) => [b.id, b]));

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("reviews")
      .select("id, book_id, user_id, user_name, user_email, rating, title, content, created_at, updated_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listUserReviews error:", error.message);
      throw new Error("Could not load user reviews.");
    }
    return ((data ?? []) as SupabaseReviewRow[]).map((row) => {
      const book = bookById.get(row.book_id);
      return {
        ...mapSupabaseReview(row),
        bookTitle: book?.title ?? "Unknown Book",
        bookSlug: book?.slug ?? "",
      };
    });
  }

  const results: Array<Review & { bookTitle: string; bookSlug: string }> = [];
  for (const book of s.books) {
    const bookReviews = s.reviews[book.id] ?? [];
    for (const rev of bookReviews) {
      if (rev.userId === userId) {
        results.push({ ...rev, bookTitle: book.title, bookSlug: book.slug });
      }
    }
  }
  return results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function upsertReview(review: Review): Promise<Review> {
  if (supabaseAdmin) {
    const s = await load();
    const book = s.books.find((b) => b.id === review.bookId || b.slug === review.bookId);
    if (!book) throw new Error("Book not found.");
    const bookId = book.id;

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from("reviews")
      .select("id, user_id, created_at")
      .eq("book_id", bookId)
      .eq("user_id", review.userId)
      .maybeSingle();

    if (fetchErr) {
      console.error("[Supabase] upsertReview lookup error:", fetchErr.message);
      throw new Error("Could not save review.");
    }

    const now = new Date().toISOString();
    const existingRow = existing as { id: string; user_id: string; created_at: string } | null;
    if (review.id && existingRow && existingRow.id !== review.id && existingRow.user_id !== review.userId) {
      throw new Error("Not authorized to edit this review.");
    }

    const rowId = existingRow?.id ?? review.id;
    const createdAt = existingRow?.created_at ?? now;

    const { data: saved, error: upsertErr } = await supabaseAdmin
      .from("reviews")
      .upsert(
        {
          id: rowId,
          book_id: bookId,
          user_id: review.userId,
          user_name: review.userName,
          user_email: review.userEmail,
          rating: review.rating,
          title: review.title ?? null,
          content: review.content,
          created_at: createdAt,
          updated_at: now,
        },
        { onConflict: "book_id,user_id" }
      )
      .select("id, book_id, user_id, user_name, user_email, rating, title, content, created_at, updated_at")
      .single();

    if (upsertErr || !saved) {
      console.error("[Supabase] upsertReview error:", upsertErr?.message);
      throw new Error("Could not save review.");
    }

    await syncBookRatingFromSupabase(bookId);
    return mapSupabaseReview(saved as SupabaseReviewRow);
  }

  return mutate((s) => {
    const book = s.books.find((b) => b.id === review.bookId || b.slug === review.bookId);
    if (!book) throw new Error("Book not found.");
    const bookId = book.id;
    review.bookId = bookId;

    if (!s.reviews[bookId]) s.reviews[bookId] = [];
    const list = s.reviews[bookId];
    const targetById = list.find((r) => r.id === review.id);
    if (targetById && targetById.userId !== review.userId) {
      throw new Error("Not authorized to edit this review.");
    }
    const existingIndex = list.findIndex((r) => r.userId === review.userId);

    if (existingIndex >= 0) {
      review.id = list[existingIndex].id;
      review.createdAt = list[existingIndex].createdAt;
      review.updatedAt = new Date().toISOString();
      list[existingIndex] = review;
    } else {
      const now = new Date().toISOString();
      review.createdAt = now;
      review.updatedAt = now;
      list.unshift(review);
    }

    // Recalculate book average rating
    if (list.length > 0) {
      const totalStars = list.reduce((sum, r) => sum + r.rating, 0);
      book.rating = Math.round((totalStars / list.length) * 10) / 10;
    }

    return review;
  });
}

export async function deleteReview(bookId: string, reviewId: string): Promise<void> {
  if (supabaseAdmin) {
    const s = await load();
    const book = s.books.find((b) => b.id === bookId || b.slug === bookId);
    if (!book) return;

    await supabaseAdmin
      .from("reactions")
      .delete()
      .eq("target_type", "review")
      .eq("target_id", reviewId);

    const { error } = await supabaseAdmin
      .from("reviews")
      .delete()
      .eq("id", reviewId)
      .eq("book_id", book.id);

    if (error) {
      console.error("[Supabase] deleteReview error:", error.message);
      throw new Error("Could not delete review.");
    }

    await syncBookRatingFromSupabase(book.id);
    return;
  }

  return mutate((s) => {
    const book = s.books.find((b) => b.id === bookId || b.slug === bookId);
    if (!book) return;
    const list = s.reviews[book.id] ?? [];
    s.reviews[book.id] = list.filter((r) => r.id !== reviewId);

    // Update book rating
    const remaining = s.reviews[book.id];
    if (remaining.length > 0) {
      const totalStars = remaining.reduce((sum, r) => sum + r.rating, 0);
      book.rating = Math.round((totalStars / remaining.length) * 10) / 10;
    } else {
      book.rating = 0;
    }
  });
}

/* ===================================================================== */
/* CROSS-DEVICE BOOKSHELF SYNC                                           */
/* ===================================================================== */

export async function getUserBookshelf(
  userId: string
): Promise<UserBookshelfData & { initialized: boolean }> {
  const s = await load();
  const saved = s.userBookshelves[userId];
  if (!saved) {
    return { shelf: {}, progress: {}, initialized: false };
  }
  return { shelf: saved.shelf, progress: saved.progress, initialized: true };
}

export function saveUserBookshelf(userId: string, data: UserBookshelfData): Promise<void> {
  return mutate((s) => {
    s.userBookshelves[userId] = {
      shelf: { ...data.shelf },
      progress: { ...(s.userBookshelves[userId]?.progress ?? {}), ...data.progress },
    };
  });
}
