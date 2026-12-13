import { auth } from "@/lib/auth";
import { isTransientDbError } from "@/lib/prisma";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

const SESSION_COOKIE_HINT = "better-auth.session_token";

/**
 * Session lookup that tolerates transient DB failures.
 *
 * Better Auth surfaces pooler/portal desyncs two ways: it throws an
 * INTERNAL_SERVER_ERROR, or it swallows the failure and returns `null` —
 * which looks identical to "signed out" and would bounce a signed-in user
 * to /login or render them as unconfigured. When a session cookie is
 * present, retry briefly; if every attempt died on a transient DB error,
 * rethrow so outer retry wrappers (withTransientDbRetry) can take another
 * pass instead of trusting a bogus "signed out".
 */
export async function getSession() {
  const requestHeaders = await headers();
  const hasSessionCookie = (requestHeaders.get("cookie") ?? "").includes(SESSION_COOKIE_HINT);
  const maxAttempts = hasSessionCookie ? 3 : 1;

  let transientError: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const session = await auth.api.getSession({ headers: requestHeaders });
      if (session) return session;
      transientError = null;
    } catch (error) {
      if (!isTransientDbError(error)) throw error;
      transientError = error;
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }

  // Cookie present but every attempt failed transiently: let the caller
  // decide (retry wrapper) rather than pretending the user is signed out.
  if (hasSessionCookie && transientError) throw transientError;
  return null;
}

export async function isAuthenticated() {
  const session = await getSession();
  return !!session;
}

export async function requireAuth() {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  return session;
}
