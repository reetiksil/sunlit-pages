import { z } from "zod";
import { getCurrentUser, json, sameOriginOrReject } from "@/lib/server/guard";
import { dispatchEmail, escapeHtml } from "@/lib/server/otp";
import { clientIp, rateLimitCheck } from "@/lib/server/rateLimit";
import { siteConfig } from "@/config/site";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const contactSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name.").max(80),
  email: z.string().trim().email("Please enter a valid email address.").max(254),
  subject: z.string().trim().min(3, "Subject must be at least 3 characters.").max(140),
  message: z.string().trim().min(10, "Message must be at least 10 characters.").max(3000),
});

export async function POST(req: Request) {
  const blocked = sameOriginOrReject(req);
  if (blocked) return blocked;

  const limit = rateLimitCheck(`contact:${clientIp(req)}`, 5, 15 * 60_000);
  if (!limit.allowed) {
    return json({ error: `Please wait ${limit.retryAfterSec}s before sending another message.` }, 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = contactSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const user = await getCurrentUser();
  const developerEmail =
    process.env.DEVELOPER_EMAIL?.trim() ||
    process.env.ADMIN_EMAIL?.trim() ||
    siteConfig.links.developerEmail;

  const { name, email, subject, message } = parsed.data;
  const text = [
    `Contact from Sunlit Pages`,
    `From: ${name} <${email}>${user ? ` (User ID: ${user.id})` : " (Guest)"}`,
    `Subject: ${subject}`,
    "",
    message,
  ].join("\n");

  const html = `
    <div style="font-family: Georgia, serif; max-width: 560px; margin: 0 auto; padding: 24px; background: #FFF9EF; color: #182230; border: 1px solid #F0E6D2; border-radius: 16px;">
      <h2 style="margin-top: 0; color: #F6B94C;">Sunlit Pages — Contact Developer</h2>
      <p style="font-size: 14px;"><strong>From:</strong> ${escapeHtml(name)} (${escapeHtml(email)})</p>
      <p style="font-size: 14px;"><strong>Subject:</strong> ${escapeHtml(subject)}</p>
      <div style="margin-top: 16px; padding: 14px; background: #FFFFFF; border-radius: 12px; border: 1px solid #F0E6D2; white-space: pre-line; font-size: 14px; line-height: 1.6;">
        ${escapeHtml(message)}
      </div>
    </div>
  `;

  try {
    const result = await dispatchEmail({
      to: developerEmail,
      replyTo: email,
      subject: `[Sunlit Pages Contact] ${subject}`,
      text,
      html,
      localSummary: `${name} (${email}): ${subject}`,
      logEntry: { purpose: "contact", name, email, subject, message },
    });
    return json({
      ok: true,
      deliveryMethod: result.deliveryMethod,
      message: "Your message has been delivered to the developer.",
    });
  } catch (err) {
    return json(
      { error: err instanceof Error ? err.message : "Could not deliver your message right now." },
      500
    );
  }
}
