/**
 * Render every email template to backups/email-previews/ using synthetic data.
 * No database, no provider, no network - safe to run anywhere.
 *
 *   bun scripts/email-preview.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAppUrl } from "@/lib/email/config";
import {
  buildReEngagementEmail,
  buildReviewAlertEmail,
  buildReviewDigestEmail,
  buildTestEmail,
  buildUsageWarningEmail,
  buildWelcomeEmail,
  type BuiltEmail,
  type EmailLinks,
} from "@/lib/email/templates";
import type { ReviewDigestItem } from "@/lib/email/types";

const outDir = join(process.cwd(), "backups", "email-previews");
mkdirSync(outDir, { recursive: true });

const appUrl = getAppUrl();
const token = "previewToken_0123456789abcdef";
const links: EmailLinks = {
  appUrl,
  unsubscribeUrl: `${appUrl}/api/email/unsubscribe?token=${token}`,
  preferencesUrl: `${appUrl}/email/preferences?token=${token}`,
};

const items: ReviewDigestItem[] = [
  {
    owner: "acme",
    repo: "payments",
    prNumber: 184,
    prTitle: "Add retry handling to webhook delivery",
    prUrl: "https://github.com/acme/payments/pull/184",
    score: 3,
    issueCount: 6,
    criticalCount: 2,
    status: "completed",
  },
  {
    owner: "acme",
    repo: "dashboard",
    prNumber: 92,
    prTitle: "Tidy up the usage chart",
    prUrl: "https://github.com/acme/dashboard/pull/92",
    score: 7,
    issueCount: 2,
    criticalCount: 0,
    status: "completed",
  },
  {
    owner: "acme",
    repo: "api",
    prNumber: 301,
    prTitle: "Bump dependencies",
    prUrl: "https://github.com/acme/api/pull/301",
    score: 9,
    issueCount: 0,
    criticalCount: 0,
    status: "completed",
  },
];

const emails: Array<{ name: string; email: BuiltEmail }> = [
  {
    name: "01-welcome",
    email: buildWelcomeEmail({
      name: "Ada Lovelace",
      categories: ["review alerts", "billing notices", "product updates"],
      links,
    }),
  },
  {
    name: "02-review-digest",
    email: buildReviewDigestEmail({
      name: "Ada Lovelace",
      items,
      totalCount: 4,
      links,
    }),
  },
  {
    name: "03-review-alert",
    email: buildReviewAlertEmail({
      name: "Ada Lovelace",
      item: items[0],
      links,
    }),
  },
  {
    name: "04-usage-80",
    email: buildUsageWarningEmail({
      name: "Ada Lovelace",
      planName: "Free",
      used: 16,
      limit: 20,
      percent: 80,
      resetDate: "Jan 1",
      links,
    }),
  },
  {
    name: "05-usage-100",
    email: buildUsageWarningEmail({
      name: "Ada Lovelace",
      planName: "Free",
      used: 20,
      limit: 20,
      percent: 100,
      resetDate: "Jan 1",
      links,
    }),
  },
];

for (const stage of [1, 2, 3]) {
  emails.push({
    name: `0${5 + stage}-reengagement-stage${stage}`,
    email: buildReEngagementEmail({
      name: "Ada Lovelace",
      stage,
      repositories: ["acme/payments", "acme/dashboard"],
      lastReviewLabel: "acme/payments #184 - Add retry handling to webhook delivery",
      links,
    }),
  });
}

emails.push({
  name: "09-test",
  email: buildTestEmail({ name: "Ada Lovelace", links }),
});

for (const entry of emails) {
  writeFileSync(join(outDir, `${entry.name}.html`), entry.email.html, "utf8");
  writeFileSync(join(outDir, `${entry.name}.txt`), entry.email.text, "utf8");
  console.log(`${entry.name}: ${entry.email.subject}`);
}

console.log(`\nWrote ${emails.length * 2} files to ${outDir}`);
