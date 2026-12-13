import { prisma } from "@/lib/prisma";
import { markEmailSent } from "./activity";
import { getEmailConfig } from "./config";
import { canEmailCategory, isDeliverableEmail, loadEmailUser } from "./preferences";
import { sendEmail } from "./provider";
import { getEmailQuota, startOfUtcDay } from "./quota";
import { buildEmailLinks, ensureUnsubscribeToken } from "./tokens";
import type { EmailCategory, SendEmailResult } from "./types";
import type { BuiltEmail, EmailLinks } from "./templates";

type EmailUser = NonNullable<Awaited<ReturnType<typeof loadEmailUser>>>;

const PER_USER_DAILY_MAX = 3;
const MARKETING_CATEGORIES: EmailCategory[] = ["product", "reengagement"];
const MARKETING_DAILY_MAX = 1;

export interface SendUserEmailParams {
  userId: string;
  /** Stored in EmailLog.type; may include a dedupe key (e.g. PR number). */
  type: string;
  category: EmailCategory;
  build: (context: { user: EmailUser; links: EmailLinks }) => BuiltEmail;
  /** Used for the test-email button, which must work even before opt-in. */
  bypassConsent?: boolean;
  /** Test emails should still respect the shared provider quota by default. */
  bypassQuota?: boolean;
  now?: Date;
}

function logSkip(reason: string): SendEmailResult {
  return { status: "skipped", provider: null, error: reason };
}

/**
 * Compose, gate, send and log one user email.
 *
 * Compliance is centralized here: no email leaves without a valid opt-in for
 * its category plus a working unsubscribe token. Quota caps keep free-tier
 * usage bounded.
 */
export async function sendUserEmail(params: SendUserEmailParams): Promise<SendEmailResult> {
  const now = params.now ?? new Date();
  const config = getEmailConfig();
  const user = await loadEmailUser(params.userId);

  if (!user) return logSkip("User not found");
  if (!isDeliverableEmail(user.email)) {
    return logSkip("Recipient address cannot receive mail");
  }
  if (!params.bypassConsent && !canEmailCategory(user, params.category)) {
    return logSkip("User has not opted in to this category");
  }

  if (!params.bypassQuota) {
    const quota = await getEmailQuota(now);
    if (!quota.allowed) {
      const error = `Free-tier email cap reached (${quota.reason})`;
      await prisma.emailLog
        .create({
          data: {
            userId: user.id,
            type: params.type,
            category: params.category,
            subject: "(skipped)",
            provider: config.provider === "none" ? null : config.provider,
            status: "skipped",
            error,
          },
        })
        .catch(() => null);
      return { status: "skipped", provider: null, error };
    }
  }

  // Per-user throttle: never more than 3 updates in a day, and at most one
  // marketing-style message (product/re-engagement). Transactional test and
  // welcome mail bypass this via bypassConsent.
  if (!params.bypassConsent) {
    const since = startOfUtcDay(now);
    const [totalToday, marketingToday] = await Promise.all([
      prisma.emailLog.count({
        where: { userId: user.id, status: { in: ["sent", "dry_run"] }, createdAt: { gte: since } },
      }),
      prisma.emailLog.count({
        where: {
          userId: user.id,
          category: { in: MARKETING_CATEGORIES },
          status: { in: ["sent", "dry_run"] },
          createdAt: { gte: since },
        },
      }),
    ]);
    if (totalToday >= PER_USER_DAILY_MAX) {
      return logSkip("Per-user daily email limit reached");
    }
    if (MARKETING_CATEGORIES.includes(params.category) && marketingToday >= MARKETING_DAILY_MAX) {
      return logSkip("Per-user marketing email limit reached");
    }
  }

  const token = await ensureUnsubscribeToken(user.id);
  if (!token) return logSkip("Could not create unsubscribe token");

  const links = buildEmailLinks(token);
  let built: BuiltEmail;
  try {
    built = params.build({ user, links });
  } catch (error) {
    return { status: "failed", provider: null, error: error instanceof Error ? error.message : "Template build failed" };
  }

  const headers: Record<string, string> = {
    // RFC 8058 one-click unsubscribe, understood by Gmail/Apple Mail.
    "List-Unsubscribe": `<${links.unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };

  const result = await sendEmail({
    to: user.email,
    subject: built.subject,
    html: built.html,
    text: built.text,
    headers,
  });

  await prisma.emailLog
    .create({
      data: {
        userId: user.id,
        type: params.type,
        category: params.category,
        subject: built.subject.slice(0, 300),
        provider: result.provider,
        status: result.status,
        error: result.error ? result.error.slice(0, 1000) : null,
      },
    })
    .catch(() => null);

  if (result.status === "sent") {
    await markEmailSent(user.id, now);
  }

  return result;
}

/** Recent-email check used for per-user throttles and idempotency. */
export async function hasRecentEmail(input: {
  userId: string;
  type?: string;
  withinHours: number;
  statuses?: string[];
  now?: Date;
}): Promise<boolean> {
  const now = input.now ?? new Date();
  const since = new Date(now.getTime() - input.withinHours * 3600_000);
  const count = await prisma.emailLog.count({
    where: {
      userId: input.userId,
      ...(input.type ? { type: input.type } : {}),
      status: { in: input.statuses ?? ["sent", "dry_run"] },
      createdAt: { gte: since },
    },
  });
  return count > 0;
}
