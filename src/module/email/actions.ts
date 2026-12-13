"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth-utils";
import prisma from "@/lib/prisma";
import {
  categoriesEnabledFor,
  getEmailPreferences,
  isDeliverableEmail,
  normalizePreferencePatch,
  patchToUserData,
  sendUserEmail,
  buildTestEmail,
  buildWelcomeEmail,
  hasRecentEmail,
  type EmailPreferences,
} from "@/lib/email";

async function currentUserId(): Promise<string | null> {
  const session = await getSession();
  return session?.user?.id ?? null;
}

export async function getMyEmailPreferences(): Promise<EmailPreferences | null> {
  const userId = await currentUserId();
  if (!userId) return null;
  return getEmailPreferences(userId);
}

export interface PreferenceMutationResult {
  success: boolean;
  error?: string;
  preferences?: EmailPreferences | null;
}

export async function updateMyEmailPreferences(input: unknown): Promise<PreferenceMutationResult> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: "Not signed in" };

  const patch = normalizePreferencePatch(input);
  if (Object.keys(patch).length === 0) {
    return { success: false, error: "Nothing to update" };
  }

  try {
    await prisma.user.update({
      where: { id: userId },
      data: patchToUserData(patch),
    });
    revalidatePath("/settings");
    revalidatePath("/notifications");
    return { success: true, preferences: await getEmailPreferences(userId) };
  } catch {
    return { success: false, error: "Could not save your email preferences" };
  }
}

export type ConsentDecision = "on" | "off" | "later";

export async function setMyEmailConsent(
  decision: ConsentDecision,
  options: { reviews?: boolean; product?: boolean; subscription?: boolean; reengagement?: boolean } = {},
): Promise<PreferenceMutationResult> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: "Not signed in" };

  try {
    const before = await prisma.user.findUnique({
      where: { id: userId },
      select: { emailOptIn: true },
    });

    if (decision === "later") {
      await prisma.user.update({
        where: { id: userId },
        data: { emailConsentSnoozedUntil: new Date(Date.now() + 14 * 86_400_000) },
      });
    } else if (decision === "off") {
      await prisma.user.update({
        where: { id: userId },
        data: {
          emailOptIn: false,
          emailConsentAskedAt: new Date(),
          emailConsentSnoozedUntil: null,
        },
      });
    } else {
      const data = patchToUserData({
        optIn: true,
        reviews: options.reviews ?? true,
        product: options.product ?? true,
        subscription: options.subscription ?? true,
        reengagement: options.reengagement ?? true,
      });
      await prisma.user.update({ where: { id: userId }, data });
    }

    const preferences = await getEmailPreferences(userId);

    // Confirm the opt-in once, the first time someone turns emails on.
    if (decision === "on" && before?.emailOptIn !== true && preferences) {
      const categories = [
        preferences.reviews ? "review alerts" : null,
        preferences.subscription ? "billing notices" : null,
        preferences.product ? "product updates" : null,
        preferences.reengagement ? "gentle reminders" : null,
      ].filter((value): value is string => Boolean(value));
      await sendUserEmail({
        userId,
        type: "welcome",
        category: "product",
        bypassConsent: true,
        build: ({ user, links }) =>
          buildWelcomeEmail({ name: user.name, categories, links }),
      }).catch(() => null);
    }

    revalidatePath("/settings");
    revalidatePath("/notifications");
    revalidatePath("/dashboard");
    return { success: true, preferences };
  } catch {
    return { success: false, error: "Could not save your email preferences" };
  }
}

/** Record that the monthly consent prompt was shown, so it appears once/month. */
export async function markConsentPromptSeen(): Promise<{ success: boolean }> {
  const userId = await currentUserId();
  if (!userId) return { success: false };
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { emailConsentAskedAt: new Date() },
    });
    return { success: true };
  } catch {
    return { success: false };
  }
}

export interface UpdateProperEmailResult {
  success: boolean;
  error?: string;
  email?: string;
}

/**
 * Store a proper, mailable email - but only one that is connected to this
 * GitHub account and verified by GitHub. We never accept an arbitrary
 * unconnected address (your "store proper mail only connected to that GitHub"
 * rule). Does not change emailOptIn; sending still requires explicit consent.
 */
export async function updateProperEmail(rawEmail: string): Promise<UpdateProperEmailResult> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: "Not signed in" };

  const email = (rawEmail || "").trim().toLowerCase();
  if (!isDeliverableEmail(email)) {
    return { success: false, error: "Enter a real email address that isn't a GitHub noreply alias." };
  }

  try {
    const account = await prisma.account.findFirst({
      where: { userId, providerId: "github" },
      select: { accessToken: true },
    });

    if (!account?.accessToken) {
      return { success: false, error: "Re-sign-in with GitHub so we can verify your email." };
    }

    const response = await fetch("https://api.github.com/user/emails", {
      headers: {
        Authorization: `Bearer ${account.accessToken}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "codeturtle-email",
      },
    });

    if (!response.ok) {
      return { success: false, error: "Couldn't verify against GitHub. Re-sign-in with user:email access." };
    }

    const data = (await response.json().catch(() => null)) as
      | Array<{ email?: unknown; verified?: unknown; primary?: unknown }>
      | null;

    const match = Array.isArray(data)
      ? data.find(
          (entry) =>
            typeof entry?.email === "string" &&
            entry.email.trim().toLowerCase() === email &&
            entry.verified === true,
        )
      : undefined;

    if (!match) {
      return {
        success: false,
        error:
          "That address isn't a verified email on your GitHub. Add and verify it on GitHub, then retry.",
      };
    }

    await prisma.user.update({
      where: { id: userId },
      data: { email, emailVerified: true },
    });

    revalidatePath("/settings");
    revalidatePath("/notifications");
    revalidatePath("/dashboard");
    return { success: true, email };
  } catch {
    return { success: false, error: "Could not verify or save your email." };
  }
}

export async function unsubscribeMeFromEverything(): Promise<PreferenceMutationResult> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: "Not signed in" };
  try {
    await prisma.user.update({
      where: { id: userId },
      data: {
        emailOptIn: false,
        emailConsentAskedAt: new Date(),
        emailConsentSnoozedUntil: null,
        emailReviewUpdates: false,
        emailProductUpdates: false,
        emailSubscriptionUpdates: false,
        emailReEngagement: false,
      },
    });
    revalidatePath("/settings");
    revalidatePath("/notifications");
    return { success: true, preferences: await getEmailPreferences(userId) };
  } catch {
    return { success: false, error: "Could not unsubscribe" };
  }
}

export async function sendMyTestEmail(): Promise<PreferenceMutationResult & { status?: string }> {
  const userId = await currentUserId();
  if (!userId) return { success: false, error: "Not signed in" };

  try {
    if (await hasRecentEmail({ userId, type: "test", withinHours: 1 })) {
      return {
        success: false,
        error: "A test email was sent in the last hour. Try again later.",
      };
    }

    const result = await sendUserEmail({
      userId,
      type: "test",
      category: "reviews",
      bypassConsent: true,
      build: ({ user, links }) => buildTestEmail({ name: user.name, links }),
    });

    if (result.status === "sent") {
      return { success: true, status: result.status, preferences: await getEmailPreferences(userId) };
    }
    if (result.status === "dry_run") {
      return {
        success: true,
        status: result.status,
        error: "Dry run: the email was composed but not sent because no provider is configured.",
        preferences: await getEmailPreferences(userId),
      };
    }
    return {
      success: false,
      status: result.status,
      error: result.error || "The email provider did not accept the message",
    };
  } catch {
    return { success: false, error: "Could not send the test email" };
  }
}

/** Helper used by UI copy to preview which categories are active. */
export async function getMyActiveCategories(): Promise<string[]> {
  const userId = await currentUserId();
  if (!userId) return [];
  const prefs = await getEmailPreferences(userId);
  if (!prefs || prefs.optIn !== true) return [];
  return categoriesEnabledFor({
    emailOptIn: prefs.optIn,
    emailReviewUpdates: prefs.reviews,
    emailProductUpdates: prefs.product,
    emailSubscriptionUpdates: prefs.subscription,
    emailReEngagement: prefs.reengagement,
  });
}
