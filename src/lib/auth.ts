import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { prisma } from "@/lib/prisma";
import { createLogger } from "@/lib/logger";
import { pickGitHubEmail } from "@/lib/github-email";
import { REQUIRED_GITHUB_SCOPES } from "@/lib/github-scope";

const l = createLogger("auth");

function normalizeOrigin(value?: string | null) {
  if (!value) return null;
  return value.replace(/\/+$/, "");
}

const deploymentOrigin = process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null;
const authBaseURL =
  normalizeOrigin(process.env.BETTER_AUTH_URL) ||
  normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL) ||
  normalizeOrigin(deploymentOrigin) ||
  "http://localhost:3000";

// In development the app is often reached through a tunnel (tunnl.gg /
// Cloudflare); without these, Better Auth rejects POSTs (sign-out, sign-in
// callbacks) whose Origin is the tunnel URL. Dev-only — production trusts
// only explicitly configured origins.
const devTunnelOrigins =
  process.env.NODE_ENV === "production"
    ? []
    : ["https://keen-wave-7ad7a785.tunnl.gg", "https://*.trycloudflare.com"];

const trustedOrigins = [
  "http://localhost:3000",
  normalizeOrigin(process.env.BETTER_AUTH_URL),
  normalizeOrigin(process.env.NEXT_PUBLIC_APP_URL),
  normalizeOrigin(deploymentOrigin),
  ...devTunnelOrigins,
].filter((value, index, arr): value is string => Boolean(value) && arr.indexOf(value) === index);

if (!process.env.GITHUB_CLIENT_ID || !process.env.GITHUB_CLIENT_SECRET) {
  throw new Error(
    "Missing required environment variables: GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set"
  );
}

export { prisma };

export const auth = betterAuth({
  baseURL: authBaseURL,
  trustedOrigins,
  session: {
    expiresIn: 60 * 60 * 24 * 30, // 30 days
    updateAge: 60 * 60 * 24, // refresh session at most once a day
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60, // cache session lookup for 5 minutes
    },
  },
  advanced: {
    cookies: {
      state: {
        attributes: {
          sameSite: "lax",
          secure: process.env.NODE_ENV === "production",
        },
      },
    },
  },
  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID,
      clientSecret: process.env.GITHUB_CLIENT_SECRET,
      // Asked by default at login; repo + admin:repo_hook are required for
      // repo access and webhooks. Re-authorization requests the same scopes.
      scope: [...REQUIRED_GITHUB_SCOPES],
      getUserInfo: async (token) => {
        if (!token?.accessToken) {
          l.error("GitHub OAuth token missing access token during getUserInfo");
          return null;
        }

        const headers = {
          Authorization: `Bearer ${token.accessToken}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "codeturtle-auth",
        };

        try {
          const profileResponse = await fetch("https://api.github.com/user", { headers });
          if (!profileResponse.ok) {
            const body = await profileResponse.text();
            l.error("GitHub /user fetch failed", undefined, {
              status: profileResponse.status,
              body: body.slice(0, 300),
            });
            return null;
          }

          const profile = await profileResponse.json() as {
            id: number | string;
            login?: string;
            name?: string;
            email?: string | null;
            avatar_url?: string;
          };

          const githubEmails: Array<{ email: string; primary: boolean; verified: boolean }> = [];

          try {
            const emailResponse = await fetch("https://api.github.com/user/emails", { headers });
            if (emailResponse.ok) {
              const data = await emailResponse.json();
              if (Array.isArray(data)) {
                for (const entry of data) {
                  if (entry && typeof entry.email === "string") {
                    githubEmails.push({
                      email: entry.email,
                      primary: entry.primary === true,
                      verified: entry.verified === true,
                    });
                  }
                }
              }
            } else {
              const body = await emailResponse.text();
              l.warn("GitHub /user/emails fetch failed", {
                status: emailResponse.status,
                body: body.slice(0, 300),
              });
            }
          } catch (emailErr) {
            l.warn("GitHub /user/emails fetch errored", {
              error: emailErr instanceof Error ? emailErr.message : "Unknown error",
            });
          }

          // Never keep a noreply alias when GitHub exposes a real, verified
          // address connected to this account. The /user/emails endpoint is
          // authoritative; /user only shows the profile's public email.
          const chosenEmail = pickGitHubEmail({
            profileEmail: profile.email,
            emails: githubEmails,
            login: profile.login,
          });

          if (!chosenEmail) {
            l.error("GitHub user info missing email and login fallback");
            return null;
          }

          return {
            user: {
              id: String(profile.id),
              name: profile.name || profile.login || "",
              email: chosenEmail.email,
              image: profile.avatar_url,
              emailVerified: chosenEmail.verified,
            },
            data: profile,
          };
        } catch (err) {
          l.error("GitHub getUserInfo threw error", err as Error);
          return null;
        }
      },
    },
  },
});
