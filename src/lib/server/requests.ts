import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { dataDir } from "@/lib/server/users";
import { postgrestQuote, supabaseAdmin } from "@/lib/supabase/admin";
import type { BookRequest } from "@/types";

const requestsFile = () => path.join(dataDir(), "requests.json");
let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

interface SupabaseRequestRow {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  title: string;
  author: string;
  note: string | null;
  status: "pending" | "seen" | "fulfilled" | "rejected";
  created_at: string;
  updated_at: string;
}

function mapSupabaseRequest(r: SupabaseRequestRow): BookRequest {
  return {
    id: r.id,
    userId: r.user_id,
    userEmail: r.user_email,
    userName: r.user_name,
    title: r.title,
    author: r.author,
    note: r.note ?? undefined,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function readRequests(): Promise<BookRequest[]> {
  try {
    const raw = await fs.readFile(requestsFile(), "utf8");
    return JSON.parse(raw) as BookRequest[];
  } catch {
    return [];
  }
}

async function writeRequests(reqs: BookRequest[]): Promise<void> {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${requestsFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(reqs, null, 2));
  await fs.rename(tmp, requestsFile());
}

export async function listBookRequests(): Promise<BookRequest[]> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("book_requests")
      .select("id, user_id, user_email, user_name, title, author, note, status, created_at, updated_at")
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listBookRequests error:", error.message);
      throw new Error("Could not load book requests.");
    }
    return ((data ?? []) as SupabaseRequestRow[]).map(mapSupabaseRequest);
  }

  const list = await readRequests();
  return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function createBookRequest(input: {
  userId: string;
  userEmail: string;
  userName: string;
  title: string;
  author: string;
  note?: string;
}): Promise<BookRequest> {
  const normEmail = input.userEmail.toLowerCase().trim();
  const normTitle = input.title.toLowerCase().trim();
  const normAuthor = input.author.toLowerCase().trim();

  if (supabaseAdmin) {
    const oneDayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { data: recentRows, error: fetchErr } = await supabaseAdmin
      .from("book_requests")
      .select("id, title, author, status, created_at")
      .or(`user_id.eq.${postgrestQuote(input.userId)},user_email.eq.${postgrestQuote(normEmail)}`);

    if (fetchErr) {
      console.error("[Supabase] createBookRequest lookup error:", fetchErr.message);
      throw new Error("Could not submit book request.");
    }

    const rows = (recentRows ?? []) as Array<{
      id: string;
      title: string;
      author: string;
      status: string;
      created_at: string;
    }>;

    if (rows.filter((r) => r.created_at > oneDayAgoIso).length >= 5) {
      throw new Error("You have reached the maximum of 5 book requests per day.");
    }

    if (
      rows.some(
        (r) =>
          r.title.toLowerCase().trim() === normTitle &&
          r.author.toLowerCase().trim() === normAuthor &&
          r.status === "pending"
      )
    ) {
      throw new Error("You already have a pending request for this title and author.");
    }

    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from("book_requests")
      .insert({
        id: `req-${randomUUID()}`,
        user_id: input.userId,
        user_email: normEmail,
        user_name: input.userName,
        title: input.title.trim(),
        author: input.author.trim(),
        note: input.note?.trim() || null,
        status: "pending",
        created_at: now,
        updated_at: now,
      })
      .select("id, user_id, user_email, user_name, title, author, note, status, created_at, updated_at")
      .single();

    if (error || !data) {
      console.error("[Supabase] createBookRequest insert error:", error?.message);
      throw new Error("Could not submit book request.");
    }
    return mapSupabaseRequest(data as SupabaseRequestRow);
  }

  return serialize(async () => {
    const list = await readRequests();
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;

    const userRecent = list.filter(
      (r) =>
        (r.userId === input.userId || r.userEmail.toLowerCase() === normEmail) &&
        new Date(r.createdAt).getTime() > oneDayAgo
    );
    if (userRecent.length >= 5) {
      throw new Error("You have reached the maximum of 5 book requests per day.");
    }

    const existingPending = list.find(
      (r) =>
        r.userEmail.toLowerCase() === normEmail &&
        r.title.toLowerCase().trim() === normTitle &&
        r.author.toLowerCase().trim() === normAuthor &&
        r.status === "pending"
    );
    if (existingPending) {
      throw new Error("You already have a pending request for this title and author.");
    }

    const now = new Date().toISOString();
    const newReq: BookRequest = {
      id: `req-${randomUUID()}`,
      userId: input.userId,
      userEmail: input.userEmail,
      userName: input.userName,
      title: input.title.trim(),
      author: input.author.trim(),
      note: input.note?.trim() || undefined,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };

    await writeRequests([newReq, ...list]);
    return newReq;
  });
}

export async function updateRequestStatus(
  id: string,
  status: "pending" | "seen" | "fulfilled" | "rejected"
): Promise<BookRequest> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("book_requests")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select("id, user_id, user_email, user_name, title, author, note, status, created_at, updated_at")
      .maybeSingle();
    if (error || !data) throw new Error("Request not found.");
    return mapSupabaseRequest(data as SupabaseRequestRow);
  }

  return serialize(async () => {
    const list = await readRequests();
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) throw new Error("Request not found.");

    list[idx] = {
      ...list[idx],
      status,
      updatedAt: new Date().toISOString(),
    };

    await writeRequests(list);
    return list[idx];
  });
}

export async function clearAllRequests(onlyResolved: boolean = false): Promise<number> {
  if (supabaseAdmin) {
    if (onlyResolved) {
      const { data, error } = await supabaseAdmin
        .from("book_requests")
        .delete()
        .in("status", ["fulfilled", "rejected"])
        .select("id");
      if (error) throw new Error("Could not clear requests.");
      return (data ?? []).length;
    }
    const { data, error } = await supabaseAdmin
      .from("book_requests")
      .delete()
      .neq("id", "")
      .select("id");
    if (error) throw new Error("Could not clear requests.");
    return (data ?? []).length;
  }

  return serialize(async () => {
    const list = await readRequests();
    if (onlyResolved) {
      const pending = list.filter((r) => r.status === "pending" || r.status === "seen");
      await writeRequests(pending);
      return list.length - pending.length;
    }
    await writeRequests([]);
    return list.length;
  });
}

export async function listUserRequests(userId: string, userEmail?: string): Promise<BookRequest[]> {
  const cleanId = userId.trim();
  const cleanEmail = (userEmail ?? cleanId).toLowerCase().trim();
  if (supabaseAdmin) {
    const filter = `user_id.eq.${postgrestQuote(cleanId)},user_email.eq.${postgrestQuote(cleanEmail)}`;
    const { data, error } = await supabaseAdmin
      .from("book_requests")
      .select("id, user_id, user_email, user_name, title, author, note, status, created_at, updated_at")
      .or(filter)
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listUserRequests error:", error.message);
      return [];
    }
    return ((data ?? []) as SupabaseRequestRow[]).map(mapSupabaseRequest);
  }

  const list = await readRequests();
  return list
    .filter((r) => r.userId === cleanId || r.userEmail.toLowerCase() === cleanEmail)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}
