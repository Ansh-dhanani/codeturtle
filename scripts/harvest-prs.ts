/**
 * Harvest raw GitHub evidence for a PR range.
 *
 * Usage:
 *   bun scripts/harvest-prs.ts --repo Ansh-dhanani/codeturtle-test-repo --from 72 --to 100 --out docs/old-pr-baseline.json
 *
 * Uses the existing `gh` login. Stores raw PR metadata, issue comments, reviews,
 * and check-runs for each PR head SHA. No interpretation happens here.
 * Writes incrementally so a flaky API does not lose completed work.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

type Args = {
  repo: string;
  from: number;
  to: number;
  out: string;
};

function parseArgs(): Args {
  const argv = process.argv.slice(2);
  const get = (name: string, fallback: string) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  return {
    repo: get("--repo", "Ansh-dhanani/codeturtle-test-repo"),
    from: Number(get("--from", "72")),
    to: Number(get("--to", "100")),
    out: get("--out", "docs/pr-baseline.json"),
  };
}

function ghOnce<T>(path: string): T {
  const raw = execFileSync("gh", ["api", path], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  return JSON.parse(raw) as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function gh<T>(path: string, attempts = 4): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return ghOnce<T>(path);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await sleep(400 * attempt * attempt);
    }
  }
  throw lastError;
}

const args = parseArgs();
mkdirSync(dirname(args.out), { recursive: true });
const entries: Array<Record<string, unknown>> = [];

function persist() {
  writeFileSync(
    args.out,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        repo: args.repo,
        range: [args.from, args.to],
        entries,
      },
      null,
      2,
    )}\n`,
  );
}

for (let pr = args.from; pr <= args.to; pr++) {
  try {
    const meta = await gh<Record<string, any>>(`repos/${args.repo}/pulls/${pr}`);
    const comments = await gh<Array<Record<string, any>>>(
      `repos/${args.repo}/issues/${pr}/comments?per_page=100`,
    );
    const reviews = await gh<Array<Record<string, any>>>(
      `repos/${args.repo}/pulls/${pr}/reviews?per_page=100`,
    );
    const headSha = meta.head?.sha as string | undefined;
    const checkRuns = headSha
      ? (
          await gh<{ check_runs: Array<Record<string, any>> }>(
            `repos/${args.repo}/commits/${headSha}/check-runs?per_page=100`,
          )
        ).check_runs
      : [];
    entries.push({
      number: pr,
      title: meta.title,
      state: meta.state,
      headSha,
      headRef: meta.head?.ref,
      createdAt: meta.created_at,
      updatedAt: meta.updated_at,
      comments,
      reviews,
      checkRuns,
    });
    process.stdout.write(`harvested #${pr}: ${comments.length} comments, ${reviews.length} reviews, ${checkRuns.length} checks\n`);
  } catch (error) {
    entries.push({
      number: pr,
      error: error instanceof Error ? error.message : String(error),
    });
    process.stdout.write(`failed #${pr}\n`);
  }
  persist();
}

process.stdout.write(`wrote ${args.out}\n`);
