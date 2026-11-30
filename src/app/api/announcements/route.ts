import { json } from "@/lib/server/guard";
import { listAnnouncements } from "@/lib/server/announcements";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  const announcements = await listAnnouncements();
  return json(announcements);
}
