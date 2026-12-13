"use client";

import { useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { connectRepositoryByFullName, type UserSetupStatus } from "@/module/repository/actions";
import { setMyEmailConsent, updateProperEmail } from "@/module/email/actions";
import { authenticateWithGithub } from "@/utils/auth";
import { Check, ExternalLink, Loader2, Mail, RefreshCw } from "lucide-react";

// Must match the snooze key read by the dashboard guard (dashboard-shell.tsx).
const SETUP_SNOOZE_KEY = "ct-setup-snoozed";

type StepState = "done" | "current" | "todo";

function StepShell({
  index,
  title,
  description,
  state,
  children,
}: {
  index: number;
  title: string;
  description: string;
  state: StepState;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex gap-4 p-5">
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
          state === "done" && "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
          state === "current" && "bg-primary text-primary-foreground",
          state === "todo" && "bg-muted text-muted-foreground",
        )}
        aria-hidden
      >
        {state === "done" ? <Check className="h-4 w-4" /> : index}
      </span>
      <div className="min-w-0 flex-1 space-y-3">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
        </div>
        {children}
      </div>
    </div>
  );
}

export function OnboardingFlow({
  initialStatus,
  pendingRepo,
  pendingRepoInstalled,
  nextPath,
}: {
  initialStatus: UserSetupStatus;
  pendingRepo: string | null;
  /** Whether the app installation includes `pendingRepo` (repo-scoped check). */
  pendingRepoInstalled: boolean;
  nextPath: string;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [refreshing, startRefresh] = useTransition();
  const status = initialStatus;

  // Returning from the GitHub install tab re-validates the steps automatically.
  useEffect(() => {
    const onFocus = () => router.refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [router]);

  const refresh = () => startRefresh(() => router.refresh());

  const skipSetup = () => {
    try {
      window.sessionStorage.setItem(SETUP_SNOOZE_KEY, "1");
    } catch {
      // Storage unavailable — the guard may redirect once more; still leave.
    }
    router.push(nextPath);
  };

  const connectMutation = useMutation({
    mutationFn: (fullName: string) => connectRepositoryByFullName(fullName),
    onSuccess: (result) => {
      if ("error" in result) {
        const extra = result as { code?: string; error: string };
        if (extra.code === "APP_NOT_INSTALLED") {
          // Still missing (e.g. installed on the wrong account/repo) — stay
          // in the flow on the install step instead of showing an error.
          toast.info("Finish installing the app on this repository, then try again.");
          refresh();
          return;
        }
        toast.error(extra.error);
        return;
      }
      toast.success("Repository connected");
      queryClient.invalidateQueries({ queryKey: ["repositories"] });
      queryClient.invalidateQueries({ queryKey: ["connected-repositories"] });
      queryClient.invalidateQueries({ queryKey: ["setup-status"] });
      queryClient.invalidateQueries({ queryKey: ["github-app-installation"] });
      router.push(nextPath);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : "Failed to connect repository");
    },
  });

  // ── Email for updates ──────────────────────────────────────────────────
  // The address GitHub gave us at sign-in is *assumed*, not silently used:
  // the user confirms it's the right one, or picks a different verified
  // GitHub-connected address instead.
  const [properInput, setProperInput] = useState("");
  const [changingEmail, setChangingEmail] = useState(false);
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const [emailPending, setEmailPending] = useState<string | null>(null);

  async function saveProperEmail(): Promise<boolean> {
    const value = properInput.trim();
    if (!value) {
      toast.error("Enter a real email address connected to your GitHub.");
      return false;
    }
    const result = await updateProperEmail(value);
    if (!result.success) {
      toast.error(result.error ?? "Could not verify your email");
      return false;
    }
    setProperInput("");
    setChangingEmail(false);
    return true;
  }

  async function decideEmail(decision: "on" | "off" | "later") {
    setEmailPending(decision);
    try {
      if (decision === "on" && (!status.hasProperEmail || (changingEmail && properInput.trim()))) {
        if (!(await saveProperEmail())) return;
      }
      const result = await setMyEmailConsent(decision);
      if (!result.success) {
        toast.error(result.error ?? "Could not save your choice");
        return;
      }
      if (decision === "on") {
        toast.success("Email updates are on. You can change this any time.");
        setEmailConfirmed(true);
      }
      if (decision === "off") toast.success("No emails — you won't be asked again.");
      if (decision === "later") toast.success("No problem — we'll ask again later.");
      refresh();
    } catch {
      toast.error("Could not save your choice");
    } finally {
      setEmailPending(null);
    }
  }

  async function saveEmailOnly() {
    setEmailPending("save");
    try {
      if (await saveProperEmail()) {
        toast.success("Email updated.");
        setEmailConfirmed(false);
        refresh();
      }
    } catch {
      toast.error("Could not save your email");
    } finally {
      setEmailPending(null);
    }
  }

  const confirmCorrect = () => {
    if (status.emailOptIn === true) {
      setEmailConfirmed(true);
      toast.success("Confirmed.");
      return;
    }
    void decideEmail("on");
  };

  const step1Done = status.githubLinked;
  // With a pending repo, step 2 requires the installation to include that
  // repo — account-level installed is not enough (partial selection).
  const step2Done = pendingRepo ? pendingRepoInstalled : status.appInstalled;
  const step3Done = pendingRepo
    ? status.connectedRepos.includes(pendingRepo)
    : status.connectedRepoCount > 0;
  const complete = step1Done && step2Done && step3Done;
  const currentStep = !step1Done ? 1 : !step2Done ? 2 : !step3Done ? 3 : 4;

  const stateFor = (step: number): StepState => {
    if (step < currentStep) return "done";
    if (step === currentStep) return "current";
    return "todo";
  };

  const emailChip = !status.hasProperEmail
    ? { label: "Needs proper email", className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400" }
    : status.emailOptIn === true
      ? { label: "Updates on", className: "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" }
      : status.emailOptIn === false
        ? { label: "Updates off", className: "" }
        : { label: "Not asked yet", className: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400" };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Finish setting up CodeTurtle</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {complete
              ? "Everything below is done — you're ready to review."
              : "A couple of one-time GitHub steps and you're done. You can resume here any time."}
          </p>
        </div>
        {!complete && (
          <Button variant="ghost" size="sm" onClick={skipSetup}>
            Skip for now
          </Button>
        )}
      </div>

      {!complete && (
        <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          Step {currentStep} of 3
        </p>
      )}

      <Card className="divide-y">
        <StepShell
          index={1}
          title="GitHub account connected"
          description={
            step1Done
              ? status.githubLogin
                ? `Signed in as @${status.githubLogin}.`
                : "Your GitHub account is linked."
              : "Sign in with GitHub so CodeTurtle can access your repositories."
          }
          state={stateFor(1)}
        >
          {!step1Done && (
            <Button
              size="sm"
              onClick={() => authenticateWithGithub().catch(() => undefined)}
            >
              Connect GitHub
            </Button>
          )}
        </StepShell>

        <StepShell
          index={2}
          title="Install the CodeTurtle GitHub App"
          description={
            step2Done
              ? status.installationAccounts.length > 0
                ? `Installed on ${status.installationAccounts.join(", ")}.`
                : "Installed on your GitHub account."
              : pendingRepo
                ? `GitHub requires you to approve CodeTurtle on your account once, including ${pendingRepo}. Choose your account, select that repository (or all), then click Install.`
                : "GitHub requires you to approve CodeTurtle on your account once before it can review code. Choose your account and repositories (or all), then click Install."
          }
          state={stateFor(2)}
        >
          {!step2Done &&
            (status.installationCheckFailed ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm text-amber-600 dark:text-amber-400">
                  Couldn&apos;t reach GitHub to check installation status.
                </p>
                <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
                  <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} /> Retry
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" asChild>
                  <a href={status.installUrl} target="_blank" rel="noopener noreferrer">
                    Install on GitHub <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </Button>
                <Button variant="outline" size="sm" onClick={refresh} disabled={refreshing}>
                  <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
                  I&apos;ve installed it
                </Button>
              </div>
            ))}
        </StepShell>

        <StepShell
          index={3}
          title="Connect a repository"
          description={
            step3Done
              ? pendingRepo
                ? `${pendingRepo} is connected.`
                : `${status.connectedRepoCount} ${status.connectedRepoCount === 1 ? "repository" : "repositories"} connected.`
              : pendingRepo
                ? `Connect ${pendingRepo} so CodeTurtle can review its pull requests.`
                : "Connect at least one repository so CodeTurtle can review its pull requests."
          }
          state={stateFor(3)}
        >
          {!step3Done &&
            (pendingRepo ? (
              step2Done ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    disabled={connectMutation.isPending}
                    onClick={() => connectMutation.mutate(pendingRepo)}
                  >
                    {connectMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Connect {pendingRepo}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => router.push("/repositories")}>
                    Choose a different repository
                  </Button>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Available right after step 2.{" "}
                  <button
                    type="button"
                    className="underline underline-offset-4 hover:text-foreground"
                    onClick={() => router.push("/repositories")}
                  >
                    Choose a different repository
                  </button>
                </p>
              )
            ) : (
              <Button size="sm" asChild>
                <Link href="/repositories">Choose repositories</Link>
              </Button>
            ))}
        </StepShell>
      </Card>

      <Card>
        <CardContent className="space-y-3 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Mail className="h-4 w-4 text-primary" /> Email for updates
            </h2>
            <Badge variant="outline" className={cn("text-[10px]", emailChip.className)}>
              {emailChip.label}
            </Badge>
          </div>

          <p className="text-sm text-muted-foreground">
            {!status.email ? (
              "No email was found on your GitHub profile. Add a verified email connected to your GitHub:"
            ) : !status.hasProperEmail ? (
              <>
                GitHub gave us <span className="font-mono text-[13px] text-foreground">{status.email}</span>,
                but that&apos;s a noreply alias and can&apos;t receive mail. Enter a verified email connected
                to your GitHub:
              </>
            ) : (
              <>
                GitHub gave us <span className="font-mono text-[13px] text-foreground">{status.email}</span>{" "}
                — the verified email on your profile.
              </>
            )}
          </p>

          {status.hasProperEmail && !changingEmail && !emailConfirmed && (
            <div className="space-y-2">
              <p className="text-sm font-medium">
                {status.emailOptIn === null ? "Is this the right email for updates?" : "Is this still the right email?"}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={emailPending !== null} onClick={confirmCorrect}>
                  {emailPending === "on" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {status.emailOptIn === true
                    ? "Yes, that's right"
                    : status.emailOptIn === false
                      ? "Yes — turn updates on"
                      : "Yes — email me updates"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={emailPending !== null}
                  onClick={() => setChangingEmail(true)}
                >
                  No, use a different email
                </Button>
                {status.emailOptIn === null && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={emailPending !== null}
                    onClick={() => void decideEmail("later")}
                  >
                    Not now
                  </Button>
                )}
              </div>
            </div>
          )}

          {status.hasProperEmail && emailConfirmed && !changingEmail && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-400">
                <Check className="h-4 w-4" /> Confirmed — updates go to{" "}
                <span className="font-mono text-[13px]">{status.email}</span>
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={emailPending !== null}
                onClick={() => {
                  setEmailConfirmed(false);
                  setChangingEmail(true);
                }}
              >
                Change email
              </Button>
            </div>
          )}

          {(!status.hasProperEmail || changingEmail) && (
            <div className="space-y-2">
              <label htmlFor="onboarding-proper-email" className="text-xs font-medium">
                Proper email (connected to GitHub)
              </label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id="onboarding-proper-email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={properInput}
                  onChange={(event) => setProperInput(event.target.value)}
                  disabled={emailPending !== null}
                  className="h-9 w-64 max-w-full"
                />
                {status.emailOptIn === true ? (
                  <Button size="sm" disabled={emailPending !== null} onClick={() => void saveEmailOnly()}>
                    {emailPending === "save" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save email
                  </Button>
                ) : (
                  <Button size="sm" disabled={emailPending !== null} onClick={() => void decideEmail("on")}>
                    {emailPending === "on" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save &amp; turn on updates
                  </Button>
                )}
                {changingEmail && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={emailPending !== null}
                    onClick={() => {
                      setChangingEmail(false);
                      setProperInput("");
                    }}
                  >
                    Cancel
                  </Button>
                )}
                {!status.hasProperEmail && status.emailOptIn === null && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={emailPending !== null}
                    onClick={() => void decideEmail("later")}
                  >
                    Not now
                  </Button>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                We verify it against the emails on your GitHub account — arbitrary addresses aren&apos;t accepted.
              </p>
            </div>
          )}

          {status.emailOptIn === true && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <Button
                variant="ghost"
                size="sm"
                className="text-rose-600 hover:text-rose-700 dark:text-rose-400"
                disabled={emailPending !== null}
                onClick={() => void decideEmail("off")}
              >
                Turn off updates
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <Link href="/settings">Manage preferences</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {complete && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
              <Check className="h-4 w-4" /> You&apos;re all set.
            </div>
            <Button size="sm" asChild>
              <Link href={nextPath}>Continue</Link>
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
