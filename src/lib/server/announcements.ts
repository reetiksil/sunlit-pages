import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { dataDir } from "@/lib/server/users";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { deleteAnnouncementReads } from "@/lib/server/announcementReads";
import { deleteEngagementForTargets, getCommentCountsByTargetIds } from "@/lib/server/engagement";
import type { Announcement, AnnouncementPriority } from "@/types";

const announcementsFile = () => path.join(dataDir(), "announcements.json");
let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

interface SupabaseAnnouncementRow {
  id: string;
  title: string;
  message: string;
  priority: AnnouncementPriority;
  pinned: boolean;
  author_id: string;
  author_name: string;
  created_at: string;
  updated_at: string;
}

function mapRow(r: SupabaseAnnouncementRow): Announcement {
  return {
    id: r.id,
    title: r.title,
    message: r.message,
    priority: r.priority ?? "info",
    pinned: Boolean(r.pinned),
    authorId: r.author_id,
    authorName: r.author_name,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function readLocal(): Promise<Announcement[]> {
  try {
    const raw = await fs.readFile(announcementsFile(), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Announcement[]) : [];
  } catch {
    return [];
  }
}

async function writeLocal(list: Announcement[]): Promise<void> {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${announcementsFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(list, null, 2));
  await fs.rename(tmp, announcementsFile());
}

export async function listAnnouncements(): Promise<Announcement[]> {
  let items: Announcement[];

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("announcements")
      .select("id, title, message, priority, pinned, author_id, author_name, created_at, updated_at")
      .order("pinned", { ascending: false })
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listAnnouncements error:", error.message);
      return [];
    }
    items = ((data ?? []) as SupabaseAnnouncementRow[]).map(mapRow);
  } else {
    const list = await readLocal();
    items = [...list].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }

  const counts = await getCommentCountsByTargetIds(
    "announcement",
    items.map((a) => a.id)
  );
  return items.map((a) => ({
    ...a,
    replyCount: counts[a.id] ?? 0,
  }));
}

export async function getAnnouncementById(id: string): Promise<Announcement | null> {
  if (!id) return null;
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("announcements")
      .select("id, title, message, priority, pinned, author_id, author_name, created_at, updated_at")
      .eq("id", id)
      .maybeSingle();
    if (error) {
      console.error("[Supabase] getAnnouncementById error:", error.message);
      return null;
    }
    return data ? mapRow(data as SupabaseAnnouncementRow) : null;
  }

  const list = await readLocal();
  return list.find((a) => a.id === id) ?? null;
}

export async function createAnnouncement(input: {
  title: string;
  message: string;
  priority: AnnouncementPriority;
  pinned: boolean;
  authorId: string;
  authorName: string;
}): Promise<Announcement> {
  const now = new Date().toISOString();
  const record: Announcement = {
    id: `ann-${randomUUID()}`,
    title: input.title.trim(),
    message: input.message.trim(),
    priority: input.priority,
    pinned: input.pinned,
    authorId: input.authorId,
    authorName: input.authorName,
    createdAt: now,
    updatedAt: now,
  };

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("announcements")
      .insert({
        id: record.id,
        title: record.title,
        message: record.message,
        priority: record.priority,
        pinned: record.pinned,
        author_id: record.authorId,
        author_name: record.authorName,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      })
      .select("id, title, message, priority, pinned, author_id, author_name, created_at, updated_at")
      .single();
    if (error || !data) {
      console.error("[Supabase] createAnnouncement error:", error?.message);
      throw new Error("Could not publish announcement.");
    }
    return mapRow(data as SupabaseAnnouncementRow);
  }

  return serialize(async () => {
    const list = await readLocal();
    await writeLocal([record, ...list]);
    return record;
  });
}

export async function updateAnnouncement(
  id: string,
  patch: Partial<Pick<Announcement, "title" | "message" | "priority" | "pinned">>
): Promise<Announcement | null> {
  const now = new Date().toISOString();

  if (supabaseAdmin) {
    const updateFields: Record<string, unknown> = { updated_at: now };
    if (patch.title !== undefined) updateFields.title = patch.title.trim();
    if (patch.message !== undefined) updateFields.message = patch.message.trim();
    if (patch.priority !== undefined) updateFields.priority = patch.priority;
    if (patch.pinned !== undefined) updateFields.pinned = patch.pinned;

    const { data, error } = await supabaseAdmin
      .from("announcements")
      .update(updateFields)
      .eq("id", id)
      .select("id, title, message, priority, pinned, author_id, author_name, created_at, updated_at")
      .maybeSingle();
    if (error) {
      console.error("[Supabase] updateAnnouncement error:", error.message);
      throw new Error("Could not update announcement.");
    }
    return data ? mapRow(data as SupabaseAnnouncementRow) : null;
  }

  return serialize(async () => {
    const list = await readLocal();
    const idx = list.findIndex((a) => a.id === id);
    if (idx < 0) return null;
    list[idx] = {
      ...list[idx],
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.message !== undefined ? { message: patch.message.trim() } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
      updatedAt: now,
    };
    await writeLocal(list);
    return list[idx];
  });
}

export async function deleteAnnouncement(id: string): Promise<boolean> {
  let deleted = false;
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("announcements")
      .delete()
      .eq("id", id)
      .select("id");
    if (error) {
      console.error("[Supabase] deleteAnnouncement error:", error.message);
      throw new Error("Could not delete announcement.");
    }
    deleted = (data ?? []).length > 0;
  } else {
    deleted = await serialize(async () => {
      const list = await readLocal();
      const filtered = list.filter((a) => a.id !== id);
      if (filtered.length === list.length) return false;
      await writeLocal(filtered);
      return true;
    });
  }

  if (deleted) {
    await Promise.all([
      deleteEngagementForTargets("announcement", [id]).catch(() => undefined),
      deleteAnnouncementReads(id).catch(() => undefined),
    ]);
  }

  return deleted;
}
