# Email updates

CodeTurtle sends opt-in email updates for review alerts, billing notices,
product changes, and a short re-engagement ladder. Everything runs on free
provider tiers and every message can be turned off without signing in.

- Provider-agnostic, plain HTTPS (`fetch`), no SDK dependency.
- No email is sent unless the user explicitly opted in for that category.
- Every message carries `List-Unsubscribe` and RFC 8058 one-click headers.
- Hard caps keep usage below the free tier even on a busy day.

Source of truth:

| Area | File |
| --- | --- |
| Provider config, caps, app URL | `src/lib/email/config.ts` |
| Resend / Brevo HTTP senders, dry run | `src/lib/email/provider.ts` |
| Consent + category gating | `src/lib/email/preferences.ts` |
| Quota + per-user throttle | `src/lib/email/quota.ts`, `src/lib/email/send.ts` |
| Templates and layout | `src/lib/email/templates.ts`, `src/lib/email/theme.ts` |
| Jobs (digest, usage, re-engagement) | `src/lib/email/jobs.ts` |
| Unsubscribe token + links | `src/lib/email/tokens.ts` |
| GitHub email selection | `src/lib/github-email.ts`, used by `src/lib/auth.ts` |
| Signed-in settings actions | `src/module/email/actions.ts` |
| Public token routes | `src/app/api/email/*`, `src/app/email/preferences` |
| Cron registration | `src/inngest/functions.ts` (`daily-email-jobs`) |

## Free-tier setup

Both providers work with the same code. Configure exactly one key and the
provider is detected automatically (or set `EMAIL_PROVIDER` explicitly).

### Resend (recommended)

1. Create a free account at <https://resend.com>.
2. Add and verify a sending domain (DNS records). For a quick test the
   `onboarding@resend.dev` sender works, but it can only email your own address.
3. Create an API key and set `RESEND_API_KEY`.
4. Set `EMAIL_FROM` to an address on the verified domain.

Free tier: **3,000 emails/month, 100/day**. Code caps default below this.

### Brevo (fallback)

1. Create a free account at <https://brevo.com>.
2. Verify a sender/domain in the dashboard.
3. Create an API key and set `BREVO_API_KEY`.

Free tier: **300 emails/day**. Use this if Resend is unavailable; the daily cap
should be lowered to `EMAIL_DAILY_CAP=250` or similar.

### Environment variables

```dotenv
# Optional: resend | brevo | none. Auto-detected from the key when omitted.
EMAIL_PROVIDER=resend
RESEND_API_KEY=re_...
# BREVO_API_KEY=xkeysib-...

EMAIL_FROM=updates@your-verified-domain.com
EMAIL_FROM_NAME=CodeTurtle
EMAIL_REPLY_TO=support@your-domain.com
EMAIL_COMPANY_ADDRESS="CodeTurtle, 123 Example St, City, Country"

# Keep below the provider free tier.
EMAIL_DAILY_CAP=90
EMAIL_MONTHLY_CAP=2800

# Compose and log without sending. Defaults on outside production when no
# provider key is present.
# EMAIL_DRY_RUN=1

# Used for links in email. Falls back to BETTER_AUTH_URL or localhost.
NEXT_PUBLIC_APP_URL=https://app.codeturtle.dev
```

If no provider key is configured:

- in development the system runs in dry-run mode and writes `EmailLog` rows
  without sending;
- in production email is disabled and nothing is queued.

## Consent model

| `emailOptIn` | Meaning | Can send? |
| --- | --- | --- |
| `null` | Never asked | No |
| `true` | Opted in | Yes, per category flag |
| `false` | Explicitly declined | No |

- The dashboard shows a one-time consent dialog for users with `null` and a
  deliverable address. "Ask me later" snoozes for 14 days; "No thanks" stores
  `false` and the dialog stops.
- GitHub `@users.noreply.github.com` addresses are treated as undeliverable:
  no consent prompt and no email.
- Sending always requires **both** `emailOptIn === true` and the matching
  category flag. This is enforced in one place: `canEmailCategory()`.

Categories and their columns:

| Category | Column | Use |
| --- | --- | --- |
| `reviews` | `emailReviewUpdates` | Immediate critical alerts + daily digest |
| `subscription` | `emailSubscriptionUpdates` | Usage warnings and billing notices |
| `product` | `emailProductUpdates` | Welcome and product announcements |
| `reengagement` | `emailReEngagement` | Inactivity nudges |

Users can change every category from:

- **Settings -> Notifications** (`EmailPreferences` card, signed in)
- **Notifications** page (same card)
- the link at the bottom of any email (`/email/preferences?token=...`), no login

## GitHub email addresses

GitHub's `/user` endpoint can return a public `@users.noreply.github.com` alias
even when the account has a real, verified address. Since noreply addresses are
undeliverable, sign-in always consults `/user/emails` (the `user:email` scope)
and stores the best address connected to that GitHub account:

1. primary + verified, non-noreply;
2. any verified, non-noreply;
3. primary, non-noreply;
4. any non-noreply;
5. the real profile email, if `/user/emails` was unavailable;
6. a GitHub address (may be noreply) when nothing else exists.

A noreply alias is only stored when GitHub exposes no real address at all. This
logic lives in `pickGitHubEmail()` and is covered by `email-rules.test.ts`.

Better Auth does **not** rewrite an existing user's email on a normal sign-in.
Accounts created before this logic was added keep their noreply alias until the
backfill script runs:

```bash
# Dry run (default): prints what would change, writes nothing.
bun scripts/backfill-github-emails.ts

# Apply the changes.
bun scripts/backfill-github-emails.ts --apply
```

The script reads each GitHub `Account.accessToken`, calls `/user/emails`, and
only updates `user.email` / `user.emailVerified`. It never sends email and
does not change consent flags. Tokens that are missing, revoked, or encrypted
with a different secret are reported as failures; sign those users in again
with `user:email` access before retrying. If GitHub returns only a noreply
alias, the account is skipped because there is no deliverable address to store.

## Unsubscribe

Every outgoing message includes:

```text
List-Unsubscribe: <https://app.example.com/api/email/unsubscribe?token=...>
List-Unsubscribe-Post: List-Unsubscribe=One-Click
```

- The token is stable per user (`user.emailUnsubscribeToken`, 24 random bytes,
  base64url) and is created lazily before the first send.
- `POST /api/email/unsubscribe` supports JSON and form bodies, so mail clients
  can unsubscribe without opening a browser.
- `GET` renders a confirmation page with a button. A `category` query parameter
  turns off one category; omitting it opts out of everything.
- `/email/preferences?token=...` is a public preferences page for opting back in.
- Tokens only grant access to that one user's email preferences; they cannot be
  used to read or change anything else.

## Jobs and limits

The Inngest function `daily-email-jobs` runs at **08:00 UTC** every day:

```text
0 8 * * *
```

It runs digest, usage, then re-engagement. Immediate review alerts are sent
inline from the review pipeline, not by the cron.

| Job | Behavior | Dedupe / throttle |
| --- | --- | --- |
| Review alert | Sent for critical findings, score <= 4, or `REQUEST_CHANGES` | One alert per PR per 20h |
| Review digest | One email for reviews from the last 24h | One digest per user per 20h; duplicate PR rows collapse to the newest; PRs that already triggered an immediate alert are skipped |
| Usage warning | Sent at 80% and 100% of the monthly review allowance | `usageWarningPeriod = YYYY-MM:threshold`, never repeats a period |
| Re-engagement | Stages at 7 / 21 / 45 inactive days | Max one stage per 7 days, stops after stage 3, any dashboard activity resets the ladder |

Global safeguards in `sendUserEmail`:

- opt-in + category consent check;
- deliverable-address check (rejects `users.noreply.github.com`);
- `EMAIL_DAILY_CAP` / `EMAIL_MONTHLY_CAP` across all users, counted from
  real `sent` rows in `EmailLog` (UTC day/month);
- at most **3 scheduled emails per user per UTC day**;
- at most **1 scheduled marketing email per user per day** (product and
  re-engagement);
- best-effort `EmailLog` row for every attempt (`sent`, `dry_run`, `skipped`,
  `failed`).

The transactional welcome confirmation and the "send test email" button are not
blocked by the per-user throttle (the test button has its own one-per-hour
limit), though their log rows still count toward that user's daily total and
toward the global provider caps.

Dry-run sends are logged as `dry_run` and do **not** consume provider quota or
advance `lastEmailAt`, `usageWarningPeriod`, or the re-engagement stage. They do
count toward the per-user daily throttle, matching what a real send would do.

The free-tier caps are code caps, not provider caps. Keep them comfortably
below the provider limit so a burst can never cross into paid usage.

## Database

The email system adds:

- consent and category columns on `user`;
- activity/state columns (`lastActiveAt`, `lastEmailAt`, `reEngagementStage`,
  `lastReEngagementAt`, `usageWarningPeriod`);
- `emailUnsubscribeToken` (unique);
- the `email_log` table;
- indexes on `lastActiveAt` and `(emailOptIn, emailReEngagement)`.

Migrations:

```text
prisma/migrations/20261206000000_add_email_preferences
prisma/migrations/20261206001000_add_email_indexes
```

Apply with:

```bash
bunx prisma migrate deploy
bunx prisma generate
```

Deploying the migration is additive and safe for existing users: they start
with `emailOptIn = null`, so nothing is sent until they accept the prompt.

## Testing

Deterministic unit tests (no DB, no network):

```bash
bun scripts/email-rules.test.ts
```

Preview every template as HTML + text under `backups/email-previews/`:

```bash
bun scripts/email-preview.ts
```

Integration test against a **development** database:

```bash
EMAIL_DRY_RUN=1 EMAIL_TEST_ALLOW_DB=1 bun scripts/email-dev-test.ts
```

The integration script:

- refuses to run without `EMAIL_DRY_RUN=1` and `EMAIL_TEST_ALLOW_DB=1`;
- creates synthetic users under a unique `emailtest-*` prefix;
- exercises digest dedupe, 80% usage warning, re-engagement stage 1, opt-out,
  never-asked, noreply, no-subscription, per-user daily cap, usage dedupe and
  token lookup;
- asserts that skipped users receive nothing, then deletes every fixture.

Never run it against production. The guard exists so a missing env var cannot
silently seed a live database.

## Operational notes

- Add `RESEND_API_KEY` (or `BREVO_API_KEY`) and `EMAIL_FROM` to the deployment
  environment, then verify one real send before enabling the cron.
- Keep `EMAIL_DRY_RUN` unset in production; it defaults off there when a
  provider is configured.
- If the daily cap is hit, emails are skipped (and logged) rather than queued;
  the next day's UTC window starts fresh.
- `EmailLog` is the audit trail. It is safe to prune rows older than 90 days if
  the table grows, but keep recent rows for dedupe and quota accuracy.
