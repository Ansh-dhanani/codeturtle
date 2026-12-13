import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { findUserByEmailToken, isValidTokenFormat, preferencesUrl } from "@/lib/email/tokens";
import { escapeHtml } from "@/lib/email/theme";
import type { EmailCategory } from "@/lib/email/types";

const CATEGORIES: EmailCategory[] = ["reviews", "product", "subscription", "reengagement"];

function parseCategory(value: string | null): EmailCategory | null {
  return value && (CATEGORIES as string[]).includes(value) ? (value as EmailCategory) : null;
}

function categoryColumn(category: EmailCategory) {
  switch (category) {
    case "reviews":
      return "emailReviewUpdates" as const;
    case "product":
      return "emailProductUpdates" as const;
    case "subscription":
      return "emailSubscriptionUpdates" as const;
    case "reengagement":
      return "emailReEngagement" as const;
  }
}

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(title)} - CodeTurtle</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:#f5f7f6; color:#0b1f1a; }
    .wrap { min-height:100svh; display:flex; align-items:center; justify-content:center; padding:24px; }
    .card { width:100%; max-width:460px; background:#fff; border:1px solid #e3e8e6; border-radius:16px; padding:28px; }
    h1 { margin:0 0 10px; font-size:22px; }
    p { margin:0 0 14px; font-size:14px; line-height:1.6; color:#5b6b66; }
    a { color:#0f766e; }
    .btn { display:inline-block; border:0; border-radius:9px; background:#0f766e; color:#fff; font-weight:700; font-size:14px; padding:12px 18px; cursor:pointer; text-decoration:none; }
    .secondary { background:#f5f7f6; color:#0b1f1a; border:1px solid #e3e8e6; }
    .row { display:flex; gap:10px; flex-wrap:wrap; margin-top:18px; }
    @media (prefers-color-scheme: dark) {
      body { background:#0b1210; color:#e8efec; }
      .card { background:#101917; border-color:#22302b; }
      p { color:#9fb0aa; }
    }
  </style>
</head>
<body>
  <div class="wrap"><div class="card">${body}</div></div>
</body>
</html>`;
}

function htmlResponse(html: string, status = 200): NextResponse {
  return new NextResponse(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const category = parseCategory(url.searchParams.get("category"));

  if (!isValidTokenFormat(token)) {
    return htmlResponse(
      page(
        "Invalid link",
        `<h1>This link is invalid</h1><p>The unsubscribe token is missing or malformed. Use the link from the most recent CodeTurtle email, or manage preferences from your dashboard.</p>`,
      ),
      400,
    );
  }

  const user = await findUserByEmailToken(token);
  if (!user) {
    return htmlResponse(
      page(
        "Link expired",
        `<h1>This link is no longer valid</h1><p>Your email preferences may have changed. Open <a href="${escapeHtml(preferencesUrl(token))}">email preferences</a> or contact support if you keep receiving email.</p>`,
      ),
      404,
    );
  }

  const already =
    category === null
      ? user.emailOptIn === false
      : user[categoryColumn(category)] === false;

  const label = category ? `"${category}" emails` : "all CodeTurtle emails";
  const action = category ? "Stop these emails" : "Unsubscribe from all";

  return htmlResponse(
    page(
      "Email preferences",
      `<h1>${already ? "You're already unsubscribed" : "Unsubscribe"}</h1>
       <p>${already ? `You are already opted out of ${label}.` : `Click below to stop ${label}. This takes effect immediately.`}</p>
       <form method="POST" action="/api/email/unsubscribe">
         <input type="hidden" name="token" value="${escapeHtml(token)}" />
         ${category ? `<input type="hidden" name="category" value="${escapeHtml(category)}" />` : ""}
         <div class="row">
           ${already ? "" : `<button class="btn" type="submit">${escapeHtml(action)}</button>`}
           <a class="btn secondary" href="${escapeHtml(preferencesUrl(token))}">Manage preferences</a>
         </div>
       </form>`,
    ),
  );
}

async function readToken(request: Request): Promise<{ token: string | null; category: EmailCategory | null }> {
  const url = new URL(request.url);
  let token = url.searchParams.get("token");
  let category = parseCategory(url.searchParams.get("category"));

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (typeof body?.token === "string") token = body.token;
    if (typeof body?.category === "string") category = parseCategory(body.category);
  } else if (contentType.includes("form")) {
    const form = await request.formData().catch(() => null);
    const formToken = form?.get("token");
    if (typeof formToken === "string") token = formToken;
    const formCategory = form?.get("category");
    if (typeof formCategory === "string") category = parseCategory(formCategory);
  }

  return { token, category };
}

export async function POST(request: Request) {
  const { token, category } = await readToken(request);

  if (!isValidTokenFormat(token)) {
    return NextResponse.json({ ok: false, error: "Invalid token" }, { status: 400 });
  }

  const data = category
    ? { [categoryColumn(category)]: false }
    : {
        emailOptIn: false,
        emailReviewUpdates: false,
        emailProductUpdates: false,
        emailSubscriptionUpdates: false,
        emailReEngagement: false,
        emailConsentAskedAt: new Date(),
        emailConsentSnoozedUntil: null,
      };

  const updated = await prisma.user.updateMany({
    where: { emailUnsubscribeToken: token },
    data,
  });

  if (updated.count === 0) {
    return NextResponse.json({ ok: false, error: "Link not found" }, { status: 404 });
  }

  const acceptsHtml = (request.headers.get("accept") || "").includes("text/html");
  if (acceptsHtml) {
    return htmlResponse(
      page(
        "Unsubscribed",
        `<h1>You're unsubscribed</h1>
         <p>${category ? `You will no longer receive these ${escapeHtml(category)} emails.` : "You will no longer receive marketing or update emails from CodeTurtle."}</p>
         <p>Changed your mind? You can turn email back on any time.</p>
         <div class="row"><a class="btn" href="${escapeHtml(preferencesUrl(token))}">Manage preferences</a></div>`,
      ),
    );
  }

  return NextResponse.json({ ok: true });
}
