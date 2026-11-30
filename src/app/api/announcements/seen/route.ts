import { z } from "zod";
import { getCurrentUser, json, sameOriginOrReject } from "@/lib/server/guard";
import { getSeenAnnouncementIds, markAnnouncementsSeen } from "@/lib/server/announcementReads";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const seenSchema = z.object({
  announcementIds: z.array(z.string().trim().min(1).max(120)).min(1).max(50),
});

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return json({ seenIds: [] });

  const seenIds = await getSeenAnnouncementIds(user.id);
  return json({ seenIds });
}

export async function POST(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) return json({ error: "Authentication required." }, 401);

  const body = await req.json().catch(() => null);
  const parsed = seenSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const seenIds = await markAnnouncementsSeen(user.id, parsed.data.announcementIds);
  return json({ ok: true, seenIds });
}
