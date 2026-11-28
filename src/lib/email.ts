import { Resend } from "resend";
import { env } from "@/lib/env";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export interface EmailTemplate {
  messName: string;
  title: string;
  lines: string[];
  ctaLabel?: string;
  ctaPath?: string;
}

/** Reusable, XSS-safe HTML template (all dynamic values are escaped). */
export function renderEmail(t: EmailTemplate): string {
  const base = env().NEXT_PUBLIC_APP_URL ?? "";
  const cta =
    t.ctaLabel && t.ctaPath
      ? `<p style="margin:24px 0"><a href="${esc(base + t.ctaPath)}" style="background:#F85606;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">${esc(t.ctaLabel)}</a></p>`
      : "";
  return `<!doctype html><html><body style="margin:0;background:#F7F8FA;font-family:Inter,Arial,sans-serif;color:#202124">
<div style="max-width:560px;margin:0 auto;padding:24px">
<div style="background:#F85606;color:#fff;padding:16px 24px;border-radius:14px 14px 0 0;font-weight:700">${esc(t.messName)}</div>
<div style="background:#fff;padding:24px;border-radius:0 0 14px 14px;border:1px solid #E5E7EB;border-top:0">
<h2 style="margin:0 0 12px">${esc(t.title)}</h2>
${t.lines.map((l) => `<p style="margin:8px 0;line-height:1.5">${esc(l)}</p>`).join("")}
${cta}
<p style="color:#6B7280;font-size:12px;margin-top:24px">This is an automated message from ${esc(t.messName)}.</p>
</div></div></body></html>`;
}

export function emailConfigured(): boolean {
  const e = env();
  return Boolean(e.RESEND_API_KEY && e.EMAIL_FROM);
}

export async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  const e = env();
  if (!e.RESEND_API_KEY || !e.EMAIL_FROM) throw new Error("Email provider not configured");
  const { error } = await new Resend(e.RESEND_API_KEY).emails.send({ from: e.EMAIL_FROM, to, subject, html });
  if (error) throw new Error(error.message);
}
