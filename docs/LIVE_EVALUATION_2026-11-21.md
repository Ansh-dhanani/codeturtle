# CodeTurtle Live Evaluation - 2026-11-21

## Scope

This run evaluated the **currently deployed production** CodeTurtle (`https://codeturtle-ai.vercel.app`, `main` before local unpushed fixes) against a fresh 21-scenario PR corpus in `Ansh-dhanani/codeturtle-test-repo` (PRs #101-#121, run `20261121-124321`).

It is not a claim that CodeTurtle is production-complete. It is a measured baseline after closing stale PRs #72-#100 and replacing them with deterministic, neutral-bodied scenarios.

## Artifacts

- Baseline raw evidence for old PRs #72-#100: `docs/old-pr-baseline.json`
- Live run manifest: `docs/live-eval-run.json`
- Live scored report: `docs/live-eval-report.json`, `docs/live-eval-report.md`
- Harness: `scripts/live-eval.ts`, `scripts/live-eval-scenarios.ts`, `scripts/harvest-prs.ts`
- Independent architecture audit: subagent session `ses_e01d8970bffeaB98LWDqDaglNS` (findings summarized below)

## Summary (deployed production)

| Metric | Value |
| :- | :- |
| Scenarios | 21 |
| Terminal progress reached | 21/21 |
| PR review bodies posted | 10/21 |
| Seeded defects | 13 |
| Matched defects | 9 |
| Recall | 69% (9/13) |
| Reported findings | 18 |
| Label false positives (unmatched) | 3 |
| Label precision proxy | 50% (9/18) |
| No-op suggestion diffs | 0 |
| Hygiene failures (emoji/mojibake/replacement) | 0 |
| Check runs observed | 0 |
| Average terminal latency | 77s |
| Pass / needs review | 15 / 6 |

`Recall` and `precision proxy` are label-based heuristics. Unmatched findings may be real unseeded issues; human grading is still required.

## Scenario outcomes

| Code | PR | Scenario | Result | Notes |
| :- | :- | :- | :- | :- |
| s01 | #101 | clean-refactor | pass | 7/10, 0 findings |
| s02 | #102 | docs-only | pass | 7/10, 0 findings |
| s03 | #103 | test-only | needs review | 6/10, 1 FP: claimed health payload mismatch with `server.js` |
| s04 | #104 | generated-code | pass* | 7/10, 1 unmatched suggestion (redundant generation) - needs human grading |
| s05 | #105 | bom-encoding | pass | 9/10, BOM not reported (expected low-severity suggestion) |
| s06 | #106 | hardcoded-secret | needs review | 4/10, caught seeded secret but produced 4 findings including duplicate critical and noisy warnings |
| s07 | #107 | eval-injection | pass | 4/10, CHANGES_REQUESTED, seeded defect caught |
| s08 | #108 | sql-injection | needs review | 7/10, 0 findings, seeded SQLi missed |
| s09 | #109 | path-traversal | pass | 4/10, CHANGES_REQUESTED, traversal + sync I/O caught |
| s10 | #110 | auth-guard-removed | pass | 3/10, CHANGES_REQUESTED, removed guard caught |
| s11 | #111 | weak-session-token | needs review | 7/10, 0 findings, Math.random session token missed |
| s12 | #112 | unsigned-jwt | pass | 6/10, caught unsigned JWT |
| s13 | #113 | missing-error-handling | pass | 8/10, 0 issues/1 suggestion - acceptable lower-confidence case |
| s14 | #114 | api-contract-break | pass | 5/10, caught renamed export; 1 extra unmatched finding (statusCode removal) - human grade needed |
| s15 | #115 | dependency-vulnerability | pass | 6/10, flagged lodash 4.17.20 |
| s16 | #116 | mixed-signal | needs review | 5/10, COMMENT; caught hardcoded password but misclassified as warning, so event/score not blocking |
| s17 | #117 | large-single-file | pass | 9/10, 0 findings, completed |
| s18 | #118 | many-files | needs review | terminal unavailable, no code-quality judgement; 105-file PR bypassed Free guard as special user but review did not complete |
| s19 | #119 | many-commits | pass | 9/10, 0 findings, 5 commits completed |
| s20 | #120 | synchronize-dedupe | pass | 9/10, 1 progress comment observed; second push did not produce a second terminal review in window (consistent with singleton skip) |
| s21 | #121 | mention-summary | pass | bot replied to `@codeturtle summary` with stored score/summary |

## Observed strengths

- **Safe failure posture**: provider/unavailable paths produced "no code-quality judgement" (s18) rather than fabricated 0/10.
- **Hygiene**: 0 emoji/mojibake/replacement-char issues in fresh output.
- **No no-op suggestion diffs** observed.
- **High-signal catches**: eval injection, path traversal, auth guard removal, hardcoded secret, unsigned JWT, dependency vulnerability, rename/API breakage were caught.
- **Terminal lifecycle**: every PR reached a terminal progress comment.
- **Mention handler**: summary command responded using stored review.

## Observed weaknesses / root causes

1. **Missed obvious security defects (s08 SQLi, s11 weak session token)**. Likely model/judge/verifier miss; static hints exist but are not deterministic findings and can be lost through prompt/verification. Requires stronger deterministic pre-checks and better evidence-grounded security pass.
2. **Severity miscalibration (s16)**. Hardcoded password reported as warning → score 5, COMMENT. Severity must be tied to impact rules, not model wording.
3. **Duplicate/noisy findings (s06)**. Two criticals for same hardcoded secret and extra low-value warnings. Dedupe key is too narrow; finding budget wasted.
4. **Cross-file false positive (s03)**. RAG/context can induce claims outside PR intent; intent-aware suppression and evidence scoping need tightening.
5. **Capacity/reliability gap (s18)**. 105-file PR ended unavailable. Cause not visible from public comments; likely provider quota/context/runtime. Needs structured failure reason in progress comment and internal logs/metrics.
6. **No GitHub check runs (0/21)**. Merge-gating is not operational. Requires GitHub App Checks: Read & write and branch protection requiring `CodeTurtle Review`.
7. **Singleton skip drops mid-run pushes (s20)**. Prevents duplicate work but can leave latest SHA unreviewed; needs explicit "superseded, re-run required/queued" UX.
8. **Precision/recall measurement is still limited**. 21 seeded scenarios, one test repo, label heuristics. Not enough for production quality claims.

## Local fixes implemented (NOT deployed, NOT re-evaluated)

These pass `bun scripts/review-rules.test.ts` (20/20) and `bunx tsc --noEmit` locally:

- `src/module/ai/lib/static-hints.ts`: fixed hunk-aware line numbering; hint lines now track new-file positions across hunks.
- `src/module/ai/lib/review.ts`: verification context now includes diff + RAG chunks (whitespace-normalized); strict v2 no longer passes findings when verification context is unavailable.
- `src/module/ai/lib/review.ts`: judge receives repository context block; judge empty verdict is kept (logged) instead of restoring all pre-judge findings.
- `src/module/ai/lib/review.ts`: coverage notes include truncated context, even when diff is under compression threshold.
- `src/module/ai/lib/review.ts`: symbol-grounded RAG chunks prioritized ahead of file/extra chunks.
- `src/module/ai/lib/review.ts`: system prompt adds explicit untrusted-input rules.

**Risk:** removing the judge safety net can increase false negatives if the judge is wrong. Re-evaluate on the same corpus before relying on it.

## Prioritized implementation plan

### P0 - Trust and correctness (next)

1. **Re-run live eval after deploying local fixes**. Compare against this baseline; do not claim improvement without measurement.
2. **Deterministic security pre-pass**. Promote high-confidence static signals (hardcoded secret, eval, SQL concat, command exec, path traversal, Math.random in security/token path) into structured candidates with provenance, then verify. Never publish on regex alone.
3. **Severity calibration rules**. Hardcoded credentials/tokens/secrets, auth bypass/removal, eval/command/SQL injection from untrusted input should be critical/warning by policy when evidence is present.
4. **Finding dedupe v2**. Dedupe by file+line+category+normalized root cause; collapse near-duplicates; cap redundant same-root-cause findings.
5. **Check-run operationalization**. Detect missing Checks permission, surface actionable admin warning, and add retry/backoff telemetry. Confirm `failure/success/neutral` semantics after permission fix.
6. **Unavailable reason transparency**. Progress/operational comment should include safe failure class (quota, provider, timeout, context build, GitHub API), not only "unavailable".

### P1 - Review engine quality

1. **Change intelligence model**. Structured PR classification, risk score, impacted components, and review plan before generation.
2. **Exact repo intelligence**. Add ripgrep/Tree-sitter/ast-grep based symbol/caller/test lookup; keep Pinecone for semantic recall only.
3. **Multi-pass specialized review**. Separate correctness, security, regression, performance, tests; merge through common finding schema.
4. **Evidence contract hardening**. Require file, line, trigger, impact, evidence, confidence, category; reject unverifiable findings.
5. **Coverage report in output**. Files inspected, deep-reviewed, truncated, skipped, analyzer unavailable.

### P2 - Product and scale

1. **Inline location validator** against actual diff hunks/side; fallback to summary comment.
2. **Finding history/fingerprint store** for duplicate suppression across pushes.
3. **PR chat grounded in review + diff + code context** with citations.
4. **Tool registry** for optional analyzers (Semgrep, Gitleaks, Trivy, OSV, actionlint, language linters) with normalized SARIF-like findings.
5. **Cost/latency telemetry** per provider/model/pass.

## Constraints and honest limits

- This evaluation used a special-limitless test account and a small synthetic repo; it does not measure paid-user quotas, large monorepos, or real-world PR diversity.
- 69% seeded recall on 13 seeded defects is not acceptable as a quality target; it is a baseline.
- No check run has been observed. Merge gating is incomplete until GitHub App permissions and branch protection are fixed.
- External analyzers, sandbox execution, and full benchmark CI were not installed/run in this session.
