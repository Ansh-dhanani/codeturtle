"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AppShell } from "@/components/app-shell";
import { EmailConsentDialog } from "@/components/email/consent-dialog";
import { getUserSetupStatus } from "@/module/repository/actions";
import type { ConsentState } from "@/lib/email";

// Must match the snooze key written by the onboarding flow's "Skip for now".
const SETUP_SNOOZE_KEY = "ct-setup-snoozed";

/**
 * Dashboard shell wiring the app-shell components to the current route so the
 * sidebar highlights the active page and the header shows the right crumb.
 *
 * Also enforces guided setup: landing on the dashboard with incomplete
 * steps (app not installed, or no repository connected) redirects to
 * /onboarding to finish them step by step. Other pages stay reachable, and
 * "Skip for now" snoozes the redirect for the session.
 */
export function DashboardShell({
	children,
	isAdmin = false,
	consent = null,
	sidebarDefaultOpen = true,
}: {
	children: React.ReactNode;
	isAdmin?: boolean;
	consent?: ConsentState | null;
	sidebarDefaultOpen?: boolean;
}) {
	const pathname = usePathname();
	const redirectedRef = useRef(false);

	const { data: setup } = useQuery({
		queryKey: ["setup-status"],
		queryFn: getUserSetupStatus,
		staleTime: 60_000,
		retry: 1,
	});

	useEffect(() => {
		if (!setup || redirectedRef.current) return;
		if (setup.installationCheckFailed) return;
		if (setup.complete) return;
		if (pathname !== "/dashboard") return;
		try {
			if (window.sessionStorage.getItem(SETUP_SNOOZE_KEY) === "1") return;
		} catch {
			// Storage unavailable — still redirect; onboarding has its own skip.
		}
		redirectedRef.current = true;
		// Hard navigation, not router.replace: the dashboard RSC stream may
		// still be in flight when this fires, and a soft route swap at that
		// moment mixes the dashboard document with the onboarding tree
		// (hydration mismatch). A full load renders /onboarding cleanly.
		window.location.replace(`/onboarding?next=${encodeURIComponent(pathname)}`);
	}, [setup, pathname]);

	return (
		<AppShell pathname={pathname} isAdmin={isAdmin} sidebarDefaultOpen={sidebarDefaultOpen}>
			{/* Onboarding has its own email card — never ask twice on that page. */}
			{consent && pathname !== "/onboarding" ? (
				<EmailConsentDialog open={consent.needsConsent} email={consent.email} hasProperEmail={consent.hasProperEmail} />
			) : null}
			{children}
		</AppShell>
	);
}
