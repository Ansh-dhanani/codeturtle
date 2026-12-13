# CodeTurtle — precise limits and capacity

_Last verified: 2026-11-22 against the deployed production build (`326c89e`)._

This document separates three kinds of limits:

- **Code-enforced** — hard constants in this repository. These are exact.
- **GitHub-enforced** — set by GitHub (rate limits, App permissions). Not changeable in code.
- **Provider-enforced** — set by Google / Groq / OpenRouter / Pinecone. Code has fallbacks, but no hardcoded quota numbers for these.

Line references point at the source of truth. When a number is not in code, it is labelled as such.

---

## 1. Plan limits (per user account)

Source: `src/lib/billing.ts` (PLANS), `src/lib/billing.server.ts`, `src/inngest/functions.ts:39-40`.

| Limit | Free | Pro | Enterprise | `SPECIAL_LIMITLESS_USERS` |
|---|---:|---:|---:|---:|
| Reviews per calendar month | **20** | **100** on managed keys; **unlimited** with own API key | **Unlimited** (`-1`) | **Unlimited** |
| Connected repositories | **5** | **10** | Unlimited | Unlimited |
| Reviews per PR per calendar month | **5** | **10** | Unlimited | Unlimited |
| Commits per PR | **3** | **5** | Unlimited | Unlimited |
| Changed files per PR | **100** | No file-count guard in code | No guard | No guard |
| Custom review prompt / rules | No | Yes | Yes | Yes |
| Paid model slugs / Anthropic | No | Yes | Yes | Yes |
| Monthly reset | Start of next calendar month | Same | — | — |

Details:

- Monthly usage is incremented **only after a review is stored as `completed`** (`functions.ts`, `Store review` step). Failed/unavailable reviews do not consume the monthly allowance.
- Per-PR reviews count **only completed reviews created in the current month** (`billing.server.ts:199-213`). Failed/unavailable runs do not count.
- Allowlist matching is case-insensitive against `accountId`, `name`, `email`, or email local-part (`billing.server.ts:8-22`). The evaluation account is on this list, so live-eval runs bypass all of the above.

**Important re-review detail:** an explicit `@codeturtle re-review` reuses the existing `codeReview` row for that SHA (so the per-PR count stays unchanged), but the `Store review` step still calls `incrementUsage()` — **each re-review consumes one monthly credit**.

---

## 2. What one review can process

### 2.1 Input budget

| Budget | Value | Source |
|---|---:|---|
| Diff text sent to the model | **24,000 characters** (compressed/truncated above this) | `review.ts:204` `MAX_DIFF_CHARS` |
| RAG / repository context text | **8,000 characters** | `review.ts:205` `MAX_RAG_CHARS` |
| File-context chunks | **8** symbol/file chunks + **4** extra + up to **4** symbol chunks (**16 max**) | `review.ts:202-203,1643-1647` |
| Per-chunk floor | **500 characters** | `review.ts:511,1644` |
| PR body included | **2,000 characters** | `review.ts:1574` |
| Truncated/excluded file names shown in coverage notes | **20 each** | `review.ts:532-533` |
| Changed files scanned for symbol grounding | **25** | `review.ts:1700` |
| File-review helper RAG | **5** chunks; `content.slice(0, 20,000)` | `review.ts:2361-2378` |

Code longer than the diff budget is compressed per file, then truncated; the review adds a coverage note naming truncated/excluded files. The model never sees the full diff of a large PR.

### 2.2 Output budget

| Budget | Professional/default | Short mode | Source |
|---|---:|---:|---|
| Issues (findings) | **5** | **4** | `review.ts:560-569` |
| Suggestions | **4** | **3** | `review.ts:560-569` |
| Positives | **3** | **2** | `review.ts:560-569` |
| Score | **0–10** integer | same | `review.ts:87,796` |
| Summary | **2,500 chars** | same | `review.ts:795` |
| Issue title / description / suggestion | **240 / 1,600 / 1,200 chars** | same | `review.ts:847,856-857` |
| Suggestion title / description | **220 / 1,200 chars** | same | `review.ts:924-925` |
| `codeBefore` / `codeAfter` | **4,000 chars each** | same | `review.ts:926-927` |
| Architecture notes | **1,200 chars** | same | `review.ts:954` |
| Diagram | **6,000 chars** | same | `review.ts:976` |
| Model output tokens | **8,192** (**1,200** low-credit recovery) | same | `review.ts:200-201` |

Score is deterministically clamped (`review.ts:760-765`):

- **0 findings → score ≥ 7**
- **≥1 critical → score ≤ 4**
- **≥1 warning → score ≤ 6**
- Review event is `REQUEST_CHANGES` when there is a critical, or when score < 5 with findings; otherwise `COMMENT`.

Findings are deduplicated by `file + line + category`, by normalized title/description, and by issue family per file. Only the first (highest-severity after sorting) survives.

### 2.3 Time / retries / concurrency

| Item | Value | Source |
|---|---:|---|
| Review generation timeout | **5 minutes** | `functions.ts:1147-1152` |
| Inngest function retries | **3** | `functions.ts:660` |
| GitHub API retry attempts | **3** (backoff 500 ms × attempt) | `functions.ts:93-114` |
| Prisma retry attempts | **3** | `functions.ts:41,63-75` |
| Provider rate-limit retry | **1** retry per model, then fall back | `review.ts:1772-1788` |
| Per-PR concurrency | **1** in-flight review; new event is **skipped**, not queued | `functions.ts:665-666` |
| Singleton rule | `skip` stale runs for the same PR | `functions.ts:666` |
| Same-SHA dedupe | Completed or in-flight review for same SHA is skipped, **except** explicit re-review | `functions.ts:888-946` |
| Webhook delivery dedupe TTL | **10 minutes** | `route.ts:7` |
| Webhook event dedupe TTL | **5 minutes** | `route.ts:8` |

---

## 3. GitHub output capacity

| Output | Capacity / rule |
|---|---|
| Progress comment | **1 per PR** — reused via `<!-- codeturtle-review-progress -->` marker (`functions.ts:1070-1091`) |
| Final review | **1** issue comment (no line findings) **or 1** PR review with up to **5** inline comments (`functions.ts:1337-1378`) |
| Inline comment bodies | severity + file/line + description (≤1,600 chars) + suggested fix |
| Check run | **1 per review**, named `CodeTurtle Review`; `status: completed`, `conclusion: success / failure / neutral` (`functions.ts:1034-1067,1537-1630`). GitHub renders the **App avatar** next to check annotations — upload the high-contrast `public/branding/codeturtle-app-avatar.png` as the App logo so it is not white-on-white |
| Check annotations | up to **50** issues + **25** suggestions; title ≤ **255** chars, message ≤ **64,000** chars, summary ≤ **60,000** chars (`functions.ts:1555-1593`) |
| Check conclusion | `failure` if `REQUEST_CHANGES`; `success` otherwise; `neutral` if provider unavailable (`functions.ts:1547-1548,1640-1650`) |
| PR description report | **1** managed block per PR, replaced each review; max **18,000** chars; lists up to **5** issues/suggestions/positives (`src/lib/review-description.ts`) |
| Operational comments | **1 per marker per PR** (monthly limit, per-PR limit, too many files, too many commits, quota) — updated, not duplicated (`route.ts`, `functions.ts:120-154`) |
| Mention replies | **1 per @codeturtle comment**; dedupe by comment ID + body hash for **5 minutes** (`route.ts:275-297`) |

Required GitHub App permissions (now enabled and verified on the test repo):

| Permission | Used for |
|---|---|
| Checks: Read and write | Check runs |
| Contents: Read and write | Fix-PR branch/commits |
| Pull requests: Read and write | Review submission, fix PRs |
| Issues: Read and write | Comments and mention replies |
| Metadata: Read | Required by GitHub |

GitHub API rate limits are **GitHub-defined**, not CodeTurtle constants. The local user token observed **5,000 requests/hour**; App installation tokens have their own GitHub-defined allowance and secondary rate limits. CodeTurtle retries `403`/`429`/`5xx` three times.

---

## 4. Mention commands — everything you can ask in a PR comment

Any PR comment or review comment containing `@codeturtle` triggers one reply. Routing is deterministic (`src/lib/mention-intent.ts`).

| You ask | Intent | What it does | Limits |
|---|---|---|---|
| `create a PR from the suggestions` | `create_fix_pr` | Creates branch + PR applying review suggestions | Requires completed review on current SHA, same-repo head (no fork), up to **4** mechanical suggestions with `codeBefore`/`codeAfter`; conflicts are skipped (`functions.ts:387-580`) |
| `re-review this PR` / `check again` / `recheck` | `rereview` | Starts a fresh review on the current head SHA | Bypasses same-SHA dedupe; still subject to monthly/per-PR limits; **consumes 1 monthly credit** |
| `show a diagram` / `mermaid` / `flowchart` | `diagram` | Mermaid diagram of changed components | Diff excerpt **4,000 chars**, RAG **6 chunks × 800 chars**, max **12 nodes**, **900 output tokens** (`functions.ts:2016-2041`) |
| `meme` / `gif` / `funny` | `meme` | Quip + GIF via external GIF service | No AI tokens; external service availability applies |
| `list issues` / `bugs` / `what's wrong` | `issues` | Latest stored review's issues | Shows first **5**, then "...and N more" (`functions.ts:2057`) |
| `summary` / `overview` | `summary` | Latest stored score + summary | No new review is run |
| `hi` / `hello` / `thanks` | `greeting` | Short capability reply | No AI tokens |
| (bare `@codeturtle`) | `empty` | Asks what you need | No AI tokens |
| Anything else, e.g. "why is this guard here?" | `question` | Grounded answer from PR + review + discussion + RAG | PR description **2,000 chars**, diff **12,000 chars**, **10** findings, **6** recent comments × **500 chars**, RAG **6 chunks × 800 chars**, answer ≤ **1,400 tokens** / **400 words** (`functions.ts:2084-2131`) |

All generated answers use the free-provider fallback chain (§6). If every model fails, the bot says so explicitly instead of dropping the reply.

---

## 5. AI providers, models, and quota behaviour

Source: `src/lib/ai-catalog.ts`, `src/module/ai/lib/review.ts:1437-1886,1895-2240`, `src/lib/ai-text-fallback.ts`.

| Stage | Primary | Fallback chain |
|---|---|---|
| Review (default) | `google/gemini-2.5-flash` | Groq `openai/gpt-oss-120b` → `openai/gpt-oss-20b` → `qwen/qwen3.8-27b`; then OpenRouter free models; then provider-specific fallbacks (Anthropic/OpenAI only if configured) |
| Judge pass | Same catalogue | Judges are not routed through `openrouter/auto` (`review.ts:994`) |
| Mention questions & diagrams | `google/gemini-2.5-flash` | Groq `openai/gpt-oss-120b` → `gpt-oss-20b` → `qwen/qwen3.8-27b` |
| Embeddings (RAG) | `gemini-embedding-001`, **1024** dimensions | Same model retried; **30 s** timeout |

Provider quotas are **not hardcoded**. In testing, Google's free quota was exhausted often enough that **8 of 12 reviews in the latest eval used Groq**. CodeTurtle does not multiply quota by creating extra keys; it fails over between free providers.

`SPECIAL_LIMITLESS_USERS` bypasses plan limits, **not** provider quotas.

---

## 6. Repository index (RAG) limits

Source: `src/module/ai/lib/rag.ts`.

| Item | Value |
|---|---:|
| Vector dimensions | **1,024** (fixed to match the existing Pinecone index) |
| One vector per file | Yes — whole-file, **not** semantic chunk-level |
| Max indexed text per file | **8,000 characters** |
| Upsert batch size | **100 vectors** |
| Default query `topK` | **10** |
| Review query `topK` | **2–3** per file/symbol query; file-review helper **5** |
| Mention query `topK` | **6** |
| Embedding timeout | **30 s** |
| Index availability probe | **once per server process** (cached) |

Known consequence: if the first availability probe fails, RAG stays disabled for that process until restart. Indexing happens on repository connect; a `repository.reindex` function exists (`functions.ts:620-621`) but **no code emits that event**, so newly pushed commits are not re-indexed automatically.

---

## 7. Hard feature limitations (not configurable)

- Reviews are limited to **5 issues / 4 suggestions / 3 positives** — they are not exhaustive. A clean or truncated review is reported honestly as clean/covered.
- A judge pass can remove **all** findings; its empty verdict stands (false negatives are accepted to keep false positives low).
- Only changed code is reviewed. Repository context comes from the RAG index, which can be stale (see §6).
- Diffs over **24,000 characters** are compressed/truncated; coverage notes list truncated files.
- Fix PRs do not support fork head branches, do not run tests, and apply only mechanical suggestions that include `codeBefore`/`codeAfter`. Conflicts are skipped, not resolved.
- Re-review does not create a new review record; it refreshes the existing one for that SHA and still consumes a monthly credit.
- Mention Q&A cannot browse arbitrary files live — it answers only from the diff, stored review, recent discussion, and RAG context provided to the model.
- Diagrams are Mermaid only, max 12 nodes, and based on changed files plus RAG context.
- Free plan has no custom prompts, no paid models, 5 repos, 3 commits/PR, 100 files/PR.
- Check runs require the GitHub App permissions in §3; branch-protection rules are configured per repository and are not automatic.
- Meme/GIF replies depend on an external GIF service; no AI tokens are used.
- Upgrade checkout is currently disabled; usage questions go to `dhananiansh01@gmail.com`.

---

## 8. How to raise the limits

| Want more of | Do this |
|---|---|
| Monthly reviews | Pro plan (100 on managed keys; unlimited with own key) or Enterprise (unlimited) |
| More repos | Pro (10) or Enterprise (unlimited) |
| More reviews/commits/files on one PR | Pro removes the file guard and raises commits to 5; Enterprise unlimited |
| Custom review rules / paid models | Pro or Enterprise |
| No shared-provider quota | Add your own API key (Pro/Enterprise BYOK bypasses monthly + per-PR caps) |
| Stale RAG context | Reinstall/connect the repository to reindex; automatic reindex is not wired up |

---

## 9. Current infra capacity — how many users / how much traffic

There is **no configured "maximum users" number in code**. Plan caps are per user; everything below is either a code-enforced concurrency rule or an external ceiling. No load/stress test has been run, so user counts are deliberately **not** invented.

### 9.1 What is actually capped in code

| Item | Current value | Effect on user count |
|---|---|---|
| Global concurrent reviews | **No cap configured** | Unlimited PRs can be reviewed at once as far as the app is concerned |
| Concurrent reviews **per PR** | **1** (`concurrency: limit 1`, `singleton: skip`) | Only one review per PR at a time; later events are dropped, not queued |
| Review timeout | **5 minutes** | A stuck review frees the per-PR slot after timeout |
| Webhook dedupe | **10 min delivery / 5 min event**, **in-memory per process** | On multiple server instances the cache is not shared, so a duplicate delivery can be processed twice |
| DB connection pool | `pg.Pool` default **10 connections per server process** (`src/lib/prisma.ts`) | Total DB capacity ≈ 10 × number of active server instances; no explicit cap configured |
| RAG availability cache | **once per process** | A transient Pinecone failure disables RAG for that process until restart |

### 9.2 The real ceiling: shared provider quota

Managed AI keys are **shared across all users**. There is no per-user AI quota isolation on managed keys.

- Google Gemini free quota was **exhausted during testing** — 8 of 12 reviews in the latest eval used the Groq fallback.
- Groq/OpenRouter free quotas are provider-defined and **not hardcoded here**.
- Because keys are shared, aggregate review volume is limited by these provider quotas, **not** by the sum of users' plan allowances.

So: a user's plan says 20 reviews/month on Free, but the deployment as a whole can only serve as many reviews as the shared provider quota allows before falling back (and eventually failing over all chains).

### 9.3 GitHub API ceiling (per installation)

GitHub defines the rate limit; CodeTurtle does not hardcode it. The local user token observed **5,000 requests/hour**.

A single review makes roughly **20–25 GitHub REST calls** (code-path estimate: `apps.getRepoInstallation` + `pulls.get`, `checks.create/update`, progress comment create/update, review/comment post, PR metadata, description update). A mention reply makes roughly **2–5 calls**.

At that estimate, one install with a 5,000/hour allowance could theoretically support on the order of **~200 reviews/hour** before GitHub throttling — assuming no other App traffic and no secondary rate limits. This is an estimate, not a measured benchmark.

### 9.4 Mentions are not metered by plan

Mention replies (`summary`, `issues`, `diagram`, `meme`, code questions, fix PR) **do not call `incrementUsage()`**. They are limited only by:

- GitHub API rate limit (few calls each),
- shared AI provider quota for `diagram` and code questions,
- 5-minute dedupe per comment.

So "how many mentions" has **no plan-level number** — it is bounded by the same shared infra as reviews.

### 9.5 Answer to "how many users can it handle?"

- **Per user:** exactly the plan numbers in §1 (20/100/unlimited reviews per month, 5/10/unlimited repos, etc.).
- **Across all users:** no code ceiling. Practical ceilings are (1) shared AI provider quota, (2) GitHub App rate limit per installation, (3) Inngest and Vercel plan limits (external, not visible in code), (4) DB pool of 10 connections per server process.
- **Observed:** a live run created 21 PRs and produced 12 reviews with no queue collapse; average latency ~102 s. That is the only measured throughput data available — **no concurrent-user stress test was performed**, so any larger user-count claim would be speculation.

---

## 10. Large-PR reliability (observed 2026-11-22)

### Free plan
- A PR with **> 100 changed files** is rejected before any AI call (`functions.ts:803-850`): one operational comment *"PR too large for the Free plan"*, **no review, no check run, no AI tokens spent**.
- A PR with **> 3 commits** is rejected the same way (`functions.ts:786-890`).
- This is the most reliable large-PR behaviour: deterministic, instant, and cheap.

### Pro / Enterprise / allowlisted accounts
The file and commit guards are skipped. CodeTurtle tries to review the whole PR, with these caps:

| Item | Cap |
|---|---:|
| Diff text | 24,000 chars (compressed/truncated above that) |
| RAG context | 8,000 chars, ≤16 chunks |
| Files used for symbol grounding | 25 |
| Findings | 5 issues / 4 suggestions / 3 positives |
| Review timeout | 5 minutes |
| Coverage note lists | up to 20 truncated + 20 excluded files |

### Measured results: 105-file PRs (3 independent PRs)
The same 105-file capacity fixture was reviewed in three separate runs: **#118** (2026-11-21 baseline), **#139** (2026-11-22 eval), and **#157** (2026-11-22 direct test). All three ended with *"Review unavailable — no code-quality judgement was made."* That is **3/3 unavailable**, not a single-PR anecdote.

Detailed measurement below is from the most recent one, #157 (105 files, 1 commit, allowlisted account):

- **Result:** no review. Progress comment ended with *"Review unavailable — no code-quality judgement was made."*
- **Latency:** ~**4 min 36 s** from PR creation to terminal state (progress comment created 07:21:18Z, updated 07:25:54Z).
- **Check run:** `completed` / **`neutral`** with title *"CodeTurtle review unavailable"* — it does **not** block merge.
- **Root cause from the check summary:** Google free-tier quota exceeded (`generate_content_free_tier_requests`), after **3 attempts**; no fallback provider succeeded.

So the failure in #157 was **provider quota, not the file count**. The cause of #118 and #139 was not exposed publicly at the time (check runs did not exist then), so quota is a strong inference for those two, not a confirmed measurement. The consistent *outcome* across 3/3 PRs is measured; the *single confirmed cause* is quota.

### Practical guidance
- Keep PRs **≤ 100 files** on Free — above that there is no review at all.
- On paid/allowlisted accounts, large PRs consume far more provider requests (up to 25 files × 3 RAG queries plus one large generation), so they are the first to fail when shared quota is low.
- There is no automatic retry after a quota failure. Re-run by pushing a new commit or asking `@codeturtle re-review` once quota has recovered.
- BYOK (Pro/Enterprise) removes the shared-quota ceiling; this is the reliable path for routinely reviewing large PRs.
- CodeTurtle never claims a judgement it could not verify: an unavailable review is labelled as such, and the check is neutral.

---

## 11. Evidence confidence — what is proven and what is not

This document mixes hard code facts with live observations. Here is the honest strength of each claim so nobody mistakes an estimate for a measurement.

| Claim in this document | Evidence | Confidence |
|---|---|---|
| Plan numbers (20/100/unlimited reviews, 5/10 repos, 5/10 per PR, 3/5 commits, 100 files) | Direct constants in `billing.ts` / `billing.server.ts` / `functions.ts` | **High — code fact** |
| Plan limits actually block a real Free user | **Not directly tested** — the evaluation/test account is in `SPECIAL_LIMITLESS_USERS`, so guards were bypassed in every live test | **Code-level only** |
| Diff 24,000 chars, RAG 8,000 chars, 16 chunks, 5/4/3 findings, 5-min timeout | Direct constants in `review.ts` / `functions.ts` | **High — code fact** |
| Score clamps, dedupe, severity policy, Mermaid quoting | 58 deterministic regression tests (`scripts/review-rules.test.ts`) + code | **High** |
| Check runs created and completed (`success`/`failure`/`neutral`) | Verified on PRs **#155** (success) and **#156** (failure) after the Int32 fix; earlier #150–#154 showed the stuck/in_progress bug that is now fixed | **Medium-high — 2 passing PRs** |
| Fix-PR command creates a branch and PR | Verified **once** (#150 → fix PR #151) | **Medium — 1 PR** |
| Mention commands (`summary`, `issues`, `re-review`, diagram, code question, greeting) | Verified across PRs **#145, #146, #147** with multiple commands each | **Medium-high — several PRs** |
| Re-review actually re-runs a review | Verified on **#146** (new GitHub review created, PR description report refreshed) | **Medium — 1 PR** |
| 105-file PRs end unavailable | **#118, #139, #157** — 3/3 independent PRs | **High for the outcome** |
| Cause of those failures is provider quota | **Confirmed for #157 only** (check-run summary: Google free-tier quota, 3 attempts); #118/#139 had no exposed reason | **Medium — inferred for 2 of 3** |
| Gemini quota exhaustion is common in this deployment | 8/12 reviews in the current eval used Groq fallback; repeated fallback in later tests; explicit quota error on #157 | **High — repeated observation** |
| ~20–25 GitHub REST calls per review; ~200 reviews/hour per 5,000/hour installation | Derived by counting code paths; **not measured with an API-call counter** | **Low — estimate only** |
| GitHub 5,000 requests/hour | Observed on the local user token via `/rate_limit`; App installation allowance is GitHub-defined, not measured here | **Medium** |
| DB pool = 10 connections per server process | `pg.Pool` default in `src/lib/prisma.ts`; no explicit `max` configured | **High — library default** |
| "How many users" ceiling | No stress test was run; only a 21-PR eval batch (~102 s average) | **None — deliberately no number claimed** |
| Webhook dedupe is per-process only | In-memory `Map` in the route module; no shared store | **High — code fact**, multi-instance duplication not observed |

**Bottom line:** the numeric caps are reliable because they are code constants. Behavioural claims are backed by 1–3 live PRs each, and the large-PR outcome is backed by 3/3 PRs but its cause is confirmed in only one. The throughput/user-count numbers are explicitly estimates, not benchmarks.

---

## 12. Source map

- Plans: `src/lib/billing.ts`, `src/lib/billing.server.ts`
- Review pipeline, guards, retries, posting, check runs, PR description, mentions: `src/inngest/functions.ts`
- Review caps, context budgets, score clamps, fallback chain: `src/module/ai/lib/review.ts`
- Mention intent routing: `src/lib/mention-intent.ts`
- Text fallback: `src/lib/ai-text-fallback.ts`
- Mermaid sanitising: `src/lib/mermaid.ts`
- PR description report: `src/lib/review-description.ts`
- RAG: `src/module/ai/lib/rag.ts`
- Webhook dedupe/events: `src/app/api/webhooks/github/route.ts`
- Model catalogue: `src/lib/ai-catalog.ts`
- Deterministic regression tests for these rules: `scripts/review-rules.test.ts` (58 passing at time of writing)
