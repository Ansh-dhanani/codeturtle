/**
 * Shared types for the email update system.
 *
 * Categories map 1:1 to the per-user preference columns so a single
 * `canEmailCategory` check is enough to gate every sender.
 */
export type EmailCategory = "reviews" | "product" | "subscription" | "reengagement";

export type EmailSendStatus = "sent" | "dry_run" | "skipped" | "failed";

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  headers?: Record<string, string>;
}

export interface SendEmailResult {
  status: EmailSendStatus;
  provider: string | null;
  id?: string;
  error?: string;
}

/** The subset of the user row the email system reads. */
export interface EmailUserFields {
  id: string;
  email: string;
  name: string | null;
  emailOptIn: boolean | null;
  emailConsentAskedAt: Date | null;
  emailConsentSnoozedUntil: Date | null;
  emailReviewUpdates: boolean;
  emailProductUpdates: boolean;
  emailSubscriptionUpdates: boolean;
  emailReEngagement: boolean;
  emailUnsubscribeToken: string | null;
  lastEmailAt: Date | null;
  lastActiveAt: Date | null;
}

export interface EmailPreferences {
  email: string;
  /** null = never asked, true = opted in, false = explicitly opted out */
  optIn: boolean | null;
  consentedAt: string | null;
  snoozedUntil: string | null;
  reviews: boolean;
  product: boolean;
  subscription: boolean;
  reengagement: boolean;
  /** True when a provider is configured (or dry-run is on). */
  deliveryConfigured: boolean;
}

export interface ConsentState {
  needsConsent: boolean;
  optIn: boolean | null;
  snoozedUntil: string | null;
  email: string;
  /** True when a real, non-noreply address is stored. */
  hasProperEmail: boolean;
  /** Prompt for a proper, GitHub-connected address, not just consent. */
  needsProperEmail: boolean;
}

export interface ReviewDigestItem {
  owner: string;
  repo: string;
  prNumber: number;
  prTitle: string | null;
  prUrl: string | null;
  score: number | null;
  issueCount: number;
  criticalCount: number;
  status: "completed" | "failed";
}

export interface EmailJobResult {
  examined: number;
  sent: number;
  skipped: number;
  failed: number;
}

export const EMPTY_JOB_RESULT: EmailJobResult = {
  examined: 0,
  sent: 0,
  skipped: 0,
  failed: 0,
};

export function mergeJobResult(
  target: EmailJobResult,
  source: Partial<EmailJobResult>,
): EmailJobResult {
  return {
    examined: target.examined + (source.examined ?? 0),
    sent: target.sent + (source.sent ?? 0),
    skipped: target.skipped + (source.skipped ?? 0),
    failed: target.failed + (source.failed ?? 0),
  };
}
