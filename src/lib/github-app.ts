import { Octokit } from "octokit";
import { createAppAuth } from "@octokit/auth-app";
import { createLogger } from "@/lib/logger";

const l = createLogger("github-app");

let appOctokit: Octokit | null = null;

function getAppOctokit(): Octokit {
  if (!appOctokit) {
    const appId = process.env.GITHUB_APP_ID;
    const privateKey = (process.env.GITHUB_APP_PRIVATE_KEY ?? "")
      // Vercel env inputs commonly flatten newlines - accept \n escape sequences too
      .replace(/\\n/g, "\n")
      .trim();

    if (!appId || !privateKey) {
      throw new Error("GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY must be set");
    }
    if (!privateKey.includes("-----BEGIN") || !privateKey.includes("-----END")) {
      throw new Error("GITHUB_APP_PRIVATE_KEY is not a valid PEM: expected BEGIN/END markers");
    }

    appOctokit = new Octokit({
      authStrategy: createAppAuth,
      auth: { appId, privateKey },
    });
  }
  return appOctokit;
}

export async function getInstallationOctokit(owner: string, repo: string): Promise<Octokit> {
  const app = getAppOctokit();
  const { data: installation } = await app.rest.apps.getRepoInstallation({ owner, repo });
  const privateKey = (process.env.GITHUB_APP_PRIVATE_KEY ?? "").replace(/\\n/g, "\n").trim();
  return new Octokit({
    authStrategy: createAppAuth,
    auth: { appId: process.env.GITHUB_APP_ID, privateKey, installationId: installation.id },
  });
}

export function isGitHubAppConfigured(): boolean {
  return Boolean(process.env.GITHUB_APP_ID && (process.env.GITHUB_APP_PRIVATE_KEY ?? "").trim());
}

/**
 * Installation client, or null when the app is not installed on the repo
 * (GitHub returns 404) or no app credentials are configured. Other errors
 * (auth, rate limit) still throw so callers don't silently downgrade.
 */
export async function tryGetInstallationOctokit(owner: string, repo: string): Promise<Octokit | null> {
  if (!isGitHubAppConfigured()) return null;
  try {
    return await getInstallationOctokit(owner, repo);
  } catch (error) {
    if ((error as { status?: number } | null)?.status === 404) return null;
    throw error;
  }
}

/** Public slug of the GitHub App, used to build the install URL. */
export function getGitHubAppSlug(): string {
  const fromEnv = process.env.GITHUB_APP_SLUG?.trim().toLowerCase();
  if (fromEnv) return fromEnv;
  // Known apps: prod `codeturtle-bot`, dev `codeturtle-bot-dev`.
  const byAppId: Record<string, string> = {
    "6082082": "codeturtle-bot-dev",
    "3249992": "codeturtle-bot",
  };
  return byAppId[process.env.GITHUB_APP_ID?.trim() ?? ""] ?? "codeturtle-bot";
}

/** Where a repo owner installs the GitHub App and picks repositories. */
export function getGitHubAppInstallUrl(): string {
  return `https://github.com/apps/${getGitHubAppSlug()}/installations/new`;
}

export async function createPRComment(owner: string, repo: string, prNumber: number, body: string) {
  const octokit = await getInstallationOctokit(owner, repo);
  await octokit.rest.issues.createComment({ owner, repo, issue_number: prNumber, body });
  l.info("Created PR comment", { owner, repo, prNumber });
}

export async function createPRReview(owner: string, repo: string, prNumber: number, body: string, event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT" = "COMMENT") {
  const octokit = await getInstallationOctokit(owner, repo);
  await octokit.rest.pulls.createReview({ owner, repo, pull_number: prNumber, body, event });
  l.info("Created PR review", { owner, repo, prNumber, event });
}

export async function getPRDiff(owner: string, repo: string, prNumber: number) {
  const octokit = await getInstallationOctokit(owner, repo);
  const { data: files } = await octokit.rest.pulls.listFiles({ owner, repo, pull_number: prNumber });
  return files;
}

export async function getPRDetails(owner: string, repo: string, prNumber: number) {
  const octokit = await getInstallationOctokit(owner, repo);
  const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
  return pr;
}
