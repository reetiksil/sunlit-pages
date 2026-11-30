import { promises as fs } from "fs";
import path from "path";
import { SEED_BOOKS, SEED_CHAPTERS, GENRES as SEED_GENRES } from "@/data/seed";
import type { Book, Chapter, CommentTargetType, Genre, Review, ShelfCategory, ReadingProgress } from "@/types";
import { dataDir } from "@/lib/server/users";
import { deleteEngagementForTargets } from "@/lib/server/engagement";
import { listAnnouncements } from "@/lib/server/announcements";
import { postgrestQuote, supabaseAdmin } from "@/lib/supabase/admin";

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

interface SupabaseBookRow {
  id: string;
  slug: string;
  title: string;
  author: string;
  blurb: string;
  description: string;
  status: "ongoing" | "completed";
  genres: string[];
  rating: number;
  views: number;
  featured: boolean;
  weekly_rank: number | null;
  chapter_count: number;
  cover_style: Book["coverStyle"];
  cover_image_url: string | null;
  language: string | null;
  created_at: string;
  updated_at: string;
}

interface SupabaseChapterRow {
  id: string;
  book_id: string;
  number: number;
  title: string;
  content: string[];
  word_count: number;
  status: "published" | "draft";
  published_at: string;
}

interface SupabaseGenreRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  color_token: Genre["colorToken"] | null;
}

const BOOK_COLS =
  "id, slug, title, author, blurb, description, status, genres, rating, views, featured, weekly_rank, chapter_count, cover_style, cover_image_url, language, created_at, updated_at";

function mapSupabaseBook(r: SupabaseBookRow): Book {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    author: r.author,
    blurb: r.blurb ?? "",
    description: r.description ?? "",
    status: r.status ?? "ongoing",
    genres: Array.isArray(r.genres) ? r.genres : [],
    rating: Number(r.rating ?? 0),
    views: Number(r.views ?? 0),
    featured: Boolean(r.featured),
    weeklyRank: r.weekly_rank ?? undefined,
    chapterCount: Number(r.chapter_count ?? 0),
    coverStyle: r.cover_style ?? {
      gradientFrom: "#FCE7B2",
      gradientTo: "#F7C59F",
      accentColor: "#2F3B4A",
      motif: "sun",
    },
    coverImageUrl: r.cover_image_url ?? undefined,
    language: r.language ?? "English",
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function normalizeChapterContent(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((item) => (typeof item === "string" ? item : String(item ?? ""))).filter(Boolean);
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          return parsed.map((item) => (typeof item === "string" ? item : String(item ?? ""))).filter(Boolean);
        }
      } catch {
        // Fall through to plain paragraph splitting
      }
    }
    return trimmed.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  }
  return [];
}

function mapSupabaseChapter(r: SupabaseChapterRow): Chapter {
  return {
    id: r.id,
    bookId: r.book_id,
    number: Number(r.number),
    title: r.title,
    content: normalizeChapterContent(r.content),
    wordCount: Number(r.word_count ?? 0),
    status: r.status ?? "published",
    publishedAt: r.published_at,
  };
}

function mapSupabaseGenre(r: SupabaseGenreRow): Genre {
  return {
    id: r.id,
    slug: r.slug,
    name: r.name,
    description: r.description ?? "",
    colorToken: r.color_token ?? "primary",
  };
}

async function findSupabaseBook(bookIdOrSlug: string): Promise<Book | null> {
  if (!supabaseAdmin) return null;
  await ensureSupabaseCatalogSeeded();
  const bySlug = await supabaseAdmin
    .from("books")
    .select(BOOK_COLS)
    .eq("slug", bookIdOrSlug)
    .maybeSingle();
  if (bySlug.error) {
    console.error("[Supabase] findSupabaseBook(slug) error:", bySlug.error.message);
  }
  if (bySlug.data) return mapSupabaseBook(bySlug.data as SupabaseBookRow);

  const byId = await supabaseAdmin
    .from("books")
    .select(BOOK_COLS)
    .eq("id", bookIdOrSlug)
    .maybeSingle();
  if (byId.error) {
    console.error("[Supabase] findSupabaseBook(id) error:", byId.error.message);
    return null;
  }
  return byId.data ? mapSupabaseBook(byId.data as SupabaseBookRow) : null;
}

let seedPromise: Promise<void> | null = null;
let seededSuccessfully = false;
let lastSeedError: string | null = null;

export function getLastSeedError(): string | null {
  return lastSeedError;
}

/**
 * Seeds the initial demo catalog (books, chapters, genres) into Supabase once
 * if the database tables are completely empty. Never overwrites existing rows.
 */
export async function ensureSupabaseCatalogSeeded(): Promise<void> {
  if (!supabaseAdmin || seededSuccessfully) return;
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      lastSeedError = null;
      const [booksRes, genresRes] = await Promise.all([
        supabaseAdmin.from("books").select("id", { count: "exact", head: true }),
        supabaseAdmin.from("genres").select("id", { count: "exact", head: true }),
      ]);

      if (booksRes.error) {
        throw new Error(`books check failed: ${booksRes.error.message}`);
      }
      if (genresRes.error) {
        throw new Error(`genres check failed: ${genresRes.error.message}`);
      }

      if ((genresRes.count ?? 0) === 0 && SEED_GENRES.length > 0) {
        const { error: gErr } = await supabaseAdmin.from("genres").upsert(
          SEED_GENRES.map((g) => ({
            id: g.id,
            slug: g.slug,
            name: g.name,
            description: g.description,
            color_token: g.colorToken ?? "primary",
          })),
          { onConflict: "id", ignoreDuplicates: true }
        );
        if (gErr) throw new Error(`genres seed failed: ${gErr.message}`);
      }

      if ((booksRes.count ?? 0) === 0 && SEED_BOOKS.length > 0) {
        const { error: bErr } = await supabaseAdmin.from("books").upsert(
          SEED_BOOKS.map((b) => ({
            id: b.id,
            slug: b.slug,
            title: b.title,
            author: b.author,
            blurb: b.blurb,
            description: b.description,
            status: b.status,
            genres: b.genres,
            rating: b.rating ?? 0,
            views: b.views ?? 0,
            featured: Boolean(b.featured),
            weekly_rank: b.weeklyRank ?? null,
            chapter_count: b.chapterCount ?? 0,
            cover_style: b.coverStyle,
            cover_image_url: b.coverImageUrl ?? null,
            language: b.language ?? "English",
            created_at: b.createdAt,
            updated_at: b.updatedAt,
          })),
          { onConflict: "id", ignoreDuplicates: true }
        );
        if (bErr) throw new Error(`books seed failed: ${bErr.message}`);

        const allSeedChapters = Object.values(SEED_CHAPTERS).flat();
        if (allSeedChapters.length > 0) {
          const { error: cErr } = await supabaseAdmin.from("chapters").upsert(
            allSeedChapters.map((c) => ({
              id: c.id,
              book_id: c.bookId,
              number: c.number,
              title: c.title,
              content: c.content,
              word_count: c.wordCount,
              status: c.status,
              published_at: c.publishedAt,
            })),
            { onConflict: "id", ignoreDuplicates: true }
          );
          if (cErr) throw new Error(`chapters seed failed: ${cErr.message}`);
        }
      } else {
        // Backfill seed chapters if books already exist in Supabase but chapter prose is empty or missing
        const allSeedChapters = Object.values(SEED_CHAPTERS).flat();
        const seedById = new Map(allSeedChapters.map((c) => [c.id, c]));
        const { data: existingChRows, error: chCheckErr } = await supabaseAdmin
          .from("chapters")
          .select("id, content");
        if (!chCheckErr && existingChRows) {
          const existingMap = new Map(
            (existingChRows as Array<{ id: string; content: unknown }>).map((row) => [row.id, normalizeChapterContent(row.content)])
          );
          const chaptersToBackfill = allSeedChapters.filter((seedCh) => {
            const current = existingMap.get(seedCh.id);
            return !current || current.length === 0;
          });
          if (chaptersToBackfill.length > 0) {
            for (let i = 0; i < chaptersToBackfill.length; i += 100) {
              const chunk = chaptersToBackfill.slice(i, i + 100).map((seed) => ({
                id: seed.id,
                book_id: seed.bookId,
                number: seed.number,
                title: seed.title,
                content: seed.content,
                word_count: seed.wordCount,
                status: seed.status,
                published_at: seed.publishedAt,
              }));
              const { error: backfillErr } = await supabaseAdmin
                .from("chapters")
                .upsert(chunk, { onConflict: "id" });
              if (backfillErr) {
                throw new Error(`chapters backfill failed: ${backfillErr.message}`);
              }
            }
          }
        }
      }

      seededSuccessfully = true;
    } catch (err) {
      lastSeedError = err instanceof Error ? err.message : String(err);
      console.error("[Supabase] ensureSupabaseCatalogSeeded error:", lastSeedError);
      seedPromise = null;
    }
  })();

  return seedPromise;
}

export async function listBooks(): Promise<Book[]> {
  if (supabaseAdmin) {
    await ensureSupabaseCatalogSeeded();
    const { data, error } = await supabaseAdmin
      .from("books")
      .select(BOOK_COLS)
      .order("updated_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listBooks error:", error.message);
      throw new Error("Could not load books.");
    }
    return ((data ?? []) as SupabaseBookRow[]).map(mapSupabaseBook);
  }
  return [...(await load()).books];
}

export async function listChapters(bookId: string): Promise<Chapter[]> {
  if (supabaseAdmin) {
    await ensureSupabaseCatalogSeeded();
    const { data, error } = await supabaseAdmin
      .from("chapters")
      .select("id, book_id, number, title, content, word_count, status, published_at")
      .eq("book_id", bookId)
      .order("number", { ascending: true });
    if (error) {
      console.error("[Supabase] listChapters error:", error.message);
      throw new Error("Could not load chapters.");
    }
    return ((data ?? []) as SupabaseChapterRow[]).map(mapSupabaseChapter);
  }
  return [...((await load()).chapters[bookId] ?? [])].sort((a, b) => a.number - b.number);
}

export async function upsertBook(book: Book): Promise<Book> {
  if (supabaseAdmin) {
    const { data: existingById } = await supabaseAdmin
      .from("books")
      .select("id")
      .eq("id", book.id)
      .maybeSingle();

    if (!existingById) {
      const { data: slugTaken } = await supabaseAdmin
        .from("books")
        .select("id")
        .eq("slug", book.slug)
        .maybeSingle();
      if (slugTaken) throw new Error("A book with this slug already exists.");
    }

    const { data, error } = await supabaseAdmin
      .from("books")
      .upsert(
        {
          id: book.id,
          slug: book.slug,
          title: book.title,
          author: book.author,
          blurb: book.blurb,
          description: book.description,
          status: book.status,
          genres: book.genres,
          rating: book.rating ?? 0,
          views: book.views ?? 0,
          featured: Boolean(book.featured),
          weekly_rank: book.weeklyRank ?? null,
          chapter_count: book.chapterCount ?? 0,
          cover_style: book.coverStyle,
          cover_image_url: book.coverImageUrl ?? null,
          language: book.language ?? "English",
          created_at: book.createdAt || new Date().toISOString(),
          updated_at: book.updatedAt || new Date().toISOString(),
        },
        { onConflict: "id" }
      )
      .select(BOOK_COLS)
      .single();

    if (error || !data) {
      console.error("[Supabase] upsertBook error:", error?.message);
      throw new Error("Could not save book.");
    }
    return mapSupabaseBook(data as SupabaseBookRow);
  }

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

export async function deleteBook(id: string): Promise<void> {
  if (supabaseAdmin) {
    const [{ data: chRows }, { data: revRows }] = await Promise.all([
      supabaseAdmin.from("chapters").select("id").eq("book_id", id),
      supabaseAdmin.from("reviews").select("id").eq("book_id", id),
    ]);
    const chapterIds = ((chRows ?? []) as Array<{ id: string }>).map((r) => r.id);
    const reviewIds = ((revRows ?? []) as Array<{ id: string }>).map((r) => r.id);

    await Promise.all([
      deleteEngagementForTargets("book", [id]),
      deleteEngagementForTargets("chapter", chapterIds),
      deleteEngagementForTargets("review", reviewIds),
    ]);

    await supabaseAdmin.from("chapters").delete().eq("book_id", id);
    await supabaseAdmin.from("reviews").delete().eq("book_id", id);
    const { error } = await supabaseAdmin.from("books").delete().eq("id", id);
    if (error) {
      console.error("[Supabase] deleteBook error:", error.message);
      throw new Error("Could not delete book.");
    }
    return;
  }

  const deletedTargets = await mutate((s) => {
    const chapterIds = (s.chapters[id] ?? []).map((c) => c.id);
    const reviewIds = (s.reviews[id] ?? []).map((r) => r.id);
    s.books = s.books.filter((b) => b.id !== id);
    delete s.chapters[id];
    delete s.reviews[id];
    delete s.viewIps[id];
    return { chapterIds, reviewIds };
  });

  await Promise.all([
    deleteEngagementForTargets("book", [id]),
    deleteEngagementForTargets("chapter", deletedTargets.chapterIds),
    deleteEngagementForTargets("review", deletedTargets.reviewIds),
  ]);
}

export async function saveChapter(bookId: string, chapter: Chapter): Promise<Chapter> {
  if (supabaseAdmin) {
    const book = await findSupabaseBook(bookId);
    if (!book) throw new Error("Book not found.");

    const { data, error } = await supabaseAdmin
      .from("chapters")
      .upsert(
        {
          id: chapter.id,
          book_id: book.id,
          number: chapter.number,
          title: chapter.title,
          content: chapter.content,
          word_count: chapter.wordCount,
          status: chapter.status,
          published_at: chapter.publishedAt || new Date().toISOString(),
        },
        { onConflict: "id" }
      )
      .select("id, book_id, number, title, content, word_count, status, published_at")
      .single();

    if (error || !data) {
      console.error("[Supabase] saveChapter error:", error?.message);
      throw new Error("Could not save chapter.");
    }

    const { count } = await supabaseAdmin
      .from("chapters")
      .select("id", { count: "exact", head: true })
      .eq("book_id", book.id);

    await supabaseAdmin
      .from("books")
      .update({ chapter_count: count ?? 0, updated_at: new Date().toISOString() })
      .eq("id", book.id);

    return mapSupabaseChapter(data as SupabaseChapterRow);
  }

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

export async function deleteChapter(bookId: string, chapterId: string): Promise<void> {
  if (supabaseAdmin) {
    const book = await findSupabaseBook(bookId);
    if (!book) throw new Error("Book not found.");

    const existing = await listChapters(book.id);
    const startsWithZero = existing.some((c) => c.number === 0);
    await Promise.all([
      deleteEngagementForTargets("chapter", [chapterId]),
      supabaseAdmin.from("chapters").delete().eq("id", chapterId).eq("book_id", book.id),
    ]);

    const remaining = existing.filter((c) => c.id !== chapterId);
    const baseNumber = startsWithZero ? 0 : 1;
    for (let idx = 0; idx < remaining.length; idx++) {
      const nextNum = idx + baseNumber;
      if (remaining[idx].number !== nextNum) {
        await supabaseAdmin
          .from("chapters")
          .update({ number: nextNum })
          .eq("id", remaining[idx].id);
      }
    }

    await supabaseAdmin
      .from("books")
      .update({ chapter_count: remaining.length, updated_at: new Date().toISOString() })
      .eq("id", book.id);
    return;
  }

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

  await deleteEngagementForTargets("chapter", [chapterId]);
}

export async function reorderChapters(bookId: string, chapterIds: string[]): Promise<Chapter[]> {
  if (supabaseAdmin) {
    const book = await findSupabaseBook(bookId);
    if (!book) throw new Error("Book not found.");
    const currentList = await listChapters(book.id);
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
    for (const ch of reordered) {
      await supabaseAdmin.from("chapters").update({ number: ch.number }).eq("id", ch.id);
    }
    await supabaseAdmin
      .from("books")
      .update({ chapter_count: reordered.length, updated_at: new Date().toISOString() })
      .eq("id", book.id);
    return reordered;
  }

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

const recentViewCache = new Map<string, number>();

export async function recordBookView(bookId: string, ip: string): Promise<number> {
  if (supabaseAdmin) {
    const book = await findSupabaseBook(bookId);
    if (!book) return 0;
    const cleanIp = ip.replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 45) || "anonymous";
    const cacheKey = `${book.id}:${cleanIp}`;
    const now = Date.now();
    const last = recentViewCache.get(cacheKey) ?? 0;
    if (now - last > 30 * 60 * 1000) {
      if (recentViewCache.size > 2000) {
        const cutoff = now - 30 * 60 * 1000;
        for (const [k, ts] of recentViewCache.entries()) {
          if (ts < cutoff) recentViewCache.delete(k);
        }
      }
      recentViewCache.set(cacheKey, now);
      const nextViews = (book.views || 0) + 1;
      await supabaseAdmin.from("books").update({ views: nextViews }).eq("id", book.id);
      return nextViews;
    }
    return book.views;
  }

  return mutate((s) => {
    const book = s.books.find((b) => b.id === bookId || b.slug === bookId);
    if (!book) return 0;

    const bookKey = book.id;
    if (!s.viewIps[bookKey]) s.viewIps[bookKey] = {};

    const cleanIp = ip.replace(/[^a-zA-Z0-9.:_-]/g, "").slice(0, 45) || "anonymous";
    const now = Date.now();
    const lastViewed = s.viewIps[bookKey][cleanIp] || 0;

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
  if (supabaseAdmin) {
    await ensureSupabaseCatalogSeeded();
    const { data, error } = await supabaseAdmin
      .from("genres")
      .select("id, slug, name, description, color_token")
      .order("name", { ascending: true });
    if (error) {
      console.error("[Supabase] listGenres error:", error.message);
      throw new Error("Could not load genres.");
    }
    return ((data ?? []) as SupabaseGenreRow[]).map(mapSupabaseGenre);
  }
  return [...(await load()).genres];
}

export async function createGenre(genre: Genre): Promise<Genre> {
  if (supabaseAdmin) {
    const { data: existing } = await supabaseAdmin
      .from("genres")
      .select("id")
      .or(`slug.ilike.${postgrestQuote(genre.slug)},name.ilike.${postgrestQuote(genre.name)}`)
      .maybeSingle();
    if (existing) throw new Error("A genre with this name or slug already exists.");

    const { data, error } = await supabaseAdmin
      .from("genres")
      .insert({
        id: genre.id,
        slug: genre.slug,
        name: genre.name,
        description: genre.description ?? "",
        color_token: genre.colorToken ?? "primary",
      })
      .select("id, slug, name, description, color_token")
      .single();
    if (error || !data) throw new Error("Could not create genre.");
    return mapSupabaseGenre(data as SupabaseGenreRow);
  }

  return mutate((s) => {
    const exists = s.genres.some(
      (g) => g.slug.toLowerCase() === genre.slug.toLowerCase() || g.name.toLowerCase() === genre.name.toLowerCase()
    );
    if (exists) throw new Error("A genre with this name or slug already exists.");
    s.genres.push(genre);
    return genre;
  });
}

export async function deleteGenre(idOrSlug: string): Promise<void> {
  if (supabaseAdmin) {
    await supabaseAdmin
      .from("genres")
      .delete()
      .or(`id.eq.${postgrestQuote(idOrSlug)},slug.eq.${postgrestQuote(idOrSlug)}`);
    return;
  }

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
  await supabaseAdmin.from("books").update({ rating: avg }).eq("id", bookId);
}

export function buildCommentDeepLink(
  targetType: CommentTargetType,
  baseHref: string | undefined,
  commentId: string
): string | undefined {
  if (!baseHref) return undefined;
  const enc = encodeURIComponent(commentId);
  const sep = baseHref.includes("?") ? "&" : "?";
  return targetType === "book"
    ? `${baseHref}${sep}tab=comments&comment=${enc}#comment-${commentId}`
    : `${baseHref}${sep}comment=${enc}#comment-${commentId}`;
}

export async function resolveCommentTargets(
  targets: Array<{ targetType: CommentTargetType; targetId: string }>
): Promise<Record<string, { label: string; href: string }>> {
  const needsBooks = targets.some((t) => t.targetType === "book" || t.targetType === "chapter");
  const needsAnnouncements = targets.some((t) => t.targetType === "announcement");

  const [books, announcements] = await Promise.all([
    needsBooks ? listBooks() : Promise.resolve([] as Book[]),
    needsAnnouncements ? listAnnouncements() : Promise.resolve([]),
  ]);

  const bookById = new Map(books.map((b) => [b.id, b]));
  const announcementById = new Map(announcements.map((a) => [a.id, a]));
  const chapterById = new Map<string, { book: Book; chapter: Chapter }>();

  const chIds = Array.from(
    new Set(targets.filter((t) => t.targetType === "chapter").map((t) => t.targetId))
  );
  if (chIds.length > 0) {
    if (supabaseAdmin) {
      const { data } = await supabaseAdmin
        .from("chapters")
        .select("id, book_id, number, title, content, word_count, status, published_at")
        .in("id", chIds);
      for (const row of (data ?? []) as SupabaseChapterRow[]) {
        const book = bookById.get(row.book_id);
        if (book) chapterById.set(row.id, { book, chapter: mapSupabaseChapter(row) });
      }
    } else {
      const s = await load();
      for (const [bookId, list] of Object.entries(s.chapters)) {
        const book = bookById.get(bookId);
        if (!book) continue;
        for (const ch of list) {
          chapterById.set(ch.id, { book, chapter: ch });
        }
      }
    }
  }

  const out: Record<string, { label: string; href: string }> = {};
  for (const t of targets) {
    const key = `${t.targetType}:${t.targetId}`;
    if (t.targetType === "book") {
      const book = bookById.get(t.targetId) ?? books.find((b) => b.slug === t.targetId);
      if (book) {
        out[key] = { label: `Book: ${book.title}`, href: `/book/${book.slug}` };
      }
    } else if (t.targetType === "announcement") {
      const ann = announcementById.get(t.targetId);
      if (ann) {
        out[key] = {
          label: `Announcement: ${ann.title}`,
          href: `/announcements?announcement=${encodeURIComponent(ann.id)}`,
        };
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
  if (supabaseAdmin) {
    const book = await findSupabaseBook(bookId);
    if (!book) return [];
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

  const s = await load();
  const book = s.books.find((b) => b.id === bookId || b.slug === bookId);
  if (!book) return [];
  const list = s.reviews[book.id] ?? [];
  return [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function listUserReviews(userId: string): Promise<Array<Review & { bookTitle: string; bookSlug: string }>> {
  if (supabaseAdmin) {
    const [books, reviewsRes] = await Promise.all([
      listBooks(),
      supabaseAdmin
        .from("reviews")
        .select("id, book_id, user_id, user_name, user_email, rating, title, content, created_at, updated_at")
        .eq("user_id", userId)
        .order("created_at", { ascending: false }),
    ]);
    if (reviewsRes.error) {
      console.error("[Supabase] listUserReviews error:", reviewsRes.error.message);
      throw new Error("Could not load user reviews.");
    }
    const bookById = new Map(books.map((b) => [b.id, b]));
    return ((reviewsRes.data ?? []) as SupabaseReviewRow[]).map((row) => {
      const book = bookById.get(row.book_id);
      return {
        ...mapSupabaseReview(row),
        bookTitle: book?.title ?? "Unknown Book",
        bookSlug: book?.slug ?? "",
      };
    });
  }

  const s = await load();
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
    const book = await findSupabaseBook(review.bookId);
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
    const book = await findSupabaseBook(bookId);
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
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("user_bookshelves")
      .select("shelf, progress")
      .eq("user_id", userId)
      .maybeSingle();
    if (error || !data) {
      return { shelf: {}, progress: {}, initialized: false };
    }
    const row = data as UserBookshelfData;
    return { shelf: row.shelf ?? {}, progress: row.progress ?? {}, initialized: true };
  }

  const s = await load();
  const saved = s.userBookshelves[userId];
  if (!saved) {
    return { shelf: {}, progress: {}, initialized: false };
  }
  return { shelf: saved.shelf, progress: saved.progress, initialized: true };
}

export async function saveUserBookshelf(userId: string, data: UserBookshelfData): Promise<void> {
  if (supabaseAdmin) {
    const existing = await getUserBookshelf(userId);
    await supabaseAdmin.from("user_bookshelves").upsert(
      {
        user_id: userId,
        shelf: { ...data.shelf },
        progress: { ...(existing.progress ?? {}), ...data.progress },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
    return;
  }

  return mutate((s) => {
    s.userBookshelves[userId] = {
      shelf: { ...data.shelf },
      progress: { ...(s.userBookshelves[userId]?.progress ?? {}), ...data.progress },
    };
  });
}
