import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  findUserByEmailToken,
  isValidTokenFormat,
} from "@/lib/email/tokens";
import {
  normalizePreferencePatch,
  patchToUserData,
  toEmailPreferences,
} from "@/lib/email/preferences";

function tokenFrom(url: URL): string | null {
  return url.searchParams.get("token");
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = tokenFrom(url);
  if (!isValidTokenFormat(token)) {
    return NextResponse.json({ ok: false, error: "Invalid token" }, { status: 400 });
  }
  const user = await findUserByEmailToken(token);
  if (!user) {
    return NextResponse.json({ ok: false, error: "Link not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, preferences: toEmailPreferences(user) });
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  let token = tokenFrom(url);
  let body: Record<string, unknown> = {};

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const parsed = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!parsed) return NextResponse.json({ ok: false, error: "Invalid body" }, { status: 400 });
    body = parsed;
    if (typeof parsed.token === "string") token = parsed.token;
  } else if (contentType.includes("form")) {
    const form = await request.formData().catch(() => null);
    if (!form) return NextResponse.json({ ok: false, error: "Invalid body" }, { status: 400 });
    const formToken = form.get("token");
    if (typeof formToken === "string") token = formToken;
    body = Object.fromEntries(
      [...form.entries()].map(([key, value]) => [key, value === "true" ? true : value === "false" ? false : value]),
    );
  }

  if (!isValidTokenFormat(token)) {
    return NextResponse.json({ ok: false, error: "Invalid token" }, { status: 400 });
  }

  const patch = normalizePreferencePatch(body);
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ ok: false, error: "Nothing to update" }, { status: 400 });
  }

  const updated = await prisma.user.updateMany({
    where: { emailUnsubscribeToken: token },
    data: patchToUserData(patch),
  });
  if (updated.count === 0) {
    return NextResponse.json({ ok: false, error: "Link not found" }, { status: 404 });
  }

  const user = await findUserByEmailToken(token);
  return NextResponse.json({ ok: true, preferences: user ? toEmailPreferences(user) : null });
}
