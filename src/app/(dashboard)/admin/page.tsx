import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireAuth } from "@/lib/auth-utils";
import { isAdminUser } from "@/lib/admin";
import { getAdminOverview } from "@/module/admin/actions";
import { AdminDashboard } from "@/components/admin/admin-dashboard";
import { AdminSkeleton } from "@/components/ui/loading-skeletons";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};

async function AdminData() {
  const data = await getAdminOverview();
  return <AdminDashboard data={data} />;
}

export default async function AdminPage() {
  const session = await requireAuth();

  // Non-admins see a plain 404 — nothing hints the route exists.
  if (!(await isAdminUser(session.user.id))) {
    notFound();
  }

  return (
    <div className="px-4 py-6 md:px-6">
      <Suspense fallback={<AdminSkeleton />}>
        <AdminData />
      </Suspense>
    </div>
  );
}
