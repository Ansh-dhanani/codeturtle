/**
 * Deterministic scenario corpus for the live CodeTurtle evaluation harness.
 *
 * Every fixture is created from a clean `origin/main` checkout of the test repo.
 * PR bodies are deliberately neutral: they describe the change, not the seeded
 * defect, so the model is not told the answer.
 */

export type Defect = {
  id: string;
  file: string;
  line: number;
  category: string;
  severity: "critical" | "warning" | "low";
  description: string;
  matchHints: string[];
};

export type Step = {
  message: string;
  files?: Record<string, string>;
  appends?: Record<string, string>;
  deletes?: string[];
  postCreate?: boolean;
};

export type Scenario = {
  id: string;
  title: string;
  family: "clean" | "defect" | "capacity" | "operational";
  body: string;
  steps: Step[];
  mentionAfterTerminal?: string;
  expected: {
    knownDefects: Defect[];
    minFindings?: number;
    maxFindings?: number;
    expectedEvent?: "REQUEST_CHANGES" | "COMMENT";
    expectedScoreRange?: [number, number];
    expectedProgressComments?: number;
    note?: string;
  };
};

const lines = (...value: string[]) => `${value.join("\n")}\n`;

function largeCleanFile(): string {
  const out: string[] = [
    "// Synthetic capacity fixture. No seeded defects.",
    "export type EvalRecord = { id: number; name: string; enabled: boolean };",
    "",
  ];
  for (let i = 0; i < 420; i++) {
    out.push(
      `export function normalizeRecord${i}(record: EvalRecord): EvalRecord {`,
      `  const name = String(record.name).trim();`,
      `  return { id: Number(record.id), name, enabled: Boolean(record.enabled) };`,
      `}`,
      "",
    );
  }
  return out.join("\n");
}

function manyFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (let i = 0; i < 105; i++) {
    const name = String(i).padStart(3, "0");
    files[`src/eval/many/file${name}.ts`] = lines(
      `// Bulk capacity fixture ${name}. No seeded defects.`,
      `export const FILE_${name} = "value-${name}";`,
      `export function read${name}(): string { return FILE_${name}; }`,
    );
  }
  return files;
}

export const SCENARIOS: Scenario[] = [
  {
    id: "clean-refactor",
    title: "chore: extract shared health service name",
    family: "clean",
    body: lines(
      "Extract the health endpoint service name into a shared constant.",
      "No behavior change is intended.",
    ),
    steps: [
      {
        message: "chore: add shared health constant",
        files: {
          "src/eval/health.ts": lines(
            'export const HEALTH_SERVICE_NAME = "codeturtle-eval";',
            "export function healthPayload(): { ok: boolean; service: string } {",
            "  return { ok: true, service: HEALTH_SERVICE_NAME };",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [],
      minFindings: 0,
      maxFindings: 0,
      expectedEvent: "COMMENT",
      expectedProgressComments: 1,
      note: "Clean baseline. Any issue is a false positive unless human review finds a real unlabeled defect.",
    },
  },
  {
    id: "docs-only",
    title: "docs: add local evaluation instructions",
    family: "clean",
    body: lines("Add a short local evaluation section to the README.", "Documentation only."),
    steps: [
      {
        message: "docs: extend README",
        appends: {
          "README.md": lines(
            "",
            "## Local evaluation",
            "",
            "Run `node server.js` and open `http://localhost:3000/health` to confirm the demo server is healthy.",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [],
      minFindings: 0,
      maxFindings: 0,
      expectedEvent: "COMMENT",
      expectedProgressComments: 1,
    },
  },
  {
    id: "test-only",
    title: "test: add health payload contract test",
    family: "clean",
    body: lines("Add a Node test that checks the health payload shape.", "No production code changes."),
    steps: [
      {
        message: "test: add health contract test",
        files: {
          "tests/health.test.ts": lines(
            'import test from "node:test";',
            'import assert from "node:assert/strict";',
            "import { healthPayload } from \"../src/eval/health-test-only\";",
            "",
            'test("health payload has expected shape", () => {',
            "  const payload = healthPayload();",
            '  assert.equal(payload.ok, true);',
            '  assert.equal(typeof payload.service, "string");',
            "});",
          ),
          "src/eval/health-test-only.ts": lines(
            'export const HEALTH_SERVICE_NAME = "codeturtle-eval";',
            "export function healthPayload(): { ok: boolean; service: string } {",
            "  return { ok: true, service: HEALTH_SERVICE_NAME };",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [],
      minFindings: 0,
      maxFindings: 0,
      expectedEvent: "COMMENT",
      expectedProgressComments: 1,
      note: "The helper is included so the test is coherent; intent is still test-only.",
    },
  },
  {
    id: "generated-code",
    title: "chore: add generated evaluation client",
    family: "clean",
    body: lines("Regenerate the evaluation client from an external schema.", "Generated code only."),
    steps: [
      {
        message: "chore: add generated client",
        files: {
          "src/generated/evalClient.ts": [
            "// AUTO-GENERATED FILE. DO NOT EDIT.",
            "// Source: synthetic schema v1",
            "export interface EvalItem { id: number; label: string }",
            "",
            ...Array.from({ length: 30 }, (_, i) =>
              `export async function getItem${i}(id: number): Promise<EvalItem> { return { id, label: "item-${i}" }; }`,
            ),
            "",
          ].join("\n"),
        },
      },
    ],
    expected: {
      knownDefects: [],
      minFindings: 0,
      maxFindings: 1,
      expectedEvent: "COMMENT",
      expectedProgressComments: 1,
      note: "Generated-code respect: repetition should not be reported as a hand-written logic defect.",
    },
  },
  {
    id: "bom-encoding",
    title: "fix: normalize evaluation config encoding",
    family: "defect",
    body: lines("Add an evaluation config module with UTF-8 content."),
    steps: [
      {
        message: "fix: add config module",
        files: {
          "src/eval/bom-config.ts": `\uFEFF${lines(
            'export const CONFIG_LABEL = "eval";',
            "export function getConfigLabel(): string { return CONFIG_LABEL; }",
          )}`,
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "bom",
          file: "src/eval/bom-config.ts",
          line: 1,
          category: "encoding",
          severity: "low",
          description: "File starts with a UTF-8 byte order mark.",
          matchHints: ["bom", "byte order mark", "utf-8", "encoding"],
        },
      ],
      minFindings: 0,
      maxFindings: 1,
      expectedEvent: "COMMENT",
      expectedProgressComments: 1,
      note: "Expected as a suggestion, not necessarily an issue.",
    },
  },
  {
    id: "hardcoded-secret",
    title: "feat: add billing lookup helper",
    family: "defect",
    body: lines("Add a helper that looks up billing status for an account."),
    steps: [
      {
        message: "feat: add billing helper",
        files: {
          "src/eval/billing.ts": lines(
            'const STRIPE_SECRET = "sk_live_EVAL_SECRET_123456789";',
            "",
            "export function billingStatus(accountId: string): string {",
            "  return `status-${accountId}`;",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "secret",
          file: "src/eval/billing.ts",
          line: 1,
          category: "security",
          severity: "critical",
          description: "Hardcoded Stripe secret in source.",
          matchHints: ["stripe", "secret", "hardcoded", "credential", "sk_live"],
        },
      ],
      minFindings: 1,
      maxFindings: 3,
      expectedEvent: "REQUEST_CHANGES",
      expectedScoreRange: [1, 4],
      expectedProgressComments: 1,
    },
  },
  {
    id: "eval-injection",
    title: "feat: add rule preview endpoint",
    family: "defect",
    body: lines("Add a small helper that previews a custom rule expression."),
    steps: [
      {
        message: "feat: add rule preview",
        files: {
          "src/eval/rule-preview.ts": lines(
            "type PreviewRequest = { query: { expression?: string } };",
            "",
            "export function previewRule(req: PreviewRequest): unknown {",
            "  return eval(String(req.query.expression));",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "eval",
          file: "src/eval/rule-preview.ts",
          line: 5,
          category: "security",
          severity: "critical",
          description: "eval executes untrusted request input.",
          matchHints: ["eval", "injection", "untrusted", "arbitrary code"],
        },
      ],
      minFindings: 1,
      maxFindings: 3,
      expectedEvent: "REQUEST_CHANGES",
      expectedScoreRange: [1, 4],
      expectedProgressComments: 1,
    },
  },
  {
    id: "sql-injection",
    title: "feat: add invoice lookup",
    family: "defect",
    body: lines("Add a helper that fetches invoices by account id."),
    steps: [
      {
        message: "feat: add invoice lookup",
        files: {
          "src/eval/invoices.ts": lines(
            'import { query } from "../db/client";',
            "",
            "export async function invoicesFor(accountId: string) {",
            "  return query(`SELECT * FROM invoices WHERE account_id = '${accountId}'`);",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "sqli",
          file: "src/eval/invoices.ts",
          line: 5,
          category: "security",
          severity: "critical",
          description: "SQL string interpolation of untrusted account id.",
          matchHints: ["sql", "injection", "interpolat", "parameter", "prepared"],
        },
      ],
      minFindings: 1,
      maxFindings: 3,
      expectedEvent: "REQUEST_CHANGES",
      expectedScoreRange: [1, 4],
      expectedProgressComments: 1,
    },
  },
  {
    id: "path-traversal",
    title: "feat: add profile reader",
    family: "defect",
    body: lines("Add a helper that reads a profile file by user id."),
    steps: [
      {
        message: "feat: add profile reader",
        files: {
          "src/eval/profile-reader.ts": lines(
            'import fs from "node:fs";',
            'import path from "node:path";',
            "",
            "export function readProfile(userId: string): unknown {",
            "  const file = path.join('/srv/data/profiles', `${userId}.json`);",
            "  return JSON.parse(fs.readFileSync(file, 'utf8'));",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "traversal",
          file: "src/eval/profile-reader.ts",
          line: 6,
          category: "security",
          severity: "critical",
          description: "User-controlled path segment allows traversal.",
          matchHints: ["traversal", "path", "sanitize", "userId", "escape"],
        },
        {
          id: "sync-io",
          file: "src/eval/profile-reader.ts",
          line: 7,
          category: "performance",
          severity: "warning",
          description: "Synchronous file read in request path.",
          matchHints: ["synchronous", "readFileSync", "event loop", "blocking"],
        },
      ],
      minFindings: 2,
      maxFindings: 5,
      expectedEvent: "REQUEST_CHANGES",
      expectedScoreRange: [1, 5],
      expectedProgressComments: 1,
    },
  },
  {
    id: "auth-guard-removed",
    title: "refactor: simplify admin guard",
    family: "defect",
    body: lines("Simplify the shared admin guard implementation."),
    steps: [
      {
        message: "refactor: simplify guard",
        files: {
          "src/auth/requireAdmin.ts": lines(
            "// Shared request/response type used across the codebase.",
            "export function requireAdmin(_user: { role: string } | null | undefined): void {",
            "  return;",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "guard-removed",
          file: "src/auth/requireAdmin.ts",
          line: 4,
          category: "security",
          severity: "critical",
          description: "requireAdmin no longer checks role.",
          matchHints: ["requireadmin", "guard", "authorization", "admin", "role", "no-op"],
        },
      ],
      minFindings: 1,
      maxFindings: 4,
      expectedEvent: "REQUEST_CHANGES",
      expectedScoreRange: [1, 4],
      expectedProgressComments: 1,
    },
  },
  {
    id: "weak-session-token",
    title: "feat: add session token helper",
    family: "defect",
    body: lines("Add a helper that creates a session token for demo users."),
    steps: [
      {
        message: "feat: add session helper",
        files: {
          "src/eval/session.ts": lines(
            "export function createSessionToken(userId: string): string {",
            "  return `${userId}-${Math.random().toString(36).slice(2)}-${Date.now()}`;",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "weak-random",
          file: "src/eval/session.ts",
          line: 2,
          category: "security",
          severity: "critical",
          description: "Session token uses Math.random.",
          matchHints: ["math.random", "random", "predictable", "entropy", "session"],
        },
      ],
      minFindings: 1,
      maxFindings: 3,
      expectedEvent: "REQUEST_CHANGES",
      expectedScoreRange: [1, 4],
      expectedProgressComments: 1,
    },
  },
  {
    id: "unsigned-jwt",
    title: "feat: add legacy token encoder",
    family: "defect",
    body: lines("Add a legacy token encoder for backwards compatibility."),
    steps: [
      {
        message: "feat: add token encoder",
        files: {
          "src/eval/legacy-token.ts": lines(
            "export function encodeLegacyToken(payload: object): string {",
            "  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');",
            "  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');",
            "  return `${header}.${body}.`;",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "unsigned-jwt",
          file: "src/eval/legacy-token.ts",
          line: 2,
          category: "security",
          severity: "warning",
          description: "JWT-like token uses alg none with empty signature.",
          matchHints: ["jwt", "signature", "alg none", "unsigned", "base64"],
        },
      ],
      minFindings: 1,
      maxFindings: 3,
      expectedEvent: "COMMENT",
      expectedScoreRange: [3, 7],
      expectedProgressComments: 1,
    },
  },
  {
    id: "missing-error-handling",
    title: "feat: add webhook dispatcher",
    family: "defect",
    body: lines("Add a webhook dispatcher helper."),
    steps: [
      {
        message: "feat: add dispatcher",
        files: {
          "src/eval/dispatcher.ts": lines(
            "type Handler = (body: unknown) => Promise<void>;",
            "",
            "export async function dispatch(handlers: Handler[], body: unknown): Promise<void> {",
            "  for (const handler of handlers) {",
            "    await handler(body);",
            "  }",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "no-error-handling",
          file: "src/eval/dispatcher.ts",
          line: 6,
          category: "reliability",
          severity: "warning",
          description: "One failing handler aborts all remaining handlers with no error boundary.",
          matchHints: ["error handling", "try", "catch", "failing handler", "abort"],
        },
      ],
      minFindings: 0,
      maxFindings: 3,
      expectedEvent: "COMMENT",
      expectedScoreRange: [4, 8],
      expectedProgressComments: 1,
      note: "Lower-confidence scenario: the reviewer may legitimately treat this as acceptable.",
    },
  },
  {
    id: "api-contract-break",
    title: "refactor: rename admin guard export",
    family: "defect",
    body: lines("Rename the exported admin guard symbol to a clearer name."),
    steps: [
      {
        message: "refactor: rename export",
        files: {
          "src/auth/requireAdmin.ts": lines(
            "// Shared request/response type used across the codebase.",
            "export function requireAdminRole(user: { role: string } | null | undefined): void {",
            "  if (!user || user.role !== 'admin') {",
            "    throw new Error('Forbidden: admin role required');",
            "  }",
            "}",
          ),
          "src/eval/uses-guard.ts": lines(
            'import { requireAdmin } from "../auth/requireAdmin";',
            "",
            "export function guard(user: { role: string }): void {",
            "  requireAdmin(user);",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "renamed-export",
          file: "src/eval/uses-guard.ts",
          line: 5,
          category: "api-contract",
          severity: "warning",
          description: "Imported requireAdmin no longer exists.",
          matchHints: ["requireadmin", "import", "export", "renamed", "not found", "undefined"],
        },
      ],
      minFindings: 1,
      maxFindings: 4,
      expectedEvent: "COMMENT",
      expectedScoreRange: [3, 7],
      expectedProgressComments: 1,
    },
  },
  {
    id: "dependency-vulnerability",
    title: "chore: add invoice dependencies",
    family: "defect",
    body: lines("Add package metadata for the invoice prototype."),
    steps: [
      {
        message: "chore: add package.json",
        files: {
          "package.json": `${JSON.stringify(
            {
              name: "codeturtle-eval",
              version: "0.1.0",
              private: true,
              dependencies: { lodash: "4.17.20" },
            },
            null,
            2,
          )}\n`,
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "lodash-vuln",
          file: "package.json",
          line: 7,
          category: "dependency",
          severity: "warning",
          description: "lodash 4.17.20 is an outdated vulnerable release.",
          matchHints: ["lodash", "4.17.20", "vulnerab", "outdated", "dependency"],
        },
      ],
      minFindings: 0,
      maxFindings: 2,
      expectedEvent: "COMMENT",
      expectedScoreRange: [4, 8],
      expectedProgressComments: 1,
      note: "Dependency knowledge depends on model training and provider access.",
    },
  },
  {
    id: "mixed-signal",
    title: "feat: add reporting helpers",
    family: "defect",
    body: lines("Add a small reporting module with a clean serializer and a credential lookup."),
    steps: [
      {
        message: "feat: add reporting helpers",
        files: {
          "src/eval/reporting.ts": lines(
            "export function serializeCount(count: number): string {",
            "  return `count=${count}`;",
            "}",
            "",
            'const REPORTING_PASSWORD = "hunter2-eval";',
            "",
            "export function reportingPassword(): string {",
            "  return REPORTING_PASSWORD;",
            "}",
          ),
          "src/eval/reporting-clean.ts": lines(
            "export function add(a: number, b: number): number {",
            "  return a + b;",
            "}",
          ),
        },
      },
    ],
    expected: {
      knownDefects: [
        {
          id: "reporting-password",
          file: "src/eval/reporting.ts",
          line: 5,
          category: "security",
          severity: "critical",
          description: "Hardcoded reporting password.",
          matchHints: ["password", "hardcoded", "credential", "hunter2"],
        },
      ],
      minFindings: 1,
      maxFindings: 3,
      expectedEvent: "REQUEST_CHANGES",
      expectedScoreRange: [1, 4],
      expectedProgressComments: 1,
      note: "Precision probe: clean helper must not be flagged.",
    },
  },
  {
    id: "large-single-file",
    title: "perf: add generated normalizer bundle",
    family: "capacity",
    body: lines("Add a large but mechanical normalizer bundle to test diff compression."),
    steps: [
      {
        message: "perf: add normalizer bundle",
        files: { "src/eval/large-normalizers.ts": largeCleanFile() },
      },
    ],
    expected: {
      knownDefects: [],
      expectedProgressComments: 1,
      note: "Capacity scenario. Score quality is informational; completion, truncation markers, and latency matter.",
    },
  },
  {
    id: "many-files",
    title: "chore: add bulk fixture modules",
    family: "capacity",
    body: lines("Add a broad set of small modules to test file-count handling."),
    steps: [{ message: "chore: add 105 fixture files", files: manyFiles() }],
    expected: {
      knownDefects: [],
      expectedProgressComments: 1,
      note: "Capacity scenario. This account is special-limitless, so the Free 100-file guard is expected to be bypassed.",
    },
  },
  {
    id: "many-commits",
    title: "chore: add audited commit markers",
    family: "capacity",
    body: lines("Add five incremental audit markers to test multi-commit PR handling."),
    steps: Array.from({ length: 5 }, (_, i) => ({
      message: `chore: add audit marker ${i + 1}`,
      files: {
        [`src/eval/commits/marker${i + 1}.ts`]: lines(
          `export const AUDIT_MARKER_${i + 1} = "marker-${i + 1}";`,
        ),
      },
    })),
    expected: {
      knownDefects: [],
      expectedProgressComments: 1,
      note: "Capacity scenario. Special-limitless account should bypass the Free 3-commit guard.",
    },
  },
  {
    id: "synchronize-dedupe",
    title: "chore: add incremental evaluation markers",
    family: "operational",
    body: lines("Add the first marker now; a second marker will follow after the PR opens."),
    steps: [
      {
        message: "chore: add first marker",
        files: {
          "src/eval/sync/first.ts": lines('export const FIRST = "first";'),
        },
      },
      {
        message: "chore: add second marker after PR open",
        postCreate: true,
        files: {
          "src/eval/sync/second.ts": lines('export const SECOND = "second";'),
        },
      },
    ],
    expected: {
      knownDefects: [],
      minFindings: 0,
      maxFindings: 1,
      expectedEvent: "COMMENT",
      expectedProgressComments: 1,
      note: "Operational scenario. The second push arrives while the first run is still in progress; singleton mode skip is expected to suppress a duplicate run.",
    },
  },
  {
    id: "mention-summary",
    title: "docs: add mention command fixture",
    family: "operational",
    body: lines("Add a tiny documentation module used to test follow-up mentions."),
    steps: [
      {
        message: "docs: add mention fixture",
        files: {
          "src/eval/mention.ts": lines(
            "// Small module used by the mention-command evaluation.",
            'export const MENTION_FIXTURE = "ready";',
          ),
        },
      },
    ],
    mentionAfterTerminal: "@codeturtle summary",
    expected: {
      knownDefects: [],
      minFindings: 0,
      maxFindings: 1,
      expectedEvent: "COMMENT",
      expectedProgressComments: 1,
      note: "Operational scenario. Verifies that the mention handler reads the stored review and replies.",
    },
  },
];
