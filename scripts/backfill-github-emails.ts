/**
 * Backfill real GitHub emails for existing accounts that were stored with a
 * `@users.noreply.github.com` alias.
 *
 * New sign-ins already prefer the verified address from GitHub's
 * /user/emails endpoint. This script fixes accounts created before that.
 *
 *   bun scripts/backfill-github-emails.ts            # dry run (default)
 *   bun scripts/backfill-github-emails.ts --apply    # write changes
 *
 * Requires DATABASE_URL and a valid GitHub OAuth access token per account.
 * The script never sends email; it only updates user.email/emailVerified.
 */
import { prisma } from "@/lib/prisma";
import { isGitHubNoreplyEmail, pickGitHubEmail } from "@/lib/github-email";

const apply = process.argv.includes("--apply");
const databaseUrl = process.env.DATABASE_URL || "";
if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

function maskConnection(value: string): string {
  return value.replace(/^postgres(ql)?:\/\/[^@]+@/, "postgres://***@");
}

interface GitHubEmailResponse {
  email?: unknown;
  primary?: unknown;
  verified?: unknown;
}

async function fetchGitHubEmails(accessToken: string) {
  const response = await fetch("https://api.github.com/user/emails", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "codeturtle-email-backfill",
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    return { error: `GitHub ${response.status}: ${body.slice(0, 200)}` as const };
  }

  const data = (await response.json().catch(() => null)) as unknown;
  if (!Array.isArray(data)) return { error: "Unexpected GitHub response" as const };

  const emails = (data as GitHubEmailResponse[])
    .filter((entry) => typeof entry?.email === "string")
    .map((entry) => ({
      email: String(entry.email),
      primary: entry.primary === true,
      verified: entry.verified === true,
    }));

  return { emails };
}

console.log(`DB: ${maskConnection(databaseUrl)}`);
console.log(apply ? "Mode: APPLY (database will be updated)" : "Mode: DRY RUN (no writes)");

let examined = 0;
let updated = 0;
let skipped = 0;
let failed = 0;

try {
  const accounts = await prisma.account.findMany({
    where: { providerId: "github" },
    select: {
      id: true,
      userId: true,
      accessToken: true,
      user: { select: { id: true, email: true, emailVerified: true } },
    },
  });

  console.log(`Found ${accounts.length} GitHub account(s)\n`);

  for (const account of accounts) {
    if (!isGitHubNoreplyEmail(account.user.email)) continue;
    examined += 1;

    if (!account.accessToken) {
      skipped += 1;
      console.log(`skip ${account.userId}: no GitHub access token`);
      continue;
    }

    let result: Awaited<ReturnType<typeof fetchGitHubEmails>>;
    try {
      result = await fetchGitHubEmails(account.accessToken);
    } catch (error) {
      failed += 1;
      console.error(
        `fail ${account.userId}: ${error instanceof Error ? error.message : "GitHub request failed"}`,
      );
      continue;
    }

    if ("error" in result) {
      failed += 1;
      console.error(`fail ${account.userId}: ${result.error}`);
      continue;
    }

    const chosen = pickGitHubEmail({
      profileEmail: account.user.email,
      emails: result.emails,
    });

    if (!chosen || isGitHubNoreplyEmail(chosen.email)) {
      skipped += 1;
      console.log(`skip ${account.userId}: GitHub has no real email connected`);
      continue;
    }

    const changed =
      chosen.email !== account.user.email.toLowerCase() ||
      chosen.verified !== account.user.emailVerified;

    if (!changed) {
      skipped += 1;
      console.log(`skip ${account.userId}: already using ${chosen.email}`);
      continue;
    }

    console.log(
      `${apply ? "update" : "would update"} ${account.userId}: ` +
        `${account.user.email} -> ${chosen.email} (verified=${chosen.verified})`,
    );

    if (!apply) continue;

    try {
      await prisma.user.update({
        where: { id: account.userId },
        data: { email: chosen.email, emailVerified: chosen.verified },
      });
      updated += 1;
    } catch (error) {
      failed += 1;
      console.error(
        `fail ${account.userId}: could not update (${error instanceof Error ? error.message : "unknown error"})`,
      );
    }
  }
} finally {
  await prisma.$disconnect();
}

console.log(
  `\n${apply ? "Updated" : "Would update"}: ${updated}, skipped: ${skipped}, failed: ${failed}, examined: ${examined}`,
);
if (!apply && examined > 0) {
  console.log("Re-run with --apply to write these changes.");
}
