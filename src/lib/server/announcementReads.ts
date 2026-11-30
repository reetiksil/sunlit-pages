import { promises as fs } from "fs";
import path from "path";
import { dataDir } from "@/lib/server/users";
import { supabaseAdmin } from "@/lib/supabase/admin";

const readsFile = () => path.join(dataDir(), "announcement-reads.json");
let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function readLocal(): Promise<Record<string, string[]>> {
  try {
    const raw = await fs.readFile(readsFile(), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, string[]>)
      : {};
  } catch {
    return {};
  }
}

async function writeLocal(map: Record<string, string[]>): Promise<void> {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${readsFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(map, null, 2));
  await fs.rename(tmp, readsFile());
}

export async function getSeenAnnouncementIds(userId: string): Promise<string[]> {
  if (!userId) return [];

  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("announcement_reads")
      .select("announcement_id")
      .eq("user_id", userId);
    if (error) {
      // Fall back gracefully if schema migration hasn't been applied yet
      console.error("[Supabase] getSeenAnnouncementIds error:", error.message);
      return [];
    }
    return ((data ?? []) as Array<{ announcement_id: string }>).map((r) => r.announcement_id);
  }

  const map = await readLocal();
  return Array.isArray(map[userId]) ? map[userId] : [];
}

export async function markAnnouncementsSeen(
  userId: string,
  announcementIds: string[]
): Promise<string[]> {
  const uniqueIds = Array.from(new Set(announcementIds.map((id) => id.trim()).filter(Boolean)));
  if (!userId || uniqueIds.length === 0) return getSeenAnnouncementIds(userId);

  if (supabaseAdmin) {
    const now = new Date().toISOString();
    const { error } = await supabaseAdmin.from("announcement_reads").upsert(
      uniqueIds.map((announcementId) => ({
        user_id: userId,
        announcement_id: announcementId,
        seen_at: now,
      })),
      { onConflict: "user_id,announcement_id", ignoreDuplicates: true }
    );
    if (error) {
      console.error("[Supabase] markAnnouncementsSeen error:", error.message);
      return uniqueIds;
    }
    return getSeenAnnouncementIds(userId);
  }

  return serialize(async () => {
    const map = await readLocal();
    const merged = Array.from(new Set([...(map[userId] ?? []), ...uniqueIds]));
    map[userId] = merged;
    await writeLocal(map);
    return merged;
  });
}

export async function deleteAnnouncementReads(announcementId: string): Promise<void> {
  if (!announcementId) return;

  if (supabaseAdmin) {
    await supabaseAdmin
      .from("announcement_reads")
      .delete()
      .eq("announcement_id", announcementId);
    return;
  }

  await serialize(async () => {
    const map = await readLocal();
    let changed = false;
    for (const [uid, ids] of Object.entries(map)) {
      const next = ids.filter((id) => id !== announcementId);
      if (next.length !== ids.length) {
        map[uid] = next;
        changed = true;
      }
    }
    if (changed) await writeLocal(map);
  });
}
