import { getCurrentUser, json, sameOriginOrReject } from "@/lib/server/guard";
import { listUserNotifications, markNotificationsRead } from "@/lib/server/notifications";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = await getCurrentUser();
  if (!user) return json({ error: "Authentication required." }, 401);

  const { searchParams } = new URL(req.url);
  const limitRaw = Number(searchParams.get("limit") ?? 25);
  const offsetRaw = Number(searchParams.get("offset") ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 25;
  const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0;

  const data = await listUserNotifications(user.id, { limit, offset });
  return json(data);
}

export async function PATCH(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const user = await getCurrentUser();
  if (!user) return json({ error: "Authentication required." }, 401);

  const body = await req.json().catch(() => ({}));
  const notificationId = typeof body?.notificationId === "string" ? body.notificationId : undefined;
  await markNotificationsRead(user.id, notificationId);
  return json({ ok: true });
}
