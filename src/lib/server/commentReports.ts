import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { dataDir } from "@/lib/server/users";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type {
  CommentReport,
  CommentReportReason,
  CommentReportStatus,
  CommentTargetType,
} from "@/types";

const reportsFile = () => path.join(dataDir(), "comment-reports.json");
let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

interface SupabaseCommentReportRow {
  id: string;
  comment_id: string;
  target_type: CommentTargetType;
  target_id: string;
  comment_author_id: string;
  comment_author_name: string;
  comment_excerpt: string;
  reporter_id: string;
  reporter_name: string;
  reason: CommentReportReason;
  details: string | null;
  status: CommentReportStatus;
  created_at: string;
}

function mapRow(r: SupabaseCommentReportRow): CommentReport {
  return {
    id: r.id,
    commentId: r.comment_id,
    targetType: r.target_type,
    targetId: r.target_id,
    commentAuthorId: r.comment_author_id,
    commentAuthorName: r.comment_author_name,
    commentExcerpt: r.comment_excerpt,
    reporterId: r.reporter_id,
    reporterName: r.reporter_name,
    reason: r.reason,
    details: r.details ?? undefined,
    status: r.status,
    createdAt: r.created_at,
  };
}

async function readLocal(): Promise<CommentReport[]> {
  try {
    const raw = await fs.readFile(reportsFile(), "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CommentReport[]) : [];
  } catch {
    return [];
  }
}

async function writeLocal(list: CommentReport[]): Promise<void> {
  await fs.mkdir(dataDir(), { recursive: true });
  const tmp = `${reportsFile()}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(list, null, 2));
  await fs.rename(tmp, reportsFile());
}

export async function listCommentReports(): Promise<CommentReport[]> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("comment_reports")
      .select(
        "id, comment_id, target_type, target_id, comment_author_id, comment_author_name, comment_excerpt, reporter_id, reporter_name, reason, details, status, created_at"
      )
      .order("created_at", { ascending: false });
    if (error) {
      console.error("[Supabase] listCommentReports error:", error.message);
      return [];
    }
    return ((data ?? []) as SupabaseCommentReportRow[]).map(mapRow);
  }

  const list = await readLocal();
  return [...list].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function createCommentReport(input: {
  commentId: string;
  targetType: CommentTargetType;
  targetId: string;
  commentAuthorId: string;
  commentAuthorName: string;
  commentExcerpt: string;
  reporterId: string;
  reporterName: string;
  reason: CommentReportReason;
  details?: string;
}): Promise<CommentReport> {
  const now = new Date().toISOString();
  const record: CommentReport = {
    id: `crep-${randomUUID()}`,
    commentId: input.commentId,
    targetType: input.targetType,
    targetId: input.targetId,
    commentAuthorId: input.commentAuthorId,
    commentAuthorName: input.commentAuthorName,
    commentExcerpt: input.commentExcerpt.slice(0, 240),
    reporterId: input.reporterId,
    reporterName: input.reporterName,
    reason: input.reason,
    details: input.details?.trim() || undefined,
    status: "open",
    createdAt: now,
  };

  if (supabaseAdmin) {
    const { data: dup } = await supabaseAdmin
      .from("comment_reports")
      .select("id")
      .eq("comment_id", input.commentId)
      .eq("reporter_id", input.reporterId)
      .maybeSingle();
    if (dup) {
      throw new Error("You have already reported this comment.");
    }

    const { data, error } = await supabaseAdmin
      .from("comment_reports")
      .insert({
        id: record.id,
        comment_id: record.commentId,
        target_type: record.targetType,
        target_id: record.targetId,
        comment_author_id: record.commentAuthorId,
        comment_author_name: record.commentAuthorName,
        comment_excerpt: record.commentExcerpt,
        reporter_id: record.reporterId,
        reporter_name: record.reporterName,
        reason: record.reason,
        details: record.details ?? null,
        status: "open",
        created_at: now,
      })
      .select(
        "id, comment_id, target_type, target_id, comment_author_id, comment_author_name, comment_excerpt, reporter_id, reporter_name, reason, details, status, created_at"
      )
      .single();

    if (error || !data) {
      console.error("[Supabase] createCommentReport error:", error?.message);
      throw new Error("Could not submit report.");
    }
    return mapRow(data as SupabaseCommentReportRow);
  }

  return serialize(async () => {
    const list = await readLocal();
    if (list.some((r) => r.commentId === input.commentId && r.reporterId === input.reporterId)) {
      throw new Error("You have already reported this comment.");
    }
    await writeLocal([record, ...list]);
    return record;
  });
}

export async function updateCommentReportStatus(
  id: string,
  status: CommentReportStatus
): Promise<CommentReport | null> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("comment_reports")
      .update({ status })
      .eq("id", id)
      .select(
        "id, comment_id, target_type, target_id, comment_author_id, comment_author_name, comment_excerpt, reporter_id, reporter_name, reason, details, status, created_at"
      )
      .maybeSingle();
    if (error) {
      console.error("[Supabase] updateCommentReportStatus error:", error.message);
      throw new Error("Could not update report status.");
    }
    return data ? mapRow(data as SupabaseCommentReportRow) : null;
  }

  return serialize(async () => {
    const list = await readLocal();
    const idx = list.findIndex((r) => r.id === id);
    if (idx < 0) return null;
    list[idx] = { ...list[idx], status };
    await writeLocal(list);
    return list[idx];
  });
}

export async function deleteCommentReport(id: string): Promise<boolean> {
  if (supabaseAdmin) {
    const { data, error } = await supabaseAdmin
      .from("comment_reports")
      .delete()
      .eq("id", id)
      .select("id");
    if (error) throw new Error("Could not delete report.");
    return (data ?? []).length > 0;
  }

  return serialize(async () => {
    const list = await readLocal();
    const next = list.filter((r) => r.id !== id);
    if (next.length === list.length) return false;
    await writeLocal(next);
    return true;
  });
}
