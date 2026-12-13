
import { prisma } from "@/lib/prisma";
import { inngest } from "./client";
import { getRepoFileContentsFromOctokit } from "@/module/github/github";
import { indexCodebase, deleteRepoVectors, queryCodebase } from "@/module/ai/lib/rag";
import { createLogger } from "@/lib/logger";
import { withTimeout } from "@/lib/with-timeout";
import { Prisma } from "@prisma/client";
import { Octokit } from "octokit";
import { checkPerPRReviewLimit, checkUsageLimit, incrementUsage, isSpecialLimitlessUser } from "@/lib/billing.server";
import { getHumorLines } from "@/lib/review-humor";
import { deriveReviewDecision, isReviewUnavailableError, resolveReviewEvent } from "@/module/ai/lib/review";
import { getAppBaseUrl, reviewIcon, reviewCategoryIcon, SEP } from "@/lib/review-icons";
import { buildReviewDescriptionReport, upsertReviewDescription } from "@/lib/review-description";
import { classifyMentionIntent } from "@/lib/mention-intent";
import { getMentionTag, stripMention } from "@/lib/mention";
import { generateTextWithFreeFallback } from "@/lib/ai-text-fallback";
import { sanitizeMermaidDiagram } from "@/lib/mermaid";
import { findCodeFix, isCodeSuggestion } from "@/lib/suggestion";
import {
    maybeSendReviewAlert,
    runReEngagementJob,
    runReviewDigestJob,
    runUsageWarningJob,
} from "@/lib/email";

type HumorScenario =
    | "success-clean"
    | "success-warning"
    | "success-critical"
    | "failure-auth"
    | "failure-model"
    | "failure-rate-limit"
    | "failure-generic"
    | "in-progress"
    | "quota-limit";
import {
    DEFAULT_REPO_BEHAVIOR_SETTINGS,
    getMentionModesInstruction,
    normalizeCustomPrompt,
    normalizeRepoReviewModes,
    normalizeRepoReviewStyle,
    type RepoBehaviorSettings,
} from "@/module/repository/lib/settings";

const l = createLogger("inngest-functions");
const MAX_FREE_PLAN_PR_COMMITS = 3;
const MAX_FREE_PLAN_PR_FILES = 100;
const PRISMA_MAX_RETRIES = 3;

const UPGRADE_CTA = `\n\n**Upgrades are temporarily disabled.** Email **dhananiansh01@gmail.com** for more reviews or an Enterprise plan.`;



function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientPrismaError(error: unknown): boolean {
    if (!error || typeof error !== "object") return false;
    const maybeCode = (error as { code?: string }).code;
    const message = (error as Error).message || "";

    if (maybeCode === "P1001" || maybeCode === "P1002" || maybeCode === "P1017") return true;
    return /(server has closed the connection|connection.*closed|can't reach database server|timed out)/i.test(message);
}

async function withPrismaRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
    let attempt = 0;

    while (attempt < PRISMA_MAX_RETRIES) {
        try {
            return await fn();
        } catch (error) {
            attempt += 1;
            if (!isTransientPrismaError(error) || attempt >= PRISMA_MAX_RETRIES) {
                throw error;
            }

            l.warn("Transient Prisma error, retrying", {
                label,
                attempt,
                maxRetries: PRISMA_MAX_RETRIES,
                error: (error as Error).message,
            });

            await sleep(250 * attempt);
        }
    }

    throw new Error(`Prisma retry exhausted for ${label}`);
}

function isTransientReviewError(message: string): boolean {
    return /(timeout|timed out|econnreset|etimedout|503|502|504|rate limit|temporar|try again|quota|429|resource[_ ]?exhausted|overloaded|no object generated|json parsing failed|failed to parse ai response)/i.test(
        message,
    );
}

/** Retry transient GitHub API failures (secondary rate limits, 5xx) with backoff. */
async function withGithubRetry<T>(label: string, fn: () => Promise<T>, attempts = 3): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
            return await fn();
        } catch (error) {
            lastError = error;
            const status = (error as { status?: number } | undefined)?.status;
            const retriable = !status || status === 403 || status === 429 || status >= 500;
            if (!retriable || attempt === attempts - 1) throw error;
            l.warn("GitHub API call failed; retrying", {
                label,
                attempt: attempt + 1,
                maxAttempts: attempts,
                status,
                error: error instanceof Error ? error.message : String(error),
            });
            await sleep(500 * (attempt + 1));
        }
    }
    throw lastError;
}

/**
 * Post or update a single operational comment (quota/failure). Uses a marker so
 * repeated webhook deliveries never spam the PR with duplicates.
 */
async function upsertOperationalComment(params: {
    octokit: Octokit;
    owner: string;
    repo: string;
    prNumber: number;
    marker: string;
    body: string;
}): Promise<void> {
    const { octokit, owner, repo, prNumber, marker, body } = params;
    const marked = `<!-- ${marker} -->\n${body}`;
    try {
        const comments = await withGithubRetry("list-operational-comments", () =>
            octokit.paginate(octokit.rest.issues.listComments, {
                owner,
                repo,
                issue_number: prNumber,
                per_page: 100,
            }),
        );
        const existing = comments.find((comment) => comment.body?.includes(`<!-- ${marker} -->`));
        if (existing) {
            if (existing.body === marked) return;
            await withGithubRetry("update-operational-comment", () =>
                octokit.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body: marked }),
            );
            return;
        }
    } catch (err) {
        l.warn("Could not look up existing operational comment; creating a new one", {
            owner, repo, prNumber, marker,
            error: err instanceof Error ? err.message : String(err),
        });
    }
    await withGithubRetry("create-operational-comment", () =>
        octokit.rest.issues.createComment({ owner, repo, issue_number: prNumber, body: marked }),
    );
}

async function buildProgressBody(
    status: string,
    behaviorSettings: RepoBehaviorSettings,
    humorDedupeKey: string,
    existingGifUrl: string | null,
    context?: { owner?: string; repo?: string; prNumber?: number; baseBranch?: string; headBranch?: string; headSha?: string; runId?: string; settingsPath?: string },
): Promise<{ body: string; gifUrl: string | null }> {
    let gifUrl = existingGifUrl;

    // Only generate meme on first call (when we don't have one yet)
    if (!gifUrl) {
        try {
            const humorLines = await getHumorLines(
                "in-progress",
                undefined,
                {
                    enabled: behaviorSettings.memesEnabled,
                    dedupeKey: humorDedupeKey,
                    reuseLastMeme: false,
                    reuseLastQuip: false,
                },
            );

            const gifLine = humorLines.find((line) => line.startsWith("![meme-"));
            if (gifLine) {
                const match = gifLine.match(/\((https?:\/\/[^)]+)\)/);
                if (match) {
                    gifUrl = match[1];
                }
            }
        } catch (humorErr) {
            l.warn("Meme generation failed; continuing without meme", {
                humorDedupeKey,
                error: humorErr instanceof Error ? humorErr.message : "Unknown error",
            });
        }
    }

    const runId =
        context?.runId ||
        `run_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    const reviewProfile = [
        behaviorSettings.reviewModes?.includes("professional")
            ? "PROFESSIONAL"
            : behaviorSettings.reviewModes?.includes("short")
                ? "SHORT"
                : "BALANCED",
    ].join("");

    const appBase = getAppBaseUrl();
    const settingsUrl = context?.settingsPath
        ? `${appBase}${context.settingsPath}`
        : `${appBase}/repositories`;

    const contextRows = [
        context?.owner && context?.repo ? `**Repository** ${SEP} \`${context.owner}/${context.repo}\`` : null,
        context?.baseBranch && context?.headBranch
            ? `**Branch** ${SEP} \`${context.headBranch}\` &rarr; \`${context.baseBranch}\``
            : null,
        context?.headSha ? `**Commit** ${SEP} \`${context.headSha.slice(0, 7)}\`` : null,
        context?.prNumber ? `**PR** ${SEP} #${context.prNumber}` : null,
        `**Review profile** ${SEP} ${reviewProfile}`,
        `**Layers** ${SEP} diff compression &middot; Pinecone RAG &middot; judge pass`,
        settingsUrl ? `**Settings** ${SEP} [Configure this repository](${settingsUrl})` : null,
    ].filter(Boolean);

    const runConfig = [
        "<details>",
        `<summary><strong>${reviewIcon("progress", "Configuration")} Run configuration</strong></summary>`,
        "",
        ...contextRows.map((row) => `- ${row}`),
        `- **Run ID** ${SEP} \`${runId}\``,
        "",
        "</details>",
    ].join("\n");

    const lines = [
        "<!-- codeturtle-review-progress -->",
        `## ${reviewIcon("turtle", "CodeTurtle")} CodeTurtle is reviewing this PR`,
        "",
        "<details open>",
        `<summary><strong>${reviewIcon("progress", "In progress")} In progress</strong></summary>`,
        "",
        `**Status** ${SEP} ${status.replace(/^Status:\s*/i, "")}`,
        "",
        gifUrl ? `![meme-in-progress](${gifUrl})\n` : "",
        "</details>",
        "",
        runConfig,
        "",
        "---",
        "",
        "*CodeTurtle runs a full-repo context pass: cloning, indexing, reading your diff, then judging what's worth flagging.*",
    ];

    return { body: lines.filter((l) => l !== undefined).join("\n"), gifUrl };
}

async function updateProgressComment(params: {
    owner: string;
    repo: string;
    prNumber: number;
    userId: string;
    commentId: number | null;
    status: string;
    behaviorSettings: RepoBehaviorSettings;
    humorDedupeKey: string;
    progressGifUrl: string | null;
    runId?: string;
    headSha?: string;
    baseBranch?: string;
    headBranch?: string;
}): Promise<void> {
    const { owner, repo, prNumber, userId, commentId, status, behaviorSettings, humorDedupeKey, progressGifUrl, runId, headSha, baseBranch, headBranch } = params;
    if (!commentId) return;
    let settingsPath: string | undefined;
    try {
        const dbRepo = await prisma.repository.findFirst({
            where: { owner, name: repo, userId },
            select: { id: true },
        });
        if (dbRepo?.id) settingsPath = `/repositories/${dbRepo.id}`;
    } catch {
        // fall back to the plain /repositories link
    }
    try {
        const octokit = await getPreferredOctokit(owner, repo, userId);
        const { body } = await buildProgressBody(status, behaviorSettings, humorDedupeKey, progressGifUrl, { owner, repo, prNumber, headSha, baseBranch, headBranch, runId, settingsPath });
        await withGithubRetry("update-progress-comment", () =>
            octokit.rest.issues.updateComment({
                owner,
                repo,
                comment_id: commentId,
                body,
            }),
        );
        l.info("Updated review progress comment", { owner, repo, prNumber, commentId, status });
    } catch (progressErr) {
        const reason = progressErr instanceof Error ? progressErr.message : String(progressErr);
        l.error("Failed to update progress comment - status will remain stale", progressErr as Error, {
            owner, repo, prNumber, commentId, status, reason,
        });
        try {
            const fallback = await getPreferredOctokit(owner, repo, userId);
            await fallback.rest.issues.updateComment({
                owner,
                repo,
                comment_id: commentId,
                body: `<!-- codeturtle-review-progress -->\n## ${reviewIcon("turtle", "CodeTurtle")} CodeTurtle is reviewing this PR\n\n**Status** ${SEP} Progress update failed: ${reason.slice(0, 200).replace(/\n/g, " ")}\n\n<sub>Run ${SEP} ${runId ?? ""}</sub>`,
            });
        } catch (fallbackErr) {
            l.error("Fallback marker write also failed", fallbackErr as Error, { owner, repo, prNumber, commentId });
        }
    }
}

async function getPreferredOctokit(owner: string, repo: string, userId: string): Promise<Octokit> {
    let installUrl = "https://github.com/apps/codeturtle-bot/installations/new";
    try {
        const { getInstallationOctokit, getGitHubAppInstallUrl } = await import("@/lib/github-app");
        installUrl = getGitHubAppInstallUrl();
        return await getInstallationOctokit(owner, repo);
    } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        throw new Error(
            `GitHub App auth failed for ${owner}/${repo}: ${reason}. ` +
            `Install the CodeTurtle GitHub App on this repository (${installUrl}) ` +
            "and ensure GITHUB_APP_PRIVATE_KEY (full PEM) and GITHUB_APP_ID are set in Vercel. " +
            "App auth is required so reviews post as the bot and can REQUEST_CHANGES on your PRs.",
        );
    }
}

async function getRepositoryBehaviorSettings(owner: string, repo: string, userId: string): Promise<RepoBehaviorSettings> {
    const repository = await withPrismaRetry("load-repository-behavior-settings", () =>
        prisma.repository.findFirst({
            where: { owner, name: repo, userId },
            select: { reviewStyle: true, memesEnabled: true, customPrompt: true, reviewMode: true },
        }),
    );

    if (!repository) {
        return DEFAULT_REPO_BEHAVIOR_SETTINGS;
    }

    return {
        reviewModes: normalizeRepoReviewModes(repository.reviewStyle),
        reviewStyle: normalizeRepoReviewStyle(repository.reviewStyle),
        memesEnabled: repository.memesEnabled ?? DEFAULT_REPO_BEHAVIOR_SETTINGS.memesEnabled,
        customPrompt: normalizeCustomPrompt(repository.customPrompt, 2000),
        reviewMode: (repository.reviewMode as "auto" | "ask" | undefined) ?? DEFAULT_REPO_BEHAVIOR_SETTINGS.reviewMode,
    };
}

type ReviewSuggestion = {
    file: string;
    title: string;
    description?: string;
    codeBefore?: string;
    codeAfter?: string;
};

function extractReviewSuggestions(files: Prisma.JsonValue | null): ReviewSuggestion[] {
    if (!files || typeof files !== "object" || Array.isArray(files)) {
        return [];
    }

    const record = files as Record<string, unknown>;
    const rawSuggestions = record.suggestions;
    if (!Array.isArray(rawSuggestions)) {
        return [];
    }

    return rawSuggestions
        .map((entry): ReviewSuggestion | null => {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
            const item = entry as Record<string, unknown>;
            if (typeof item.file !== "string" || typeof item.title !== "string") return null;

            return {
                file: item.file,
                title: item.title,
                description: typeof item.description === "string" ? item.description : undefined,
                codeBefore: typeof item.codeBefore === "string" ? item.codeBefore : undefined,
                codeAfter: typeof item.codeAfter === "string" ? item.codeAfter : undefined,
            };
        })
        .filter((entry): entry is ReviewSuggestion => Boolean(entry));
}

async function createPRFromLatestSuggestions(params: {
    owner: string;
    repo: string;
    prNumber: number;
    userId: string;
    octokit: Octokit;
}): Promise<{ body: string; success: boolean; scenario: "success-clean" | "success-warning" | "success-critical" }> {
    const { owner, repo, prNumber, userId, octokit } = params;

    const latestReview = await withPrismaRetry("load-latest-review-for-pr-command", () =>
        prisma.codeReview.findFirst({
            where: {
                userId,
                owner,
                repo,
                prNumber,
                status: "completed",
            },
            orderBy: { createdAt: "desc" },
            select: {
                id: true,
                sha: true,
                files: true,
                createdAt: true,
            },
        }),
    );

    if (!latestReview) {
        return {
            success: false,
            scenario: "success-warning",
            body: "I could not find a completed CodeTurtle review for this PR yet. Run a review first, then ask me again.",
        };
    }

    const suggestions = extractReviewSuggestions(latestReview.files as Prisma.JsonValue | null).filter(
        (item) => Boolean(item.codeAfter),
    );

    if (suggestions.length === 0) {
        return {
            success: false,
            scenario: "success-warning",
            body: "I found the latest review, but it has no `codeAfter` suggestion blocks I can safely apply.",
        };
    }

    const { data: pr } = await octokit.rest.pulls.get({
        owner,
        repo,
        pull_number: prNumber,
    });

    const repoFullName = `${owner}/${repo}`.toLowerCase();
    const headRepoFullName = pr.head.repo?.full_name?.toLowerCase() || "";
    if (headRepoFullName !== repoFullName) {
        return {
            success: false,
            scenario: "success-warning",
            body:
                "This PR comes from a fork branch, and I cannot safely open a fix PR against that head branch with current permissions.",
        };
    }

    if (latestReview.sha && pr.head.sha && latestReview.sha !== pr.head.sha) {
        return {
            success: false,
            scenario: "success-warning",
            body: [
                "Conflict check failed: the PR has new commits since the last review.",
                `Last reviewed SHA: \`${latestReview.sha}\``,
                `Current head SHA: \`${pr.head.sha}\``,
                "Please trigger a fresh review, then ask me to create the PR again.",
            ].join("\n"),
        };
    }

    const baseBranch = pr.head.ref;
    const branchName = `codeturtle/suggestions-${prNumber}-${Date.now().toString().slice(-6)}`;

    await octokit.rest.git.createRef({
        owner,
        repo,
        ref: `refs/heads/${branchName}`,
        sha: pr.head.sha,
    });

    const applied: string[] = [];
    const conflicts: string[] = [];

    for (const suggestion of suggestions) {
        if (!suggestion.codeAfter) continue;

        let existingSha: string | undefined;
        let currentContent = "";
        let fileExists = false;

        try {
            const { data: existingFile } = await octokit.rest.repos.getContent({
                owner,
                repo,
                path: suggestion.file,
                ref: branchName,
            });

            if (!Array.isArray(existingFile) && existingFile.type === "file") {
                fileExists = true;
                existingSha = existingFile.sha;
                currentContent = Buffer.from(existingFile.content || "", "base64").toString("utf-8");
            } else {
                conflicts.push(`${suggestion.file}: path is not a regular file.`);
                continue;
            }
        } catch (err) {
            const status = (err as { status?: number }).status;
            if (status !== 404) {
                conflicts.push(`${suggestion.file}: could not load current content.`);
                continue;
            }
        }

        if (fileExists && suggestion.codeBefore && !currentContent.includes(suggestion.codeBefore)) {
            conflicts.push(`${suggestion.file}: expected previous snippet was not found.`);
            continue;
        }

        if (fileExists && currentContent.trim() === suggestion.codeAfter.trim()) {
            conflicts.push(`${suggestion.file}: already matches suggested change.`);
            continue;
        }

        await octokit.rest.repos.createOrUpdateFileContents({
            owner,
            repo,
            path: suggestion.file,
            message: `codeturtle: apply suggestion - ${suggestion.title}`,
            content: Buffer.from(suggestion.codeAfter).toString("base64"),
            branch: branchName,
            ...(existingSha ? { sha: existingSha } : {}),
        });

        applied.push(`${suggestion.file}: ${suggestion.title}`);
    }

    if (applied.length === 0) {
        await octokit.rest.git.deleteRef({
            owner,
            repo,
            ref: `heads/${branchName}`,
        });

        return {
            success: false,
            scenario: "success-warning",
            body: [
                "I could not apply any suggestion cleanly after conflict checks.",
                conflicts.length > 0 ? `Conflicts:\n${conflicts.map((line) => `- ${line}`).join("\n")}` : "",
            ]
                .filter(Boolean)
                .join("\n"),
        };
    }

    const { data: newPr } = await octokit.rest.pulls.create({
        owner,
        repo,
        title: `CodeTurtle: apply suggestions for #${prNumber}`,
        head: branchName,
        base: baseBranch,
        body: [
            `Created from CodeTurtle suggestions on PR #${prNumber}.`,
            "",
            `Applied suggestions (${applied.length}):`,
            ...applied.map((line) => `- ${line}`),
            "",
            conflicts.length > 0 ? `Skipped due to conflicts (${conflicts.length}):` : "",
            ...conflicts.map((line) => `- ${line}`),
        ]
            .filter(Boolean)
            .join("\n"),
    });

    return {
        success: true,
        scenario: conflicts.length > 0 ? "success-warning" : "success-clean",
        body: [
            `Done. I created a fix PR from suggestions: ${newPr.html_url}`,
            `Base branch: \`${baseBranch}\``,
            `Applied: ${applied.length}`,
            conflicts.length > 0 ? `Skipped due to conflicts: ${conflicts.length}` : "No conflicts detected.",
        ].join("\n"),
    };
}

export const indexRepo = inngest.createFunction(
    { id: "index-repo", triggers: [{ event: "repository.connected" }] },

    async ({ event, step }) => {
        const { owner, repo, userId, fullReindex } = event.data;

        const files = await step.run("Fetch repository files", async () => {
            const octokit = await getPreferredOctokit(owner, repo, userId);
            return await getRepoFileContentsFromOctokit(octokit, repo, owner);
        })

        const result = await step.run("index-codebase", async () => {
            const dbRepo = await prisma.repository.findFirst({
                where: { owner, name: repo, userId },
            });
            if (!dbRepo) {
                throw new Error(`Repository ${owner}/${repo} not found in database`);
            }

            const repoId = dbRepo.id;

            if (fullReindex) {
                await deleteRepoVectors(repoId);
            }

            return await indexCodebase(repoId, files);
        })

        await step.run("Update repository status", async () => {
            await prisma.repository.updateMany({
                where: { owner, name: repo, userId },
                data: { updatedAt: new Date() },
            });
            l.info("Repository indexed successfully", { owner, repo, userId });
        })
    });


export const reindexRepo = inngest.createFunction(
    { id: "reindex-repo", triggers: [{ event: "repository.reindex" }] },

    async ({ event, step }) => {
        const { owner, repo, userId } = event.data;

        await step.run("Delete old vectors", async () => {
            const dbRepo = await prisma.repository.findFirst({
                where: { owner, name: repo, userId },
            });
            if (dbRepo) {
                await deleteRepoVectors(dbRepo.id);
            }
        });

        const files = await step.run("Fetch repository files", async () => {
            const octokit = await getPreferredOctokit(owner, repo, userId);
            return await getRepoFileContentsFromOctokit(octokit, repo, owner);
        })

        await step.run("index-codebase", async () => {
            const dbRepo = await prisma.repository.findFirst({
                where: { owner, name: repo, userId },
            });
            if (!dbRepo) {
                throw new Error(`Repository ${owner}/${repo} not found in database`);
            }
            return await indexCodebase(dbRepo.id, files);
        })
    });


export const processPREvent = inngest.createFunction(
    {
        id: "process-pr-event",
        retries: 3,
        // Supersede stale runs for the same PR (force-push storms must not fan
        // out multiple full reviews) and serialize the survivors.
        // "skip" drops the new arrival rather than cancelling the pipeline that
        // is already working, which avoids leaving stale progress comments mid-flight.
        concurrency: [{ key: "event.data.owner + '/' + event.data.repo + '#' + string(event.data.prNumber)", limit: 1 }],
        singleton: { key: "event.data.owner + '/' + event.data.repo + '#' + string(event.data.prNumber)", mode: "skip" },
        triggers: [{ event: "pull_request.opened" }],
    },

    async ({ event, step }) => {
        const { owner, repo, prNumber, userId, action, headSha } = event.data as {
            owner: string;
            repo: string;
            prNumber: number;
            userId: string;
            action: string;
            headSha?: string;
        };
        let progressCommentId: number | null = null;
        let processingReviewId: string | null = null;
        let checkRunId: number | null = null;
        let effectiveHeadSha: string | undefined;
        let progressGifUrl: string | null = null;
        let behaviorSettings: RepoBehaviorSettings = DEFAULT_REPO_BEHAVIOR_SETTINGS;
        const reviewRunId = `review_${owner}_${repo}_${prNumber}_${Date.now().toString(36).slice(-4)}`;
        const humorDedupeKey = `review:${owner}/${repo}#${prNumber}`;

        try {
            behaviorSettings = await step.run("Load repository behavior settings", async () => {
                return getRepositoryBehaviorSettings(owner, repo, userId);
            });

            // Ask mode post-check bypass: user manually confirmed, run the review.
            if (
                behaviorSettings.reviewMode === "ask" &&
                action !== "review_confirmed" &&
                action !== "mention_rereview"
            ) {
                await step.run("Post awaiting-confirmation comment", async () => {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const headShaShort = headSha?.slice(0, 7);
                    await octokit.rest.issues.createComment({
                        owner,
                        repo,
                        issue_number: prNumber,
                        body: [
                            `## ${reviewIcon("turtle", "CodeTurtle")} CodeTurtle is waiting for your go-ahead`,
                            "",
                            `I can review this PR on commit <code>${headShaShort ?? "latest commit"}</code>.`,
                            "",
                            "If you'd like a review, reply or edit this comment to check the box below - I'll get started right away.",
                            "",
                            "<details open>",
                            "<summary><strong>Want CodeTurtle to review this PR?</strong></summary>",
                            "",
                            "- [ ] **Yes, review this PR**",
                            "- [ ] **Not now - skip CodeTurtle on this PR**",
                            "",
                            "_To change this permanently: Settings &rarr; this repository &rarr; Review mode &rarr; Auto._",
                            "",
                            "</details>",
                        ].join("\n"),
                    });
                });
                l.info("Posted awaiting-confirmation comment; skipping auto-review (ask mode)", { owner, repo, prNumber, action, headSha });
                return { skipped: true, reason: "awaiting_confirmation", reviewMode: "ask" };
            }

            const usage = await step.run("Check monthly usage limit", async () => {
                return await checkUsageLimit(userId);
            });

            if (!usage.allowed) {
                await step.run("Post monthly limit comment", async () => {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const used = Math.min(usage.used, usage.limit);
                    await upsertOperationalComment({
                        octokit,
                        owner,
                        repo,
                        prNumber,
                        marker: "codeturtle-quota-monthly",
                        body: [
                            `## ${reviewIcon("limit", "Limit")} CodeTurtle review limit reached`,
                            "",
                            `This workspace has used **${used}/${usage.limit}** reviews this month, so no review was run on this PR. No code-quality judgement was made.`,
                            "",
                            "The limit resets at the start of next month.",
                            UPGRADE_CTA,
                        ].join("\n"),
                    });
                });
                l.warn("Monthly review limit reached; skipping PR review", { owner, repo, prNumber, userId, action, usage });
                return { skipped: true, reason: "monthly_limit_reached", usage };
            }

            const perPrUsage = await step.run("Check per-PR usage limit", async () => {
                return await checkPerPRReviewLimit({ userId, owner, repo, prNumber });
            });

            if (!perPrUsage.allowed) {
                await step.run("Post per-PR limit comment", async () => {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const used = Math.min(perPrUsage.used, perPrUsage.limit);
                    await upsertOperationalComment({
                        octokit,
                        owner,
                        repo,
                        prNumber,
                        marker: "codeturtle-quota-per-pr",
                        body: [
                            `## ${reviewIcon("limit", "Limit")} Per-PR review limit reached`,
                            "",
                            `This PR has used **${used}/${perPrUsage.limit}** reviews allowed by your plan this month, so no further review was run. No code-quality judgement was made.`,
                            "",
                            "Push a new commit or wait for the monthly reset to request another review.",
                            UPGRADE_CTA,
                        ].join("\n"),
                    });
                });
                l.warn("Per-PR review limit reached; skipping PR review", { owner, repo, prNumber, userId, action, perPrUsage });
                return { skipped: true, reason: "per_pr_limit_reached", perPrUsage };
            }

            const commitPolicy = await step.run("Check free plan commit policy", async () => {
                const specialLimitless = await isSpecialLimitlessUser(userId);
                if (specialLimitless) {
                    return { allowed: true, commits: 0, headSha: headSha || null };
                }

                const subscription = await prisma.subscription.findUnique({
                    where: { userId },
                    select: { plan: true },
                });

                if ((subscription?.plan || "free") !== "free") {
                    return { allowed: true, commits: 0, headSha: headSha || null };
                }

                const octokit = await getPreferredOctokit(owner, repo, userId);
                const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
                const commits = pr.commits || 0;
                return { allowed: commits <= MAX_FREE_PLAN_PR_COMMITS, commits, headSha: pr.head.sha || null };
            });

            // Free plan: don't burn tokens on huge diffs. Large PRs are where
            // reviews produce noise anyway, so we bail out with pointers to Pro.
            const diffGuard = await step.run("Check diff size policy", async () => {
                const specialLimitless = await isSpecialLimitlessUser(userId);
                if (specialLimitless) {
                    return { allowed: true, changedFiles: 0 };
                }
                const subscription = await prisma.subscription.findUnique({
                    where: { userId },
                    select: { plan: true },
                });
                if ((subscription?.plan || "free") !== "free") {
                    return { allowed: true, changedFiles: 0 };
                }
                const octokit = await getPreferredOctokit(owner, repo, userId);
                const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
                const changedFiles = pr.changed_files ?? 0;
                return { allowed: changedFiles <= MAX_FREE_PLAN_PR_FILES, changedFiles };
            });

            if (!diffGuard.allowed) {
                await step.run("Post too-many-files comment", async () => {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    await upsertOperationalComment({
                        octokit,
                        owner,
                        repo,
                        prNumber,
                        marker: "codeturtle-limit-files",
                        body: [
                            `## ${reviewIcon("limit", "Limit")} PR too large for the Free plan`,
                            "",
                            `This PR changes **${diffGuard.changedFiles} files**, above the Free plan limit of ${MAX_FREE_PLAN_PR_FILES}. No review was run, so no code-quality judgement was made.`,
                            "",
                            "Split the change into smaller PRs to get a review.",
                            UPGRADE_CTA,
                        ].join("\n"),
                    });
                });

                l.warn("PR exceeds free plan file limit; skipping review", {
                    owner,
                    repo,
                    prNumber,
                    userId,
                    action,
                    changedFiles: diffGuard.changedFiles,
                });
                return { skipped: true, reason: "too_many_files", changedFiles: diffGuard.changedFiles };
            }

            effectiveHeadSha = headSha || commitPolicy.headSha || undefined;
            if (!effectiveHeadSha) {
                effectiveHeadSha = await step.run("Load PR head SHA", async () => {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
                    return pr.head.sha ?? undefined;
                });
            }

            if (!commitPolicy.allowed) {
                await step.run("Post free plan commit policy comment", async () => {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    await upsertOperationalComment({
                        octokit,
                        owner,
                        repo,
                        prNumber,
                        marker: "codeturtle-limit-commits",
                        body: [
                            `## ${reviewIcon("limit", "Limit")} PR commit count above the Free plan limit`,
                            "",
                            `This PR has **${commitPolicy.commits} commits**, above the Free plan limit of ${MAX_FREE_PLAN_PR_COMMITS}. No review was run, so no code-quality judgement was made.`,
                            "",
                            "Squash the commits or split the PR, then push again.",
                            UPGRADE_CTA,
                        ].join("\n"),
                    });
                });

                l.warn("Free plan commit policy blocked PR review", {
                    owner,
                    repo,
                    prNumber,
                    userId,
                    action,
                    commits: commitPolicy.commits,
                });

                return { skipped: true, reason: "free_commit_limit_exceeded", commits: commitPolicy.commits };
            }

            // An explicit `@codeturtle-dev re-review` (env `CODETURTLE_MENTION`, not hardcoded @codeturtle) must run even when this exact
            // commit was already reviewed; the lock step reuses that record.
            if (effectiveHeadSha && action !== "mention_rereview") {
                const existingCompletedReviewForSha = await step.run("Check completed duplicate review for same head SHA", async () => {
                    return withPrismaRetry("find-completed-duplicate-review-by-sha", () =>
                        prisma.codeReview.findFirst({
                            where: {
                                userId,
                                owner,
                                repo,
                                prNumber,
                                sha: effectiveHeadSha,
                                status: "completed",
                            },
                            select: { id: true },
                        }),
                    );
                });

                if (existingCompletedReviewForSha) {
                    l.info("Skipping duplicate review for same PR head SHA", {
                        owner,
                        repo,
                        prNumber,
                        userId,
                        headSha: effectiveHeadSha,
                        existingReviewId: existingCompletedReviewForSha.id,
                    });
                    return { skipped: true, reason: "already_reviewed_sha", headSha: effectiveHeadSha };
                }

                const activeCutoff = new Date(Date.now() - 30 * 60 * 1000);
                const inFlightReviewForSha = await step.run("Check in-flight duplicate review for same head SHA", async () => {
                    return withPrismaRetry("find-inflight-duplicate-review-by-sha", () =>
                        prisma.codeReview.findFirst({
                            where: {
                                userId,
                                owner,
                                repo,
                                prNumber,
                                sha: effectiveHeadSha,
                                status: { in: ["pending", "processing"] },
                                createdAt: { gte: activeCutoff },
                            },
                            select: { id: true, status: true },
                        }),
                    );
                });

                if (inFlightReviewForSha) {
                    l.info("Skipping duplicate review because an in-flight review already exists for SHA", {
                        owner,
                        repo,
                        prNumber,
                        userId,
                        headSha: effectiveHeadSha,
                        existingReviewId: inFlightReviewForSha.id,
                        status: inFlightReviewForSha.status,
                    });
                    return { skipped: true, reason: "review_in_flight_for_sha", headSha: effectiveHeadSha };
                }
            }

            processingReviewId = await step.run("Create processing review lock", async () => {
                const dbRepo = await withPrismaRetry("load-repository-for-processing-lock", () =>
                    prisma.repository.findFirst({
                        where: { owner, name: repo, userId },
                        select: { id: true },
                    }),
                );
                if (!dbRepo) {
                    throw new Error(`Repository ${owner}/${repo} is not connected for user ${userId}.`);
                }

                try {
                    if (action === "mention_rereview" && effectiveHeadSha) {
                        const existing = await withPrismaRetry("find-review-to-refresh", () =>
                            prisma.codeReview.findFirst({
                                where: { userId, owner, repo, prNumber, sha: effectiveHeadSha },
                                orderBy: { createdAt: "desc" },
                                select: { id: true },
                            }),
                        );
                        if (existing) {
                            await withPrismaRetry("reuse-review-lock", () =>
                                prisma.codeReview.update({
                                    where: { id: existing.id },
                                    data: { status: "processing", summary: "Review in progress..." },
                                }),
                            );
                            return existing.id;
                        }
                    }
                    const created = await withPrismaRetry("create-processing-code-review", () =>
                        prisma.codeReview.create({
                            data: {
                                userId,
                                owner,
                                repo,
                                prNumber,
                                repositoryId: dbRepo.id,
                                sha: effectiveHeadSha,
                                status: "processing",
                                summary: "Review in progress...",
                            },
                            select: { id: true },
                        }),
                    );
                    return created.id;
                } catch (createErr) {
                    // Unique index on (userId, owner, repo, prNumber, sha) is the final
                    // arbiter for idempotency. A P2002 means the review was already claimed.
                    const code = (createErr as { code?: string })?.code;
                    if (code === "P2002") {
                        l.info("Duplicate processing lock rejected by unique index", {
                            owner, repo, prNumber, userId, effectiveHeadSha,
                        });
                        return null;
                    }
                    throw createErr;
                }
            });

            // Unique index on (userId, owner, repo, prNumber, sha) only lets ONE run
            // proceed. P2002 inside the previous step means this PR+SHA was already
            // claimed by a concurrent Inngest run - bail before touching GitHub so
            // no duplicate progress comment / check run / review is produced.
            if (processingReviewId === null) {
                l.info("PR+SHA already claimed by another review run; skipping this one", {
                    owner,
                    repo,
                    prNumber,
                    userId,
                    headSha: effectiveHeadSha,
                });
                return { skipped: true, reason: "duplicate_processing_lock", headSha: effectiveHeadSha };
            }

            // Create a GitHub Check Run so the review appears as a required status
            // on the PR head commit. INNGEST only blocks the won-process replay, not
            // the App identity - and the Checks API gives us the green/red/yellow icon.
            checkRunId = await step.run("Create GitHub check run", async () => {
                const headSha = effectiveHeadSha;
                if (!headSha) return null;
                const octokit = await getPreferredOctokit(owner, repo, userId);
                try {
                    const { data: checkRun } = await withGithubRetry("create-check-run", () =>
                        octokit.rest.checks.create({
                            owner,
                            repo,
                            name: "CodeTurtle Review",
                            head_sha: headSha,
                            status: "in_progress",
                            started_at: new Date().toISOString(),
                            output: {
                                title: "CodeTurtle review in progress",
                                summary: "Review in progress. This check completes when the review is published.",
                            },
                        }),
                    );
                    // GitHub check-run IDs exceed 32-bit Int, so the ID is kept
                    // in memory for this run instead of written to the Int column.
                    return checkRun.id;
                } catch (err) {
                    l.warn("Failed to create GitHub check run; review will post without check status", {
                        owner, repo, prNumber,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                    return null;
                }
            });

            const progress = await step.run("Post review in progress comment", async () => {
                const octokit = await getPreferredOctokit(owner, repo, userId);

                // Reuse an existing progress comment if one exists on this PR so
                // repeated runs don't pile up duplicate banners across re-opens/syncs.
                const existing = await octokit.rest.issues.listComments({
                    owner,
                    repo,
                    issue_number: prNumber,
                    per_page: 50,
                });
                const marker = "<!-- codeturtle-review-progress -->";
                const existingProgress = existing.data.find(
                    (c) => typeof c.body === "string" && c.body.includes(marker) && c.user?.type === "Bot",
                );

                // Generate initial comment with meme GIF
                const { body, gifUrl } = await buildProgressBody(
                    "Review in progress...",
                    behaviorSettings,
                    humorDedupeKey,
                    null,
                    { owner, repo, prNumber, headSha: headSha || effectiveHeadSha, runId: reviewRunId },
                );

                if (existingProgress) {
                    await octokit.rest.issues.updateComment({
                        owner,
                        repo,
                        comment_id: existingProgress.id,
                        body,
                    });
                    l.info("Reused existing review progress comment", { owner, repo, prNumber, commentId: existingProgress.id });
                    return { gifUrl, commentId: existingProgress.id as number };
                }

                const { data: comment } = await octokit.rest.issues.createComment({
                    owner,
                    repo,
                    issue_number: prNumber,
                    body,
                });
                l.info("Posted review in progress comment", { owner, repo, prNumber, commentId: comment.id, gifUrl });
                return { gifUrl, commentId: comment.id as number };
            });
            progressGifUrl = progress.gifUrl;
            progressCommentId = progress.commentId;

            await step.run("Update progress: fetch context", async () => {
                await updateProgressComment({
                    owner,
                    repo,
                    prNumber,
                    userId,
                    commentId: progressCommentId,
                    status: "Status: Fetching PR data and related code context...",
                    behaviorSettings,
                    humorDedupeKey,
                    progressGifUrl,
                    runId: reviewRunId,
                    headSha: headSha || effectiveHeadSha,
                });
            });

            await step.run("Update progress: generate review", async () => {
                await updateProgressComment({
                    owner,
                    repo,
                    prNumber,
                    userId,
                    commentId: progressCommentId,
                    status: "Status: Generating review...",
                    behaviorSettings,
                    humorDedupeKey,
                    progressGifUrl,
                    runId: reviewRunId,
                    headSha: headSha || effectiveHeadSha,
                });
            });

            const review = await step.run("Generate PR review", async () => {
                const { generateCodeReview } = await import("@/module/ai/lib/review");
                return await withTimeout(
                    () => generateCodeReview({ owner, repo, prNumber, userId, headSha: headSha || effectiveHeadSha }),
                    5 * 60 * 1000,
                    "generateCodeReview",
                );
            })

            await step.run("Update progress: review generated", async () => {
                await updateProgressComment({
                    owner,
                    repo,
                    prNumber,
                    userId,
                    commentId: progressCommentId,
                    status: "Status: Review generated - preparing to post to GitHub...",
                    behaviorSettings,
                    humorDedupeKey,
                    progressGifUrl,
                    runId: reviewRunId,
                    headSha: headSha || effectiveHeadSha,
                });
            });

            await step.run("Post review to GitHub PR", async () => {
                const octokit = await getPreferredOctokit(owner, repo, userId);

                await updateProgressComment({
                    owner,
                    repo,
                    prNumber,
                    userId,
                    commentId: progressCommentId,
                    status: "Status: Posting review to GitHub...",
                    behaviorSettings,
                    humorDedupeKey,
                    progressGifUrl,
                    runId: reviewRunId,
                    headSha: headSha || effectiveHeadSha,
                });

                const reviewComments: Array<{ path: string; line: number; body: string }> = [];

                for (const issue of review.issues) {
                    if (issue.file && issue.line) {
                        const exactFix = findCodeFix(review.suggestions, issue.file);
                        const codeFix = exactFix || (isCodeSuggestion(issue.suggestion) ? issue.suggestion.trim() : null);

                        const hasDescription = issue.description && issue.description !== "No description provided.";
                        const body = [
                            `**${issue.severity === "critical" ? "Critical" : issue.severity === "warning" ? "Warning" : "Info"}: ${issue.title}**`,
                            `**Severity:** ${issue.severity} ${SEP} \`${issue.file}:L${issue.line}\``,
                            "",
                            hasDescription ? issue.description : "",
                            hasDescription ? "" : (issue.suggestion && issue.suggestion !== "No suggestion provided." ? issue.suggestion : ""),
                            "",
                            hasDescription && (codeFix || (issue.suggestion && issue.suggestion !== "No suggestion provided."))
                                ? [
                                      exactFix ? "**Suggested change:**" : "**Suggested fix:**",
                                      "",
                                      codeFix
                                          ? ["```suggestion", codeFix, "```"].join("\n")
                                          : issue.suggestion.trim().split("\n").map((line) => `> ${line}`).join("\n"),
                                  ].join("\n")
                                : "",
                        ]
                            .filter(Boolean)
                            .join("\n");

                        reviewComments.push({
                            path: issue.file,
                            line: issue.line,
                            body,
                        });
                    }
                }

                const decision = deriveReviewDecision(review);
                const prAuthor = await octokit.rest.pulls
                    .get({ owner, repo, pull_number: prNumber })
                    .then((response) => response.data.user?.login ?? null)
                    .catch(() => null);
                const reviewEvent = resolveReviewEvent(decision.event, prAuthor);
                if (reviewEvent !== decision.event) {
                    l.info("Downgraded REQUEST_CHANGES to COMMENT on CodeTurtle-authored PR", {
                        owner, repo, prNumber, author: prAuthor,
                    });
                }

                const sevIconName: Record<string, "severity-critical" | "warning" | "info"> = { critical: "severity-critical", warning: "warning", info: "info" };
                const sevLabel: Record<string, string> = { critical: "Critical", warning: "Warning", info: "Info" };

                const section = (title: string, content: string, open = false) =>
                    `<details${open ? " open" : ""}>\n<summary><strong>${title}</strong></summary>\n\n${content}\n\n</details>`;

                const prBody = [
                    `## ${reviewIcon("turtle", "CodeTurtle")} CodeTurtle Review`,
                    "",
                    "| | |",
                    "| :- | :- |",
                    `| **Score** | ${reviewIcon("code-quality", "Score", 22)} **${review.overallScore}/10** |`,
                    `| **Reviewer** | ${reviewIcon("turtle", "Reviewer", 22)} \`${review.reviewerProvider}/${review.reviewerModel}\` |`,
                    `| **Event** | ${reviewEvent === "REQUEST_CHANGES" ? `${reviewIcon("warning", "Changes requested", 22)} Changes requested` : `${reviewIcon("check", "Comment", 22)} Comment`} |`,
                    `| **Issues** | ${reviewIcon("bug", "Issues", 22)} ${review.issues.length} |`,
                    `| **Suggestions** | ${reviewIcon("autofix", "Suggestions", 22)} ${review.suggestions.length} |`,
                    `| **Positives** | ${reviewIcon("positive", "Positives", 22)} ${review.positives.length} |`,
                    "",
                    `### ${reviewIcon("summary", "Summary")} Summary`,
                    "",
                    review.summary,
                    "",
                    review.issues.length > 0
                        ? section(`${reviewIcon("bug", "Issues")} Issues (${review.issues.length})`,
                            review.issues.map((i) => {
                                const iconName = sevIconName[i.severity] || "info";
                                const sevIcon = reviewIcon(iconName, sevLabel[i.severity] || "Info", 20);
                                const categoryIcon = reviewCategoryIcon(`${i.title} ${i.description} ${i.file}`, 20);
                                const label = sevLabel[i.severity] || "Info";
                                const hasDescription = i.description && i.description !== "No description provided.";
                                const exactFix = findCodeFix(review.suggestions, i.file);
                                const codeFix = exactFix || (isCodeSuggestion(i.suggestion) ? i.suggestion.trim() : null);
                                const suggestionBlock =
                                    hasDescription && (codeFix || (i.suggestion && i.suggestion !== "No suggestion provided."))
                                        ? [
                                            "<details>",
                                            `<summary>${exactFix ? "Suggested change" : "Suggested fix"}</summary>`,
                                            "",
                                            codeFix
                                                ? ["```suggestion", codeFix, "```"].join("\n")
                                                : ["> " + i.suggestion.trim().split("\n").join("\n> ")].join("\n"),
                                            "",
                                            "</details>",
                                        ].join("\n")
                                        : "";
                                return [
                                    `#### ${sevIcon} ${categoryIcon} ${i.title} ${SEP} \`${i.file}\`${i.line ? `:L${i.line}` : ""} ${SEP} **${label}**`,
                                    "",
                                    hasDescription ? i.description : (i.suggestion && i.suggestion !== "No suggestion provided." ? i.suggestion : ""),
                                    "",
                                    suggestionBlock,
                                ].filter(Boolean).join("\n");
                            }).join("\n\n---\n\n"),
                        )
                        : "",
                    "",
                    review.suggestions.length > 0
                        ? section(`${reviewIcon("autofix", "Suggestions")} Suggestions (${review.suggestions.length})`,
                            review.suggestions.map((s) => [
                                `#### ${s.title} ${SEP} \`${s.file}\``,
                                "",
                                s.description,
                                s.codeAfter ? [
                                    "",
                                    "<details>",
                                    "<summary>Proposed change</summary>",
                                    "",
                                    "```diff",
                                    `-${(s.codeBefore ?? "").split("\n").join("\n-")}`,
                                    `+${s.codeAfter.split("\n").join("\n+")}`,
                                    "```",
                                    "",
                                    "</details>",
                                ].join("\n") : "",
                            ].filter(Boolean).join("\n")).join("\n\n---\n\n"),
                        )
                        : "",
                    "",
                    review.positives.length > 0
                        ? section(`${reviewIcon("positive", "Positives")} Positives (${review.positives.length})`,
                            [
                                "",
                                ...review.positives.map((p) => `- ${p}`),
                            ].join("\n"),
                        )
                        : "",
                    "",
                    review.architectureNotes
                        ? section(`${reviewIcon("architecture", "Architecture")} Architecture Notes`, review.architectureNotes, true)
                        : "",
                    "",
                    review.diagram
                        ? section(`${reviewIcon("diagram", "Diagram")} Data Flow Diagram`, [
                            "```mermaid",
                            review.diagram.trim(),
                            "```",
                        ].join("\n"))
                        : "",
                    "",
                    "---",
                    "",
                    `**Reply** with \`${getMentionTag()}\` to ask follow-up questions, or ask me to generate a fix PR with actual applied changes.`,
                ].filter(Boolean).join("\n");

                if (reviewComments.length > 0) {
                    try {
                        await octokit.rest.pulls.createReview({
                            owner,
                            repo,
                            pull_number: prNumber,
                            body: prBody,
                            event: reviewEvent,
                            comments: reviewComments,
                        });
                        l.info("PR review posted to GitHub", { owner, repo, prNumber, comments: reviewComments.length, event: reviewEvent });
                    } catch (reviewErr) {
                        const reviewErrorMessage = reviewErr instanceof Error ? reviewErr.message : "Unknown error";
                        const reviewErrorStatus = (reviewErr as { status?: number } | undefined)?.status;
                        const lineResolutionError =
                            reviewErrorStatus === 422 && /line could not be resolved|unprocessable entity/i.test(reviewErrorMessage);

                        if (!lineResolutionError) {
                            throw reviewErr;
                        }

                        l.warn("Inline review comments could not be resolved; posting summary review only", {
                            owner,
                            repo,
                            prNumber,
                            commentsAttempted: reviewComments.length,
                            error: reviewErrorMessage,
                        });

                        await octokit.rest.pulls.createReview({
                            owner,
                            repo,
                            pull_number: prNumber,
                            body: [
                                prBody,
                                "",
                                "_Note: Inline comments were skipped because GitHub could not resolve one or more line positions in the current PR diff._",
                            ].join("\n"),
                            event: reviewEvent,
                        });
                    }
                } else {
                    await octokit.rest.issues.createComment({
                        owner,
                        repo,
                        issue_number: prNumber,
                        body: prBody,
                    });
                    l.info("PR review posted as issue comment (no line-specific comments)", { owner, repo, prNumber });
                }

            })

            await step.run("Store review", async () => {
                // Resolve PR title/URL so the record carries accurate metadata
                // (shown in Analytics & the Reviews feed)
                let prTitle: string | null = null;
                let prUrl: string | null = null;
                try {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const { data: prMeta } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
                    prTitle = prMeta?.title?.trim() || null;
                    prUrl = prMeta?.html_url || null;
                } catch (prMetaErr) {
                    l.warn("Could not fetch PR metadata for storing; leaving title/url empty", {
                        owner, repo, prNumber,
                        error: prMetaErr instanceof Error ? prMetaErr.message : "Unknown error",
                    });
                }
                if (processingReviewId) {
                    const lockId = processingReviewId;
                    await withPrismaRetry("update-processing-code-review", () =>
                        prisma.codeReview.update({
                            where: { id: lockId },
                            data: {
                                summary: review.summary,
                                prTitle,
                                prUrl,
                                files: {
                                    issues: review.issues,
                                    suggestions: review.suggestions,
                                    overallScore: review.overallScore,
                                    positives: review.positives,
                                    architectureNotes: review.architectureNotes,
                                    diagram: review.diagram,
                                } satisfies Prisma.InputJsonValue,
                                status: "completed",
                            },
                        }),
                    );
                } else {
                    const dbRepo = await withPrismaRetry("load-repository-for-store", () =>
                        prisma.repository.findFirst({
                            where: { owner, name: repo, userId },
                            select: { id: true },
                        }),
                    );
                    if (!dbRepo) {
                        throw new Error(`Repository ${owner}/${repo} is not connected for user ${userId}.`);
                    }
                    await withPrismaRetry("create-code-review-without-lock", () =>
                        prisma.codeReview.create({
                            data: {
                                userId,
                                owner,
                                repo,
                                prNumber,
                                repositoryId: dbRepo.id,
                                sha: effectiveHeadSha,
                                summary: review.summary,
                                prTitle,
                                prUrl,
                                files: {
                                    issues: review.issues,
                                    suggestions: review.suggestions,
                                    overallScore: review.overallScore,
                                    positives: review.positives,
                                    architectureNotes: review.architectureNotes,
                                    diagram: review.diagram,
                                } satisfies Prisma.InputJsonValue,
                                status: "completed",
                            },
                        }),
                    );
                }
                await withPrismaRetry("increment-usage", () => incrementUsage(userId));
                l.info("PR review stored", { owner, repo, prNumber, score: review.overallScore });

                // Immediate email alert only when the review needs attention.
                // Routine reviews are batched into the daily digest instead, so
                // this never becomes a per-PR spam stream. Email failures must
                // never fail the review itself.
                try {
                    await maybeSendReviewAlert({
                        userId,
                        item: {
                            owner,
                            repo,
                            prNumber,
                            prTitle,
                            prUrl,
                            score: review.overallScore,
                            issueCount: review.issues.length,
                            criticalCount: review.issues.filter((issue) => issue.severity === "critical").length,
                            status: "completed",
                        },
                        reviewEvent: deriveReviewDecision(review).event,
                    });
                } catch (emailErr) {
                    l.warn("Review alert email failed", {
                        owner,
                        repo,
                        prNumber,
                        error: emailErr instanceof Error ? emailErr.message : "Unknown error",
                    });
                }
            })

            // Keep the PR description's managed review-report block in sync with
            // the latest review. The author's own text is never overwritten.
            await step.run("Update PR description with review report", async () => {
                try {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const { data: pr } = await withGithubRetry("get-pr-for-description", () =>
                        octokit.rest.pulls.get({ owner, repo, pull_number: prNumber }),
                    );
                    const report = buildReviewDescriptionReport({
                        overallScore: review.overallScore,
                        event: deriveReviewDecision(review).event,
                        reviewerProvider: review.reviewerProvider,
                        reviewerModel: review.reviewerModel,
                        summary: review.summary,
                        issues: review.issues,
                        suggestions: review.suggestions,
                        positives: review.positives,
                        architectureNotes: review.architectureNotes,
                        diagram: review.diagram,
                        runId: reviewRunId,
                    });
                    const nextBody = upsertReviewDescription(pr.body, report);
                    if (nextBody === (pr.body || "")) return;
                    await withGithubRetry("update-pr-description", () =>
                        octokit.rest.pulls.update({ owner, repo, pull_number: prNumber, body: nextBody }),
                    );
                    l.info("Updated PR description with review report", { owner, repo, prNumber, runId: reviewRunId });
                } catch (err) {
                    l.warn("Could not update PR description with review report", {
                        owner, repo, prNumber,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                }
            });

            // Mark the progress comment in a terminal state so it doesn't stay "In progress" forever
            await step.run("Mark progress comment complete", async () => {
                if (!progressCommentId) return;
                const terminalCommentId = progressCommentId;
                try {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const noFindings = review.issues.length === 0 && review.suggestions.length === 0;
                    const body = [
                        `${reviewIcon("check", "Complete")} CodeTurtle review complete${noFindings ? " (no findings)" : ""}`,
                        "",
                        `**Score:** **${review.overallScore}/10** ${SEP} **${review.issues.length}** issue${review.issues.length === 1 ? "" : "s"} ${SEP} **${review.suggestions.length}** suggestion${review.suggestions.length === 1 ? "" : "s"}`,
                        "",
                        noFindings
                            ? "No issues were selected by the configured model. Consider a stronger model if this change should have findings."
                            : "See the full review comment for details.",
                        "",
                        `<sub>Run ${SEP} ${reviewRunId}</sub>`,
                    ].join("\n");
                    await withGithubRetry("mark-progress-complete", () =>
                        octokit.rest.issues.updateComment({
                            owner,
                            repo,
                            comment_id: terminalCommentId,
                            body,
                        }),
                    );
                } catch (err) {
                    l.warn("Failed to mark progress comment complete", {
                        owner, repo, prNumber,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                }
            });

            // Complete the GitHub check run with conclusion derived from the review.
            await step.run("Complete GitHub check run", async () => {
                if (!checkRunId) return;
                try {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    const decision = deriveReviewDecision(review);
                    const hasCritical = decision.hasCritical;
                    // "failure" when the review requests changes so a required status
                    // check can block merge until issues are addressed. "success" for a
                    // completed, non-blocking review (including informational findings).
                    const conclusion: "success" | "neutral" | "failure" =
                        decision.event === "REQUEST_CHANGES" ? "failure" : "success";

                    const annotations: Array<{
                        path: string;
                        start_line: number;
                        end_line: number;
                        annotation_level: "notice" | "warning" | "failure";
                        message: string;
                        title?: string;
                    }> = [];

                    for (const issue of review.issues.slice(0, 50)) {
                        const line = typeof issue.line === "number" ? Math.max(1, Math.trunc(issue.line)) : 1;
                        annotations.push({
                            path: issue.file || "unknown",
                            start_line: line,
                            end_line: line,
                            annotation_level: issue.severity === "critical" ? "failure" : issue.severity === "warning" ? "warning" : "notice",
                            title: issue.title.slice(0, 255),
                            message: (issue.description || issue.title).slice(0, 64000),
                        });
                    }

                    const tail = review.suggestions.slice(0, 25);
                    for (const suggestion of tail) {
                        annotations.push({
                            path: suggestion.file || "unknown",
                            start_line: 1,
                            end_line: 1,
                            annotation_level: "notice",
                            title: `Suggestion: ${suggestion.title}`.slice(0, 255),
                            message: suggestion.description.slice(0, 64000),
                        });
                    }

                    // GitHub rejects annotations whose paths are not in the PR diff
                    // (and occasionally rejects large annotation sets). Degrade the
                    // payload instead of leaving the check stuck "in_progress".
                    const payload = {
                        owner,
                        repo,
                        check_run_id: checkRunId as number,
                        status: "completed" as const,
                        conclusion,
                        completed_at: new Date().toISOString(),
                    };
                    const outputs = [
                        {
                            title: `CodeTurtle review: ${review.overallScore}/10${hasCritical ? " - critical issues found" : ""}`,
                            summary: review.summary.slice(0, 60000),
                            annotations: annotations.length > 0 ? annotations : undefined,
                        },
                        {
                            title: `CodeTurtle review: ${review.overallScore}/10${hasCritical ? " - critical issues found" : ""}`,
                            summary: review.summary.slice(0, 60000),
                        },
                        null,
                    ];
                    let completed = false;
                    for (const output of outputs) {
                        try {
                            await withGithubRetry("complete-check-run", () =>
                                octokit.rest.checks.update({
                                    ...payload,
                                    ...(output ? { output } : {}),
                                }),
                            );
                            completed = true;
                            break;
                        } catch (updateErr) {
                            l.warn("Check completion payload rejected; retrying with less detail", {
                                owner, repo, prNumber,
                                error: updateErr instanceof Error ? updateErr.message : "Unknown error",
                            });
                        }
                    }
                    if (!completed) throw new Error("Could not complete GitHub check run after payload degradation");
                } catch (err) {
                    l.warn("Failed to complete GitHub check run", {
                        owner, repo, prNumber,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                }
            });

            return review;
        } catch (err) {
            const errorMessage = err instanceof Error ? err.message : "Unknown error";
            const unavailable = isReviewUnavailableError(err) || /^review unavailable:/i.test(errorMessage);
            l.error("PR review processing failed", err as Error, {
                owner,
                repo,
                prNumber,
                userId,
                action,
                unavailable,
            });

            await step.run("Complete GitHub check run (failure)", async () => {
                if (!checkRunId) return;
                try {
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    await octokit.rest.checks.update({
                        owner,
                        repo,
                        check_run_id: checkRunId as number,
                        status: "completed",
                        // Never fail a check because our provider was down: that
                        // would block merges on infrastructure, not code quality.
                        conclusion: unavailable ? "neutral" : "failure",
                        completed_at: new Date().toISOString(),
                        output: {
                            title: unavailable ? "CodeTurtle review unavailable" : "CodeTurtle review failed",
                            summary: unavailable
                                ? `No code-quality judgement was made. ${errorMessage.slice(0, 400)}`
                                : `Review could not be completed: ${errorMessage.slice(0, 500)}`,
                        },
                    });
                } catch (checkErr) {
                    l.warn("Failed to complete GitHub check run (failure path)", {
                        owner, repo, prNumber,
                        error: checkErr instanceof Error ? checkErr.message : "Unknown error",
                    });
                }
            });

            if (processingReviewId) {
                const lockId = processingReviewId;
                await step.run("Mark processing review failed", async () => {
                    await withPrismaRetry("update-processing-review-failed", () =>
                        prisma.codeReview.updateMany({
                            where: { id: lockId, status: { in: ["pending", "processing"] } },
                            data: {
                                status: "failed",
                                summary: `Review failed: ${errorMessage.slice(0, 300)}`,
                            },
                        }),
                    );
                });
            }

            await step.run("Post user-friendly failure comment", async () => {
                try {
                    const appBase = (process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
                    let settingsLink = `${appBase}/repositories`;
                    const octokit = await getPreferredOctokit(owner, repo, userId);
                    let resolvedProvider: string | null = null;
                    let resolvedModel: string | null = null;
                    try {
                        const repoSettings = await withPrismaRetry("load-repo-settings-for-failure-comment", () =>
                            prisma.repository.findFirst({
                                where: { owner, name: repo, userId },
                                select: { aiProvider: true, aiModel: true, id: true },
                            }),
                        );
                        resolvedProvider = repoSettings?.aiProvider || null;
                        resolvedModel = repoSettings?.aiModel || null;
                        if (repoSettings?.id) {
                            settingsLink = `${appBase}/repositories/${repoSettings.id}`;
                        }
                    } catch (repoSettingsErr) {
                        l.warn("Could not load repository settings for failure comment", {
                            owner, repo, prNumber, userId,
                            error: repoSettingsErr instanceof Error ? repoSettingsErr.message : "Unknown error",
                        });
                    }
                    try {
                        if (resolvedProvider === null || resolvedModel === null) {
                            const userSettings = await withPrismaRetry("load-user-settings-for-failure-comment", () =>
                                prisma.user.findUnique({
                                    where: { id: userId },
                                    select: { aiProvider: true, aiModel: true },
                                }),
                            );
                            const { getDefaultReviewModel } = await import("@/lib/ai-catalog");
                            const def = await getDefaultReviewModel();
                            resolvedProvider = resolvedProvider ?? userSettings?.aiProvider ?? def.provider;
                            resolvedModel = resolvedModel ?? userSettings?.aiModel ?? def.model;
                        }
                    } catch (userSettingsErr) {
                        l.warn("Could not load user settings for failure comment", {
                            owner, repo, prNumber, userId,
                            error: userSettingsErr instanceof Error ? userSettingsErr.message : "Unknown error",
                        });
                    }

                    const { getDefaultReviewModel } = await import("@/lib/ai-catalog");
                    const def = await getDefaultReviewModel();
                    const configuredProvider = resolvedProvider || def.provider;
                    const rawConfiguredModel = resolvedModel || def.model;
                    const configuredModel =
                        configuredProvider === "openrouter" && rawConfiguredModel === "moonshotai/kimi-k2:free"
                            ? "moonshotai/kimi-k2"
                            : rawConfiguredModel;

                    const helpText = /bad credentials|401|unauthorized/i.test(errorMessage)
                        ? "GitHub authorization has expired. Reconnect your GitHub account and retry."
                        : /decommissioned|no longer supported|unknown model|model .* not found|unsupported model/i.test(errorMessage)
                        ? "The selected provider model is no longer available. Choose another model in repository settings."
                            : /no endpoints found/i.test(errorMessage)
                                ? "The selected model is currently unavailable on its provider. Choose another model in repository settings."
                                : /api key is missing|loadapikeyerror|pass it using the 'apiKey' parameter/i.test(errorMessage)
                                    ? "The provider API key is missing or invalid. Add a valid key in settings, or switch to Google Gemini."
                                    : /rate limit|429/i.test(errorMessage)
                                        ? "The provider rate limit was reached. Retry in a few minutes."
                                        : /no object generated|json parsing failed|could not parse the response|failed to parse ai response|no json found/i.test(errorMessage)
                                            ? "The model returned output that could not be parsed. Retry, or switch to a stronger model in repository settings."
                                            : /provider returned error|ai_apicallerror/i.test(errorMessage)
                                                ? "The provider failed to route the request. Retry, or switch to a stronger model in repository settings."
                                                : "The review provider was unavailable. Retry in a few minutes.";

                    // Operational message, never a code-quality verdict. A failed
                    // review must not carry a score, an event, or an implied "LGTM".
                    const bodyWithoutHumor = [
                        `## ${reviewIcon("warning", "Unavailable")} CodeTurtle could not complete this review`,
                        "",
                        "**No code-quality score was generated and no review decision was made.**",
                        "",
                        `- **Provider / model** ${SEP} \`${configuredProvider}/${configuredModel}\``,
                        `- **Reason** ${SEP} ${helpText}`,
                        "",
                        `[Adjust repository settings](${settingsLink})`,
                        "",
                        "Retry by pushing a new commit, or email **dhananiansh01@gmail.com** with this PR link if it keeps happening.",
                    ].join("\n");

                    if (progressCommentId) {
                        const failureCommentId = progressCommentId;
                        await withGithubRetry("update-failure-comment", () =>
                            octokit.rest.issues.updateComment({
                                owner,
                                repo,
                                comment_id: failureCommentId,
                                body: bodyWithoutHumor,
                            }),
                        );
                    } else {
                        await upsertOperationalComment({
                            octokit,
                            owner,
                            repo,
                            prNumber,
                            marker: "codeturtle-review-unavailable",
                            body: bodyWithoutHumor,
                        });
                    }
                } catch (commentErr) {
                    l.error("Failed to post failure comment", commentErr as Error, { owner, repo, prNumber, userId });
                }
            });

            // Ensure the progress marker lands in a terminal state on every error path too,
            // so it never stays "In progress" forever on a failed/aborted run.
            await step.run("Mark progress comment failed", async () => {
                if (!progressCommentId) return;
                try {
                    await updateProgressComment({
                        owner,
                        repo,
                        prNumber,
                        userId,
                        commentId: progressCommentId,
                        status: unavailable
                            ? "Status: Review unavailable - no code-quality judgement was made."
                            : `Status: Review failed - ${errorMessage.slice(0, 120)}`,
                        behaviorSettings,
                        humorDedupeKey,
                        progressGifUrl,
                        runId: reviewRunId,
                        headSha: headSha || effectiveHeadSha,
                    });
                } catch (err) {
                    l.warn("Failed to update progress comment on failure path", {
                        owner, repo, prNumber,
                        error: err instanceof Error ? err.message : String(err),
                    });
                }
            });

            if (isTransientReviewError(errorMessage)) {
                throw err;
            }

            return {
                failed: true,
                retried: false,
                reason: errorMessage,
            };
        }
    });


export const testFunction = inngest.createFunction(
    { id: "test-function", triggers: [{ event: "test.event" }] },
    async ({ event }) => {
        console.log("Test function executed with event data:", event.data);
    }
);

export const processPRMention = inngest.createFunction(
    { id: "process-pr-mention", retries: 3, triggers: [{ event: "pull_request.mention" }] },
    async ({ event, step }) => {
        const { owner, repo, prNumber, userId, commentId, commentBody, senderLogin } = event.data as {
            owner: string;
            repo: string;
            prNumber: number;
            userId: string;
            commentId: number;
            commentBody: string;
            senderLogin: string;
            source?: "issue_comment" | "review_comment" | "review_body";
        };
        const humorDedupeKey = `mention:${owner}/${repo}#${prNumber}`;

        const behaviorSettings = await step.run("Load mention behavior settings", async () => {
            return getRepositoryBehaviorSettings(owner, repo, userId);
        });

        await step.run(`Reply to ${getMentionTag()} mention`, async () => {
            const octokit = await getPreferredOctokit(owner, repo, userId);
            const cleanedPrompt = stripMention(commentBody);

            const userPrompt =
                cleanedPrompt.length > 0
                    ? cleanedPrompt
                    : `User mentioned ${getMentionTag()} without additional text. Ask what they need help with.`;
            const intent = classifyMentionIntent(cleanedPrompt);
            const mentionPrefix = senderLogin ? `@${senderLogin} ` : "";
            let responseText = "";

            if (intent === "create_fix_pr") {
                let commandResult: Awaited<ReturnType<typeof createPRFromLatestSuggestions>>;
                try {
                    commandResult = await createPRFromLatestSuggestions({
                        owner,
                        repo,
                        prNumber,
                        userId,
                        octokit,
                    });
                } catch (err) {
                    l.warn("PR-from-suggestions command failed", {
                        owner,
                        repo,
                        prNumber,
                        commentId,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                    commandResult = {
                        success: false,
                        scenario: "success-critical",
                        body: "I tried creating the PR from suggestions, but the operation failed. Please retry in a moment.",
                    };
                }

                const commandHumorLines = await getHumorLines(
                    commandResult.scenario,
                    undefined,
                    { enabled: behaviorSettings.memesEnabled, dedupeKey: humorDedupeKey },
                );

                const body = [
                    "## CodeTurtle Reply",
                    "",
                    `${mentionPrefix}${commandResult.body}`,
                    ...commandHumorLines,
                ].join("\n");

                if (event.data?.source === "review_comment") {
                    await octokit.rest.pulls.createReplyForReviewComment({
                        owner,
                        repo,
                        pull_number: prNumber,
                        comment_id: commentId,
                        body,
                    });
                } else {
                    await octokit.rest.issues.createComment({
                        owner,
                        repo,
                        issue_number: prNumber,
                        body,
                    });
                }

                l.info("Handled @codeturtle PR creation command", {
                    owner,
                    repo,
                    prNumber,
                    commentId,
                    senderLogin,
                    success: commandResult.success,
                });
                return;
            }

            const loadRagContext = async (query: string) => {
                const dbRepo = await prisma.repository.findFirst({
                    where: { owner, name: repo, userId },
                    select: { id: true },
                });
                if (!dbRepo) return "";
                const chunks = await queryCodebase(query, dbRepo.id, 6).catch(() => []);
                return chunks.map((chunk) => `File: ${chunk.path}\n${chunk.content.slice(0, 800)}`).join("\n\n");
            };

            const loadDiff = async () => {
                const [{ data: prFiles }, diffResult] = await Promise.all([
                    octokit.rest.pulls.listFiles({ owner, repo, pull_number: prNumber }),
                    octokit
                        .request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
                            owner,
                            repo,
                            pull_number: prNumber,
                            headers: { accept: "application/vnd.github.v3.diff" },
                        })
                        .then((response) => response.data as unknown as string)
                        .catch(() => ""),
                ]);
                return {
                    prFiles,
                    diffText: diffResult,
                    fileList: prFiles
                        .map((file) => `${file.status}: ${file.filename} (+${file.additions}/-${file.deletions})`)
                        .join("\n"),
                };
            };

            if (intent === "rereview") {
                try {
                    const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
                    await inngest.send({
                        name: "pull_request.opened",
                        data: {
                            owner,
                            repo,
                            prNumber,
                            userId,
                            action: "mention_rereview",
                            headSha: pr.head.sha,
                        },
                    });
                    responseText = `I've started a fresh review of this PR on commit \`${pr.head.sha.slice(0, 7)}\`. The full review will appear shortly.`;
                } catch (err) {
                    l.warn("Could not start re-review from mention", {
                        owner,
                        repo,
                        prNumber,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                    responseText = "I couldn't start a fresh review right now. Please retry in a moment.";
                }
            } else if (intent === "meme") {
                const lower = userPrompt.toLowerCase();
                let scenario: "success-clean" | "success-warning" | "success-critical" = "success-warning";
                if (/love|thanks|thank you|appreciate|good job|nice|awesome|cool|great|amazing|funny|haha|lol|rofl|lmao|joke|\u{1F602}|\u{1F923}/iu.test(lower)) {
                    scenario = "success-clean";
                } else if (/confused|don't get|don't understand|problem|issue|bug|error|wrong|broken|bad/i.test(lower)) {
                    scenario = "success-critical";
                }
                const memeHumor = await getHumorLines(
                    scenario,
                    undefined,
                    { enabled: behaviorSettings.memesEnabled, dedupeKey: `meme-${Date.now()}` },
                );
                responseText = memeHumor.length > 0 ? memeHumor.join("\n").replace("\n\n", "\n") : "Here's a meme for you!";
            } else if (intent === "diagram") {
                try {
                    const { prFiles, diffText, fileList } = await loadDiff();
                    const ragContext = await loadRagContext(
                        `Architecture, data flow, and module relationships for: ${prFiles.map((file) => file.filename).join(", ")}`,
                    );
                    const diagramPrompt = [
                        `Changed files (${prFiles.length}):`,
                        fileList,
                        ragContext ? `\nCodebase context:\n${ragContext}` : "",
                        diffText ? `\nDiff (excerpt):\n${diffText.slice(0, 4000)}` : "",
                    ].filter(Boolean).join("\n");
                    let cleanDiagram = "";
                    for (const attempt of [
                        { maxOutputTokens: 1600, extra: "" },
                        { maxOutputTokens: 2400, extra: "Retry: use at most 8 nodes with very short labels." },
                    ]) {
                        const { text: rawDiagram } = await generateTextWithFreeFallback({
                            system: [
                                "You are a software architect. Generate a Mermaid diagram for the pull request changes described below.",
                                "Output ONLY raw Mermaid syntax - no code fences, no explanation, no prose.",
                                "Use only square-bracket nodes with quoted labels, e.g. A[\"charge(amount)\"]. Never put parentheses inside an unquoted label.",
                                "Use flowchart TD for component/module relationships or call graphs.",
                                "Use sequenceDiagram for request/response flows or API chains.",
                                "Max 12 nodes; labels at most 4 words using real names from the diff.",
                                "Only show components directly touched by the changed files.",
                                "Every arrow must represent actual data or control flow.",
                                attempt.extra,
                            ].filter(Boolean).join("\n"),
                            prompt: diagramPrompt,
                            maxOutputTokens: attempt.maxOutputTokens,
                        });
                        cleanDiagram = sanitizeMermaidDiagram(rawDiagram);
                        if (cleanDiagram) break;
                    }
                    responseText = cleanDiagram
                        ? `Here's a diagram of the changes in this PR:\n\n\`\`\`mermaid\n${cleanDiagram}\n\`\`\``
                        : "I couldn't generate a valid diagram for this PR. Please ask again.";
                } catch (err) {
                    l.warn("Mention diagram generation failed", {
                        owner,
                        repo,
                        prNumber,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                    responseText = "I couldn't generate a diagram right now because all available models failed. Please retry shortly.";
                }
            } else if (intent === "issues") {
                const review = await prisma.codeReview.findFirst({
                    where: { owner, repo, prNumber, userId, status: "completed" },
                    orderBy: { createdAt: "desc" },
                    select: { files: true },
                });
                if (review?.files && typeof review.files === "object" && "issues" in review.files) {
                    const issues = (review.files as { issues: Array<{ title: string; file: string; severity: string }> }).issues;
                    responseText = issues.length > 0
                        ? `Found ${issues.length} issues:\n${issues.slice(0, 5).map((issue) => `- ${issue.title} (${issue.severity}) in ${issue.file}`).join("\n")}${issues.length > 5 ? `\n...and ${issues.length - 5} more` : ""}`
                        : "No issues found in the latest review.";
                } else {
                    responseText = "I don't have a completed review for this PR yet. Ask me to review it again first.";
                }
            } else if (intent === "summary") {
                const review = await prisma.codeReview.findFirst({
                    where: { owner, repo, prNumber, userId },
                    orderBy: { createdAt: "desc" },
                    select: { summary: true, files: true },
                });
                if (review?.summary) {
                    responseText = review.summary;
                    if (review.files && typeof review.files === "object" && "overallScore" in review.files) {
                        const score = (review.files as { overallScore: number }).overallScore;
                        responseText = `**Score: ${score}/10**\n\n${responseText}`;
                    }
                } else {
                    responseText = "No review available for this PR yet. Ask me to review it again first.";
                }
            } else if (intent === "greeting") {
                responseText = "Hey! I can summarize this PR, list its issues, draw a diagram, review it again, or answer a question about the code.";
            } else if (intent === "empty") {
                responseText = "What would you like me to do? I can summarize the PR, list issues, show a diagram, review it again, or answer a question about the code.";
            } else {
                // Grounded code question: answer from PR diff, stored review,
                // repository context and the surrounding discussion.
                try {
                    const [{ data: pr }, { prFiles, diffText, fileList }, discussion] = await Promise.all([
                        octokit.rest.pulls.get({ owner, repo, pull_number: prNumber }),
                        loadDiff(),
                        octokit.rest.issues.listComments({ owner, repo, issue_number: prNumber, per_page: 10 })
                            .then((result) => result.data
                                .slice(-6)
                                .map((comment) => `${comment.user?.login || "user"}: ${(comment.body || "").trim().slice(0, 500)}`)
                                .join("\n"))
                            .catch(() => ""),
                    ]);
                    const review = await prisma.codeReview.findFirst({
                        where: { owner, repo, prNumber, userId },
                        orderBy: { createdAt: "desc" },
                        select: { summary: true, files: true },
                    });
                    const ragContext = await loadRagContext(userPrompt);
                    const score = review?.files && typeof review.files === "object" && "overallScore" in review.files
                        ? (review.files as { overallScore: number }).overallScore
                        : null;
                    const issues = review?.files && typeof review.files === "object" && "issues" in review.files
                        ? (review.files as { issues: Array<{ title: string; severity: string; file?: string; description?: string }> }).issues
                        : [];
                    const context = [
                        "# Pull request",
                        `Title: ${pr.title || ""}`,
                        `Description: ${(pr.body || "").slice(0, 2000)}`,
                        `Changed files (${prFiles.length}):\n${fileList}`,
                        diffText ? `\nDiff (excerpt):\n${diffText.slice(0, 12000)}` : "",
                        review?.summary ? `\nLatest review score: ${score ?? "n/a"}/10\nReview summary: ${review.summary.slice(0, 2000)}` : "",
                        issues.length > 0
                            ? `\nReview findings:\n${issues.slice(0, 10).map((issue) => `- [${issue.severity}] ${issue.title} (${issue.file || "unknown"}): ${(issue.description || "").slice(0, 300)}`).join("\n")}`
                            : "",
                        discussion ? `\nRecent discussion:\n${discussion}` : "",
                        ragContext ? `\nRepository context:\n${ragContext}` : "",
                    ].filter(Boolean).join("\n");

                    const { text } = await generateTextWithFreeFallback({
                        system: [
                            "You are CodeTurtle, an AI code reviewer replying inside a GitHub pull request.",
                            "Answer the user's question accurately using ONLY the provided context.",
                            "Cite file paths and line numbers when relevant. Never invent code, APIs, or findings.",
                            "If the context does not contain the answer, say so plainly and suggest where to look.",
                            "Be concise (at most 400 words) and professional. No emojis.",
                        ].join("\n"),
                        prompt: `${context}\n\nUser question: ${userPrompt}`,
                        maxOutputTokens: 1400,
                    });
                    responseText = text;
                } catch (err) {
                    l.warn("Mention question answering failed", {
                        owner,
                        repo,
                        prNumber,
                        error: err instanceof Error ? err.message : "Unknown error",
                    });
                    responseText = "I couldn't generate an answer right now because all available models failed. Please retry shortly.";
                }
            }

            // Lightweight stored-answer commands may get a meme when enabled.
            let humorLines: string[] = [];
            if (behaviorSettings.memesEnabled && (intent === "summary" || intent === "issues")) {
                const scenario: HumorScenario = intent === "issues" ? "success-warning" : "success-clean";
                humorLines = await getHumorLines(
                    scenario,
                    undefined,
                    { enabled: true, dedupeKey: `context-${Date.now()}` },
                );
            }

            const body = [
                `${mentionPrefix}${responseText}`,
                ...humorLines,
            ].join("\n");

            if (event.data?.source === "review_comment") {
                await octokit.rest.pulls.createReplyForReviewComment({
                    owner,
                    repo,
                    pull_number: prNumber,
                    comment_id: commentId,
                    body,
                });
            } else {
                await octokit.rest.issues.createComment({
                    owner,
                    repo,
                    issue_number: prNumber,
                    body,
                });
            }

            l.info("Posted @codeturtle mention reply", { owner, repo, prNumber, commentId, senderLogin });
        });
    },
);

/**
 * One daily pass for opt-in email:
 *  - review digests for PRs reviewed in the last 24h
 *  - 80% / 100% usage warnings
 *  - staged re-engagement nudges for inactive users
 *
 * Each job is its own step so a provider hiccup in one cannot block the
 * others. Immediate critical-review alerts are sent inline by processPREvent.
 */
export const dailyEmailJobs = inngest.createFunction(
    {
        id: "daily-email-jobs",
        retries: 1,
        triggers: [{ cron: "0 8 * * *" }],
    },
    async ({ step }) => {
        const digest = await step.run("Send review digests", () => runReviewDigestJob());
        const usage = await step.run("Send usage warnings", () => runUsageWarningJob());
        const reengagement = await step.run("Send re-engagement nudges", () => runReEngagementJob());
        l.info("Daily email jobs finished", { digest, usage, reengagement });
        return { digest, usage, reengagement };
    },
);
