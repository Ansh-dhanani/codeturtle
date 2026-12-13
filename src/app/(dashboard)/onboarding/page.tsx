import { requireAuth } from "@/lib/auth-utils";
import { withTransientDbRetry } from "@/lib/prisma";
import { tryGetInstallationOctokit } from "@/lib/github-app";
import { getUserSetupStatus } from "@/module/repository/actions";
import { OnboardingFlow } from "@/components/onboarding/onboarding-flow";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Finish setup",
  robots: { index: false, follow: false },
};

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Path-relative only, no protocol-relative URLs (`//evil.com`). */
function safeNextPath(value: string | string[] | undefined): string {
  const raw = firstParam(value);
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || /[\s\\]/.test(raw)) return "/dashboard";
  return raw;
}

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ repo?: string | string[]; next?: string | string[] }>;
}) {
  await withTransientDbRetry("onboarding-auth", () => requireAuth());
  const params = await searchParams;

  const repoRaw = firstParam(params.repo);
  const pendingRepo = repoRaw && REPO_PATTERN.test(repoRaw) ? repoRaw : null;
  const nextPath = safeNextPath(params.next);
  const status = await withTransientDbRetry("onboarding-status", () => getUserSetupStatus());

  // Step 2 must be repo-scoped when a specific repo is pending: the app can
  // be installed on the account yet not include this repo (partial selection
  // or wrong account), in which case Connect would keep failing.
  let pendingRepoInstalled = true;
  if (pendingRepo) {
    const [owner, repo] = pendingRepo.split("/");
    try {
      pendingRepoInstalled = (await tryGetInstallationOctokit(owner, repo)) !== null;
    } catch {
      pendingRepoInstalled = false;
    }
  }

  return (
    <div className="px-4 py-6 md:px-6">
      <OnboardingFlow
        initialStatus={status}
        pendingRepo={pendingRepo}
        pendingRepoInstalled={pendingRepoInstalled}
        nextPath={nextPath}
      />
    </div>
  );
}
