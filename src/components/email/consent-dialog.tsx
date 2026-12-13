"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import Link from "next/link";
import { BellRing, ChevronDown, MailWarning, Megaphone, ReceiptText, Sparkles } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  markConsentPromptSeen,
  setMyEmailConsent,
  updateProperEmail,
} from "@/module/email/actions";

const OPTIONS = [
  { key: "reviews" as const, title: "Review alerts", icon: BellRing },
  { key: "subscription" as const, title: "Account & billing", icon: ReceiptText },
  { key: "product" as const, title: "Product updates", icon: Megaphone },
  { key: "reengagement" as const, title: "Gentle reminders", icon: Sparkles },
];

export function EmailConsentDialog({
  open,
  email,
  hasProperEmail,
}: {
  open: boolean;
  email: string;
  hasProperEmail: boolean;
}) {
  const router = useRouter();
  const [visible, setVisible] = useState(open);
  const [pending, setPending] = useState<string | null>(null);
  const [properEmail, setProperEmail] = useState("");
  const [optionsOpen, setOptionsOpen] = useState(false);
  // Everything is on by default; details stay hidden until opened.
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(OPTIONS.map((option) => [option.key, true])),
  );

  useEffect(() => {
    if (open) setVisible(true);
  }, [open]);

  useEffect(() => {
    if (visible) void markConsentPromptSeen(); // once/month, independent of choice
  }, [visible]);

  function close() {
    setVisible(false);
    router.refresh();
  }

  async function decide(decision: "on" | "off" | "later") {
    setPending(decision);
    try {
      if (decision === "on" && !hasProperEmail) {
        const proper = await updateProperEmail(properEmail);
        if (!proper.success) {
          toast.error(proper.error ?? "Could not verify your email");
          return;
        }
      }

      const result = await setMyEmailConsent(decision, {
        reviews: selected.reviews,
        product: selected.product,
        subscription: selected.subscription,
        reengagement: selected.reengagement,
      });
      if (!result.success) {
        toast.error(result.error ?? "Could not save your choice");
        return;
      }
      if (decision === "on") toast.success("Email updates are on. You can change this any time.");
      if (decision === "off") toast.success("No emails - you won't be asked again.");
      if (decision === "later") toast.success("No problem - we'll ask again in a month.");
      close();
    } catch {
      toast.error("Could not save your choice");
    } finally {
      setPending(null);
    }
  }

  if (!visible) return null;

  const anySelected = Object.values(selected).some(Boolean);
  const needsProperEmail = !hasProperEmail;
  const canTurnOn = anySelected && (hasProperEmail || properEmail.trim().length > 0);

  return (
    <Dialog open={visible} onOpenChange={(next) => !next && decide("later")}>
      <DialogContent className="sm:max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader className="space-y-1 text-left">
          <DialogTitle className="text-base">
            {needsProperEmail ? "Add a proper email for updates?" : "Email updates?"}
          </DialogTitle>
          <DialogDescription className="text-xs leading-snug">
            {needsProperEmail ? (
              <>
                <span className="font-mono text-[11px]">{email}</span> can&apos;t receive mail. Add a
                verified, non-noreply email connected to your GitHub.{" "}
              </>
            ) : (
              <>
                Send to <span className="font-mono text-[11px]">{email}</span>. Unsubscribe anytime; nothing
                sent unless you opt in.{" "}
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {needsProperEmail ? (
          <div className="space-y-1.5">
            <label htmlFor="proper-email" className="flex items-center gap-1.5 text-xs font-medium">
              <MailWarning className="h-3.5 w-3.5 text-muted-foreground" />
              Proper email (connected to GitHub)
            </label>
            <Input
              id="proper-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={properEmail}
              onChange={(event) => setProperEmail(event.target.value)}
              disabled={pending !== null}
              className="h-9"
            />
          </div>
        ) : null}

        <Collapsible open={optionsOpen} onOpenChange={setOptionsOpen} className="py-1">
          <CollapsibleTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="w-full justify-between">
              <span>Email options</span>
              <span className="flex items-center gap-1.5 text-muted-foreground">
                {Object.values(selected).filter(Boolean).length}/{OPTIONS.length}
                <ChevronDown className={`h-4 w-4 transition-transform ${optionsOpen ? "rotate-180" : ""}`} />
              </span>
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {OPTIONS.map((option) => {
                const Icon = option.icon;
                return (
                  <label
                    key={option.key}
                    htmlFor={`email-consent-${option.key}`}
                    className="flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-2 text-xs transition-colors hover:bg-muted/40"
                  >
                    <Checkbox
                      id={`email-consent-${option.key}`}
                      checked={Boolean(selected[option.key])}
                      onCheckedChange={(value) =>
                        setSelected((current) => ({ ...current, [option.key]: value === true }))
                      }
                    />
                    <span className="flex min-w-0 items-center gap-1.5 font-medium">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{option.title}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </CollapsibleContent>
        </Collapsible>

        <p className="text-[10px] leading-snug text-muted-foreground">
          Turning on means you accept the selected messages. See{" "}
          <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">
            privacy policy
          </Link>
          .
        </p>

        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={pending !== null} onClick={() => decide("later")}>
              Ask me later
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={pending !== null} onClick={() => decide("off")}>
              No thanks
            </Button>
          </div>
          <Button type="button" size="sm" disabled={pending !== null || !canTurnOn} onClick={() => decide("on")}>
            {pending === "on" ? "Saving…" : "Turn on emails"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

