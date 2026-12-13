import { prisma } from "@/lib/prisma";
import { getEmailConfig } from "./config";

export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function startOfUtcMonth(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export interface EmailQuota {
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
  allowed: boolean;
  reason?: "daily_cap" | "monthly_cap";
}

/**
 * Count only real sends (not dry-runs, skips or failures) against the free
 * provider quota. Resets are UTC-based, matching Resend/Brevo dashboards.
 */
export async function getEmailQuota(now: Date = new Date()): Promise<EmailQuota> {
  const config = getEmailConfig();
  const [dailyUsed, monthlyUsed] = await Promise.all([
    prisma.emailLog.count({
      where: { status: "sent", createdAt: { gte: startOfUtcDay(now) } },
    }),
    prisma.emailLog.count({
      where: { status: "sent", createdAt: { gte: startOfUtcMonth(now) } },
    }),
  ]);

  const reason =
    dailyUsed >= config.dailyCap
      ? "daily_cap"
      : monthlyUsed >= config.monthlyCap
        ? "monthly_cap"
        : undefined;

  return {
    dailyUsed,
    dailyLimit: config.dailyCap,
    monthlyUsed,
    monthlyLimit: config.monthlyCap,
    allowed: !reason,
    reason,
  };
}

export async function hasEmailQuota(now: Date = new Date()): Promise<boolean> {
  return (await getEmailQuota(now)).allowed;
}
