/**
 * GitHub OAuth scopes CodeTurtle needs.
 *
 *  - read:user      profile (name/avatar/login)
 *  - user:email     read connected + verified emails (proper, non-noreply mail)
 *  - repo           read/write repository contents (private + public)
 *  - admin:repo_hook create/manage repository webhooks
 *
 * GitHub App *permissions* are a separate layer; these are the OAuth scopes
 * requested from the user. Requesting them is "asked by default at login".
 */
export const REQUIRED_GITHUB_SCOPES = ["read:user", "user:email", "repo", "admin:repo_hook"] as const;

/** Scope the user is asked to re-grant; `repo` covers repo access. */
export const REPO_SCOPE = "repo";
export const REPO_HOOK_SCOPE = "admin:repo_hook";

/** GitHub returns scope space-separated; `.env` uses comma-separated. */
export function parseGitHubScopes(scope: string | null | undefined): string[] {
  return (scope || "")
    .toLowerCase()
    .split(/[\s,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

export function hasGitHubScope(scope: string | null | undefined, needed: string): boolean {
  return parseGitHubScopes(scope).includes(needed.toLowerCase());
}

/** `repo` scope present? */
export function hasRepoScope(scope: string | null | undefined): boolean {
  return hasGitHubScope(scope, REPO_SCOPE);
}

/** `admin:repo_hook` present? */
export function hasRepoHookScope(scope: string | null | undefined): boolean {
  return hasGitHubScope(scope, REPO_HOOK_SCOPE);
}

/** `user:email` present? */
export function hasEmailScope(scope: string | null | undefined): boolean {
  return hasGitHubScope(scope, "user:email");
}
