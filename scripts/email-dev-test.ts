/**
 * Integration test for the email jobs against the dev database.
 *
 * Safety rails:
 *  - Requires EMAIL_DRY_RUN=1 (nothing is really sent).
 *  - Requires EMAIL_TEST_ALLOW_DB=1 so it can never run against a DB by accident.
 *  - Fixtures use example.com / noreply addresses and are deleted afterwards.
 *
 *   EMAIL_DRY_RUN=1 EMAIL_TEST_ALLOW_DB=1 bun scripts/email-dev-test.ts
 */
process.env.EMAIL_DRY_RUN = "1";

const DATABASE_URL = process.env.DATABASE_URL || "";
if (!DATABASE_URL) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
if (process.env.EMAIL_TEST_ALLOW_DB !== "1") {
  console.error("Refusing to touch a database without EMAIL_TEST_ALLOW_DB=1");
  process.exit(1);
}

export {};

const { prisma } = await import("../src/lib/prisma");
const { runReviewDigestJob, runUsageWarningJob, runReEngagementJob } = await import(
  "../src/lib/email/jobs"
);
const { sendUserEmail } = await import("../src/lib/email/send");
const { buildTestEmail } = await import("../src/lib/email/templates");
const { findUserByEmailToken } = await import("../src/lib/email/tokens");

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

const masked = DATABASE_URL.replace(/^postgres(ql)?:\/\/[^@]+@/, "postgres://***@");
console.log(`DB: ${masked}`);
console.log("Dry run: emails are composed and logged, never sent.\n");

const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const prefix = `emailtest-${stamp}`;
const owner = `codeturtle-${prefix}`;
const now = new Date();
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;

interface Fixture {
  id: string;
  email: string;
  optIn: boolean | null;
  usageCount: number;
  usageLimit: number;
  withSubscription?: boolean;
}

const fixtureDefs: Record<string, Fixture> = {
  optin: {
    id: `usr_${prefix}_optin`,
    email: `${prefix}.optin@example.com`,
    optIn: true,
    usageCount: 8,
    usageLimit: 10,
  },
  optout: {
    id: `usr_${prefix}_optout`,
    email: `${prefix}.optout@example.com`,
    optIn: false,
    usageCount: 10,
    usageLimit: 10,
  },
  noreply: {
    id: `usr_${prefix}_noreply`,
    email: `${prefix}.octocat@users.noreply.github.com`,
    optIn: true,
    usageCount: 10,
    usageLimit: 10,
  },
  neverasked: {
    id: `usr_${prefix}_neverasked`,
    email: `${prefix}.neverasked@example.com`,
    optIn: null,
    usageCount: 10,
    usageLimit: 10,
  },
  nosub: {
    id: `usr_${prefix}_nosub`,
    email: `${prefix}.nosub@example.com`,
    optIn: true,
    usageCount: 0,
    usageLimit: 0,
    withSubscription: false,
  },
  alerted: {
    id: `usr_${prefix}_alerted`,
    email: `${prefix}.alerted@example.com`,
    optIn: true,
    usageCount: 0,
    usageLimit: 0,
    withSubscription: false,
  },
};

const fixtureIds = Object.values(fixtureDefs).map((fixture) => fixture.id);

async function seedReviewUser(def: Fixture, index: number, withReports: boolean) {
  const user = await prisma.user.create({
    data: {
      id: def.id,
      name: `Email Test ${index}`,
      email: def.email,
      emailOptIn: def.optIn,
      emailConsentAskedAt: def.optIn === null ? null : now,
      emailReviewUpdates: true,
      emailProductUpdates: true,
      emailSubscriptionUpdates: true,
      emailReEngagement: true,
      lastActiveAt: daysAgo(10),
      reEngagementStage: 0,
      lastEmailAt: null,
      lastReEngagementAt: null,
      ...(def.withSubscription === false
        ? {}
        : {
            subscription: {
              create: {
                plan: "free",
                status: "active",
                usageCount: def.usageCount,
                usageLimit: def.usageLimit,
                usageResetAt: new Date(now.getTime() + 15 * 86_400_000),
              },
            },
          }),
    },
  });

  const repository = await prisma.repository.create({
    data: {
      githubId: BigInt(Date.now()) * BigInt(1000) + BigInt(index),
      owner,
      name: `repo-${index}`,
      fullName: `${owner}/repo-${index}`,
      url: `https://github.com/${owner}/repo-${index}`,
      userId: user.id,
    },
  });

  if (withReports) {
    // PR 101 is reviewed twice (re-review) - the digest must collapse it.
    await prisma.codeReview.createMany({
      data: [
        {
          userId: user.id,
          repositoryId: repository.id,
          owner,
          repo: repository.name,
          prNumber: 101,
          prTitle: "Add retry handling",
          prUrl: `https://github.com/${owner}/${repository.name}/pull/101`,
          status: "completed",
          createdAt: daysAgo(0.1),
          files: {
            overallScore: 3,
            issues: [{ severity: "critical" }, { severity: "warning" }],
          },
        },
        {
          userId: user.id,
          repositoryId: repository.id,
          owner,
          repo: repository.name,
          prNumber: 101,
          prTitle: "Add retry handling",
          prUrl: `https://github.com/${owner}/${repository.name}/pull/101`,
          status: "completed",
          createdAt: daysAgo(0.05),
          files: {
            overallScore: 4,
            issues: [{ severity: "critical" }, { severity: "warning" }],
          },
        },
        {
          userId: user.id,
          repositoryId: repository.id,
          owner,
          repo: repository.name,
          prNumber: 102,
          prTitle: "Tidy styles",
          prUrl: `https://github.com/${owner}/${repository.name}/pull/102`,
          status: "completed",
          createdAt: daysAgo(0.02),
          files: { overallScore: 9, issues: [] },
        },
      ],
    });
  }

  return user;
}

async function cleanup() {
  await prisma.user.deleteMany({ where: { id: { in: fixtureIds } } }).catch((error) => {
    console.error("cleanup failed", error);
  });
}

try {
  await cleanup();

  console.log("Seeding fixtures...");
  const optin = await seedReviewUser(fixtureDefs.optin, 1, true);
  await seedReviewUser(fixtureDefs.optout, 2, true);
  await seedReviewUser(fixtureDefs.noreply, 3, true);
  await seedReviewUser(fixtureDefs.neverasked, 4, true);
  await seedReviewUser(fixtureDefs.nosub, 5, false);
  const alertedUser = await seedReviewUser(fixtureDefs.alerted, 6, false);
  const alertedRepo = await prisma.repository.findFirstOrThrow({
    where: { userId: alertedUser.id },
  });
  await prisma.codeReview.create({
    data: {
      userId: alertedUser.id,
      repositoryId: alertedRepo.id,
      owner,
      repo: alertedRepo.name,
      prNumber: 201,
      prTitle: "Critical auth bug",
      prUrl: `https://github.com/${owner}/${alertedRepo.name}/pull/201`,
      status: "completed",
      createdAt: daysAgo(0.1),
      files: { overallScore: 2, issues: [{ severity: "critical" }] },
    },
  });
  await prisma.emailLog.create({
    data: {
      userId: alertedUser.id,
      type: `review_alert:${owner}/${alertedRepo.name}#201`,
      category: "reviews",
      subject: "Critical issues",
      status: "dry_run",
    },
  });
  console.log(`Seeded ${fixtureIds.length} users under ${prefix}\n`);

  console.log("Running digest / usage / re-engagement jobs...");
  const digest = await runReviewDigestJob(now, { limitUsers: 100 });
  const usage = await runUsageWarningJob(now, { limitUsers: 100 });
  const reengagement = await runReEngagementJob(now, { limitUsers: 100 });
  console.log(
    `digest ${JSON.stringify(digest)} usage ${JSON.stringify(usage)} reengagement ${JSON.stringify(reengagement)}\n`,
  );

  const logs = await prisma.emailLog.findMany({
    where: { userId: { in: fixtureIds } },
    orderBy: { createdAt: "asc" },
  });
  const logsFor = (id: string) => logs.filter((log) => log.userId === id);
  const typesFor = (id: string) => logsFor(id).map((log) => log.type);

  // --- opted-in user gets all three emails --------------------------------
  const optinLogs = logsFor(optin.id);
  check("opted-in user receives three dry-run emails", optinLogs.length === 3, typesFor(optin.id));
  check(
    "digest is logged",
    optinLogs.some((log) => log.type === "review_digest" && log.status === "dry_run"),
  );
  check(
    "usage warning is logged at 80%",
    optinLogs.some((log) => log.type === `usage_warning:${monthKey}:80`),
  );
  check(
    "re-engagement stage 1 is logged",
    optinLogs.some((log) => log.type === "reengagement_stage_1"),
  );

  const digestLog = optinLogs.find((log) => log.type === "review_digest");
  check(
    "digest collapses the re-review of PR 101",
    Boolean(digestLog?.subject.includes("1 critical finding")),
    digestLog?.subject,
  );

  const marketing = optinLogs.filter(
    (log) => log.category === "product" || log.category === "reengagement",
  );
  check("one marketing-style email per day", marketing.length === 1, marketing.map((l) => l.category));

  // --- unsubscribed / undeliverable / never-asked get nothing -------------
  for (const key of ["optout", "noreply", "neverasked"] as const) {
    check(
      `${key} user receives no email`,
      logsFor(fixtureDefs[key].id).length === 0,
      typesFor(fixtureDefs[key].id),
    );
  }
  check(
    "user without a subscription gets no usage warning",
    logsFor(fixtureDefs.nosub.id).every((log) => log.category !== "subscription"),
    typesFor(fixtureDefs.nosub.id),
  );
  check(
    "digest skips a PR that already triggered an immediate alert",
    !logsFor(fixtureDefs.alerted.id).some((log) => log.type === "review_digest"),
    typesFor(fixtureDefs.alerted.id),
  );

  // --- direct send gates ---------------------------------------------------
  const directNoreply = await sendUserEmail({
    userId: fixtureDefs.noreply.id,
    type: "direct_test",
    category: "reviews",
    now,
    build: ({ user, links }) => buildTestEmail({ name: user.name, links }),
  });
  check(
    "direct send to a noreply address is skipped",
    directNoreply.status === "skipped",
    directNoreply.error,
  );

  const directOptout = await sendUserEmail({
    userId: fixtureDefs.optout.id,
    type: "direct_test",
    category: "reviews",
    now,
    build: ({ user, links }) => buildTestEmail({ name: user.name, links }),
  });
  check(
    "direct send to an opted-out user is skipped",
    directOptout.status === "skipped",
    directOptout.error,
  );

  const directFourth = await sendUserEmail({
    userId: optin.id,
    type: "direct_test",
    category: "product",
    now,
    build: ({ user, links }) => buildTestEmail({ name: user.name, links }),
  });
  check(
    "per-user daily cap blocks a fourth email",
    directFourth.status === "skipped" && /per-user daily/i.test(directFourth.error ?? ""),
    directFourth.error,
  );

  // --- usage warning dedupe per period ------------------------------------
  const stored = await prisma.user.findUnique({
    where: { id: optin.id },
    select: { usageWarningPeriod: true },
  });
  check("dry-run does not consume the usage warning period", stored?.usageWarningPeriod === null);
  await prisma.user.update({
    where: { id: optin.id },
    data: { usageWarningPeriod: `${monthKey}:80` },
  });
  const before = await prisma.emailLog.count({
    where: { userId: optin.id, type: `usage_warning:${monthKey}:80` },
  });
  await runUsageWarningJob(now, { limitUsers: 100 });
  const after = await prisma.emailLog.count({
    where: { userId: optin.id, type: `usage_warning:${monthKey}:80` },
  });
  check("no second warning in the same period", after === before, `${before} -> ${after}`);

  // --- unsubscribe token ---------------------------------------------------
  const withToken = await prisma.user.findUnique({
    where: { id: optin.id },
    select: { emailUnsubscribeToken: true },
  });
  check("unsubscribe token was created", Boolean(withToken?.emailUnsubscribeToken));
  const lookedUp = withToken?.emailUnsubscribeToken
    ? await findUserByEmailToken(withToken.emailUnsubscribeToken)
    : null;
  check("token resolves back to the user", lookedUp?.id === optin.id);

  // --- cleanup -------------------------------------------------------------
  await cleanup();
  const leftovers = await prisma.user.count({ where: { id: { in: fixtureIds } } });
  check("fixtures are removed", leftovers === 0);
} finally {
  await cleanup();
  await prisma.$disconnect();
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
