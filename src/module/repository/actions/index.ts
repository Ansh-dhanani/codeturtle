"use server"
import { prisma, withTransientDbRetry, isTransientDbError } from "@/lib/prisma";
import { getSession } from "@/lib/auth-utils";
import { headers } from "next/headers";
import { Octokit } from "octokit";
import { createWebhook, deleteWebhook, getRepositories, getUserAppInstallations, getGithubLogin, getGithubToken } from "@/module/github/github";
import { getGitHubAppInstallUrl, isGitHubAppConfigured, tryGetInstallationOctokit } from "@/lib/github-app";
import { isGitHubNoreplyEmail } from "@/lib/github-email";
import { inngest } from "@/inngest/client";
import { revalidatePath } from "next/cache";
import {
    normalizeCustomPrompt,
    normalizeRepoReviewModes,
    normalizeReviewIgnoreGlobs,
    serializeRepoReviewModes,
    type RepoReviewStyle,
} from "@/module/repository/lib/settings";

export const fetchUserRepositories = async (page: number = 1, perPage: number = 10) => {
    try {
        const session = await getSession();
        const user = session?.user;
        if (!user) {
            throw new Error("User not authenticated");
        }
        // GitHub list + DB connected-state are independent; run in parallel.
        const [repositories, dbRepos] = await Promise.all([
            getRepositories(page, perPage),
            prisma.repository.findMany({
                where: {
                    userId: session.user.id,
                },
                select: {
                    id: true,
                    githubId: true,
                    reviewStyle: true,
                    memesEnabled: true,
                    customPrompt: true,
                    reviewIgnoreGlobs: true,
                    aiProvider: true,
                    aiModel: true,
                    reviewMode: true,
                },
            }),
        ]);
        const connectedRepoMap = new Map(
            dbRepos.map((repo) => [
                repo.githubId.toString(),
                {
                    connectedRepositoryId: repo.id,
                    reviewStyle: repo.reviewStyle,
                    reviewModes: normalizeRepoReviewModes(repo.reviewStyle),
                    memesEnabled: repo.memesEnabled,
                    customPrompt: repo.customPrompt,
                    reviewIgnoreGlobs: repo.reviewIgnoreGlobs,
                    aiProvider: repo.aiProvider,
                    aiModel: repo.aiModel,
                    reviewMode: repo.reviewMode,
                },
            ]),
        );

        return repositories
            .map((repo: { id: number; full_name: string;[key: string]: unknown }) => {
                const connected = connectedRepoMap.get(String(repo.id));
                return {
                    ...repo,
                    fullName: repo.full_name,
                    isConnected: Boolean(connected),
                    connectedRepositoryId: connected?.connectedRepositoryId || null,
                    reviewStyle: connected?.reviewStyle || "balanced",
                    reviewModes: connected?.reviewModes || ["balanced"],
                    memesEnabled: connected?.memesEnabled ?? false,
                    customPrompt: connected?.customPrompt || null,
                    reviewIgnoreGlobs: connected?.reviewIgnoreGlobs || null,
                    aiProvider: connected?.aiProvider || null,
                    aiModel: connected?.aiModel || null,
                    reviewMode: connected?.reviewMode || "auto",
                };
            });
    } catch (error) {
        console.error('Error fetching user repositories:', error);
        const message = error instanceof Error ? error.message : 'Failed to fetch repositories';
        return { error: message };
    }
}

export type GitHubAppInstallationStatus = {
    status: "installed" | "not_installed" | "unknown";
    installUrl: string;
    accounts: string[];
};

/**
 * Whether the CodeTurtle GitHub App is installed on any account this user
 * can see. GitHub Apps cannot install themselves — the user must approve
 * the installation on GitHub — so the UI uses this to prompt proactively
 * instead of failing on the first Connect click.
 */
export const getGitHubAppInstallationStatus = async (): Promise<GitHubAppInstallationStatus> => {
    const installUrl = getGitHubAppInstallUrl();
    try {
        const configuredAppId = process.env.GITHUB_APP_ID ? Number(process.env.GITHUB_APP_ID) : null;
        const installations = await getUserAppInstallations();
        const matching = installations.filter(
            (inst) => configuredAppId === null || inst.appId === configuredAppId,
        );
        return {
            status: matching.length > 0 ? "installed" : "not_installed",
            installUrl,
            accounts: matching.map((inst) => inst.accountLogin).filter((v): v is string => Boolean(v)),
        };
    } catch {
        return { status: "unknown", installUrl, accounts: [] };
    }
};

export type UserSetupStatus = {
    githubLinked: boolean;
    githubLogin: string | null;
    appInstalled: boolean;
    installationAccounts: string[];
    /** True when the installation check itself failed (GitHub unreachable) — callers must not treat this as "not installed". */
    installationCheckFailed: boolean;
    connectedRepos: string[];
    connectedRepoCount: number;
    installUrl: string;
    /** Email stored from the linked GitHub profile (updates are sent here). */
    email: string | null;
    /** Consent for updates: null = never asked, true = opted in, false = opted out. */
    emailOptIn: boolean | null;
    /** True when `email` is a real, deliverable (non-noreply) address. */
    hasProperEmail: boolean;
    /** All guided-setup steps done: GitHub linked, app installed, ≥1 repo connected. */
    complete: boolean;
};

/**
 * Single source of truth for the guided setup flow. Every incomplete step
 * is resumable: the onboarding page, the dashboard guard, and the Connect
 * button all redirect here instead of surfacing raw GitHub errors.
 */
/** True when a GitHub call failed because the stored user token is dead (401).
 * Unlike a network failure, this is recoverable by reconnecting — setup
 * checks treat it as "not linked / not installed", not "unknown", so the
 * dashboard guard can route the user to reconnect instead of skipping. */
function isGithubAuthError(error: unknown): boolean {
    const status = (error as { status?: number } | null)?.status;
    if (status === 401) return true;
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    return message.includes("bad credentials") || message.includes("unauthorized");
}

export const getUserSetupStatus = async (): Promise<UserSetupStatus> => {
    const installUrl = getGitHubAppInstallUrl();
    const empty: UserSetupStatus = {
        githubLinked: false,
        githubLogin: null,
        appInstalled: false,
        installationAccounts: [],
        installationCheckFailed: false,
        connectedRepos: [],
        connectedRepoCount: 0,
        installUrl,
        email: null,
        emailOptIn: null,
        hasProperEmail: false,
        complete: false,
    };

    try {
        const session = await getSession();
        if (!session) {
            // The onboarding page already passed requireAuth, so a null
            // session here despite a session cookie means Better Auth
            // swallowed a transient DB error and returned null. Surface it
            // as transient so the caller's retry wrapper takes another
            // pass instead of rendering a bogus "not signed in" status.
            const cookie = (await headers()).get("cookie") ?? "";
            if (cookie.includes("better-auth.session_token")) {
                const err = new Error("[transient-db] session lookup returned null despite session cookie") as Error & { code: string };
                err.code = "P2023";
                throw err;
            }
            return empty;
        }

        const configuredAppId = process.env.GITHUB_APP_ID ? Number(process.env.GITHUB_APP_ID) : null;

        const [loginResult, installationsResult, connected] = await Promise.all([
            getGithubLogin().then(
                (githubLogin) => ({ githubLogin, failed: false }),
                (error: unknown) => ({ githubLogin: null, failed: !isGithubAuthError(error) }),
            ),
            getUserAppInstallations().then(
                (installations) => ({ installations, failed: false }),
                (error: unknown) => ({
                    installations: [] as Array<{ appId: number; accountLogin: string | null }>,
                    failed: !isGithubAuthError(error),
                }),
            ),
            withTransientDbRetry("setup-connected-repos", () =>
                prisma.repository.findMany({
                    where: { userId: session.user.id },
                    select: { fullName: true },
                }),
            ),
        ]);

        const matching = installationsResult.installations.filter(
            (inst) => configuredAppId === null || inst.appId === configuredAppId,
        );
        const appInstalled = matching.length > 0;

        // Sequential (not in the batch above): keeps DB concurrency at one
        // query here — the local pooler desyncs portals under parallel load
        // and a swallowed failure would render a bogus "no email" state.
        const userRow = await withTransientDbRetry("setup-user-email", () =>
            prisma.user.findUnique({
                where: { id: session.user.id },
                select: { email: true, emailOptIn: true },
            }),
        );
        const email = userRow?.email ?? null;
        const emailOptIn = userRow?.emailOptIn ?? null;

        return {
            githubLinked: loginResult.githubLogin !== null,
            githubLogin: loginResult.githubLogin,
            appInstalled,
            installationAccounts: matching
                .map((inst) => inst.accountLogin)
                .filter((v): v is string => Boolean(v)),
            installationCheckFailed: installationsResult.failed,
            connectedRepos: connected.map((repo) => repo.fullName),
            connectedRepoCount: connected.length,
            installUrl,
            email,
            emailOptIn,
            hasProperEmail: Boolean(email) && !isGitHubNoreplyEmail(email),
            complete: !installationsResult.failed && appInstalled && connected.length > 0,
        };
    } catch (error) {
        // Transient pooler failures must propagate so callers
        // (withTransientDbRetry) can retry instead of rendering guesses.
        if (isTransientDbError(error)) {
            throw error;
        }
        return { ...empty, installationCheckFailed: true };
    }
};

export const connectRepository = async (owner: string, repo: string, githubId: number) => {
    try {
        const session = await getSession();
        if (!session) {
            throw new Error("User not authenticated");
        }
        const { canConnectRepo } = await import("@/lib/billing.server");
        if (!(await canConnectRepo(session.user.id))) {
            throw new Error("Repository limit reached for your plan - upgrade to connect more repositories");
        }

        // Missing app installation is an incomplete setup step, not an
        // error: send the client into the guided onboarding flow so the
        // user completes installation (for this repo) and lands back here.
        if (isGitHubAppConfigured()) {
            let installationFound = true;
            try {
                installationFound = (await tryGetInstallationOctokit(owner, repo)) !== null;
            } catch {
                // Lookup hiccup — let createWebhook surface any real error.
                installationFound = true;
            }
            if (!installationFound) {
                return {
                    error: `CodeTurtle GitHub App is not installed on ${owner}/${repo}.`,
                    code: "APP_NOT_INSTALLED" as const,
                    installUrl: getGitHubAppInstallUrl(),
                    onboardingPath: `/onboarding?repo=${encodeURIComponent(`${owner}/${repo}`)}&next=${encodeURIComponent("/repositories")}`,
                };
            }
        }

        const webhook = await createWebhook(owner, repo);

        if (!webhook) {
            throw new Error("Failed to create webhook");
        }

        await prisma.repository.create({
            data: {
                githubId: BigInt(githubId),
                name: repo,
                owner,
                fullName: `${owner}/${repo}`,
                url: `https://github.com/${owner}/${repo}`,
                userId: session.user.id,
                hookId: webhook.id ? BigInt(webhook.id) : undefined,
                hookSecret: (webhook as { secret?: string }).secret || undefined,
                memesEnabled: false,
            },
        });

        //todo increment user's connected repository count
        try {
            await inngest.send({
                name: "repository.connected",
                data: {
                    owner,
                    repo,
                    userId: session.user.id,
                },
            });
        } catch (error) {
            console.error("Error sending inngest event:", error);
        }

        return { success: true, webhook };
    } catch (error) {
        console.error('Error connecting repository:', error);
        const message = error instanceof Error ? error.message : 'Failed to connect repository';
        if (message.toLowerCase().includes("not installed") && isGitHubAppConfigured()) {
            return {
                error: message,
                code: "APP_NOT_INSTALLED" as const,
                installUrl: getGitHubAppInstallUrl(),
                onboardingPath: `/onboarding?repo=${encodeURIComponent(`${owner}/${repo}`)}&next=${encodeURIComponent("/repositories")}`,
            };
        }
        return { error: message };
    }
}

/** Connect by `owner/repo` (used by onboarding, which only has the full name). */
export const connectRepositoryByFullName = async (fullName: string) => {
    const parts = fullName.split("/").filter(Boolean);
    if (parts.length !== 2) {
        return { error: "Invalid repository. Pick a repository from your list." };
    }
    const [owner, repo] = parts;
    try {
        const token = await getGithubToken();
        const octokit = new Octokit({ auth: token });
        const { data } = await octokit.rest.repos.get({ owner, repo });
        return connectRepository(owner, repo, data.id);
    } catch (error) {
        if ((error as { status?: number } | null)?.status === 404) {
            return { error: `Repository ${fullName} was not found, or you don't have access to it.` };
        }
        const message = error instanceof Error ? error.message : 'Failed to load repository from GitHub';
        return { error: message };
    }
}

export const getRepositoryDetail = async (repositoryId: string) => {
    try {
        const session = await getSession();
        if (!session) throw new Error("User not authenticated");

        const repo = await prisma.repository.findFirst({
            where: { id: repositoryId, userId: session.user.id },
            select: {
                id: true,
                name: true,
                owner: true,
                fullName: true,
                url: true,
                reviewStyle: true,
                memesEnabled: true,
                aiProvider: true,
                aiModel: true,
                createdAt: true,
            },
        });
        if (!repo) throw new Error("Repository not found");

        const reviews = await prisma.codeReview.findMany({
            where: { repositoryId: repo.id, userId: session.user.id },
            orderBy: { createdAt: "desc" },
            take: 100,
            select: {
                id: true,
                prNumber: true,
                prTitle: true,
                prUrl: true,
                sha: true,
                summary: true,
                files: true,
                status: true,
                createdAt: true,
            },
        });

        const completed = reviews.filter((r) => r.status === "completed");
        const scores = completed
            .map((r) => (r.files as Record<string, unknown> | null)?.overallScore as number)
            .filter((s): s is number => typeof s === "number" && !Number.isNaN(s));
        const avgScore = scores.length > 0 ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;

        const aggregate = {
            totalReviews: reviews.length,
            completedReviews: completed.length,
            failedReviews: reviews.filter((r) => r.status === "failed").length,
            avgScore,
            lastReviewAt: completed[0]?.createdAt?.toISOString() || null,
            lastSha: completed[0]?.sha || null,
        };

        return { repo, reviews, aggregate };
    } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to load repository";
        return { error: message };
    }
};

export const disconnectRepository = async (repositoryId: string) => {
    try {
        const session = await getSession();
        if (!session) {
            throw new Error("User not authenticated");
        }

        const repository = await prisma.repository.findFirst({
            where: {
                id: repositoryId,
                userId: session.user.id,
            },
            select: {
                id: true,
                owner: true,
                name: true,
                hookId: true,
            },
        });

        if (!repository) {
            throw new Error("Repository not found");
        }

        if (repository.hookId) {
            try {
                await deleteWebhook(repository.owner, repository.name, Number(repository.hookId));
            } catch (err) {
                console.error(`Failed to delete webhook for ${repository.owner}/${repository.name}:`, err);
            }
        }

        await prisma.repository.delete({
            where: {
                id: repository.id,
            },
        });

        revalidatePath("/repositories", "page");
        revalidatePath("/settings", "page");
        return { success: true };
    } catch (error) {
        console.error("Error disconnecting repository:", error);
        throw new Error("Failed to disconnect repository");
    }
}

export const updateRepositoryBehaviorSettings = async (data: {
    repositoryId: string;
    reviewStyle?: RepoReviewStyle;
    reviewModes?: RepoReviewStyle[];
    memesEnabled: boolean;
    customPrompt?: string | null;
    reviewIgnoreGlobs?: string | null;
    aiProvider?: string | null;
    aiModel?: string | null;
    reviewMode?: "auto" | "ask";
}) => {
    try {
        const session = await getSession();
        if (!session) {
            throw new Error("User not authenticated");
        }

        const repository = await prisma.repository.findFirst({
            where: {
                id: data.repositoryId,
                userId: session.user.id,
            },
            select: { id: true },
        });

        if (!repository) {
            throw new Error("Repository not found");
        }

        const customPrompt = normalizeCustomPrompt(data.customPrompt, 2000);
        if (customPrompt) {
            const { canUseCustomRules } = await import("@/lib/billing.server");
            if (!(await canUseCustomRules(session.user.id))) {
                throw new Error("Custom rules are a Pro feature - upgrade to use them");
            }
        }
        const reviewIgnoreGlobs = normalizeReviewIgnoreGlobs(data.reviewIgnoreGlobs);

        const provider = data.aiProvider?.trim() || null;
        const model = data.aiModel?.trim() || null;

        // Validate against the live catalog instead of the static hardcoded list,
        // so models that moved in/out of the catalog are correctly reflected.
        if (provider || model) {
            const { getLiveCatalog } = await import("@/lib/ai-catalog");
            const liveCatalog = await getLiveCatalog();
            const liveProvider = liveCatalog.find((p) => p.id === provider);
            const liveModel = liveProvider?.models.find((m) => m.id === model);

            if (provider && !liveProvider) {
                throw new Error("The saved AI provider is no longer available. Refresh the catalog and pick a new provider.");
            }
            if (provider && model && !liveModel) {
                throw new Error("The saved AI model is no longer available on this provider. Refresh the catalog and pick a live model.");
            }
        }

        await prisma.repository.update({
            where: { id: repository.id },
            data: {
                reviewStyle: serializeRepoReviewModes(
                    normalizeRepoReviewModes(data.reviewModes || data.reviewStyle),
                ),
                memesEnabled: Boolean(data.memesEnabled),
                customPrompt,
                reviewIgnoreGlobs,
                aiProvider: provider,
                aiModel: provider ? model : null,
                ...(data.reviewMode ? { reviewMode: data.reviewMode } : {}),
            },
        });

        revalidatePath("/repositories", "page");
        revalidatePath("/settings", "page");
        return { success: true };
    } catch (error) {
        console.error("Error updating repository behavior settings:", error);
        throw error instanceof Error ? error : new Error("Failed to update repository behavior settings");
    }
}
