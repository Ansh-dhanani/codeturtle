"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { BellRing, Mail, Megaphone, ReceiptText, Sparkles } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { EmailPreferences } from "@/lib/email/types";

const CATEGORIES = [
  { key: "reviews" as const, title: "Review alerts & digests", description: "Critical findings and daily review summaries.", icon: BellRing },
  { key: "subscription" as const, title: "Subscription & billing", description: "Usage warnings before you hit your limit.", icon: ReceiptText },
  { key: "product" as const, title: "Product updates", description: "Occasional release notes. No spam.", icon: Megaphone },
  { key: "reengagement" as const, title: "Re-engagement nudges", description: "A gentle reminder after a quiet spell. At most three.", icon: Sparkles },
];

export function PublicEmailPreferences({
  token,
  initial,
}: {
  token: string;
  initial: EmailPreferences;
}) {
  const [prefs, setPrefs] = useState<EmailPreferences>(initial);
  const [pending, setPending] = useState<string | null>(null);

  async function save(patch: Record<string, unknown>, key: string) {
    setPending(key);
    try {
      const response = await fetch("/api/email/preferences", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, ...patch }),
      });
      const data = (await response.json().catch(() => null)) as
        | { ok?: boolean; preferences?: EmailPreferences; error?: string }
        | null;
      if (!response.ok || !data?.ok || !data.preferences) {
        toast.error(data?.error || "Could not save your preferences");
        return;
      }
      setPrefs(data.preferences);
      toast.success("Preferences saved");
    } catch {
      toast.error("Could not save your preferences");
    } finally {
      setPending(null);
    }
  }

  const optedIn = prefs.optIn === true;
  const badge = optedIn ? "On" : prefs.optIn === false ? "Off" : "Not set";

  return (
    <Card className="w-full max-w-xl">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-5 w-5" /> Email preferences
            </CardTitle>
            <CardDescription>
              Sending to <span className="font-mono text-[11px]">{prefs.email}</span>
            </CardDescription>
          </div>
          <Badge variant={optedIn ? "secondary" : "outline"}>{badge}</Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
          <div>
            <p className="text-sm font-medium">Email updates</p>
            <p className="text-xs text-muted-foreground">
              {optedIn ? "You're opted in. Every email has a one-click unsubscribe." : "Turn this on to receive the updates you pick below."}
            </p>
          </div>
          <Switch
            checked={optedIn}
            disabled={pending !== null}
            onCheckedChange={(checked) => {
              const noCategories = !prefs.reviews && !prefs.product && !prefs.subscription && !prefs.reengagement;
              save(
                checked && noCategories
                  ? { optIn: true, reviews: true, product: true, subscription: true, reengagement: true }
                  : { optIn: checked },
                "master",
              );
            }}
            aria-label="Enable email updates"
          />
        </div>

        <div className="space-y-1">
          {CATEGORIES.map((category) => {
            const Icon = category.icon;
            return (
              <div key={category.key} className="flex items-start justify-between gap-4 px-1 py-3">
                <div className="flex min-w-0 gap-3">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div>
                    <p className="text-sm font-medium">{category.title}</p>
                    <p className="text-xs text-muted-foreground">{category.description}</p>
                  </div>
                </div>
                <Switch
                  checked={Boolean(prefs[category.key])}
                  disabled={pending !== null || !optedIn}
                  onCheckedChange={(checked) => save({ [category.key]: checked }, category.key)}
                  aria-label={category.title}
                />
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button asChild variant="outline" size="sm">
            <Link href={`/api/email/unsubscribe?token=${encodeURIComponent(token)}`}>
              Unsubscribe from all
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/dashboard">Open CodeTurtle</Link>
          </Button>
          {pending && <span className="text-xs text-muted-foreground">Saving…</span>}
        </div>
      </CardContent>
    </Card>
  );
}
