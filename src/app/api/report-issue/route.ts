import { z } from "zod";
import { getCurrentUser, json, sameOriginOrReject } from "@/lib/server/guard";
import { dispatchEmail, escapeHtml } from "@/lib/server/otp";
import { clientIp, rateLimitCheck } from "@/lib/server/rateLimit";
import { siteConfig } from "@/config/site";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const reportSchema = z.object({
  title: z.string().trim().min(4, "Issue title must be at least 4 characters.").max(140),
  category: z.enum(["bug", "ui", "performance", "feature", "other"]).default("bug"),
  description: z.string().trim().min(10, "Please describe the issue in at least 10 characters.").max(4000),
  pageUrl: z.string().trim().max(300).optional(),
  reporterEmail: z.string().trim().email("Enter a valid email.").optional().or(z.literal("")),
});

export async function POST(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const limit = rateLimitCheck(`report-issue:${clientIp(req)}`, 5, 15 * 60_000);
  if (!limit.allowed) {
    return json({ error: `Please wait ${limit.retryAfterSec}s before submitting another report.` }, 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = reportSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const user = await getCurrentUser();
  const { title, category, description, pageUrl, reporterEmail } = parsed.data;

  const reporterLabel = user
    ? `${user.name} (${user.email})`
    : reporterEmail
    ? `Guest (${reporterEmail})`
    : "Anonymous Reader";

  const markdownBody = [
    `### Issue Summary`,
    description,
    "",
    `### Context`,
    `- **Category:** ${category}`,
    pageUrl ? `- **Page URL:** ${pageUrl}` : null,
    `- **Reported by:** ${reporterLabel}`,
    `- **Reported at:** ${new Date().toISOString()}`,
  ]
    .filter(Boolean)
    .join("\n");

  const repo = (process.env.GITHUB_REPO || siteConfig.links.githubRepo).trim();
  const githubToken = process.env.GITHUB_TOKEN?.trim();

  if (githubToken) {
    try {
      const headers = {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${githubToken}`,
        "Content-Type": "application/json",
        "User-Agent": "sunlit-pages-issue-reporter",
      };
      const issueTitle = `[${category.toUpperCase()}] ${title}`;
      const label = category === "feature" ? "enhancement" : "bug";

      let ghRes = await fetch(`https://api.github.com/repos/${repo}/issues`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          title: issueTitle,
          body: markdownBody,
          labels: [label],
        }),
      });

      // If labels rejected (e.g. token missing label scope or label doesn't exist), retry without labels
      if (ghRes.status === 422 || ghRes.status === 403) {
        ghRes = await fetch(`https://api.github.com/repos/${repo}/issues`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            title: issueTitle,
            body: markdownBody,
          }),
        });
      }

      const ghData = (await ghRes.json().catch(() => ({}))) as {
        number?: number;
        html_url?: string;
        message?: string;
      };

      if (!ghRes.ok || !ghData.html_url) {
        console.error("[GitHub Issue API Error]", ghRes.status, ghData.message);
        return json(
          { error: `Could not create GitHub issue (${ghData.message || `HTTP ${ghRes.status}`}).` },
          502
        );
      }

      return json({
        ok: true,
        createdOnGithub: true,
        issueNumber: ghData.number,
        issueUrl: ghData.html_url,
        message: `Issue #${ghData.number} was created directly on GitHub.`,
      });
    } catch (err) {
      console.error("[GitHub Issue API Error]", err);
      return json({ error: "Could not reach GitHub Issues API right now." }, 502);
    }
  }

  // No GITHUB_TOKEN configured: notify developer via email and return pre-filled GitHub New Issue link
  const developerEmail =
    process.env.DEVELOPER_EMAIL?.trim() ||
    process.env.ADMIN_EMAIL?.trim() ||
    siteConfig.links.developerEmail;

  await dispatchEmail({
    to: developerEmail,
    replyTo: user?.email || reporterEmail || undefined,
    subject: `[Sunlit Pages Issue Report] [${category.toUpperCase()}] ${title}`,
    text: markdownBody,
    html: `<pre style="font-family: sans-serif; white-space: pre-wrap;">${escapeHtml(markdownBody)}</pre>`,
    localSummary: `[${category}] ${title}`,
    logEntry: { purpose: "issue-report", title, category, description, reporterLabel },
  }).catch(() => undefined);

  const fallbackIssueUrl = `https://github.com/${repo}/issues/new?title=${encodeURIComponent(
    `[${category.toUpperCase()}] ${title}`
  )}&body=${encodeURIComponent(markdownBody)}`;

  return json({
    ok: true,
    createdOnGithub: false,
    fallbackIssueUrl,
    message:
      "Report logged and sent to the developer. Click the button below if you'd also like to open it directly on GitHub Issues.",
  });
}
