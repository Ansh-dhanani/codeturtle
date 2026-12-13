"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { BellRing, Mail, Megaphone, ReceiptText, Send, Sparkles } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  getMyEmailPreferences,
  sendMyTestEmail,
  unsubscribeMeFromEverything,
  updateMyEmailPreferences,
} from "@/module/email/actions";
import type { EmailPreferences } from "@/lib/email/types";
import { EmailPreferencesSkeleton } from "@/components/ui/loading-skeletons";

const CATEGORIES = [
  {
    key: "reviews" as const,
    title: "Review alerts & digests",
    description: "Critical findings as they happen, plus a daily digest of completed reviews.",
    icon: BellRing,
  },
  {
    key: "subscription" as const,
    title: "Subscription & billing",
    description: "Usage warnings before you hit your monthly review limit.",
    icon: ReceiptText,
  },
  {
    key: "product" as const,
    title: "Product updates",
    description: "New review capabilities and occasional release notes. No spam.",
    icon: Megaphone,
  },
  {
    key: "reengagement" as const,
    title: "Re-engagement nudges",
    description: "A gentle reminder if you haven't reviewed a PR in a while. At most three.",
    icon: Sparkles,
  },
];

function statusFor(prefs: EmailPreferences | null | undefined) {
  if (!prefs) return { label: "Loading", tone: "outline" as const };
  if (prefs.optIn === true) return { label: "On", tone: "secondary" as const };
  if (prefs.optIn === false) return { label: "Off", tone: "outline" as const };
  return { label: "Not set", tone: "outline" as const };
}

export function EmailPreferences({ className }: { className?: string }) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<string | null>(null);

  const { data: prefs, isLoading } = useQuery({
    queryKey: ["email-preferences"],
    queryFn: getMyEmailPreferences,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const update = useMutation({
    mutationFn: (patch: Record<string, unknown>) => updateMyEmailPreferences(patch),
    onSuccess: (result) => {
      if (result.success) {
        queryClient.setQueryData(["email-preferences"], result.preferences);
      } else {
        toast.error(result.error ?? "Could not save your email preferences");
      }
    },
    onError: () => toast.error("Could not save your email preferences"),
    onSettled: () => setPending(null),
  });

  const test = useMutation({
    mutationFn: sendMyTestEmail,
    onSuccess: (result) => {
      if (result.status === "dry_run") {
        toast.success("Test email composed (dry-run mode - no provider configured).");
      } else if (result.success) {
        toast.success("Test email sent - check your inbox.");
      } else {
        toast.error(result.error ?? "Test email failed");
      }
    },
    onError: () => toast.error("Test email failed"),
    onSettled: () => setPending(null),
  });

  const unsubscribe = useMutation({
    mutationFn: unsubscribeMeFromEverything,
    onSuccess: (result) => {
      if (result.success) {
        queryClient.setQueryData(["email-preferences"], result.preferences);
        toast.success("You're unsubscribed from all CodeTurtle emails.");
      } else {
        toast.error(result.error ?? "Could not unsubscribe");
      }
    },
    onError: () => toast.error("Could not unsubscribe"),
    onSettled: () => setPending(null),
  });

  const status = useMemo(() => statusFor(prefs), [prefs]);
  const optedIn = prefs?.optIn === true;
  const disabled = isLoading || !prefs || update.isPending;

  function toggleMaster(checked: boolean) {
    if (!prefs) return;
    // If every category was switched off, turning email back on would send
    // nothing - restore sensible defaults in that case.
    const noCategories =
      !prefs.reviews && !prefs.product && !prefs.subscription && !prefs.reengagement;
    setPending("master");
    update.mutate(
      checked && noCategories
        ? { optIn: true, reviews: true, product: true, subscription: true, reengagement: true }
        : { optIn: checked },
    );
  }

  function toggleCategory(key: (typeof CATEGORIES)[number]["key"], checked: boolean) {
    setPending(key);
    update.mutate({ [key]: checked });
  }

  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-5 w-5" />
              Email notifications
            </CardTitle>
            <CardDescription>
              Choose what CodeTurtle emails you. Every message has a one-click unsubscribe link.
            </CardDescription>
          </div>
          <Badge variant={status.tone}>{status.label}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {isLoading ? (
          <EmailPreferencesSkeleton />
        ) : !prefs ? (
          <p className="text-sm text-muted-foreground">Sign in to manage email preferences.</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">Email updates</p>
                <p className="text-xs text-muted-foreground">
                  Sending to <span className="font-mono text-[11px]">{prefs.email}</span>
                </p>
                {prefs.optIn === null && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    You haven&apos;t chosen yet - nothing is sent until you turn this on.
                  </p>
                )}
                {prefs.optIn === false && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    You opted out. Turn this on to start receiving updates again.
                  </p>
                )}
              </div>
              <Switch
                checked={optedIn}
                disabled={disabled}
                onCheckedChange={toggleMaster}
                aria-label="Enable email updates"
              />
            </div>

            <div className="space-y-1">
              {CATEGORIES.map((category) => {
                const Icon = category.icon;
                const checked = Boolean(prefs[category.key]);
                return (
                  <div
                    key={category.key}
                    className="flex items-start justify-between gap-4 rounded-lg px-1 py-3"
                  >
                    <div className="flex min-w-0 gap-3">
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{category.title}</p>
                        <p className="text-xs text-muted-foreground">{category.description}</p>
                      </div>
                    </div>
                    <Switch
                      checked={checked}
                      disabled={disabled || !optedIn}
                      onCheckedChange={(value) => toggleCategory(category.key, value)}
                      aria-label={category.title}
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t pt-4">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={test.isPending || isLoading}
                onClick={() => {
                  setPending("test");
                  test.mutate();
                }}
              >
                <Send className="mr-2 h-3.5 w-3.5" />
                {test.isPending ? "Sending…" : "Send test email"}
              </Button>

              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" disabled={unsubscribe.isPending || !optedIn}>
                    Unsubscribe from everything
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Unsubscribe from all emails?</AlertDialogTitle>
                    <AlertDialogDescription>
                      You&apos;ll stop receiving review alerts, billing notices, product updates and
                      reminders. Your account and review history stay intact. You can re-enable email
                      any time from this page.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Keep emails on</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => {
                        setPending("unsubscribe");
                        unsubscribe.mutate();
                      }}
                    >
                      Unsubscribe
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>

              {pending && (
                <span className="text-xs text-muted-foreground">
                  {pending === "test" ? "Sending test…" : "Saving…"}
                </span>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
