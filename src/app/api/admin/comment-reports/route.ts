import { z } from "zod";
import { json, requireRole, sameOriginOrReject } from "@/lib/server/guard";
import { buildCommentDeepLink, resolveCommentTargets } from "@/lib/server/catalog";
import {
  deleteCommentReport,
  listCommentReports,
  updateCommentReportStatus,
} from "@/lib/server/commentReports";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const patchSchema = z.object({
  id: z.string().trim().min(1),
  status: z.enum(["open", "resolved", "dismissed"]),
});

export async function GET() {
  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const reports = await listCommentReports();
  const targets = await resolveCommentTargets(
    reports.map((r) => ({ targetType: r.targetType, targetId: r.targetId }))
  );

  const enriched = reports.map((r) => {
    const meta = targets[`${r.targetType}:${r.targetId}`];
    return {
      ...r,
      targetLabel: meta?.label,
      targetHref: buildCommentDeepLink(r.targetType, meta?.href, r.commentId),
    };
  });

  return json(enriched);
}

export async function PATCH(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const updated = await updateCommentReportStatus(parsed.data.id, parsed.data.status);
  if (!updated) return json({ error: "Report not found." }, 404);
  return json(updated);
}

export async function DELETE(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const auth = await requireRole("admin");
  if ("error" in auth) return auth.error;

  const id = new URL(req.url).searchParams.get("id")?.trim();
  if (!id) return json({ error: "Report id is required." }, 400);

  const ok = await deleteCommentReport(id);
  if (!ok) return json({ error: "Report not found." }, 404);
  return json({ ok: true });
}
