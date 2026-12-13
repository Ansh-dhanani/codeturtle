/**
 * Email configuration.
 *
 * Everything here is free-tier friendly:
 *  - Resend free tier: 3,000 emails/month, 100/day
 *  - Brevo free tier:  300 emails/day
 *
 * We call both over plain HTTPS (no SDK) and keep hard caps well below the
 * free quotas so a busy day can never produce a surprise bill.
 */

export type EmailProviderId = "resend" | "brevo" | "none";

export interface EmailConfig {
  provider: EmailProviderId;
  from: string;
  fromName: string;
  replyTo: string | null;
  appUrl: string;
  dailyCap: number;
  monthlyCap: number;
  /** When true, messages are composed and logged but never sent. */
  dryRun: boolean;
  /** When true, email is entirely disabled (no provider + no dry-run). */
  configured: boolean;
  companyAddress: string;
  supportEmail: string;
}

function readPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

function normalizeUrl(value: string | undefined, fallback: string): string {
  const trimmed = (value || "").trim().replace(/\/+$/, "");
  return trimmed || fallback;
}

export function getAppUrl(): string {
  return normalizeUrl(
    process.env.NEXT_PUBLIC_APP_URL ||
      process.env.BETTER_AUTH_URL ||
      (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined),
    "http://localhost:3000",
  );
}

export function getEmailConfig(): EmailConfig {
  const explicitProvider = (process.env.EMAIL_PROVIDER || "").trim().toLowerCase();
  const provider: EmailProviderId =
    explicitProvider === "resend" || explicitProvider === "brevo"
      ? explicitProvider
      : explicitProvider === "none"
        ? "none"
        : process.env.RESEND_API_KEY
          ? "resend"
          : process.env.BREVO_API_KEY
            ? "brevo"
            : "none";

  const dryRun =
    process.env.EMAIL_DRY_RUN === "1" ||
    process.env.EMAIL_DRY_RUN === "true" ||
    (provider === "none" && process.env.NODE_ENV !== "production");

  const from = (process.env.EMAIL_FROM || "").trim() || "updates@codeturtle.dev";
  const fromName = (process.env.EMAIL_FROM_NAME || "").trim() || "CodeTurtle";

  return {
    provider,
    from,
    fromName,
    replyTo: (process.env.EMAIL_REPLY_TO || "").trim() || null,
    appUrl: getAppUrl(),
    // Stay under the provider limits (Resend 100/day, 3000/month).
    dailyCap: readPositiveInt(process.env.EMAIL_DAILY_CAP, 90),
    monthlyCap: readPositiveInt(process.env.EMAIL_MONTHLY_CAP, 2800),
    dryRun,
    configured: provider !== "none" || dryRun,
    companyAddress:
      (process.env.EMAIL_COMPANY_ADDRESS || "").trim() ||
      "CodeTurtle, online at codeturtle.dev",
    supportEmail: (process.env.EMAIL_REPLY_TO || "").trim() || "support@codeturtle.dev",
  };
}

/** True when a real provider is configured (dry-run alone is not enough). */
export function isEmailDeliveryConfigured(): boolean {
  const config = getEmailConfig();
  return config.provider !== "none";
}
