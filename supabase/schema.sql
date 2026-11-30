-- ============================================================================
-- Sunlit Pages — Complete Supabase PostgreSQL Schema
-- Safe to run multiple times (uses IF NOT EXISTS and ADD COLUMN IF NOT EXISTS).
-- Recommended: click "Run and enable RLS" in Supabase SQL Editor.
-- All server queries use SUPABASE_SERVICE_ROLE_KEY, which bypasses RLS safely.
-- ============================================================================

-- 0. Upgrade any legacy empty tables whose `id` column was created as uuid/bigint instead of text
DO $$
DECLARE
  tbl TEXT;
  col_type TEXT;
  row_cnt BIGINT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['books', 'chapters', 'book_requests', 'otp_tokens']
  LOOP
    SELECT data_type INTO col_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'id';

    IF col_type IS NOT NULL AND col_type <> 'text' THEN
      EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO row_cnt;
      IF row_cnt = 0 THEN
        EXECUTE format('DROP TABLE public.%I CASCADE', tbl);
      END IF;
    END IF;
  END LOOP;
END $$;

-- 1. Users & Authentication
CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'reader' CHECK (role IN ('reader', 'admin')),
  password_hash TEXT NOT NULL,
  is_verified BOOLEAN NOT NULL DEFAULT FALSE,
  is_banned BOOLEAN NOT NULL DEFAULT FALSE,
  warnings SMALLINT NOT NULL DEFAULT 0,
  bio TEXT NOT NULL DEFAULT '',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS bio TEXT DEFAULT '';
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS avatar_url TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_users_email ON public.users (email);
CREATE INDEX IF NOT EXISTS idx_users_joined_at ON public.users (joined_at DESC);


-- 2. OTP Tokens (Registration Verification, Password Reset, Book Requests)
CREATE TABLE IF NOT EXISTS public.otp_tokens (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  hash TEXT NOT NULL,
  purpose TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts_left INTEGER NOT NULL DEFAULT 5,
  used BOOLEAN NOT NULL DEFAULT FALSE,
  created_at BIGINT NOT NULL
);

ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS id TEXT;
ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS hash TEXT;
ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS purpose TEXT;
ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS expires_at BIGINT;
ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS attempts_left INTEGER DEFAULT 5;
ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS used BOOLEAN DEFAULT FALSE;
ALTER TABLE public.otp_tokens ADD COLUMN IF NOT EXISTS created_at BIGINT;

CREATE INDEX IF NOT EXISTS idx_otp_tokens_lookup
  ON public.otp_tokens (email, purpose, used, created_at DESC);


-- 3. Books Catalog
CREATE TABLE IF NOT EXISTS public.books (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  blurb TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'ongoing' CHECK (status IN ('ongoing', 'completed')),
  genres JSONB NOT NULL DEFAULT '[]'::jsonb,
  rating NUMERIC(3, 1) NOT NULL DEFAULT 0,
  views INTEGER NOT NULL DEFAULT 0,
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  weekly_rank INTEGER,
  chapter_count INTEGER NOT NULL DEFAULT 0,
  cover_style JSONB NOT NULL DEFAULT '{}'::jsonb,
  cover_image_url TEXT,
  language TEXT DEFAULT 'English',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.books ADD COLUMN IF NOT EXISTS blurb TEXT DEFAULT '';
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS description TEXT DEFAULT '';
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'ongoing';
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS genres JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS rating NUMERIC(3, 1) DEFAULT 0;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS views INTEGER DEFAULT 0;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS featured BOOLEAN DEFAULT FALSE;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS weekly_rank INTEGER;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS chapter_count INTEGER DEFAULT 0;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS cover_style JSONB DEFAULT '{}'::jsonb;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS cover_image_url TEXT;
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS language TEXT DEFAULT 'English';
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.books ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_books_slug ON public.books (slug);
CREATE INDEX IF NOT EXISTS idx_books_updated ON public.books (updated_at DESC);


-- 4. Chapters
CREATE TABLE IF NOT EXISTS public.chapters (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  content JSONB NOT NULL DEFAULT '[]'::jsonb,
  word_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'draft')),
  published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.chapters ADD COLUMN IF NOT EXISTS book_id TEXT;
ALTER TABLE public.chapters ADD COLUMN IF NOT EXISTS number INTEGER;
ALTER TABLE public.chapters ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.chapters ADD COLUMN IF NOT EXISTS content JSONB DEFAULT '[]'::jsonb;
ALTER TABLE public.chapters ADD COLUMN IF NOT EXISTS word_count INTEGER DEFAULT 0;
ALTER TABLE public.chapters ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'published';
ALTER TABLE public.chapters ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_chapters_book_number ON public.chapters (book_id, number ASC);


-- 5. Genres
CREATE TABLE IF NOT EXISTS public.genres (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  color_token TEXT DEFAULT 'primary'
);


-- 6. Book Requests / Proposals
CREATE TABLE IF NOT EXISTS public.book_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  user_email TEXT NOT NULL,
  user_name TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'seen', 'fulfilled', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS user_id TEXT;
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS user_email TEXT;
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS user_name TEXT;
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS title TEXT;
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS author TEXT;
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'pending';
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE public.book_requests ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_book_requests_created ON public.book_requests (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_book_requests_user ON public.book_requests (user_id, user_email);


-- 7. User Cloud Bookshelves
CREATE TABLE IF NOT EXISTS public.user_bookshelves (
  user_id TEXT PRIMARY KEY,
  shelf JSONB NOT NULL DEFAULT '{}'::jsonb,
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- 8. Comments (Books, Chapters & Announcements, with Replies)
CREATE TABLE IF NOT EXISTS public.comments (
  id TEXT PRIMARY KEY,
  target_type TEXT NOT NULL CHECK (target_type IN ('book', 'chapter', 'announcement')),
  target_id TEXT NOT NULL,
  parent_id TEXT,
  user_id TEXT NOT NULL,
  user_name TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS parent_id TEXT;
ALTER TABLE public.comments DROP CONSTRAINT IF EXISTS comments_target_type_check;
ALTER TABLE public.comments ADD CONSTRAINT comments_target_type_check
  CHECK (target_type IN ('book', 'chapter', 'announcement'));

CREATE INDEX IF NOT EXISTS idx_comments_target_created
  ON public.comments (target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_user_created
  ON public.comments (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_comments_parent
  ON public.comments (parent_id);


-- 9. User Notifications (Replies, @Mentions, Curator Warnings)
CREATE TABLE IF NOT EXISTS public.notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('reply', 'mention', 'warning')),
  actor_id TEXT,
  actor_name TEXT,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  href TEXT,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);


-- 9. Book Reviews & Ratings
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


-- 10. Like / Dislike Reactions (Books, Chapters, Comments, Reviews)
CREATE TABLE IF NOT EXISTS public.reactions (
  target_type TEXT NOT NULL CHECK (target_type IN ('book', 'chapter', 'comment', 'review')),
  target_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reaction TEXT NOT NULL CHECK (reaction IN ('like', 'dislike')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (target_type, target_id, user_id)
);

ALTER TABLE public.reactions DROP CONSTRAINT IF EXISTS reactions_target_type_check;
ALTER TABLE public.reactions ADD CONSTRAINT reactions_target_type_check
  CHECK (target_type IN ('book', 'chapter', 'comment', 'review'));

CREATE INDEX IF NOT EXISTS idx_reactions_target
  ON public.reactions (target_type, target_id);


-- 11. Site Announcements (Posted by Admin / Developer)
CREATE TABLE IF NOT EXISTS public.announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'info' CHECK (priority IN ('info', 'important', 'maintenance', 'feature')),
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.announcements DROP CONSTRAINT IF EXISTS announcements_priority_check;
ALTER TABLE public.announcements ADD CONSTRAINT announcements_priority_check
  CHECK (priority IN ('info', 'important', 'maintenance', 'feature'));

CREATE INDEX IF NOT EXISTS idx_announcements_pinned_created
  ON public.announcements (pinned DESC, created_at DESC);


-- 11b. Feature Announcement Read Receipts (One-time login popup tracking)
CREATE TABLE IF NOT EXISTS public.announcement_reads (
  user_id TEXT NOT NULL,
  announcement_id TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, announcement_id)
);

CREATE INDEX IF NOT EXISTS idx_announcement_reads_user
  ON public.announcement_reads (user_id);


-- 12. Comment Moderation Reports
CREATE TABLE IF NOT EXISTS public.comment_reports (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('book', 'chapter', 'announcement')),
  target_id TEXT NOT NULL,
  comment_author_id TEXT NOT NULL,
  comment_author_name TEXT NOT NULL,
  comment_excerpt TEXT NOT NULL,
  reporter_id TEXT NOT NULL,
  reporter_name TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'harassment', 'spoilers', 'inappropriate', 'other')),
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.comment_reports DROP CONSTRAINT IF EXISTS comment_reports_target_type_check;
ALTER TABLE public.comment_reports ADD CONSTRAINT comment_reports_target_type_check
  CHECK (target_type IN ('book', 'chapter', 'announcement'));

CREATE INDEX IF NOT EXISTS idx_comment_reports_status_created
  ON public.comment_reports (status, created_at DESC);
