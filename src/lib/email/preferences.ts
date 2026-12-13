import { prisma } from "@/lib/prisma";
import { isEmailDeliveryConfigured } from "./config";
import type {
  ConsentState,
  EmailCategory,
  EmailPreferences,
  EmailUserFields,
} from "./types";

const NOREPLY_DOMAINS = ["users.noreply.github.com", "noreply.github.com"];

/** Reject addresses that can never receive mail (e.g. GitHub noreply). */
export function isDeliverableEmail(email: string | null | undefined): boolean {
  const value = (email || "").trim().toLowerCase();
  if (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return false;
  return !NOREPLY_DOMAINS.some((domain) => value.endsWith(`@${domain}`));
}

export interface CategoryFlags {
  emailOptIn: boolean | null;
  emailReviewUpdates: boolean;
  emailProductUpdates: boolean;
  emailSubscriptionUpdates: boolean;
  emailReEngagement: boolean;
}

export const CATEGORY_LABELS: Record<EmailCategory, string> = {
  reviews: "Review alerts & digests",
  product: "Product updates",
  subscription: "Subscription & billing",
  reengagement: "Re-engagement nudges",
};

/**
 * The single gate every sender must pass. Opt-in is explicit: `null` (never
 * asked) and `false` (declined) both block sending.
 */
export function canEmailCategory(user: CategoryFlags, category: EmailCategory): boolean {
  if (user.emailOptIn !== true) return false;
  switch (category) {
    case "reviews":
      return user.emailReviewUpdates;
    case "product":
      return user.emailProductUpdates;
    case "subscription":
      return user.emailSubscriptionUpdates;
    case "reengagement":
      return user.emailReEngagement;
    default:
      return false;
  }
}

export function isSnoozed(
  snoozedUntil: Date | null | undefined,
  now: Date = new Date(),
): boolean {
  return Boolean(snoozedUntil && snoozedUntil.getTime() > now.getTime());
}

/**
 * A prompt is shown once per calendar month at most. Re-asking still never
 * sends anything; sending requires explicit `emailOptIn === true`.
 */
export const CONSENT_REASK_MS = 30 * 24 * 60 * 60 * 1000;

export function consentNeedsAsking(
  user: Pick<
    EmailUserFields,
    "emailOptIn" | "emailConsentSnoozedUntil" | "emailConsentAskedAt" | "email"
  >,
  now: Date = new Date(),
): boolean {
  if (user.emailOptIn === true) return false; // already opted in
  if (user.emailOptIn === false) return false; // explicitly declined; not re-asked
  if (isSnoozed(user.emailConsentSnoozedUntil, now)) return false;
  const lastAsked = user.emailConsentAskedAt?.getTime();
  if (lastAsked != null && now.getTime() - lastAsked < CONSENT_REASK_MS) return false;
  return true; // never asked, or monthly window elapsed (incl. no proper mail)
}

const USER_SELECT = {
  id: true,
  email: true,
  name: true,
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
} as const;

export async function loadEmailUser(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: USER_SELECT,
  });
}

export async function getConsentState(userId: string, now: Date = new Date()): Promise<ConsentState | null> {
  const user = await loadEmailUser(userId);
  if (!user) return null;
  const hasProperEmail = isDeliverableEmail(user.email);
  return {
    needsConsent: consentNeedsAsking(user, now),
    optIn: user.emailOptIn,
    snoozedUntil: user.emailConsentSnoozedUntil?.toISOString() ?? null,
    email: user.email,
    hasProperEmail,
    needsProperEmail: !hasProperEmail,
  };
}

export function toEmailPreferences(
  user: Awaited<ReturnType<typeof loadEmailUser>>,
): EmailPreferences | null {
  if (!user) return null;
  return {
    email: user.email,
    optIn: user.emailOptIn,
    consentedAt: user.emailConsentAskedAt?.toISOString() ?? null,
    snoozedUntil: user.emailConsentSnoozedUntil?.toISOString() ?? null,
    reviews: user.emailReviewUpdates,
    product: user.emailProductUpdates,
    subscription: user.emailSubscriptionUpdates,
    reengagement: user.emailReEngagement,
    deliveryConfigured: isEmailDeliveryConfigured(),
  };
}

export async function getEmailPreferences(userId: string): Promise<EmailPreferences | null> {
  return toEmailPreferences(await loadEmailUser(userId));
}

export interface EmailPreferencePatch {
  optIn?: boolean | null;
  reviews?: boolean;
  product?: boolean;
  subscription?: boolean;
  reengagement?: boolean;
  snoozeDays?: number;
}

/** Clamp and normalize a preference patch so routes/actions share one contract. */
export function normalizePreferencePatch(input: unknown): EmailPreferencePatch {
  if (!input || typeof input !== "object") return {};
  const raw = input as Record<string, unknown>;
  const patch: EmailPreferencePatch = {};
  if (typeof raw.optIn === "boolean" || raw.optIn === null) patch.optIn = raw.optIn;
  if (typeof raw.reviews === "boolean") patch.reviews = raw.reviews;
  if (typeof raw.product === "boolean") patch.product = raw.product;
  if (typeof raw.subscription === "boolean") patch.subscription = raw.subscription;
  if (typeof raw.reengagement === "boolean") patch.reengagement = raw.reengagement;
  if (typeof raw.snoozeDays === "number" && Number.isFinite(raw.snoozeDays)) {
    patch.snoozeDays = Math.min(90, Math.max(0, Math.round(raw.snoozeDays)));
  }
  return patch;
}

export function patchToUserData(
  patch: EmailPreferencePatch,
  now: Date = new Date(),
): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  if (patch.optIn === true) {
    data.emailOptIn = true;
    data.emailConsentAskedAt = now;
    data.emailConsentSnoozedUntil = null;
  } else if (patch.optIn === false) {
    data.emailOptIn = false;
    data.emailConsentAskedAt = now;
    data.emailConsentSnoozedUntil = null;
  } else if (patch.optIn === null) {
    data.emailOptIn = null;
  }
  if (typeof patch.reviews === "boolean") data.emailReviewUpdates = patch.reviews;
  if (typeof patch.product === "boolean") data.emailProductUpdates = patch.product;
  if (typeof patch.subscription === "boolean") data.emailSubscriptionUpdates = patch.subscription;
  if (typeof patch.reengagement === "boolean") data.emailReEngagement = patch.reengagement;
  if (typeof patch.snoozeDays === "number") {
    data.emailConsentSnoozedUntil =
      patch.snoozeDays > 0 ? new Date(now.getTime() + patch.snoozeDays * 86400000) : null;
  }
  return data;
}

export function categoriesEnabledFor(user: CategoryFlags): EmailCategory[] {
  const categories: EmailCategory[] = [];
  if (user.emailReviewUpdates) categories.push("reviews");
  if (user.emailProductUpdates) categories.push("product");
  if (user.emailSubscriptionUpdates) categories.push("subscription");
  if (user.emailReEngagement) categories.push("reengagement");
  return categories;
}
