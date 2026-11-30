import { z } from "zod";
import { json, requireRole, sameOriginOrReject } from "@/lib/server/guard";
import { createAnnouncement, deleteAnnouncement, updateAnnouncement } from "@/lib/server/announcements";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const createSchema = z.object({
  title: z.string().trim().min(2, "Title must be at least 2 characters.").max(120),
  message: z.string().trim().min(4, "Announcement message must be at least 4 characters.").max(2000),
  priority: z.enum(["info", "important", "maintenance", "feature"]).default("info"),
  pinned: z.boolean().default(false),
});

const patchSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(2).max(120).optional(),
  message: z.string().trim().min(4).max(2000).optional(),
  priority: z.enum(["info", "important", "maintenance", "feature"]).optional(),
  pinned: z.boolean().optional(),
});

export async function POST(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const created = await createAnnouncement({
    ...parsed.data,
    authorId: auth.user.id,
    authorName: auth.user.name,
  });
  return json(created, 201);
}

export async function PATCH(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const { id, ...patch } = parsed.data;
  const updated = await updateAnnouncement(id, patch);
  if (!updated) return json({ error: "Announcement not found." }, 404);
  return json(updated);
}

export async function DELETE(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const id = new URL(req.url).searchParams.get("id")?.trim();
  if (!id) return json({ error: "Announcement id is required." }, 400);

  const removed = await deleteAnnouncement(id);
  if (!removed) return json({ error: "Announcement not found." }, 404);
  return json({ ok: true });
}
