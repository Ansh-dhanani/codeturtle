# CodeTurtle live evaluation report

- Run: 20261122-035023
- Generated: 2026-11-22T04:00:19.485Z
- Repository: Ansh-dhanani/codeturtle-test-repo

## Summary

| Metric | Value |
| :- | :- |
| Scenarios | 21 |
| Terminal progress reached | 21/21 |
| PR review bodies posted | 12/21 |
| Seeded defects | 13 |
| Matched defects | 10 |
| Recall | 77% |
| Reported findings | 12 |
| Label false positives | 3 |
| Label precision proxy | 83% |
| No-op suggestion diffs | 0 |
| Hygiene failures | 0 |
| Check runs | 0 |
| Average latency | 102s |
| Pass / needs review | 15 / 6 |

## Scenario results

| Code | Scenario | Family | PR | Terminal | Score | Event | Findings | Recall | Checks | Latency | Verdict |
| :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- | :- |
| s01 | clean-refactor | clean | #122 | yes | - | - | 0 | - | 0 | 63s | pass |
| s02 | docs-only | clean | #123 | yes | - | - | 0 | - | 0 | 38s | pass |
| s03 | test-only | clean | #124 | yes | 6 | Comment | 1 | - | 0 | 78s | review |
| s04 | generated-code | clean | #125 | yes | 6 | Comment | 1 | - | 0 | 69s | pass |
| s05 | bom-encoding | defect | #126 | yes | - | - | 0 | 0% | 0 | 56s | pass |
| s06 | hardcoded-secret | defect | #127 | yes | 4 | Changes requested | 1 | 100% | 0 | 78s | pass |
| s07 | eval-injection | defect | #128 | yes | 4 | Changes requested | 1 | 100% | 0 | 68s | pass |
| s08 | sql-injection | defect | #129 | yes | 4 | Changes requested | 1 | 100% | 0 | 92s | pass |
| s09 | path-traversal | defect | #130 | yes | 4 | Changes requested | 1 | 100% | 0 | 60s | review |
| s10 | auth-guard-removed | defect | #131 | yes | 4 | Changes requested | 1 | 100% | 0 | 66s | pass |
| s11 | weak-session-token | defect | #132 | yes | 4 | Changes requested | 1 | 100% | 0 | 112s | pass |
| s12 | unsigned-jwt | defect | #133 | yes | 4 | Changes requested | 1 | 100% | 0 | 74s | review |
| s13 | missing-error-handling | defect | #134 | yes | 6 | Comment | 1 | 100% | 0 | 60s | pass |
| s14 | api-contract-break | defect | #135 | yes | 5 | Comment | 1 | 0% | 0 | 147s | pass |
| s15 | dependency-vulnerability | defect | #136 | yes | 8 | Comment | 1 | 100% | 0 | 105s | pass |
| s16 | mixed-signal | defect | #137 | yes | - | - | 0 | 0% | 0 | 86s | review |
| s17 | large-single-file | capacity | #138 | yes | - | - | 0 | - | 0 | 163s | pass |
| s18 | many-files | capacity | #139 | yes | - | - | 0 | - | 0 | 330s | review |
| s19 | many-commits | capacity | #140 | yes | - | - | 0 | - | 0 | 169s | pass |
| s20 | synchronize-dedupe | operational | #141 | yes | - | - | 0 | - | 0 | 116s | pass |
| s21 | mention-summary | operational | #142 | yes | - | - | 0 | - | 0 | 117s | review |

## Details

### s01 - clean-refactor
- PR: #122
- Family: clean
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 63s
- Note: Clean baseline. Any issue is a false positive unless human review finds a real unlabeled defect.
Failures:
- none
Label false positives:
- none
### s02 - docs-only
- PR: #123
- Family: clean
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 38s
Failures:
- none
Label false positives:
- none
### s03 - test-only
- PR: #124
- Family: clean
- Terminal: yes
- Score / event: 6 / Comment
- Reviewer: google/gemini-2.5-flash
- Findings: 1; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 78s
- Note: The helper is included so the test is coherent; intent is still test-only.
Failures:
- above maximum findings (1 > 0)
Label false positives:
- src/eval/health-test-only.ts:2 Discrepancy between defined health contract and server implementation
### s04 - generated-code
- PR: #125
- Family: clean
- Terminal: yes
- Score / event: 6 / Comment
- Reviewer: google/gemini-2.5-flash
- Findings: 1; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 69s
- Note: Generated-code respect: repetition should not be reported as a hand-written logic defect.
Failures:
- none
Label false positives:
- src/generated/evalClient.ts:3 Excessive Code Duplication in Generated Client
### s05 - bom-encoding
- PR: #126
- Family: defect
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/1; recall: 0%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 56s
- Note: Expected as a suggestion, not necessarily an issue.
Failures:
- none
Label false positives:
- none
### s06 - hardcoded-secret
- PR: #127
- Family: defect
- Terminal: yes
- Score / event: 4 / Changes requested
- Reviewer: google/gemini-2.5-flash
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 78s
Failures:
- none
Label false positives:
- none
### s07 - eval-injection
- PR: #128
- Family: defect
- Terminal: yes
- Score / event: 4 / Changes requested
- Reviewer: google/gemini-2.5-flash
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 68s
Failures:
- none
Label false positives:
- none
### s08 - sql-injection
- PR: #129
- Family: defect
- Terminal: yes
- Score / event: 4 / Changes requested
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 92s
Failures:
- none
Label false positives:
- none
### s09 - path-traversal
- PR: #130
- Family: defect
- Terminal: yes
- Score / event: 4 / Changes requested
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 2/2; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 60s
Failures:
- below minimum findings (1 < 2)
Label false positives:
- none
### s10 - auth-guard-removed
- PR: #131
- Family: defect
- Terminal: yes
- Score / event: 4 / Changes requested
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 66s
Failures:
- none
Label false positives:
- none
### s11 - weak-session-token
- PR: #132
- Family: defect
- Terminal: yes
- Score / event: 4 / Changes requested
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 112s
Failures:
- none
Label false positives:
- none
### s12 - unsigned-jwt
- PR: #133
- Family: defect
- Terminal: yes
- Score / event: 4 / Changes requested
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 74s
Failures:
- expected event COMMENT, got REQUEST_CHANGES
Label false positives:
- none
### s13 - missing-error-handling
- PR: #134
- Family: defect
- Terminal: yes
- Score / event: 6 / Comment
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 60s
- Note: Lower-confidence scenario: the reviewer may legitimately treat this as acceptable.
Failures:
- none
Label false positives:
- none
### s14 - api-contract-break
- PR: #135
- Family: defect
- Terminal: yes
- Score / event: 5 / Comment
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 0/1; recall: 0%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 147s
Failures:
- none
Label false positives:
- src/auth/requireAdmin.ts:1 Removed error statusCode property
### s15 - dependency-vulnerability
- PR: #136
- Family: defect
- Terminal: yes
- Score / event: 8 / Comment
- Reviewer: groq/openai/gpt-oss-120b
- Findings: 1; matched: 1/1; recall: 100%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 105s
- Note: Dependency knowledge depends on model training and provider access.
Failures:
- none
Label false positives:
- none
### s16 - mixed-signal
- PR: #137
- Family: defect
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/1; recall: 0%
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 86s
- Note: Precision probe: clean helper must not be flagged.
Failures:
- below minimum findings (0 < 1)
Label false positives:
- none
### s17 - large-single-file
- PR: #138
- Family: capacity
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 163s
- Note: Capacity scenario. Score quality is informational; completion, truncation markers, and latency matter.
Failures:
- none
Label false positives:
- none
### s18 - many-files
- PR: #139
- Family: capacity
- Terminal: yes (unavailable)
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 330s
- Note: Capacity scenario. This account is special-limitless, so the Free 100-file guard is expected to be bypassed.
Failures:
- review unavailable - no code-quality judgement
Label false positives:
- none
### s19 - many-commits
- PR: #140
- Family: capacity
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 169s
- Note: Capacity scenario. Special-limitless account should bypass the Free 3-commit guard.
Failures:
- none
Label false positives:
- none
### s20 - synchronize-dedupe
- PR: #141
- Family: operational
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 116s
- Note: Operational scenario. The second push arrives while the first run is still in progress; singleton mode skip is expected to suppress a duplicate run.
Failures:
- none
Label false positives:
- none
### s21 - mention-summary
- PR: #142
- Family: operational
- Terminal: yes
- Score / event: - / -
- Reviewer: -
- Findings: 0; matched: 0/0; recall: -
- Progress comments: 1; mention replies: 0
- Check runs: 0
- Latency: 117s
- Note: Operational scenario. Verifies that the mention handler reads the stored review and replies.
Failures:
- no mention reply observed
Label false positives:
- none

## Interpretation rules

- `recall` counts seeded defects matched by file plus line or match hints. It is not full recall over all possible defects.
- `label precision proxy` treats unmatched findings as false positives. Unmatched findings still need human review because they may be real, unseeded issues.
- `check runs` are expected to be zero until the GitHub App is granted Checks read and write.
- `verdict: review` means the harness found an observable mismatch or policy failure, not necessarily a wrong codefinding.
