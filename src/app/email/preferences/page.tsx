import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { findUserByEmailToken, isValidTokenFormat } from "@/lib/email/tokens";
import { toEmailPreferences } from "@/lib/email/preferences";
import { PublicEmailPreferences } from "@/components/email/public-email-preferences";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Email preferences",
  robots: { index: false, follow: false },
};

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted/30 p-6">
      <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
        <Image
          src="/branding/codeturtle-app-avatar.png"
          alt="CodeTurtle"
          width={32}
          height={32}
          className="rounded-lg"
        />
        CodeTurtle
      </Link>
      {children}
    </div>
  );
}

export default async function EmailPreferencesPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;

  if (!isValidTokenFormat(token)) {
    return (
      <Frame>
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>This link is invalid</CardTitle>
            <CardDescription>
              The preference token is missing or malformed. Use the link from your most recent
              CodeTurtle email, or open settings from your dashboard.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/dashboard">Open dashboard</Link>
            </Button>
          </CardContent>
        </Card>
      </Frame>
    );
  }

  const user = await findUserByEmailToken(token);
  const preferences = toEmailPreferences(user);

  if (!user || !preferences) {
    return (
      <Frame>
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle>This link has expired</CardTitle>
            <CardDescription>
              We couldn&apos;t find an account for this preference link. It may have been rotated for
              security. Open settings from your dashboard to manage email.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/dashboard">Open dashboard</Link>
            </Button>
          </CardContent>
        </Card>
      </Frame>
    );
  }

  return (
    <Frame>
      <PublicEmailPreferences token={token} initial={preferences} />
      <p className="max-w-xl text-center text-xs text-muted-foreground">
        This page does not require a login - the link itself is your key. Don&apos;t share it.
      </p>
    </Frame>
  );
}
