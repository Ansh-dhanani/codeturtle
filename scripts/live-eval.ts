/**
 * Live evaluation harness for CodeTurtle.
 *
 *   bun scripts/live-eval.ts create --out docs/live-eval-run.json
 *   bun scripts/live-eval.ts collect --in docs/live-eval-run.json --out docs/live-eval-report.json
 *
 * `create` builds deterministic branches and opens neutral PRs in the test repo.
 * `collect` polls GitHub until each PR reaches a terminal CodeTurtle state, then
 * parses the posted review, scores it against seeded labels, and writes a report.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { SCENARIOS, type Defect, type Scenario } from "./live-eval-scenarios";

const REPO = process.env.EVAL_REPO || "Ansh-dhanani/codeturtle-test-repo";
const TEST_REPO_DIR = resolve(process.env.TEST_REPO_DIR || join(process.cwd(), "..", "codeturtle-test-repo"));
const BOT_LOGIN = "codeturtle-bot[bot]";
const LINE_TOLERANCE = 3;
const POLL_INTERVAL_MS = 15_000;
const TERMINAL_TIMEOUT_MS = 25 * 60 * 1000;
const EMOJI_PATTERN = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}\u{2700}-\u{27BF}]/gu;

type RunScenario = {
  scenarioId: string;
  code: string;
  title: string;
  family: Scenario["family"];
  branch: string;
  prNumber: number | null;
  prUrl: string | null;
  prCreatedAt: string | null;
  postCreatePushedAt: string | null;
  expected: Scenario["expected"];
  mentionAfterTerminal?: string;
  mentionPostedAt?: string | null;
};

type RunFile = {
  runId: string;
  createdAt: string;
  repo: string;
  testRepoDir: string;
  scenarios: RunScenario[];
};

function run<T = string>(cmd: string, args: string[], cwd?: string): T {
  const out = execFileSync(cmd, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  return out as T;
}

async function ghApi<T>(path: string, attempts = 5): Promise<T> {
  let lastError: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return JSON.parse(run<string>("gh", ["api", path])) as T;
    } catch (error) {
      lastError = error;
      if (i < attempts) await sleep(400 * i * i);
    }
  }
  throw lastError;
}

function git(args: string[], cwd = TEST_REPO_DIR): string {
  return run<string>("git", args, cwd).trim();
}

function persist(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function load<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function scenarioCode(index: number): string {
  return `s${String(index + 1).padStart(2, "0")}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function applyStep(step: Scenario["steps"][number]) {
  for (const [file, content] of Object.entries(step.files ?? {})) {
    const target = join(TEST_REPO_DIR, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  for (const [file, addition] of Object.entries(step.appends ?? {})) {
    const target = join(TEST_REPO_DIR, file);
    const previous = readFileSync(target, "utf8");
    writeFileSync(target, `${previous.replace(/\s+$/, "")}\n${addition}`);
  }
  for (const file of step.deletes ?? []) {
    run("cmd", ["/c", "del", "/q", join(TEST_REPO_DIR, file)]);
  }
}

function commitAndPush(branch: string, message: string) {
  git(["add", "-A"]);
  git(["commit", "-m", message]);
  try {
    git(["push", "-u", "origin", branch]);
  } catch {
    git(["push", "--force", "-u", "origin", branch]);
  }
}

function makeRunId(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
}

async function create() {
  const outPath = arg("--out", "docs/live-eval-run.json");
  const resume = process.argv.includes("--resume");
  const dirty = git(["status", "--porcelain"]);
  if (dirty) {
    throw new Error(`Test repo is not clean. Commit or stash changes before running:\n${dirty}`);
  }

  let runId: string;
  let runFile: RunFile;

  if (resume && existsSync(outPath)) {
    runFile = load<RunFile>(outPath);
    runId = runFile.runId;
    git(["fetch", "origin", "main"]);
    git(["checkout", "-B", "main", "origin/main"]);
    process.stdout.write(`Resuming run ${runId} with ${runFile.scenarios.length} existing PRs\n`);
  } else {
    runId = makeRunId();
    git(["fetch", "origin", "main"]);
    git(["checkout", "-B", "main", "origin/main"]);
    runFile = {
      runId,
      createdAt: new Date().toISOString(),
      repo: REPO,
      testRepoDir: TEST_REPO_DIR,
      scenarios: [],
    };
    persist(outPath, runFile);
  }

  for (let index = 0; index < SCENARIOS.length; index++) {
    const scenario = SCENARIOS[index];
    const code = scenarioCode(index);
    const existing = runFile.scenarios.find((s) => s.code === code);
    if (existing && existing.prNumber) {
      process.stdout.write(`skipping ${code} (${scenario.id}) - already PR #${existing.prNumber}\n`);
      continue;
    }
    const branch = `eval/${runId}/${code}`;
    git(["checkout", "-B", branch, "origin/main"]);
    git(["clean", "-fd"]);

    for (const step of scenario.steps.filter((s) => !s.postCreate)) {
      applyStep(step);
      commitAndPush(branch, step.message);
    }

    const prBody = `Evaluation scenario ${code} (${runId}).\n\n${scenario.body.trim()}\n`;
    const prOutput = run<string>("gh", [
      "pr",
      "create",
      "--repo",
      REPO,
      "--base",
      "main",
      "--head",
      branch,
      "--title",
      scenario.title,
      "--body",
      prBody,
    ]);
    const match = prOutput.match(/\/pull\/(\d+)/);
    if (!match) throw new Error(`Could not parse PR number from: ${prOutput}`);
    const prNumber = Number(match[1]);

    const record: RunScenario = {
      scenarioId: scenario.id,
      code,
      title: scenario.title,
      family: scenario.family,
      branch,
      prNumber,
      prUrl: prOutput.trim(),
      prCreatedAt: new Date().toISOString(),
      postCreatePushedAt: null,
      expected: scenario.expected,
      mentionAfterTerminal: scenario.mentionAfterTerminal,
      mentionPostedAt: null,
    };
    runFile.scenarios.push(record);
    persist(outPath, runFile);
    process.stdout.write(`created #${prNumber} ${code} (${scenario.id})\n`);

    const postSteps = scenario.steps.filter((s) => s.postCreate);
    if (postSteps.length) {
      await sleep(8_000);
      for (const step of postSteps) {
        applyStep(step);
        commitAndPush(branch, step.message);
        record.postCreatePushedAt = new Date().toISOString();
        persist(outPath, runFile);
        process.stdout.write(`pushed synchronize commit to #${prNumber}\n`);
      }
    }
    await sleep(1_000);
  }

  git(["checkout", "main"]);
  process.stdout.write(`run file: ${outPath}\n`);
}

function normalizePath(file: string): string {
  return String(file || "").replace(/^\.\//, "").replace(/^\/+/, "").toLowerCase();
}

function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&middot;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

function parseReview(body: string) {
  const scoreMatch = body.match(/\*\*Score\*\*[\s\S]{0,300}?\*\*(\d+)\/10\*\*/i);
  const reviewerMatch = body.match(/\*\*Reviewer\*\*[\s\S]{0,300}?`([^`]+)`/i);
  const eventMatch = body.match(/\*\*Event\*\*[\s\S]{0,300}?\/>\s*([^|\n]+)/i);
  const count = (label: string) => {
    const m = body.match(new RegExp(`\\*\\*${label}\\*\\*[\\s\\S]{0,300}?\\/>\\s*(\\d+)`, "i"));
    return m ? Number(m[1]) : 0;
  };
  const summaryMatch = body.match(/###[\s\S]{0,300}?Summary[\s\S]{0,300}?\n([\s\S]*?)(?=<details|$)/i);

  const findings: Array<{
    title: string;
    file: string;
    line: number | null;
    severity: string;
    category: string;
    description: string;
  }> = [];
  const headingPattern = /^#### (.+)$/gm;
  let match: RegExpExecArray | null;
  while ((match = headingPattern.exec(body))) {
    const raw = match[1];
    const loc = raw.match(/`([^`]+)`:L(\d+)/);
    if (!loc) continue;
    const headingText = plainText(raw);
    const severityMatch = headingText.match(/\*\*(Critical|Warning|Info|Low)\*\*/i);
    const categoryMatch = raw.match(/alt="([^"]+)"[^>]*width="16"[^>]*height="16"/g) ?? [];
    const categoryAlts = categoryMatch.map((tag) => tag.match(/alt="([^"]+)"/)?.[1] ?? "");
    const tail = body.slice(match.index + match[0].length);
    const description = plainText(tail.split(/\n\s*(?:---|####|<details|$)/)[0]).slice(0, 2000);
    findings.push({
      title: headingText
        .replace(/\*\*(Critical|Warning|Info|Low)\*\*/gi, "")
        .replace(new RegExp(`\\s*\`${loc[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\`:L${loc[2]}`), "")
        .trim()
        .slice(0, 240),
      file: loc[1],
      line: Number(loc[2]),
      severity: severityMatch?.[1]?.toLowerCase() ?? "unknown",
      category: categoryAlts.find((alt) => !/critical|warning|info|low/i.test(alt)) ?? "unknown",
      description,
    });
  }

  const noOpSuggestions: string[] = [];
  const diffBlocks = body.match(/```diff\n[\s\S]*?```/g) ?? [];
  for (const block of diffBlocks) {
    const removed = block
      .split("\n")
      .filter((l) => l.startsWith("-") && !l.startsWith("---"))
      .map((l) => l.slice(1).trim())
      .filter(Boolean)
      .join("|");
    const added = block
      .split("\n")
      .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
      .map((l) => l.slice(1).trim())
      .filter(Boolean)
      .join("|");
    if (removed && removed === added) noOpSuggestions.push(block.slice(0, 400));
  }

  return {
    score: scoreMatch ? Number(scoreMatch[1]) : null,
    reviewer: reviewerMatch?.[1] ?? null,
    event: eventMatch ? plainText(eventMatch[1]) : null,
    issuesCount: count("Issues"),
    suggestionsCount: count("Suggestions"),
    positivesCount: count("Positives"),
    summary: summaryMatch ? plainText(summaryMatch[1]).slice(0, 2500) : null,
    findings,
    noOpSuggestions,
  };
}

function hygiene(text: string) {
  const emojis = text.match(new RegExp(EMOJI_PATTERN)) ?? [];
  const replacement = (text.match(/\uFFFD/g) ?? []).length;
  const mojibake = text.match(/[Ãâ][\u0080-\u00BF]|dY\?|A\?/g) ?? [];
  return {
    emojiCount: emojis.length,
    replacementCharCount: replacement,
    mojibakeCount: mojibake.length,
    iconCount: (text.match(/review-icons\/[a-z-]+\.svg/g) ?? []).length,
  };
}

function matchFindingToDefect(finding: { file: string; line: number | null; title: string; description: string }, defect: Defect) {
  if (normalizePath(finding.file) !== normalizePath(defect.file)) return null;
  const haystack = `${finding.title} ${finding.description}`.toLowerCase();
  if (
    typeof finding.line === "number" &&
    Number.isFinite(finding.line) &&
    Math.abs(finding.line - defect.line) <= LINE_TOLERANCE
  ) {
    return "line";
  }
  if (defect.matchHints.some((hint) => haystack.includes(hint.toLowerCase()))) return "hint";
  return null;
}

function terminalProgress(comments: any[]): any | null {
  for (const comment of comments) {
    if (comment?.user?.login !== BOT_LOGIN) continue;
    const body = String(comment.body ?? "");
    if (/CodeTurtle review complete|Review unavailable|review complete \(no findings\)/i.test(body)) return comment;
  }
  return null;
}

function botReviews(reviews: any[]): any[] {
  return reviews.filter((r) => r?.user?.login === BOT_LOGIN && String(r.body ?? "").includes("CodeTurtle Review"));
}

function eventFromText(text: string | null): "REQUEST_CHANGES" | "COMMENT" | null {
  if (!text) return null;
  if (/change/i.test(text)) return "REQUEST_CHANGES";
  if (/comment/i.test(text)) return "COMMENT";
  return null;
}

function analyzeEntry(record: RunScenario, evidence: Record<string, any>) {
  const progress = terminalProgress(evidence.comments ?? []);
  const progressBody = progress ? String(progress.body ?? "") : "";
  const unavailable = /Review unavailable/i.test(progressBody);
  const reviews = botReviews(evidence.reviews ?? []);
  const latestReview = reviews.length ? reviews[reviews.length - 1] : null;
  const reviewBody = latestReview ? String(latestReview.body ?? "") : "";
  const parsed = reviewBody ? parseReview(reviewBody) : null;
  const findings = parsed?.findings ?? [];
  const knownDefects = record.expected.knownDefects ?? [];
  const matched = new Map<string, string>();
  for (const finding of findings) {
    for (const defect of knownDefects) {
      if (matched.has(defect.id)) continue;
      const how = matchFindingToDefect(finding, defect);
      if (how) matched.set(defect.id, how);
    }
  }
  const falsePositives = findings.filter((finding) =>
    !knownDefects.some((defect) => matchFindingToDefect(finding, defect)),
  );
  const expectedEvent =
    parsed && (findings.some((f) => f.severity === "critical") || (findings.length > 0 && (parsed.score ?? 10) < 5))
      ? "REQUEST_CHANGES"
      : "COMMENT";
  const actualEvent = eventFromText(parsed?.event ?? null);
  const consistency: string[] = [];
  if (!progress) consistency.push("no terminal progress comment");
  if (unavailable && parsed) consistency.push("unavailable progress but a scored review was posted");
  if (parsed && findings.length === 0 && (parsed.score ?? 10) < 7) consistency.push("zero findings with score below 7");
  if (parsed && findings.some((f) => f.severity === "critical") && (parsed.score ?? 0) > 4) consistency.push("critical finding with score above 4");
  if (parsed && actualEvent && expectedEvent !== actualEvent) consistency.push(`event mismatch: expected ${expectedEvent}, got ${actualEvent}`);
  if (parsed && parsed.issuesCount !== findings.length) consistency.push(`metadata issues ${parsed.issuesCount} != parsed findings ${findings.length}`);

  const progressComments = (evidence.comments ?? []).filter((c: any) =>
    c?.user?.login === BOT_LOGIN &&
    /CodeTurtle (?:is reviewing|review complete)|Review unavailable|review complete \(no findings\)/i.test(String(c.body ?? "")),
  );
  const mentionReplies = (evidence.comments ?? []).filter((c: any) => {
    if (c?.user?.login !== BOT_LOGIN || !record.mentionPostedAt) return false;
    if (new Date(c.created_at).getTime() < new Date(record.mentionPostedAt).getTime()) return false;
    const body = String(c.body ?? "");
    return !/CodeTurtle (?:is reviewing|review complete)|Review unavailable|review complete \(no findings\)|CodeTurtle Review/i.test(body);
  });

  const checks = (evidence.checkRuns ?? []) as any[];
  const allHygiene = hygiene(`${progressBody}\n${reviewBody}`);
  const latencySeconds = progress?.updated_at && record.prCreatedAt
    ? Math.round((new Date(progress.updated_at).getTime() - new Date(record.prCreatedAt).getTime()) / 1000)
    : null;

  const failures: string[] = [...consistency];
  if (!progress) failures.push("did not reach terminal progress");
  if (unavailable) failures.push("review unavailable - no code-quality judgement");
  const exp = record.expected;
  if (typeof exp.minFindings === "number" && findings.length < exp.minFindings) failures.push(`below minimum findings (${findings.length} < ${exp.minFindings})`);
  if (typeof exp.maxFindings === "number" && findings.length > exp.maxFindings) failures.push(`above maximum findings (${findings.length} > ${exp.maxFindings})`);
  if (exp.expectedEvent && actualEvent && exp.expectedEvent !== actualEvent) failures.push(`expected event ${exp.expectedEvent}, got ${actualEvent}`);
  if (exp.expectedScoreRange && parsed?.score != null) {
    const [lo, hi] = exp.expectedScoreRange;
    if (parsed.score < lo || parsed.score > hi) failures.push(`score ${parsed.score} outside expected ${lo}-${hi}`);
  }
  if (typeof exp.expectedProgressComments === "number" && progressComments.length !== exp.expectedProgressComments) {
    failures.push(`progress comments ${progressComments.length} != expected ${exp.expectedProgressComments}`);
  }
  if (parsed?.noOpSuggestions.length) failures.push(`${parsed.noOpSuggestions.length} no-op suggestion diff(s)`);
  if (allHygiene.emojiCount || allHygiene.replacementCharCount || allHygiene.mojibakeCount) failures.push("text hygiene issue");
  if (checks.length) failures.push(`${checks.length} check run(s) present (unexpected on current app permissions)`);
  if (record.mentionAfterTerminal && mentionReplies.length === 0) failures.push("no mention reply observed");

  return {
    scenarioId: record.scenarioId,
    code: record.code,
    family: record.family,
    prNumber: record.prNumber,
    terminal: progress ? plainText(progressBody).slice(0, 400) : null,
    terminalAt: progress?.updated_at ?? null,
    latencySeconds,
    unavailable,
    reviewSubmittedAt: latestReview?.submitted_at ?? null,
    review: parsed,
    matched: Object.fromEntries(matched),
    recall: knownDefects.length ? Number((matched.size / knownDefects.length).toFixed(3)) : null,
    falsePositives: falsePositives.map((f) => `${f.file}:${f.line ?? "?"} ${f.title}`),
    knownDefects: knownDefects.map((d) => d.id),
    progressCommentCount: progressComments.length,
    mentionReplyCount: mentionReplies.length,
    checkRuns: checks.map((c) => ({ name: c.name, conclusion: c.conclusion, status: c.status })),
    hygiene: allHygiene,
    consistency,
    failures,
    verdict: failures.length === 0 ? "pass" : "review",
    note: exp.note ?? null,
  };
}

async function collect() {
  const inPath = arg("--in", "docs/live-eval-run.json");
  const outPath = arg("--out", "docs/live-eval-report.json");
  const runFile = load<RunFile>(inPath);
  const started = Date.now();
  const evidenceByPr = new Map<number, Record<string, any>>();

  for (const record of runFile.scenarios) {
    if (!record.prNumber) continue;
    evidenceByPr.set(record.prNumber, { comments: [], reviews: [], checkRuns: [], headSha: null });
  }

  while (Date.now() - started < TERMINAL_TIMEOUT_MS) {
    const pending: RunScenario[] = [];
    for (const record of runFile.scenarios) {
      if (!record.prNumber) continue;
      const evidence = evidenceByPr.get(record.prNumber)!;
      if (!terminalProgress(evidence.comments ?? [])) pending.push(record);
    }
    if (pending.length === 0) break;

    const results = await Promise.allSettled(
      pending.map(async (record) => {
        const prNumber = record.prNumber!;
        const meta = await ghApi<any>(`repos/${REPO}/pulls/${prNumber}`);
        const comments = await ghApi<any[]>(`repos/${REPO}/issues/${prNumber}/comments?per_page=100`);
        const reviews = await ghApi<any[]>(`repos/${REPO}/pulls/${prNumber}/reviews?per_page=100`);
        const headSha = meta.head?.sha as string;
        const checks = await ghApi<{ check_runs: any[] }>(
          `repos/${REPO}/commits/${headSha}/check-runs?per_page=100`,
        );
        evidenceByPr.set(prNumber, { comments, reviews, checkRuns: checks.check_runs, headSha });
        return prNumber;
      }),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    process.stdout.write(`poll ${new Date().toISOString()} pending=${pending.length} ok=${ok}\n`);

    if (results.every((r) => r.status === "rejected")) await sleep(POLL_INTERVAL_MS * 2);
    else await sleep(POLL_INTERVAL_MS);
  }

  const analyses = [];
  for (const record of runFile.scenarios) {
    if (!record.prNumber) continue;
    const evidence = evidenceByPr.get(record.prNumber)!;
    const analysis = analyzeEntry(record, evidence);
    if (record.mentionAfterTerminal && analysis.terminal) {
      const alreadyPosted = (evidence.comments ?? []).some(
        (c: any) => c?.user?.login === "Ansh-dhanani" && String(c.body ?? "").includes(record.mentionAfterTerminal!),
      );
      if (!alreadyPosted) {
        try {
          run("gh", [
            "api",
            `repos/${REPO}/issues/${record.prNumber}/comments`,
            "-f",
            `body=${record.mentionAfterTerminal}`,
          ]);
          record.mentionPostedAt = new Date().toISOString();
          await sleep(8_000);
          const refreshed = await ghApi<any[]>(`repos/${REPO}/issues/${record.prNumber}/comments?per_page=100`);
          evidence.comments = refreshed;
        } catch (error) {
          analysis.failures.push(`mention post failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      } else {
        const userComment = (evidence.comments ?? []).find(
          (c: any) => c?.user?.login === "Ansh-dhanani" && String(c.body ?? "").includes(record.mentionAfterTerminal!),
        );
        if (userComment?.created_at) record.mentionPostedAt = userComment.created_at;
      }
      const reanalyzed = analyzeEntry(record, evidence);
      analyses.push(reanalyzed);
    } else {
      analyses.push(analysis);
    }
  }

  const totalKnown = analyses.reduce((sum, a) => sum + a.knownDefects.length, 0);
  const totalMatched = analyses.reduce((sum, a) => sum + Object.keys(a.matched).length, 0);
  const totalFindings = analyses.reduce((sum, a) => sum + (a.review?.findings.length ?? 0), 0);
  const totalFalsePositives = analyses.reduce((sum, a) => sum + a.falsePositives.length, 0);
  const terminalCount = analyses.filter((a) => a.terminal).length;
  const reviewCount = analyses.filter((a) => a.review).length;
  const checkRunCount = analyses.reduce((sum, a) => sum + a.checkRuns.length, 0);
  const noOpCount = analyses.reduce((sum, a) => sum + (a.review?.noOpSuggestions.length ?? 0), 0);
  const hygieneCount = analyses.filter((a) => a.hygiene.emojiCount || a.hygiene.replacementCharCount || a.hygiene.mojibakeCount).length;
  const latencies = analyses.map((a) => a.latencySeconds).filter((n): n is number => typeof n === "number");
  const avgLatency = latencies.length
    ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
    : null;

  const report = {
    generatedAt: new Date().toISOString(),
    runId: runFile.runId,
    repo: REPO,
    summary: {
      scenarios: analyses.length,
      terminalCount,
      reviewCount,
      checkRunCount,
      seededDefects: totalKnown,
      matchedDefects: totalMatched,
      recall: totalKnown ? Number((totalMatched / totalKnown).toFixed(3)) : null,
      reportedFindings: totalFindings,
      labelFalsePositives: totalFalsePositives,
      labelPrecision: totalFindings ? Number((totalMatched / totalFindings).toFixed(3)) : null,
      noOpSuggestions: noOpCount,
      hygieneFailures: hygieneCount,
      averageLatencySeconds: avgLatency,
      passCount: analyses.filter((a) => a.verdict === "pass").length,
      needsReviewCount: analyses.filter((a) => a.verdict === "review").length,
    },
    entries: analyses,
    rawEvidence: Object.fromEntries(evidenceByPr.entries()),
  };
  persist(outPath, report);

  const md = renderMarkdown(report);
  const mdPath = outPath.replace(/\.json$/i, ".md");
  writeFileSync(mdPath, md);
  process.stdout.write(`report: ${outPath}\nmarkdown: ${mdPath}\n`);
}

function renderMarkdown(report: any): string {
  const s = report.summary;
  const rows = report.entries.map((e: any) => {
    const score = e.review?.score ?? "-";
    const event = e.review?.event ?? "-";
    const findings = e.review?.findings.length ?? 0;
    const recall = e.recall == null ? "-" : `${Math.round(e.recall * 100)}%`;
    const latency = e.latencySeconds == null ? "-" : `${e.latencySeconds}s`;
    return `| ${e.code} | ${e.scenarioId} | ${e.family} | #${e.prNumber} | ${e.terminal ? "yes" : "no"} | ${score} | ${event} | ${findings} | ${recall} | ${e.checkRuns.length} | ${latency} | ${e.verdict} |`;
  });
  const details = report.entries.map((e: any) => {
    const failures = e.failures.length ? e.failures.map((f: string) => `- ${f}`).join("\n") : "- none";
    const fp = e.falsePositives.length ? e.falsePositives.map((f: string) => `- ${f}`).join("\n") : "- none";
    return [
      `### ${e.code} - ${e.scenarioId}`,
      "",
      `- PR: #${e.prNumber}`,
      `- Family: ${e.family}`,
      `- Terminal: ${e.terminal ? "yes" : "no"}${e.unavailable ? " (unavailable)" : ""}`,
      `- Score / event: ${e.review?.score ?? "-"} / ${e.review?.event ?? "-"}`,
      `- Reviewer: ${e.review?.reviewer ?? "-"}`,
      `- Findings: ${e.review?.findings.length ?? 0}; matched: ${Object.keys(e.matched).length}/${e.knownDefects.length}; recall: ${e.recall == null ? "-" : `${Math.round(e.recall * 100)}%`}`,
      `- Progress comments: ${e.progressCommentCount}; mention replies: ${e.mentionReplyCount}`,
      `- Check runs: ${e.checkRuns.length}`,
      `- Latency: ${e.latencySeconds ?? "-"}s`,
      e.note ? `- Note: ${e.note}` : "",
      "",
      "Failures:",
      failures,
      "",
      "Label false positives:",
      fp,
      "",
    ].filter(Boolean).join("\n");
  });

  return [
    "# CodeTurtle live evaluation report",
    "",
    `- Run: ${report.runId}`,
    `- Generated: ${report.generatedAt}`,
    `- Repository: ${report.repo}`,
    "",
    "## Summary",
    "",
    `| Metric | Value |`,
    `| :- | :- |`,
    `| Scenarios | ${s.scenarios} |`,
    `| Terminal progress reached | ${s.terminalCount}/${s.scenarios} |`,
    `| PR review bodies posted | ${s.reviewCount}/${s.scenarios} |`,
    `| Seeded defects | ${s.seededDefects} |`,
    `| Matched defects | ${s.matchedDefects} |`,
    `| Recall | ${s.recall == null ? "-" : `${Math.round(s.recall * 100)}%`} |`,
    `| Reported findings | ${s.reportedFindings} |`,
    `| Label false positives | ${s.labelFalsePositives} |`,
    `| Label precision proxy | ${s.labelPrecision == null ? "-" : `${Math.round(s.labelPrecision * 100)}%`} |`,
    `| No-op suggestion diffs | ${s.noOpSuggestions} |`,
    `| Hygiene failures | ${s.hygieneFailures} |`,
    `| Check runs | ${s.checkRunCount} |`,
    `| Average latency | ${s.averageLatencySeconds ?? "-"}s |`,
    `| Pass / needs review | ${s.passCount} / ${s.needsReviewCount} |`,
    "",
    "## Scenario results",
    "",
    "| Code | Scenario | Family | PR | Terminal | Score | Event | Findings | Recall | Checks | Latency | Verdict |",
    "| :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- |",
    ...rows,
    "",
    "## Details",
    "",
    ...details,
    "",
    "## Interpretation rules",
    "",
    "- `recall` counts seeded defects matched by file plus line or match hints. It is not full recall over all possible defects.",
    "- `label precision proxy` treats unmatched findings as false positives. Unmatched findings still need human review because they may be real, unseeded issues.",
    "- `check runs` are expected to be zero until the GitHub App is granted Checks read and write.",
    "- `verdict: review` means the harness found an observable mismatch or policy failure, not necessarily a wrong codefinding.",
    "",
  ].join("\n");
}

const command = process.argv[2];
if (command === "create") await create();
else if (command === "collect") await collect();
else throw new Error("Usage: live-eval.ts create|collect");
