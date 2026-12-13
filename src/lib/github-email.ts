/**
 * Pick the best email to store for a GitHub account.
 *
 * GitHub's /user endpoint can expose a public `@users.noreply.github.com`
 * address even when the account has a real, verified email. The /user/emails
 * endpoint is authoritative, so prefer a verified, non-noreply address from it.
 *
 * Pure functions only - safe to use from auth, scripts and tests.
 */

const NOREPLY_DOMAINS = ["users.noreply.github.com", "noreply.github.com"];

export interface GitHubEmailEntry {
  email: string;
  primary: boolean;
  verified: boolean;
}

export interface PickedGitHubEmail {
  email: string;
  verified: boolean;
}

export function isGitHubNoreplyEmail(email: string | null | undefined): boolean {
  const value = (email || "").trim().toLowerCase();
  if (!value.includes("@")) return false;
  return NOREPLY_DOMAINS.some((domain) => value.endsWith(`@${domain}`));
}

/**
 * Preference order:
 *  1. primary + verified, non-noreply
 *  2. any verified, non-noreply
 *  3. primary, non-noreply
 *  4. any non-noreply
 *  5. a real profile email (when /user/emails was unavailable)
 *  6. primary / first GitHub address (may be noreply)
 *  7. `<login>@users.noreply.github.com`
 */
export function pickGitHubEmail(input: {
  profileEmail?: string | null;
  emails?: readonly GitHubEmailEntry[] | null;
  login?: string | null;
}): PickedGitHubEmail | null {
  const entries = (input.emails ?? [])
    .map((entry) => ({
      email: (entry.email || "").trim().toLowerCase(),
      primary: Boolean(entry.primary),
      verified: Boolean(entry.verified),
    }))
    .filter((entry) => entry.email.includes("@"));

  const profileEmail = (input.profileEmail || "").trim().toLowerCase();
  const deliverable = entries.filter((entry) => !isGitHubNoreplyEmail(entry.email));

  const preferred =
    deliverable.find((entry) => entry.primary && entry.verified) ??
    deliverable.find((entry) => entry.verified) ??
    deliverable.find((entry) => entry.primary) ??
    deliverable[0];

  if (preferred) {
    return { email: preferred.email, verified: preferred.verified };
  }

  if (profileEmail && !isGitHubNoreplyEmail(profileEmail)) {
    const known = entries.find((entry) => entry.email === profileEmail);
    return { email: profileEmail, verified: known?.verified ?? false };
  }

  const fallback = entries.find((entry) => entry.primary) ?? entries[0];
  if (fallback) {
    return { email: fallback.email, verified: fallback.verified };
  }

  if (profileEmail) {
    return { email: profileEmail, verified: false };
  }

  if (input.login) {
    return {
      email: `${input.login.trim().toLowerCase()}@users.noreply.github.com`,
      verified: false,
    };
  }

  return null;
}
