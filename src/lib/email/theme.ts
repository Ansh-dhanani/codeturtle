import { getEmailConfig } from "./config";

const COLORS = {
  ink: "#0b1f1a",
  muted: "#5b6b66",
  border: "#e3e8e6",
  surface: "#f5f7f6",
  brand: "#0f766e",
  brandDark: "#062a24",
  white: "#ffffff",
  danger: "#b42318",
  dangerBg: "#fef3f2",
  warning: "#b54708",
  warningBg: "#fffaeb",
  success: "#027a48",
  successBg: "#ecfdf3",
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function firstName(name: string | null | undefined): string {
  const trimmed = (name || "").trim();
  if (!trimmed) return "there";
  return trimmed.split(/\s+/)[0];
}

export function paragraph(text: string): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${COLORS.ink};">${escapeHtml(text)}</p>`;
}

export function rawParagraph(html: string): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${COLORS.ink};">${html}</p>`;
}

export function heading(text: string): string {
  return `<h1 style="margin:0 0 14px;font-size:22px;line-height:1.3;font-weight:700;color:${COLORS.ink};">${escapeHtml(text)}</h1>`;
}

export function subheading(text: string): string {
  return `<h2 style="margin:24px 0 10px;font-size:16px;line-height:1.4;font-weight:700;color:${COLORS.ink};">${escapeHtml(text)}</h2>`;
}

export function button(href: string, label: string, variant: "primary" | "secondary" = "primary"): string {
  const background = variant === "primary" ? COLORS.brand : COLORS.surface;
  const color = variant === "primary" ? COLORS.white : COLORS.ink;
  const border = variant === "primary" ? COLORS.brand : COLORS.border;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;"><tr><td style="border-radius:9px;background:${background};border:1px solid ${border};"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 20px;font-size:14px;font-weight:700;color:${color};text-decoration:none;border-radius:9px;">${escapeHtml(label)}</a></td></tr></table>`;
}

export function buttonRow(buttons: Array<{ href: string; label: string; variant?: "primary" | "secondary" }>): string {
  return buttons.map((item) => button(item.href, item.label, item.variant)).join("");
}

export function bulletList(items: string[]): string {
  if (items.length === 0) return "";
  const rows = items
    .map(
      (item) =>
        `<li style="margin:0 0 8px;font-size:14px;line-height:1.55;color:${COLORS.ink};">${escapeHtml(item)}</li>`,
    )
    .join("");
  return `<ul style="margin:0 0 18px;padding-left:20px;">${rows}</ul>`;
}

export type CalloutTone = "info" | "warning" | "danger" | "success";

export function callout(text: string, tone: CalloutTone = "info"): string {
  const palette = {
    info: { bg: COLORS.surface, border: COLORS.border, color: COLORS.ink },
    warning: { bg: COLORS.warningBg, border: "#fedf89", color: COLORS.warning },
    danger: { bg: COLORS.dangerBg, border: "#fecdca", color: COLORS.danger },
    success: { bg: COLORS.successBg, border: "#abefc6", color: COLORS.success },
  }[tone];
  return `<div style="margin:0 0 18px;padding:14px 16px;border-radius:10px;background:${palette.bg};border:1px solid ${palette.border};font-size:14px;line-height:1.55;color:${palette.color};">${escapeHtml(text)}</div>`;
}

export function statRow(stats: Array<{ label: string; value: string }>): string {
  const cells = stats
    .map(
      (stat) =>
        `<td style="padding:12px 10px;text-align:center;border-right:1px solid ${COLORS.border};"><div style="font-size:20px;font-weight:700;color:${COLORS.ink};">${escapeHtml(stat.value)}</div><div style="margin-top:2px;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:${COLORS.muted};">${escapeHtml(stat.label)}</div></td>`,
    )
    .join("");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border:1px solid ${COLORS.border};border-radius:10px;border-collapse:separate;overflow:hidden;"><tr>${cells}</tr></table>`;
}

export function divider(): string {
  return `<div style="height:1px;background:${COLORS.border};margin:22px 0;"></div>`;
}

export function reviewRow(input: {
  repoLabel: string;
  title: string;
  url: string | null;
  score: number | null;
  issueLabel: string;
  tone: CalloutTone;
}): string {
  const toneColor = {
    info: COLORS.ink,
    warning: COLORS.warning,
    danger: COLORS.danger,
    success: COLORS.success,
  }[input.tone];
  const link = input.url
    ? `<a href="${escapeHtml(input.url)}" style="color:${COLORS.brand};text-decoration:none;font-weight:600;">${escapeHtml(input.title)}</a>`
    : `<span style="font-weight:600;color:${COLORS.ink};">${escapeHtml(input.title)}</span>`;
  return `<div style="margin:0 0 12px;padding:14px 16px;border:1px solid ${COLORS.border};border-radius:10px;">
    <div style="font-size:12px;color:${COLORS.muted};font-family:ui-monospace,SFMono-Regular,Menlo,monospace;">${escapeHtml(input.repoLabel)}</div>
    <div style="margin-top:4px;font-size:14px;line-height:1.5;">${link}</div>
    <div style="margin-top:8px;font-size:12px;color:${toneColor};font-weight:600;">Score ${input.score === null ? "-" : `${input.score}/10`} &middot; ${escapeHtml(input.issueLabel)}</div>
  </div>`;
}

export interface LayoutOptions {
  title: string;
  preheader: string;
  content: string;
  unsubscribeUrl?: string | null;
  preferencesUrl?: string | null;
  footerNote?: string;
}

/**
 * Table-based, inline-styled layout that survives Gmail/Outlook.
 * No external CSS, no web fonts, no SVG - email-safe by construction.
 */
export function renderEmailLayout(options: LayoutOptions): string {
  const config = getEmailConfig();
  const logoUrl = `${config.appUrl}/branding/codeturtle-app-avatar.png`;
  const manageLinks = [
    options.preferencesUrl
      ? `<a href="${escapeHtml(options.preferencesUrl)}" style="color:${COLORS.muted};text-decoration:underline;">Manage preferences</a>`
      : "",
    options.unsubscribeUrl
      ? `<a href="${escapeHtml(options.unsubscribeUrl)}" style="color:${COLORS.muted};text-decoration:underline;">Unsubscribe</a>`
      : "",
  ]
    .filter(Boolean)
    .join(`<span style="color:${COLORS.border};">&nbsp;&middot;&nbsp;</span>`);

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="x-apple-disable-message-reformatting" />
  <title>${escapeHtml(options.title)}</title>
</head>
<body style="margin:0;padding:0;background:${COLORS.surface};-webkit-text-size-adjust:100%;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;mso-hide:all;">${escapeHtml(options.preheader)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${COLORS.surface};padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${COLORS.white};border:1px solid ${COLORS.border};border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background:${COLORS.brandDark};padding:18px 24px;">
              <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                <td style="padding-right:10px;"><img src="${escapeHtml(logoUrl)}" width="28" height="28" alt="CodeTurtle" style="display:block;border-radius:7px;" /></td>
                <td style="font-size:16px;font-weight:700;color:${COLORS.white};letter-spacing:.01em;">CodeTurtle</td>
              </tr></table>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 28px 6px;">
              ${options.content}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 28px 26px;">
              <div style="height:1px;background:${COLORS.border};margin:0 0 16px;"></div>
              <p style="margin:0 0 8px;font-size:12px;line-height:1.5;color:${COLORS.muted};">
                ${options.footerNote ? `${escapeHtml(options.footerNote)}<br />` : ""}
                You are receiving this because you opted in to CodeTurtle updates.
              </p>
              <p style="margin:0 0 8px;font-size:12px;line-height:1.5;">${manageLinks}</p>
              <p style="margin:0;font-size:11px;line-height:1.5;color:${COLORS.muted};">
                ${escapeHtml(config.companyAddress)}
              </p>
            </td>
          </tr>
        </table>
        <div style="max-width:600px;margin:14px auto 0;font-size:11px;line-height:1.5;color:${COLORS.muted};text-align:center;">
          CodeTurtle &middot; AI code review for pull requests
        </div>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/** Plain-text fallback: better deliverability and readable in any client. */
export function renderPlainText(parts: Array<string | null | undefined>): string {
  return parts
    .filter((part): part is string => Boolean(part && part.trim()))
    .map((part) => part.trim())
    .join("\n\n");
}
