import { cookies } from "next/headers";
import { DashboardShell } from "@/components/dashboard-shell";
import { PageSkeleton } from "@/components/ui/loading-skeletons";
import { Suspense } from "react";
import { requireAuth } from "@/lib/auth-utils";
import { isAdminUser } from "@/lib/admin";
import { getConsentState, touchUserActivity } from "@/lib/email";
import { withTransientDbRetry } from "@/lib/prisma";

export const dynamic = 'force-dynamic';

export default async function Layout({ children }: { children: React.ReactNode }) {
  const sidebarDefaultOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  const session = await withTransientDbRetry("dashboard-layout-auth", () => requireAuth());

  // Independent reads/writes run in parallel instead of serial round-trips.
  // Retried as a batch: the local DB pooler intermittently desyncs portals
  // under parallel load, and this batch must never 500 the whole shell.
  const [isAdmin, , consent] = await withTransientDbRetry("dashboard-layout", () =>
    Promise.all([
      isAdminUser(session.user.id),
      touchUserActivity(session.user.id), // at most one write per hour
      getConsentState(session.user.id),
    ]),
  );

  return (
    <DashboardShell isAdmin={isAdmin} consent={consent} sidebarDefaultOpen={sidebarDefaultOpen}>
      <Suspense fallback={<PageSkeleton className="p-4 md:p-6" />}>
        {children}
      </Suspense>
    </DashboardShell>
  );
}
