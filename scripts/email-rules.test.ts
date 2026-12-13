/**
 * Deterministic tests for the email update system.
 * No database or network calls - only pure gating, scheduling and rendering.
 *
 * Run with: bun scripts/email-rules.test.ts
 */
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://user:pass@localhost:5432/codeturtle_test";
process.env.EMAIL_DRY_RUN = "1";

export {};

const {
  canEmailCategory,
  consentNeedsAsking,
  isDeliverableEmail,
  normalizePreferencePatch,
  patchToUserData,
} = await import("../src/lib/email/preferences");
const {
  nextReEngagementStage,
  readReviewMeta,
  shouldSendReviewAlert,
} = await import("../src/lib/email/jobs");
const {
  buildReEngagementEmail,
  buildReviewDigestEmail,
  buildReviewAlertEmail,
  buildTestEmail,
  buildUsageWarningEmail,
  buildWelcomeEmail,
} = await import("../src/lib/email/templates");
const { escapeHtml } = await import("../src/lib/email/theme");
const { isGitHubNoreplyEmail, pickGitHubEmail } = await import("../src/lib/github-email");

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, detail?: unknown) {
  if (condition) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL  ${name}`, detail ?? "");
  }
}

const links = {
  appUrl: "https://app.example.com",
  unsubscribeUrl: "https://app.example.com/api/email/unsubscribe?token=abc",
  preferencesUrl: "https://app.example.com/email/preferences?token=abc",
};

// --- consent gating ---------------------------------------------------------
const flags = {
  emailOptIn: true,
  emailReviewUpdates: true,
  emailProductUpdates: false,
  emailSubscriptionUpdates: true,
  emailReEngagement: false,
};

check("reviews allowed when opted in", canEmailCategory(flags, "reviews"));
check("subscription allowed when opted in", canEmailCategory(flags, "subscription"));
check("disabled category is blocked", !canEmailCategory(flags, "product"));
check("null opt-in blocks everything", !canEmailCategory({ ...flags, emailOptIn: null }, "reviews"));
check("explicit opt-out blocks everything", !canEmailCategory({ ...flags, emailOptIn: false }, "reviews"));

const now = new Date("2026-12-06T10:00:00Z");
check(
  "never-asked user needs consent",
  consentNeedsAsking(
    { email: "ada@example.com", emailOptIn: null, emailConsentAskedAt: null, emailConsentSnoozedUntil: null },
    now,
  ),
);
check(
  "snoozed user is not asked yet",
  !consentNeedsAsking(
    {
      email: "ada@example.com",
      emailOptIn: null,
      emailConsentAskedAt: null,
      emailConsentSnoozedUntil: new Date("2026-12-20T10:00:00Z"),
    },
    now,
  ),
);
check(
  "expired snooze asks again",
  consentNeedsAsking(
    {
      email: "ada@example.com",
      emailOptIn: null,
      emailConsentAskedAt: null,
      emailConsentSnoozedUntil: new Date("2026-12-01T10:00:00Z"),
    },
    now,
  ),
);
check(
  "opted-in user is not asked",
  !consentNeedsAsking(
    { email: "ada@example.com", emailOptIn: true, emailConsentAskedAt: null, emailConsentSnoozedUntil: null },
    now,
  ),
);
check(
  "explicitly declined user is not re-asked",
  !consentNeedsAsking(
    { email: "ada@example.com", emailOptIn: false, emailConsentAskedAt: null, emailConsentSnoozedUntil: null },
    now,
  ),
);
check(
  "noreply-only user without proper mail is asked once per month",
  consentNeedsAsking(
    {
      email: "octocat@users.noreply.github.com",
      emailOptIn: null,
      emailConsentAskedAt: null,
      emailConsentSnoozedUntil: null,
    },
    now,
  ),
);
check(
  "not re-asked within the same month",
  !consentNeedsAsking(
    {
      email: "ada@example.com",
      emailOptIn: null,
      emailConsentAskedAt: new Date("2026-12-01T10:00:00Z"),
      emailConsentSnoozedUntil: null,
    },
    now,
  ),
);
check(
  "asked again after a month",
  consentNeedsAsking(
    {
      email: "ada@example.com",
      emailOptIn: null,
      emailConsentAskedAt: new Date("2026-11-01T10:00:00Z"),
      emailConsentSnoozedUntil: null,
    },
    now,
  ),
);
check(
  "no-proper-mail user re-asked after a month even if previously asked",
  consentNeedsAsking(
    {
      email: "octocat@users.noreply.github.com",
      emailOptIn: null,
      emailConsentAskedAt: new Date("2026-11-01T10:00:00Z"),
      emailConsentSnoozedUntil: null,
    },
    now,
  ),
);

check("normal email is deliverable", isDeliverableEmail("ada@example.com"));
check("noreply email is not deliverable", !isDeliverableEmail("octocat@users.noreply.github.com"));
check("malformed email is not deliverable", !isDeliverableEmail("not-an-email"));

// --- preference normalization ---------------------------------------------
const patch = normalizePreferencePatch({
  optIn: true,
  reviews: "yes",
  product: true,
  subscription: false,
  snoozeDays: 999,
  evil: "drop table",
});
check("patch keeps boolean optIn", patch.optIn === true);
check("patch ignores non-boolean flags", patch.reviews === undefined);
check("patch keeps boolean flags", patch.product === true && patch.subscription === false);
check("patch clamps snooze days", patch.snoozeDays === 90);
check("patch drops unknown keys", !("evil" in patch));

const turnedOn = patchToUserData({ optIn: true }, now);
check("opt-in records consent time", turnedOn.emailOptIn === true && turnedOn.emailConsentAskedAt === now);
check("opt-in clears snooze", turnedOn.emailConsentSnoozedUntil === null);
const turnedOff = patchToUserData({ optIn: false }, now);
check("opt-out is persisted", turnedOff.emailOptIn === false);
const snoozed = patchToUserData({ snoozeDays: 7 }, now);
check(
  "snooze adds seven days",
  snoozed.emailConsentSnoozedUntil instanceof Date &&
    (snoozed.emailConsentSnoozedUntil as Date).getTime() === now.getTime() + 7 * 86400000,
);

// --- GitHub email selection -------------------------------------------------
check(
  "noreply alias is detected",
  isGitHubNoreplyEmail("octocat@users.noreply.github.com") &&
    isGitHubNoreplyEmail("OCTOCAT@USERS.NOREPLY.GITHUB.COM"),
);
check(
  "real email is not mistaken for noreply",
  !isGitHubNoreplyEmail("ada@example.com") && !isGitHubNoreplyEmail("not-an-email"),
);

const githubEmails = [
  { email: "octocat@users.noreply.github.com", primary: true, verified: true },
  { email: "ada@example.com", primary: false, verified: true },
];

const realOverNoreply = pickGitHubEmail({
  profileEmail: "octocat@users.noreply.github.com",
  emails: githubEmails,
  login: "octocat",
});
check(
  "real verified address beats a noreply primary",
  realOverNoreply?.email === "ada@example.com" && realOverNoreply.verified === true,
);

const primaryPreferred = pickGitHubEmail({
  emails: [
    { email: "secondary@example.com", primary: false, verified: true },
    { email: "primary@example.com", primary: true, verified: true },
  ],
});
check("verified primary is preferred", primaryPreferred?.email === "primary@example.com");

const verifiedPreferred = pickGitHubEmail({
  emails: [
    { email: "unverified@example.com", primary: true, verified: false },
    { email: "verified@example.com", primary: false, verified: true },
  ],
});
check("verified beats an unverified primary", verifiedPreferred?.email === "verified@example.com");

const profileFallback = pickGitHubEmail({
  profileEmail: "ada@example.com",
  emails: [],
  login: "octocat",
});
check(
  "profile email is used when /user/emails is empty",
  profileFallback?.email === "ada@example.com" && profileFallback.verified === false,
);

const profilePreference = pickGitHubEmail({
  profileEmail: "ada@example.com",
  emails: [
    { email: "ada@example.com", primary: true, verified: true },
    { email: "octocat@users.noreply.github.com", primary: false, verified: true },
  ],
});
check(
  "profile email keeps its verified flag",
  profilePreference?.email === "ada@example.com" && profilePreference.verified === true,
);

const noreplyOnly = pickGitHubEmail({
  emails: [githubEmails[0]],
  profileEmail: "ada@example.com",
});
check("noreply-only list falls back to a real profile email", noreplyOnly?.email === "ada@example.com");

const loginFallback = pickGitHubEmail({ login: "Octocat" });
check(
  "login is the last resort",
  loginFallback?.email === "octocat@users.noreply.github.com" && loginFallback.verified === false,
);

check("no profile, emails or login returns null", pickGitHubEmail({}) === null);

// --- review alert policy ----------------------------------------------------
check("critical issue triggers alert", shouldSendReviewAlert({ score: 8, criticalCount: 1, reviewEvent: "COMMENT" }));
check("low score triggers alert", shouldSendReviewAlert({ score: 3, criticalCount: 0, reviewEvent: "COMMENT" }));
check(
  "request-changes triggers alert",
  shouldSendReviewAlert({ score: 7, criticalCount: 0, reviewEvent: "REQUEST_CHANGES" }),
);
check("clean review does not alert", !shouldSendReviewAlert({ score: 9, criticalCount: 0, reviewEvent: "COMMENT" }));

const meta = readReviewMeta({
  overallScore: 4,
  issues: [{ severity: "critical" }, { severity: "warning" }, { severity: "critical" }, null],
});
check("review meta reads score", meta.score === 4);
check("review meta counts issues", meta.issueCount === 4);
check("review meta counts criticals", meta.criticalCount === 2);
check("review meta tolerates missing data", readReviewMeta(null).criticalCount === 0);

// --- re-engagement ladder ---------------------------------------------------
check(
  "no nudge before 7 inactive days",
  nextReEngagementStage({
    currentStage: 0,
    inactiveDays: 6,
    lastReEngagementAt: null,
    now,
  }) === null,
);
check(
  "first nudge at 7 inactive days",
  nextReEngagementStage({
    currentStage: 0,
    inactiveDays: 7,
    lastReEngagementAt: null,
    now,
  }) === 1,
);
check(
  "second nudge requires 21 inactive days",
  nextReEngagementStage({
    currentStage: 1,
    inactiveDays: 20,
    lastReEngagementAt: new Date("2026-11-20T10:00:00Z"),
    now,
  }) === null,
);
check(
  "second nudge fires at 21 days",
  nextReEngagementStage({
    currentStage: 1,
    inactiveDays: 25,
    lastReEngagementAt: new Date("2026-11-20T10:00:00Z"),
    now,
  }) === 2,
);
check(
  "weekly gap is enforced",
  nextReEngagementStage({
    currentStage: 1,
    inactiveDays: 60,
    lastReEngagementAt: new Date("2026-12-03T10:00:00Z"),
    now,
  }) === null,
);
check(
  "ladder stops after stage three",
  nextReEngagementStage({
    currentStage: 3,
    inactiveDays: 100,
    lastReEngagementAt: new Date("2026-11-01T10:00:00Z"),
    now,
  }) === null,
);

// --- templates --------------------------------------------------------------
const welcome = buildWelcomeEmail({
  name: "<script>alert(1)</script>",
  categories: ["review alerts"],
  links,
});
check("welcome escapes user-controlled name", !welcome.html.includes("<script>alert(1)</script>"));
check("welcome includes unsubscribe link", welcome.html.includes(links.unsubscribeUrl));
check("welcome includes preferences link", welcome.html.includes(links.preferencesUrl));

const digest = buildReviewDigestEmail({
  name: "Ada",
  items: [
    {
      owner: "acme",
      repo: "api",
      prNumber: 7,
      prTitle: "Fix auth guard",
      prUrl: "https://github.com/acme/api/pull/7",
      score: 3,
      issueCount: 4,
      criticalCount: 2,
      status: "completed",
    },
    {
      owner: "acme",
      repo: "web",
      prNumber: 8,
      prTitle: "Tidy styles",
      prUrl: null,
      score: 9,
      issueCount: 0,
      criticalCount: 0,
      status: "completed",
    },
  ],
  totalCount: 2,
  links,
});
check("digest subject calls out criticals", digest.subject.includes("2 critical"));
check("digest links to the PR", digest.html.includes("https://github.com/acme/api/pull/7"));
check("digest text falls back when no URL", digest.text.includes("acme/web #8"));
check("digest always carries unsubscribe", digest.html.includes("Unsubscribe"));

const alert = buildReviewAlertEmail({
  name: "Ada",
  item: {
    owner: "acme",
    repo: "api",
    prNumber: 7,
    prTitle: "Fix auth guard",
    prUrl: "https://github.com/acme/api/pull/7",
    score: 3,
    issueCount: 4,
    criticalCount: 2,
    status: "completed",
  },
  links,
});
check("alert subject names the PR", alert.subject.includes("acme/api #7"));
check("alert carries a direct PR link", alert.html.includes("https://github.com/acme/api/pull/7"));

const usage80 = buildUsageWarningEmail({
  name: "Ada",
  planName: "Free",
  used: 16,
  limit: 20,
  percent: 80,
  resetDate: "Jan 1",
  links,
});
check("80% warning subject shows percentage", usage80.subject.includes("80%"));
const usage100 = buildUsageWarningEmail({
  name: "Ada",
  planName: "Free",
  used: 20,
  limit: 20,
  percent: 100,
  resetDate: "Jan 1",
  links,
});
check("exhausted warning has clear subject", usage100.subject.toLowerCase().includes("used all"));

const stage3 = buildReEngagementEmail({
  name: "Ada",
  stage: 3,
  repositories: ["acme/api"],
  lastReviewLabel: "acme/api #7",
  links,
});
check("stage three offers an exit", stage3.subject.toLowerCase().includes("stop emailing"));
check("stage three keeps unsubscribe", stage3.html.includes("Unsubscribe"));

const testEmail = buildTestEmail({ name: "Ada", links });
check("test email has a stable subject", testEmail.subject.includes("test"));

check("escapeHtml escapes tags", escapeHtml("<b>&\"'") === "&lt;b&gt;&amp;&quot;&#39;");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
