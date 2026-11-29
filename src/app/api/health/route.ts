import { json } from "@/lib/server/guard";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ensureSupabaseCatalogSeeded, getLastSeedError } from "@/lib/server/catalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  if (!supabaseAdmin) {
    return json({
      ok: true,
      storage: "local-json",
      supabaseConfigured: false,
      message: "NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is not set; using local JSON storage.",
    });
  }

  try {
    await ensureSupabaseCatalogSeeded();
    const seedError = getLastSeedError();
    const [booksRes, usersRes, genresRes] = await Promise.all([
      supabaseAdmin.from("books").select("id", { count: "exact", head: true }),
      supabaseAdmin.from("users").select("id", { count: "exact", head: true }),
      supabaseAdmin.from("genres").select("id", { count: "exact", head: true }),
    ]);

    const errors = [
      seedError ? `seed: ${seedError}` : null,
      booksRes.error ? `books: ${booksRes.error.message}` : null,
      usersRes.error ? `users: ${usersRes.error.message}` : null,
      genresRes.error ? `genres: ${genresRes.error.message}` : null,
    ].filter(Boolean);

    return json(
      {
        ok: errors.length === 0,
        storage: "supabase",
        supabaseConfigured: true,
        counts: {
          books: booksRes.count ?? 0,
          users: usersRes.count ?? 0,
          genres: genresRes.count ?? 0,
        },
        errors,
      },
      errors.length === 0 ? 200 : 500
    );
  } catch (err) {
    return json(
      {
        ok: false,
        storage: "supabase",
        supabaseConfigured: true,
        error: err instanceof Error ? err.message : "Unknown database error",
      },
      500
    );
  }
}
