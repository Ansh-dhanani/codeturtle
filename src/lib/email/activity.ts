import { prisma } from "@/lib/prisma";

const ACTIVITY_WRITE_INTERVAL_MS = 60 * 60 * 1000; // at most one write per hour

/**
 * Record that a user opened the dashboard. Also resets the re-engagement
 * ladder so someone who comes back is never nudged for being inactive.
 */
export async function touchUserActivity(userId: string, now: Date = new Date()): Promise<void> {
  const cutoff = new Date(now.getTime() - ACTIVITY_WRITE_INTERVAL_MS);
  try {
    await prisma.user.updateMany({
      where: {
        id: userId,
        OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: cutoff } }],
      },
      data: {
        lastActiveAt: now,
        reEngagementStage: 0,
        lastReEngagementAt: null,
      },
    });
  } catch {
    // Activity tracking must never break a page render.
  }
}

export async function markEmailSent(userId: string, now: Date = new Date()): Promise<void> {
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { lastEmailAt: now },
    });
  } catch {
    // Best-effort bookkeeping.
  }
}
