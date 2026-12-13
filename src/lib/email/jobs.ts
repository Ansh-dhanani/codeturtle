import { prisma } from "@/lib/prisma";
import { PLANS, type PlanName } from "@/lib/billing";
import { isSpecialLimitlessUser } from "@/lib/billing.server";
import { canEmailCategory, loadEmailUser } from "./preferences";
import { hasRecentEmail, sendUserEmail } from "./send";
import {
  buildReEngagementEmail,
  buildReviewAlertEmail,
  buildReviewDigestEmail,
  buildUsageWarningEmail,
} from "./templates";
import {
  EMPTY_JOB_RESULT,
  mergeJobResult,
  type EmailJobResult,
  type ReviewDigestItem,
} from "./types";

const DAY_MS = 86_400_000;
const DIGEST_WINDOW_HOURS = 24;
const DIGEST_MIN_GAP_HOURS = 20;
const ALERT_DEDUPE_HOURS = 20;
const ALERT_TYPE_PREFIX = "review_alert:";
const DEFAULT_USER_LIMIT = 40;

interface ReviewMeta {
  score: number | null;
  issueCount: number;
  criticalCount: number;
}

export function readReviewMeta(files: unknown): ReviewMeta {
  const data = (files && typeof files === "object" ? files : {}) as {
    overallScore?: unknown;
    issues?: unknown;
  };
  const score = typeof data.overallScore === "number" ? data.overallScore : null;
  const issues = Array.isArray(data.issues) ? data.issues : [];
  const criticalCount = issues.filter((issue) => {
    if (!issue || typeof issue !== "object") return false;
    return (issue as { severity?: unknown }).severity === "critical";
  }).length;
  return { score, issueCount: issues.length, criticalCount };
}

function toDigestItem(review: {
  owner: string;
  repo: string;
  prNumber: number;
  prTitle: string | null;
  prUrl: string | null;
  status: string;
  files: unknown;
}): ReviewDigestItem {
  const meta = readReviewMeta(review.files);
  return {
    owner: review.owner,
    repo: review.repo,
    prNumber: review.prNumber,
    prTitle: review.prTitle,
    prUrl: review.prUrl,
    score: meta.score,
    issueCount: meta.issueCount,
    criticalCount: meta.criticalCount,
    status: review.status === "completed" ? "completed" : "failed",
  };
}

/**
 * At most one review digest per user per ~20h. Includes every PR reviewed
 * since the previous digest rather than re-sending the same 24h window.
 */
export async function runReviewDigestJob(
  now: Date = new Date(),
  options: { limitUsers?: number } = {},
): Promise<EmailJobResult> {
  const result = { ...EMPTY_JOB_RESULT };
  const since = new Date(now.getTime() - DIGEST_WINDOW_HOURS * 3600_000);
  const reviews = await prisma.codeReview.findMany({
    where: { status: { in: ["completed", "failed"] }, createdAt: { gte: since } },
    select: {
      userId: true,
      owner: true,
      repo: true,
      prNumber: true,
      prTitle: true,
      prUrl: true,
      status: true,
      files: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 3000,
  });

  const byUser = new Map<string, typeof reviews>();
  for (const review of reviews) {
    const list = byUser.get(review.userId) ?? [];
    list.push(review);
    byUser.set(review.userId, list);
  }

  const limit = options.limitUsers ?? DEFAULT_USER_LIMIT;
  const userIds = [...byUser.keys()].slice(0, limit);

  // Reviews that already triggered an immediate alert are not repeated in the
  // digest. The alert type is "review_alert:<owner>/<repo>#<pr>".
  const alertLogs =
    userIds.length > 0
      ? await prisma.emailLog.findMany({
          where: {
            userId: { in: userIds },
            type: { startsWith: ALERT_TYPE_PREFIX },
            status: { in: ["sent", "dry_run"] },
            createdAt: { gte: since },
          },
          select: { userId: true, type: true },
        })
      : [];
  const alerted = new Set(
    alertLogs.map((log) => `${log.userId}|${log.type.slice(ALERT_TYPE_PREFIX.length)}`),
  );

  for (const userId of userIds) {
    result.examined += 1;
    try {
      const user = await loadEmailUser(userId);
      if (!user || !canEmailCategory(user, "reviews")) {
        result.skipped += 1;
        continue;
      }
      if (await hasRecentEmail({ userId, type: "review_digest", withinHours: DIGEST_MIN_GAP_HOURS, now })) {
        result.skipped += 1;
        continue;
      }

      const items = (byUser.get(userId) ?? []).map(toDigestItem);
      // Drop duplicate rows for the same PR head (re-reviews), keeping the newest,
      // and skip PRs that already got an immediate alert.
      const seen = new Set<string>();
      const deduped = items.filter((item) => {
        const key = `${item.owner}/${item.repo}#${item.prNumber}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return !alerted.has(`${userId}|${key}`);
      });

      if (deduped.length === 0) {
        result.skipped += 1;
        continue;
      }

      const send = await sendUserEmail({
        userId,
        type: "review_digest",
        category: "reviews",
        now,
        build: ({ user: loaded, links }) =>
          buildReviewDigestEmail({
            name: loaded.name,
            items: deduped,
            totalCount: deduped.length,
            links,
          }),
      });

      if (send.status === "sent" || send.status === "dry_run") result.sent += 1;
      else if (send.status === "skipped") result.skipped += 1;
      else result.failed += 1;
    } catch {
      result.failed += 1;
    }
  }

  return result;
}

export interface ReviewAlertInput {
  userId: string;
  item: ReviewDigestItem;
  reviewEvent: string;
  now?: Date;
}

export function shouldSendReviewAlert(input: {
  score: number | null;
  criticalCount: number;
  reviewEvent: string;
}): boolean {
  if (input.criticalCount > 0) return true;
  if (input.score !== null && input.score <= 4) return true;
  return input.reviewEvent.toUpperCase() === "REQUEST_CHANGES";
}

/**
 * Immediate alert for reviews that need attention. Returns a skipped result
 * when the review is routine - those go out in the next digest instead.
 */
export async function maybeSendReviewAlert(input: ReviewAlertInput) {
  const now = input.now ?? new Date();
  if (!shouldSendReviewAlert({
    score: input.item.score,
    criticalCount: input.item.criticalCount,
    reviewEvent: input.reviewEvent,
  })) {
    return { status: "skipped" as const, provider: null, error: "Review does not need an immediate alert" };
  }

  const dedupeType = `${ALERT_TYPE_PREFIX}${input.item.owner}/${input.item.repo}#${input.item.prNumber}`;
  if (await hasRecentEmail({ userId: input.userId, type: dedupeType, withinHours: ALERT_DEDUPE_HOURS, now })) {
    return { status: "skipped" as const, provider: null, error: "Alert already sent for this PR" };
  }

  return sendUserEmail({
    userId: input.userId,
    type: dedupeType,
    category: "reviews",
    now,
    build: ({ user, links }) =>
      buildReviewAlertEmail({ name: user.name, item: input.item, links }),
  });
}

function monthKey(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * One warning at 80% and one at 100% of the monthly allowance. Stored as
 * "YYYY-MM:threshold" so the same period is never warned twice.
 */
export async function runUsageWarningJob(
  now: Date = new Date(),
  options: { limitUsers?: number } = {},
): Promise<EmailJobResult> {
  const result = { ...EMPTY_JOB_RESULT };
  const subscriptions = await prisma.subscription.findMany({
    where: { usageLimit: { gt: 0 }, usageCount: { gt: 0 } },
    select: {
      userId: true,
      plan: true,
      usageCount: true,
      usageLimit: true,
      usageResetAt: true,
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          emailOptIn: true,
          emailReviewUpdates: true,
          emailProductUpdates: true,
          emailSubscriptionUpdates: true,
          emailReEngagement: true,
          usageWarningPeriod: true,
        },
      },
    },
    orderBy: { usageCount: "desc" },
    take: (options.limitUsers ?? DEFAULT_USER_LIMIT) * 2,
  });

  let processed = 0;
  for (const sub of subscriptions) {
    if (processed >= (options.limitUsers ?? DEFAULT_USER_LIMIT)) break;
    if (sub.usageLimit <= 0) continue;
    const ratio = sub.usageCount / sub.usageLimit;
    if (ratio < 0.8) continue;

    const threshold = ratio >= 1 ? 100 : 80;
    const key = `${monthKey(now)}:${threshold}`;
    const stored = sub.user.usageWarningPeriod;
    // Already warned at this threshold this month (or higher).
    if (stored === key || stored === `${monthKey(now)}:100`) continue;

    processed += 1;
    result.examined += 1;
    try {
      if (await isSpecialLimitlessUser(sub.userId)) {
        result.skipped += 1;
        continue;
      }
      const user = await loadEmailUser(sub.userId);
      if (!user || !canEmailCategory(user, "subscription")) {
        result.skipped += 1;
        continue;
      }

      const planName = PLANS[sub.plan as PlanName]?.name ?? PLANS.free.name;
      const resetDate = sub.usageResetAt
        ? sub.usageResetAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
        : null;

      const send = await sendUserEmail({
        userId: sub.userId,
        type: `usage_warning:${key}`,
        category: "subscription",
        now,
        build: ({ user: loaded, links }) =>
          buildUsageWarningEmail({
            name: loaded.name,
            planName,
            used: sub.usageCount,
            limit: sub.usageLimit,
            percent: Math.min(100, Math.round(ratio * 100)),
            resetDate,
            links,
          }),
      });

      if (send.status === "sent") {
        result.sent += 1;
        await prisma.user
          .update({ where: { id: sub.userId }, data: { usageWarningPeriod: key } })
          .catch(() => null);
      } else if (send.status === "dry_run") result.sent += 1;
      else if (send.status === "skipped") result.skipped += 1;
      else result.failed += 1;
    } catch {
      result.failed += 1;
    }
  }

  return result;
}

interface ReEngagementCandidate {
  id: string;
  lastActiveAt: Date | null;
  createdAt: Date;
  reEngagementStage: number;
  lastReEngagementAt: Date | null;
  lastEmailAt: Date | null;
  emailOptIn: boolean | null;
  emailReEngagement: boolean;
}

/** Stage thresholds in days of inactivity. */
const RE_ENGAGEMENT_THRESHOLDS = [7, 21, 45] as const;

export function nextReEngagementStage(input: {
  currentStage: number;
  inactiveDays: number;
  lastReEngagementAt: Date | null;
  now: Date;
}): number | null {
  const next = input.currentStage + 1;
  if (next > RE_ENGAGEMENT_THRESHOLDS.length) return null;
  if (input.inactiveDays < RE_ENGAGEMENT_THRESHOLDS[next - 1]) return null;
  if (input.lastReEngagementAt && input.now.getTime() - input.lastReEngagementAt.getTime() < 7 * DAY_MS) {
    return null;
  }
  return next;
}

/**
 * A three-step ladder (7 / 21 / 45 days inactive). Each step only fires after
 * the previous one and at most once a week, and activity resets the ladder.
 */
export async function runReEngagementJob(
  now: Date = new Date(),
  options: { limitUsers?: number } = {},
): Promise<EmailJobResult> {
  const result = { ...EMPTY_JOB_RESULT };
  const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS);

  const candidates = (await prisma.user.findMany({
    where: {
      emailOptIn: true,
      emailReEngagement: true,
      reEngagementStage: { lt: RE_ENGAGEMENT_THRESHOLDS.length },
      repositories: { some: {} },
      OR: [{ lastActiveAt: { lt: sevenDaysAgo } }, { lastActiveAt: null, createdAt: { lt: sevenDaysAgo } }],
      AND: [
        { OR: [{ lastEmailAt: null }, { lastEmailAt: { lt: new Date(now.getTime() - 3 * DAY_MS) } }] },
        { OR: [{ lastReEngagementAt: null }, { lastReEngagementAt: { lt: sevenDaysAgo } }] },
      ],
    },
    select: {
      id: true,
      lastActiveAt: true,
      createdAt: true,
      reEngagementStage: true,
      lastReEngagementAt: true,
      lastEmailAt: true,
      emailOptIn: true,
      emailReEngagement: true,
    },
    orderBy: { lastActiveAt: "asc" },
    take: (options.limitUsers ?? 20) * 2,
  })) as ReEngagementCandidate[];

  let processed = 0;
  for (const candidate of candidates) {
    if (processed >= (options.limitUsers ?? 20)) break;
    const anchor = candidate.lastActiveAt ?? candidate.createdAt;
    const inactiveDays = Math.floor((now.getTime() - anchor.getTime()) / DAY_MS);
    const stage = nextReEngagementStage({
      currentStage: candidate.reEngagementStage,
      inactiveDays,
      lastReEngagementAt: candidate.lastReEngagementAt,
      now,
    });
    if (stage === null) continue;

    processed += 1;
    result.examined += 1;
    try {
      const [repositories, lastReview] = await Promise.all([
        prisma.repository.findMany({
          where: { userId: candidate.id },
          select: { fullName: true },
          orderBy: { createdAt: "desc" },
          take: 5,
        }),
        prisma.codeReview.findFirst({
          where: { userId: candidate.id },
          select: { owner: true, repo: true, prNumber: true, prTitle: true, createdAt: true },
          orderBy: { createdAt: "desc" },
        }),
      ]);

      const lastReviewLabel = lastReview
        ? `${lastReview.owner}/${lastReview.repo} #${lastReview.prNumber}${lastReview.prTitle ? ` - ${lastReview.prTitle}` : ""}`
        : null;

      const send = await sendUserEmail({
        userId: candidate.id,
        type: `reengagement_stage_${stage}`,
        category: "reengagement",
        now,
        build: ({ user, links }) =>
          buildReEngagementEmail({
            name: user.name,
            stage,
            repositories: repositories.map((repository) => repository.fullName),
            lastReviewLabel,
            links,
          }),
      });

      if (send.status === "sent") {
        result.sent += 1;
        await prisma.user
          .update({
            where: { id: candidate.id },
            data: { reEngagementStage: stage, lastReEngagementAt: now },
          })
          .catch(() => null);
      } else if (send.status === "dry_run") result.sent += 1;
      else if (send.status === "skipped") result.skipped += 1;
      else result.failed += 1;
    } catch {
      result.failed += 1;
    }
  }

  return result;
}

export interface DailyEmailSummary {
  digest: EmailJobResult;
  usage: EmailJobResult;
  reengagement: EmailJobResult;
  total: EmailJobResult;
}

/** Entry point for the once-a-day Inngest cron. */
export async function runDailyEmailJobs(now: Date = new Date()): Promise<DailyEmailSummary> {
  const digest = await runReviewDigestJob(now);
  const usage = await runUsageWarningJob(now);
  const reengagement = await runReEngagementJob(now);
  const total = mergeJobResult(mergeJobResult(digest, usage), reengagement);
  return { digest, usage, reengagement, total };
}
