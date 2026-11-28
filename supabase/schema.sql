-- ============================================================================
-- Sunlit Pages — Supabase PostgreSQL Schema
-- Run this SQL in your Supabase Dashboard -> SQL Editor to enable persistent
-- cloud storage for comments, reviews, and like/dislike reactions.
-- ============================================================================

-- 1. Comments (Books & Chapters)
CREATE TABLE IF NOT EXISTS public.comments (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (target_type IN ('book', 'chapter')),
  target_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Fast paginated lookup for a book or chapter's comment thread
CREATE INDEX IF NOT EXISTS idx_comments_target_created
  ON public.comments (target_type, target_id, created_at DESC);

-- Fast paginated lookup for all comments posted by a specific user (Admin User Management)
CREATE INDEX IF NOT EXISTS idx_comments_user_created
  ON public.comments (user_id, created_at DESC);


-- 2. Book Reviews & Ratings
CREATE TABLE IF NOT EXISTS public.reviews (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  user_email TEXT NOT NULL,
  rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title TEXT,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_reviews_book_user UNIQUE (book_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_reviews_book_created
  ON public.reviews (book_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reviews_user_created
  ON public.reviews (user_id, created_at DESC);


-- 3. Like / Dislike Reactions (Chapters, Comments, Reviews)
CREATE TABLE IF NOT EXISTS public.reactions (
  target_type TEXT NOT NULL CHECK (target_type IN ('chapter', 'comment', 'review')),
  target_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reaction TEXT NOT NULL CHECK (reaction IN ('like', 'dislike')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (target_type, target_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_reactions_target
  ON public.reactions (target_type, target_id);
