"use server";

import { prisma } from "@/lib/prisma";
import { getAdminIdentifiers, requireAdmin } from "@/lib/admin";
import { logger } from "@/lib/logger";

/** Comp a user to Pro for N months (default 1). Expiry is enforced lazily in billing.server (no cron needed). */
export async function grantCompPro(params: { userId: string; months?: number }): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Admin access required" };
  }

  const months = Math.max(1, Math.min(12, Math.floor(params.months ?? 1)));
  const currentPeriodEnd = new Date();
  currentPeriodEnd.setMonth(currentPeriodEnd.getMonth() + months);

  try {
    await prisma.subscription.upsert({
      where: { userId: params.userId },
      create: {
        userId: params.userId,
        plan: "pro",
        status: "active",
        usageLimit: -1,
        usageCount: 0,
        cancelAtPeriodEnd: true,
        currentPeriodEnd,
        usageResetAt: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1),
      },
      update: {
        plan: "pro",
        status: "active",
        usageLimit: -1,
        cancelAtPeriodEnd: true,
        currentPeriodEnd,
      },
    });
    logger.info("Admin granted comp Pro", { userId: params.userId, months });
    return { ok: true };
  } catch (err) {
    logger.error("Failed to grant comp Pro", err as Error, { userId: params.userId });
    return { ok: false, error: err instanceof Error ? err.message : "Failed to grant Pro" };
  }
}

/** Revoke a comp'd Pro grant immediately (real Polar subscriptions are untouched). */
export async function revokeCompPro(params: { userId: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Admin access required" };
  }

  const subscription = await prisma.subscription.findUnique({
    where: { userId: params.userId },
    select: { polarSubscriptionId: true },
  });

  if (subscription?.polarSubscriptionId) {
    return { ok: false, error: "User has a real Polar subscription - manage it from the customer portal instead" };
  }

  try {
    await prisma.subscription.updateMany({
      where: { userId: params.userId },
      data: {
        plan: "free",
        status: "active",
        usageLimit: 20,
        cancelAtPeriodEnd: false,
        currentPeriodEnd: null,
        compProStartsAt: null,
      },
    });
    logger.info("Admin revoked comp Pro", { userId: params.userId });
    return { ok: true };
  } catch (err) {
    logger.error("Failed to revoke comp Pro", err as Error, { userId: params.userId });
    return { ok: false, error: err instanceof Error ? err.message : "Failed to revoke Pro" };
  }
}

/** Grant comp Pro for a custom date range. Immediate when startsAt is now/past; otherwise scheduled and lazy-activated in billing.server. */
export async function grantProRange(params: { userId: string; startsAt: string; endsAt: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Admin access required" };
  }

  const startsAt = new Date(params.startsAt);
  const endsAt = new Date(params.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
    return { ok: false, error: "Invalid dates" };
  }
  const now = Date.now();
  if (endsAt.getTime() <= now) return { ok: false, error: "End date must be in the future" };
  if (startsAt.getTime() > endsAt.getTime()) return { ok: false, error: "Start date must be on or before the end date" };

  const immediate = startsAt.getTime() <= now;

  try {
    const existing = await prisma.subscription.findUnique({
      where: { userId: params.userId },
      select: { polarSubscriptionId: true },
    });
    if (existing?.polarSubscriptionId) {
      return { ok: false, error: "User has a real Polar subscription - manage it from the customer portal instead" };
    }

    await prisma.subscription.upsert({
      where: { userId: params.userId },
      create: {
        userId: params.userId,
        plan: immediate ? "pro" : "free",
        status: "active",
        usageLimit: immediate ? -1 : 20,
        usageCount: 0,
        cancelAtPeriodEnd: true,
        currentPeriodEnd: endsAt,
        compProStartsAt: immediate ? null : startsAt,
        usageResetAt: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1),
      },
      update: immediate
        ? {
            plan: "pro",
            status: "active",
            usageLimit: -1,
            cancelAtPeriodEnd: true,
            currentPeriodEnd: endsAt,
            compProStartsAt: null,
          }
        : {
            // Future start: preserve the current plan (e.g. an active comp
            // grant being extended); billing.server activates it on startsAt.
            currentPeriodEnd: endsAt,
            compProStartsAt: startsAt,
            cancelAtPeriodEnd: true,
          },
    });
    logger.info("Admin granted comp Pro date range", {
      userId: params.userId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      immediate,
    });
    return { ok: true };
  } catch (err) {
    logger.error("Failed to grant comp Pro date range", err as Error, { userId: params.userId });
    return { ok: false, error: err instanceof Error ? err.message : "Failed to grant Pro" };
  }
}

/** Toggle dashboard-granted special-limitless (unlimited everything). The env allowlist applies independently. */
export async function setSpecialLimitless(params: { userId: string; enabled: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireAdmin();
  } catch {
    return { ok: false, error: "Admin access required" };
  }
  try {
    await prisma.user.update({
      where: { id: params.userId },
      data: { isSpecialLimitless: params.enabled },
    });
    logger.info(params.enabled ? "Admin granted special-limitless" : "Admin removed special-limitless", { userId: params.userId });
    return { ok: true };
  } catch (err) {
    logger.error("Failed to update special-limitless", err as Error, { userId: params.userId });
    return { ok: false, error: err instanceof Error ? err.message : "Failed to update user" };
  }
}

export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  createdAt: string;
  plan: string;
  subscriptionStatus: string;
  compProUntil: string | null;
  proStartsAt: string | null;
  hasPolarSubscription: boolean;
  isAdmin: boolean;
  isSpecialLimitless: boolean;
  specialLimitlessDb: boolean;
  emailOptIn: boolean | null;
  lastActiveAt: string | null;
  repos: number;
  reviewCount: number;
  avgScore: number | null;
  lastReviewAt: string | null;
  monthlyUsage: number;
  monthlyLimit: number;
};

export type AdminReviewRow = {
  id: string;
  owner: string;
  repo: string;
  prNumber: number;
  prTitle: string | null;
  prUrl: string | null;
  status: string;
  score: number | null;
  reviewerModel: string | null;
  createdAt: string;
  userName: string;
  userEmail: string;
};

export type AdminEmailRow = {
  id: string;
  type: string;
  category: string;
  status: string;
  subject: string;
  userName: string;
  userEmail: string;
  createdAt: string;
};

export type AdminDaySignup = {
  id: string;
  name: string;
  email: string;
  plan: string;
  createdAt: string;
};

export type AdminDayActor = {
  id: string;
  name: string;
  email: string;
  plan: string;
  reviews: number;
  failed: number;
  signedUp: boolean;
};

export type AdminTrendPoint = {
  date: string;
  label: string;
  reviews: number;
  signups: number;
  failed: number;
  signupsList: AdminDaySignup[];
  actorsList: AdminDayActor[];
};

export type AdminOverview = {
  generatedAt: string;
  totals: {
    users: number;
    adminUsers: number;
    specialLimitlessUsers: number;
    newUsers7d: number;
    newUsersPrev7d: number;
    newUsers30d: number;
    activeUsers7d: number;
    repositories: number;
    reviews: number;
    completedReviews: number;
    failedReviews: number;
    reviews7d: number;
    reviewsPrev7d: number;
    reviews30d: number;
    reviewsToday: number;
    failedToday: number;
    monthlyUsageTotal: number;
    compProUsers: number;
    completionRate: number;
    emailOptedIn: number;
    emailDeclined: number;
    emailNeverAsked: number;
  };
  trends: AdminTrendPoint[];
  plans: Array<{ plan: string; status: string; count: number }>;
  adminIdentifiers: string[];
  specialLimitlessIdentifiers: string[];
  specialLimitlessDbCount: number;
  usageTopUsers: Array<{ id: string; name: string; email: string; plan: string; monthlyUsage: number; monthlyLimit: number }>;
  users: AdminUserRow[];
  recentReviews: AdminReviewRow[];
  recentEmails: AdminEmailRow[];
};

function asOverallScore(files: unknown): number | null {
  if (files && typeof files === "object" && !Array.isArray(files)) {
    const score = (files as { overallScore?: unknown }).overallScore;
    return typeof score === "number" && Number.isFinite(score) ? score : null;
  }
  return null;
}

function asReviewerModel(files: unknown): string | null {
  if (files && typeof files === "object" && !Array.isArray(files)) {
    const f = files as { reviewerModel?: unknown };
    return typeof f.reviewerModel === "string" ? f.reviewerModel : null;
  }
  return null;
}

const dayAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

const TREND_DAYS = 14;

/** UTC day key used to bucket trend rows. */
function dayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

type TrendReviewRow = {
  createdAt: Date;
  status: string;
  user: { id: string; name: string; email: string; subscription: { plan: string } | null };
};
type TrendSignupRow = {
  id: string;
  name: string;
  email: string;
  createdAt: Date;
  subscription: { plan: string } | null;
};

/** Build one bucket per UTC day in [start, start+dayCount), with per-day counts,
 * signup lists, and per-user actors (who signed up / received reviews that day). */
function buildDayBuckets(
  start: Date,
  dayCount: number,
  reviewRows: TrendReviewRow[],
  signupRows: TrendSignupRow[],
): AdminTrendPoint[] {
  type Bucket = AdminTrendPoint & { actors: Map<string, AdminDayActor> };
  const buckets = new Map<string, Bucket>();
  const startDay = new Date(start);
  startDay.setUTCHours(0, 0, 0, 0);
  for (let i = 0; i < dayCount; i += 1) {
    const date = new Date(startDay);
    date.setUTCDate(date.getUTCDate() + i);
    const key = dayKey(date);
    buckets.set(key, {
      date: key,
      label: date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
      reviews: 0,
      signups: 0,
      failed: 0,
      signupsList: [],
      actorsList: [],
      actors: new Map(),
    });
  }

  const actorFor = (
    bucket: Bucket,
    user: { id: string; name: string; email: string; subscription: { plan: string } | null },
  ): AdminDayActor => {
    let actor = bucket.actors.get(user.id);
    if (!actor) {
      actor = {
        id: user.id,
        name: user.name,
        email: user.email,
        plan: user.subscription?.plan ?? "free",
        reviews: 0,
        failed: 0,
        signedUp: false,
      };
      bucket.actors.set(user.id, actor);
    }
    return actor;
  };

  for (const review of reviewRows) {
    const bucket = buckets.get(dayKey(review.createdAt));
    if (!bucket) continue;
    bucket.reviews += 1;
    const failed = review.status === "failed";
    if (failed) bucket.failed += 1;
    if (review.user) {
      const actor = actorFor(bucket, review.user);
      actor.reviews += 1;
      if (failed) actor.failed += 1;
    }
  }
  for (const signup of signupRows) {
    const bucket = buckets.get(dayKey(signup.createdAt));
    if (!bucket) continue;
    bucket.signups += 1;
    bucket.signupsList.push({
      id: signup.id,
      name: signup.name,
      email: signup.email,
      plan: signup.subscription?.plan ?? "free",
      createdAt: signup.createdAt.toISOString(),
    });
    actorFor(bucket, signup).signedUp = true;
  }

  return [...buckets.values()].map((bucket) => ({
    date: bucket.date,
    label: bucket.label,
    reviews: bucket.reviews,
    signups: bucket.signups,
    failed: bucket.failed,
    signupsList: bucket.signupsList,
    actorsList: [...bucket.actors.values()].sort((a, b) => b.reviews - a.reviews || a.name.localeCompare(b.name)),
  }));
}

function identityMatches(
  candidates: Array<string | null | undefined>,
  identifiers: Set<string>,
): boolean {
  if (identifiers.size === 0) return false;
  return candidates.some((candidate) => {
    const normalized = (candidate || "").trim().toLowerCase();
    return normalized.length > 0 && identifiers.has(normalized);
  });
}

/**
 * The local Prisma Postgres pooler intermittently drops prepared-statement
 * portals under parallel load (`DriverAdapterError: portal "" does not
 * exist`). The overview batch below is read-only, so retrying the whole
 * batch on transient errors is safe and keeps /admin from 500-ing.
 */
function dbErrorText(error: unknown): string {
  if (!error || typeof error !== "object") return String(error ?? "");
  const e = error as { name?: string; code?: string; message?: string; cause?: unknown };
  const cause =
    e.cause && typeof e.cause === "object"
      ? String((e.cause as { message?: unknown }).message ?? "")
      : "";
  return `${e.name ?? ""} ${e.code ?? ""} ${e.message ?? ""} ${cause}`;
}

function isTransientDbError(error: unknown): boolean {
  return /portal|DriverAdapterError|P1001|P1002|P1017|server has closed|connection.*closed|can't reach database|timed out/i.test(
    dbErrorText(error),
  );
}

async function retryTransientDb<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (error) {
      attempt += 1;
      if (!isTransientDbError(error) || attempt >= 3) throw error;
      logger.warn("Transient DB error, retrying", { label, attempt, error: dbErrorText(error).slice(0, 300) });
      await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
    }
  }
}

/**
 * Per-day activity for a custom UTC date range (1–366 days): counts, signup
 * lists, and per-user actors for each day. Powers the range-switchable
 * admin charts; the overview itself only carries the default 14 days.
 */
export async function getAdminActivity(params: { from: string; to: string }): Promise<AdminTrendPoint[]> {
  await requireAdmin();

  const fromMs = Date.parse(params.from);
  const toMs = Date.parse(params.to);
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) throw new Error("Invalid date range");

  const start = new Date(fromMs);
  start.setUTCHours(0, 0, 0, 0);
  const endDay = new Date(toMs);
  endDay.setUTCHours(0, 0, 0, 0);
  const end = new Date(endDay);
  end.setUTCHours(23, 59, 59, 999);

  const dayCount = Math.round((endDay.getTime() - start.getTime()) / 86_400_000) + 1;
  if (dayCount < 1 || dayCount > 366) throw new Error("Range must be between 1 and 366 days");

  const [reviewRows, signupRows] = await retryTransientDb("admin-activity", () =>
    Promise.all([
      prisma.codeReview.findMany({
        where: { createdAt: { gte: start, lte: end } },
        select: {
          createdAt: true,
          status: true,
          user: { select: { id: true, name: true, email: true, subscription: { select: { plan: true } } } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.user.findMany({
        where: { createdAt: { gte: start, lte: end } },
        select: {
          id: true,
          name: true,
          email: true,
          createdAt: true,
          subscription: { select: { plan: true } },
        },
        orderBy: { createdAt: "asc" },
      }),
    ]),
  );

  return buildDayBuckets(start, dayCount, reviewRows, signupRows);
}

export type AdminFailedReviewRow = {
  id: string;
  owner: string;
  repo: string;
  prNumber: number;
  prTitle: string | null;
  prUrl: string | null;
  summary: string | null;
  reviewerModel: string | null;
  createdAt: string;
  userId: string;
  userName: string;
  userEmail: string;
};

export type AdminFailedReviewsPage = {
  rows: AdminFailedReviewRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

const FAILED_REVIEWS_PAGE_SIZE = 25;

/** Paginated collection of every failed review run (newest first), optionally
 * filtered by user name/email, owner/repo, or PR title. */
export async function getAdminFailedReviews(params: {
  page?: number;
  query?: string;
}): Promise<AdminFailedReviewsPage> {
  await requireAdmin();

  const page = Math.max(1, Math.floor(params.page ?? 1));
  const q = (params.query ?? "").trim();
  const insensitive = { contains: q, mode: "insensitive" as const };
  const where = {
    status: "failed",
    ...(q
      ? {
          OR: [
            { prTitle: insensitive },
            { owner: insensitive },
            { repo: insensitive },
            { user: { is: { OR: [{ name: insensitive }, { email: insensitive }] } } },
          ],
        }
      : {}),
  };

  const [total, rows] = await retryTransientDb("admin-failed-reviews", () =>
    Promise.all([
      prisma.codeReview.count({ where }),
      prisma.codeReview.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * FAILED_REVIEWS_PAGE_SIZE,
        take: FAILED_REVIEWS_PAGE_SIZE,
        include: { user: { select: { name: true, email: true } } },
      }),
    ]),
  );

  return {
    rows: rows.map((review) => ({
      id: review.id,
      owner: review.owner,
      repo: review.repo,
      prNumber: review.prNumber,
      prTitle: review.prTitle,
      prUrl: review.prUrl,
      summary: review.summary,
      reviewerModel: asReviewerModel(review.files),
      createdAt: review.createdAt.toISOString(),
      userId: review.userId,
      userName: review.user?.name ?? "Unknown user",
      userEmail: review.user?.email ?? "",
    })),
    total,
    page,
    pageSize: FAILED_REVIEWS_PAGE_SIZE,
    totalPages: Math.max(1, Math.ceil(total / FAILED_REVIEWS_PAGE_SIZE)),
  };
}

export async function getAdminOverview(): Promise<AdminOverview> {
  const principal = await requireAdmin();

  const since7d = dayAgo(7);
  const since14d = dayAgo(TREND_DAYS);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const [
    users,
    newUsers7d,
    newUsersPrev7d,
    newUsers30d,
    activeUsers7d,
    repositories,
    reviewTotals,
    reviews7d,
    reviewsPrev7d,
    reviews30d,
    reviewsToday,
    failedToday,
    planGroups,
    emailGroups,
    compProUsers,
    usageAggregate,
    trendReviews,
    trendSignups,
    rawUsers,
    recentReviewsRows,
    recentEmailsRows,
  ] = await retryTransientDb("admin-overview", () =>
    Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: { createdAt: { gte: since7d } } }),
    prisma.user.count({ where: { createdAt: { gte: since14d, lt: since7d } } }),
    prisma.user.count({ where: { createdAt: { gte: dayAgo(30) } } }),
    prisma.user.count({ where: { lastActiveAt: { gte: since7d } } }),
    prisma.repository.count(),
    prisma.codeReview.groupBy({
      by: ["status"],
      _count: { _all: true },
    }),
    prisma.codeReview.count({ where: { createdAt: { gte: since7d } } }),
    prisma.codeReview.count({ where: { createdAt: { gte: since14d, lt: since7d } } }),
    prisma.codeReview.count({ where: { createdAt: { gte: dayAgo(30) } } }),
    prisma.codeReview.count({ where: { createdAt: { gte: today } } }),
    prisma.codeReview.count({ where: { status: "failed", createdAt: { gte: dayAgo(1) } } }),
    prisma.subscription.groupBy({
      by: ["plan", "status"],
      _count: { _all: true },
    }),
    prisma.user.groupBy({
      by: ["emailOptIn"],
      _count: { _all: true },
    }),
    prisma.subscription.count({ where: { plan: "pro", polarSubscriptionId: null } }),
    prisma.subscription.aggregate({ _sum: { usageCount: true } }),
    prisma.codeReview.findMany({
      where: { createdAt: { gte: since14d } },
      select: {
        createdAt: true,
        status: true,
        user: { select: { id: true, name: true, email: true, subscription: { select: { plan: true } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.user.findMany({
      where: { createdAt: { gte: since14d } },
      select: {
        id: true,
        name: true,
        email: true,
        createdAt: true,
        subscription: { select: { plan: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
    // One pass over users with everything the admin needs for the tables.
    // `reviews` is bounded to the last 30 per user so avg-score computation stays cheap.
    prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        createdAt: true,
        lastActiveAt: true,
        emailOptIn: true,
        isSpecialLimitless: true,
        subscription: {
          select: {
            plan: true,
            status: true,
            usageCount: true,
            usageLimit: true,
            currentPeriodEnd: true,
            compProStartsAt: true,
            cancelAtPeriodEnd: true,
            polarSubscriptionId: true,
          },
        },
        accounts: { select: { providerId: true, accountId: true } },
        reviews: { select: { createdAt: true, status: true, files: true }, orderBy: { createdAt: "desc" }, take: 30 },
        _count: { select: { reviews: true, repositories: true } },
      },
      orderBy: { createdAt: "asc" },
      take: 1000,
    }),
    prisma.codeReview.findMany({
      orderBy: { createdAt: "desc" },
      take: 25,
      include: { user: { select: { name: true, email: true } } },
    }),
    prisma.emailLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 8,
      include: { user: { select: { name: true, email: true } } },
    }),
    ]));

  const statusCount = new Map(reviewTotals.map((row) => [row.status, row._count._all]));
  const reviews = [...statusCount.values()].reduce((sum, n) => sum + n, 0);
  const completedReviews = statusCount.get("completed") ?? 0;
  const failedReviews = statusCount.get("failed") ?? 0;
  const completionRate = reviews > 0 ? Math.round((completedReviews / reviews) * 100) : 0;
  const monthlyUsageTotal = usageAggregate._sum.usageCount ?? 0;

  let emailOptedIn = 0;
  let emailDeclined = 0;
  let emailNeverAsked = 0;
  for (const row of emailGroups) {
    if (row.emailOptIn === true) emailOptedIn += row._count._all;
    else if (row.emailOptIn === false) emailDeclined += row._count._all;
    else emailNeverAsked += row._count._all;
  }

  const adminIdentifiers = getAdminIdentifiers();
  const specialLimitlessIdentifiers = (process.env.SPECIAL_LIMITLESS_USERS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const adminSet = new Set(adminIdentifiers);
  const specialSet = new Set(specialLimitlessIdentifiers.map((value) => value.toLowerCase()));

  const usersRows: AdminUserRow[] = rawUsers.map((user) => {
    const scores = user.reviews.map((r) => asOverallScore(r.files)).filter((s): s is number => s !== null);
    const avgScore = scores.length ? Math.round((scores.reduce((sum, s) => sum + s, 0) / scores.length) * 10) / 10 : null;
    const lastReviewAt = user.reviews[0]?.createdAt ?? null;
    const githubAccountId = user.accounts.find((account) => account.providerId === "github")?.accountId;
    const candidates = [user.name, user.email, user.email?.split("@")[0], githubAccountId];
    const envLimitless = identityMatches(candidates, specialSet);
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      image: user.image ?? null,
      createdAt: user.createdAt.toISOString(),
      plan: user.subscription?.plan ?? "free",
      subscriptionStatus: user.subscription?.status ?? "active",
      compProUntil: user.subscription?.currentPeriodEnd?.toISOString() ?? null,
      proStartsAt: user.subscription?.compProStartsAt?.toISOString() ?? null,
      hasPolarSubscription: Boolean(user.subscription?.polarSubscriptionId),
      isAdmin: identityMatches(candidates, adminSet),
      isSpecialLimitless: Boolean(user.isSpecialLimitless) || envLimitless,
      specialLimitlessDb: Boolean(user.isSpecialLimitless),
      emailOptIn: user.emailOptIn,
      lastActiveAt: user.lastActiveAt?.toISOString() ?? null,
      repos: user._count.repositories,
      reviewCount: user._count.reviews,
      avgScore,
      lastReviewAt: lastReviewAt ? lastReviewAt.toISOString() : null,
      monthlyUsage: user.subscription?.usageCount ?? 0,
      monthlyLimit: user.subscription?.usageLimit ?? 10,
    };
  });

  const usageTopUsers = [...usersRows]
    .sort((a, b) => b.monthlyUsage - a.monthlyUsage)
    .slice(0, 10)
    .map((u) => ({ id: u.id, name: u.name, email: u.email, plan: u.plan, monthlyUsage: u.monthlyUsage, monthlyLimit: u.monthlyLimit }));

  const recentReviews: AdminReviewRow[] = recentReviewsRows.map((review) => ({
    id: review.id,
    owner: review.owner,
    repo: review.repo,
    prNumber: review.prNumber,
    prTitle: review.prTitle,
    prUrl: review.prUrl,
    status: review.status,
    score: asOverallScore(review.files),
    reviewerModel: asReviewerModel(review.files),
    createdAt: review.createdAt.toISOString(),
    userName: review.user?.name ?? "Unknown user",
    userEmail: review.user?.email ?? "",
  }));

  const recentEmails: AdminEmailRow[] = recentEmailsRows.map((email) => ({
    id: email.id,
    type: email.type,
    category: email.category,
    status: email.status,
    subject: email.subject,
    userName: email.user.name,
    userEmail: email.user.email,
    createdAt: email.createdAt.toISOString(),
  }));

  const trendStart = new Date();
  trendStart.setUTCDate(trendStart.getUTCDate() - (TREND_DAYS - 1));
  const trends = buildDayBuckets(trendStart, TREND_DAYS, trendReviews, trendSignups);

  const specialLimitlessUsers = usersRows.filter((u) => u.isSpecialLimitless).length;
  const specialLimitlessDbCount = usersRows.filter((u) => u.specialLimitlessDb).length;

  if (rawUsers.length >= 1000) {
    logger.warn("Admin overview truncated at 1000 users; pagination not implemented yet", { principal: principal.email });
  }

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      users,
      adminUsers: adminIdentifiers.length,
      specialLimitlessUsers,
      newUsers7d,
      newUsersPrev7d,
      newUsers30d,
      activeUsers7d,
      repositories,
      reviews,
      completedReviews,
      failedReviews,
      reviews7d,
      reviewsPrev7d,
      reviews30d,
      reviewsToday,
      failedToday,
      monthlyUsageTotal,
      compProUsers,
      completionRate,
      emailOptedIn,
      emailDeclined,
      emailNeverAsked,
    },
    trends,
    plans: planGroups.map((row) => ({
      plan: row.plan,
      status: row.status,
      count: row._count._all,
    })),
    adminIdentifiers,
    specialLimitlessIdentifiers,
    specialLimitlessDbCount,
    usageTopUsers,
    users: usersRows.sort((a, b) => {
      const aTime = a.lastReviewAt ? Date.parse(a.lastReviewAt) : a.lastActiveAt ? Date.parse(a.lastActiveAt) : 0;
      const bTime = b.lastReviewAt ? Date.parse(b.lastReviewAt) : b.lastActiveAt ? Date.parse(b.lastActiveAt) : 0;
      if (bTime !== aTime) return bTime - aTime;
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    }),
    recentReviews,
    recentEmails,
  };
}
