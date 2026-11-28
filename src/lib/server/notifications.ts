import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { dataDir } from "@/lib/server/users";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { AppNotification, NotificationType } from "@/types";

const notifFile = () => path.join(dataDir(), "notifications.json");
let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

interface SupabaseNotificationRow {
  id: string;
  user_id: string;
  type: NotificationType;
  actor_id: string | null;
  actor_name: string | null;
  title: string;
  message: string;
  href: string | null;
  read: boolean;
  created_at: string;
}

function mapRow(r: SupabaseNotificationRow): AppNotification {
  return {
    id: r.id,
    userId: r.user_id,
    type: r.type,
    actorId: r.actor_id ?? undefined,
    actorName: r.actor_name ?? undefined,
    title: r.title,
    message: r.message,
    href: r.href ?? undefined,
    read: Boolean(r.read),
    createdAt: r.created_at,
  };
}

async function readLocal(): Promise<AppNotification[]> {
  try {
    const raw = await fs.readFile(notifFile(), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AppNotification[]) : [];
  } catch {
    return [];
  }
}

async function writeLocal(list: AppNotification[]): Promise<void> {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${notifFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(list, null, 2));
  await fs.rename(tmp, notifFile());
}

export interface CreateNotificationInput {
  userId: string;
  type: NotificationType;
  actorId?: string;
  actorName?: string;
  title: string;
  message: string;
  href?: string;
}

export async function createNotifications(inputs: CreateNotificationInput[]): Promise<void> {
  if (inputs.length === 0) return;
  const now = new Date().toISOString();
  const records: AppNotification[] = inputs.map((i) => ({
    id: `ntf-${randomUUID()}`,
    userId: i.userId,
    type: i.type,
    actorId: i.actorId,
    actorName: i.actorName,
    title: i.title,
    message: i.message,
    href: i.href,
    read: false,
    createdAt: now,
  }));

  if (supabaseAdmin) {
    const { error } = await supabaseAdmin.from("notifications").insert(
      records.map((r) => ({
        id: r.id,
        user_id: r.userId,
        type: r.type,
        actor_id: r.actorId ?? null,
        actor_name: r.actorName ?? null,
        title: r.title,
        message: r.message,
        href: r.href ?? null,
        read: false,
        created_at: r.createdAt,
      }))
    );
    if (error) {
      console.error("[Supabase] createNotifications error:", error.message);
    }
    return;
  }

  await serialize(async () => {
    const existing = await readLocal();
    await writeLocal([...records, ...existing].slice(0, 2000));
  });
}

export async function listUserNotifications(
  userId: string,
  options?: { limit?: number; offset?: number }
): Promise<{
  notifications: AppNotification[];
  unreadCount: number;
  total: number;
  hasMore: boolean;
}> {
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 50);
  const offset = Math.max(options?.offset ?? 0, 0);

  if (supabaseAdmin) {
    const [listRes, unreadRes] = await Promise.all([
      supabaseAdmin
        .from("notifications")
        .select("id, user_id, type, actor_id, actor_name, title, message, href, read, created_at", {
          count: "exact",
        })
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1),
      supabaseAdmin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("read", false),
    ]);

    if (listRes.error) {
      console.error("[Supabase] listUserNotifications error:", listRes.error.message);
      return { notifications: [], unreadCount: 0, total: 0, hasMore: false };
    }

    const rows = (listRes.data ?? []) as SupabaseNotificationRow[];
    const total = listRes.count ?? rows.length;
    return {
      notifications: rows.map(mapRow),
      unreadCount: unreadRes.count ?? 0,
      total,
      hasMore: offset + rows.length < total,
    };
  }

  const all = (await readLocal())
    .filter((n) => n.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const slice = all.slice(offset, offset + limit);
  return {
    notifications: slice,
    unreadCount: all.filter((n) => !n.read).length,
    total: all.length,
    hasMore: offset + slice.length < all.length,
  };
}

export async function markNotificationsRead(
  userId: string,
  notificationId?: string
): Promise<void> {
  if (supabaseAdmin) {
    let q = supabaseAdmin
      .from("notifications")
      .update({ read: true })
      .eq("user_id", userId)
      .eq("read", false);
    if (notificationId) {
      q = q.eq("id", notificationId);
    }
    await q;
    return;
  }

  await serialize(async () => {
    const list = await readLocal();
    let changed = false;
    for (const n of list) {
      if (n.userId === userId && !n.read && (!notificationId || n.id === notificationId)) {
        n.read = true;
        changed = true;
      }
    }
    if (changed) await writeLocal(list);
  });
}
