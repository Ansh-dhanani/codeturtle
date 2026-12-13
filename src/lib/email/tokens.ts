import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { getEmailConfig } from "./config";
import type { EmailCategory } from "./types";
import type { EmailLinks } from "./templates";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export function generateUnsubscribeToken(): string {
  return randomBytes(24).toString("base64url");
}

export function isValidTokenFormat(token: string | null | undefined): token is string {
  return typeof token === "string" && TOKEN_PATTERN.test(token);
}

function appUrl(): string {
  return getEmailConfig().appUrl;
}

export function unsubscribeUrl(token: string, category?: EmailCategory): string {
  const base = `${appUrl()}/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
  return category ? `${base}&category=${encodeURIComponent(category)}` : base;
}

export function preferencesUrl(token: string): string {
  return `${appUrl()}/email/preferences?token=${encodeURIComponent(token)}`;
}

export function buildEmailLinks(token: string): EmailLinks {
  return {
    appUrl: appUrl(),
    unsubscribeUrl: unsubscribeUrl(token),
    preferencesUrl: preferencesUrl(token),
  };
}

/**
 * Return the user's stable unsubscribe token, creating one if needed.
 * The conditional update keeps concurrent callers from generating duplicates.
 */
export async function ensureUnsubscribeToken(userId: string): Promise<string | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { emailUnsubscribeToken: true },
  });
  if (!user) return null;
  if (isValidTokenFormat(user.emailUnsubscribeToken)) return user.emailUnsubscribeToken;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const token = generateUnsubscribeToken();
    try {
      const updated = await prisma.user.updateMany({
        where: {
          id: userId,
          OR: [{ emailUnsubscribeToken: null }, { emailUnsubscribeToken: "" }],
        },
        data: { emailUnsubscribeToken: token },
      });
      if (updated.count > 0) return token;
      const current = await prisma.user.findUnique({
        where: { id: userId },
        select: { emailUnsubscribeToken: true },
      });
      if (isValidTokenFormat(current?.emailUnsubscribeToken)) {
        return current.emailUnsubscribeToken;
      }
    } catch {
      // Unique collision - try a fresh token.
    }
  }
  return null;
}

export async function findUserByEmailToken(token: string) {
  if (!isValidTokenFormat(token)) return null;
  return prisma.user.findUnique({
    where: { emailUnsubscribeToken: token },
    select: {
      id: true,
      name: true,
      email: true,
      emailOptIn: true,
      emailConsentAskedAt: true,
      emailConsentSnoozedUntil: true,
      emailReviewUpdates: true,
      emailProductUpdates: true,
      emailSubscriptionUpdates: true,
      emailReEngagement: true,
      emailUnsubscribeToken: true,
      lastEmailAt: true,
      lastActiveAt: true,
    },
  });
}
