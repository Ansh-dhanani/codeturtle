import { cn } from "@/lib/utils";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Composite loading placeholders.
 *
 * Each skeleton mirrors the layout it replaces so the page does not jump when
 * the real content arrives. Use the specific one for the section being loaded
 * (heatmap, chart, list rows, cards) instead of a generic spinner or
 * "Loading..." text.
 */

export function ContributionGraphSkeleton({ className }: { className?: string }) {
  const weeks = Array.from({ length: 53 });
  return (
    <div className={cn("w-full", className)} aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading contribution graph</span>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-3.5 w-52" />
        <Skeleton className="h-7 w-28 rounded-md" />
      </div>
      <div className="flex animate-pulse gap-[3px] overflow-hidden py-1">
        {weeks.map((_, week) => (
          <div key={week} className="flex flex-col gap-[3px]">
            {Array.from({ length: 7 }).map((_, day) => (
              <div
                key={day}
                className={cn(
                  "h-2.5 w-2.5 rounded-[3px] bg-accent",
                  (week + day) % 3 === 0 && "bg-muted",
                )}
              />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-lg border bg-card">
        <div className="border-b px-3 py-2.5">
          <Skeleton className="h-3 w-56" />
        </div>
        <div className="space-y-2 px-3 py-3">
          <Skeleton className="h-3 w-40" />
          <Skeleton className="h-3 w-64" />
        </div>
      </div>
    </div>
  );
}

const CHART_BAR_HEIGHTS = [42, 64, 36, 72, 54, 84, 46, 68, 32, 58, 76, 44, 62, 50];

export function ChartSkeleton({
  className,
  bars = 14,
  axisLabels = 6,
}: {
  className?: string;
  bars?: number;
  axisLabels?: number;
}) {
  return (
    <div
      className={cn("flex h-64 w-full flex-col justify-end gap-3", className)}
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading chart</span>
      <div className="flex flex-1 items-end gap-2 px-1">
        {Array.from({ length: bars }).map((_, index) => (
          <Skeleton
            key={index}
            className="flex-1 rounded-t-md"
            style={{ height: `${CHART_BAR_HEIGHTS[index % CHART_BAR_HEIGHTS.length]}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between border-t pt-2">
        {Array.from({ length: axisLabels }).map((_, index) => (
          <Skeleton key={index} className="h-2.5 w-8" />
        ))}
      </div>
    </div>
  );
}

export function AreaChartSkeleton({ className }: { className?: string }) {
  return (
    <div
      className={cn("flex h-64 w-full flex-col justify-between", className)}
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading chart</span>
      <div className="relative flex-1 overflow-hidden rounded-md border border-dashed">
        <svg
          viewBox="0 0 100 40"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full text-muted"
          aria-hidden
        >
          <path
            d="M0 32 L10 26 L20 29 L30 18 L40 22 L50 12 L60 16 L70 8 L80 14 L90 6 L100 11 L100 40 L0 40 Z"
            fill="currentColor"
            opacity="0.35"
          />
          <path
            d="M0 32 L10 26 L20 29 L30 18 L40 22 L50 12 L60 16 L70 8 L80 14 L90 6 L100 11"
            fill="none"
            stroke="currentColor"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
      <div className="flex justify-between pt-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-2.5 w-8" />
        ))}
      </div>
    </div>
  );
}

export function NotificationRowsSkeleton({
  rows = 4,
  compact = false,
  className,
}: {
  rows?: number;
  compact?: boolean;
  className?: string;
}) {
  return (
    <ul className={cn("divide-y", className)} aria-busy="true" aria-live="polite">
      <li className="sr-only">Loading notifications</li>
      {Array.from({ length: rows }).map((_, index) => (
        <li
          key={index}
          className={cn("flex items-start gap-3", compact ? "px-4 py-3" : "py-3")}
        >
          <Skeleton className={compact ? "h-7 w-7 rounded-md" : "h-9 w-9 rounded-lg"} />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-3 w-28" />
              <Skeleton className="h-2.5 w-14" />
            </div>
            <Skeleton className={compact ? "h-3 w-4/5" : "h-3.5 w-3/4"} />
            {!compact && <Skeleton className="h-2.5 w-24" />}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ConnectedRepositoriesSkeleton({
  rows = 2,
  className,
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <Card className={className} aria-busy="true" aria-live="polite">
      <CardHeader>
        <Skeleton className="h-5 w-48" />
        <Skeleton className="mt-1 h-3.5 w-72 max-w-full" />
      </CardHeader>
      <CardContent className="space-y-4">
        <span className="sr-only">Loading connected repositories</span>
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-2">
                <Skeleton className="h-4 w-56 max-w-full" />
                <Skeleton className="h-3 w-40" />
              </div>
              <div className="flex items-center gap-2">
                <Skeleton className="h-5 w-9 rounded-full" />
                <Skeleton className="h-8 w-20 rounded-md" />
              </div>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Skeleton className="h-9 w-full rounded-md" />
              <Skeleton className="h-9 w-full rounded-md" />
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function ReviewListSkeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("space-y-2", className)} aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading reviews</span>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-start gap-3 rounded-xl border bg-card p-3">
          <Skeleton className="h-12 w-12 shrink-0 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-2.5 w-16" />
            </div>
            <Skeleton className="h-3 w-2/3" />
            <div className="flex items-center gap-2">
              <Skeleton className="h-4 w-16 rounded-full" />
              <Skeleton className="h-2.5 w-20" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function RepositoryCardSkeleton({ className }: { className?: string }) {
  return (
    <Card className={cn("p-4", className)}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="h-8 w-8 shrink-0 rounded-md" />
          <Skeleton className="h-4 w-32" />
        </div>
        <Skeleton className="h-4 w-10 shrink-0" />
      </div>
      <Skeleton className="mt-3 h-3 w-full" />
      <Skeleton className="mt-1.5 h-3 w-2/3" />
      <div className="mt-5 flex items-center justify-between">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-8 w-24 rounded-md" />
      </div>
    </Card>
  );
}

export function RepositoryGridSkeleton({
  count = 6,
  className,
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div
      className={cn("grid gap-4 sm:grid-cols-2 xl:grid-cols-3", className)}
      aria-busy="true"
      aria-live="polite"
    >
      <span className="sr-only">Loading repositories</span>
      {Array.from({ length: count }).map((_, index) => (
        <RepositoryCardSkeleton key={index} />
      ))}
    </div>
  );
}

export function EmailPreferencesSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-5", className)} aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading email preferences</span>
      <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
        <div className="space-y-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-3 w-48" />
        </div>
        <Skeleton className="h-5 w-9 shrink-0 rounded-full" />
      </div>
      <div className="space-y-1">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="flex items-start justify-between gap-4 rounded-lg px-1 py-3">
            <div className="flex min-w-0 gap-3">
              <Skeleton className="h-4 w-4 shrink-0 rounded-sm" />
              <div className="space-y-2">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3 w-56" />
              </div>
            </div>
            <Skeleton className="h-5 w-9 shrink-0 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function PageSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("w-full space-y-6", className)} aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading page</span>
      <div className="space-y-2">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-4 w-72" />
      </div>
      <div className="grid gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="space-y-3 bg-background p-5">
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-8 w-16" />
          </div>
        ))}
      </div>
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}

export function AdminSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-6", className)} aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading admin overview</span>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-5 w-24 rounded-full" />
          </div>
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <Skeleton className="h-8 w-28 rounded-md" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, index) => (
          <Card key={index} className="rounded-xl py-0">
            <CardContent className="space-y-2 p-5">
              <div className="flex items-center gap-2">
                <Skeleton className="h-7 w-7 shrink-0 rounded-md" />
                <Skeleton className="h-3 w-16" />
              </div>
              <Skeleton className="h-7 w-14" />
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-16" />
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-3 pb-2">
          <div className="space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-64 max-w-full" />
          </div>
          <Skeleton className="h-7 w-60 rounded-full" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-56 w-full rounded-md" />
        </CardContent>
      </Card>
      <div className="grid gap-4 lg:grid-cols-3">
        {Array.from({ length: 2 }).map((_, index) => (
          <Card key={index}>
            <CardHeader className="space-y-2 pb-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-40" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-44 w-full rounded-md" />
            </CardContent>
          </Card>
        ))}
        <Card>
          <CardHeader className="space-y-2 pb-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-44" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-2.5 w-full rounded-full" />
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="flex items-center justify-between">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-3 w-10" />
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
          <Skeleton className="h-4 w-36" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-48 rounded-md" />
            <Skeleton className="h-8 w-32 rounded-md" />
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="flex items-center gap-4 rounded-md border border-border/60 px-3 py-2.5">
              <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="ml-auto h-5 w-14 rounded-full" />
              <Skeleton className="h-3 w-10" />
              <Skeleton className="h-3 w-10" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-12" />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export function AccountSkeleton() {
  return (
    <div className="container mx-auto" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading account</span>
      <Skeleton className="mb-8 h-9 w-36" />
      <div className="space-y-6 rounded-lg border bg-card p-6">
        <div className="flex items-center gap-4">
          <Skeleton className="h-20 w-20 shrink-0 rounded-full" />
          <div className="space-y-2">
            <Skeleton className="h-6 w-40" />
            <Skeleton className="h-4 w-56" />
          </div>
        </div>
        <Skeleton className="h-10 w-24 rounded-md" />
      </div>
    </div>
  );
}

export function BillingSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading billing</span>
      <div className="space-y-2">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        {Array.from({ length: 2 }).map((_, index) => (
          <Card key={index}>
            <CardHeader className="space-y-2">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-3.5 w-48" />
            </CardHeader>
            <CardContent className="space-y-4">
              <Skeleton className="h-8 w-28" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-2/3" />
              <Skeleton className="h-9 w-32 rounded-md" />
            </CardContent>
          </Card>
        ))}
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

export function AuthCardSkeleton() {
  return (
    <div className="flex min-h-screen items-center justify-center p-4" aria-busy="true" aria-live="polite">
      <span className="sr-only">Checking your session</span>
      <Card className="w-full max-w-md">
        <CardHeader className="items-center space-y-2 text-center">
          <Skeleton className="h-7 w-52" />
          <Skeleton className="h-4 w-64" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-11 w-full rounded-md" />
        </CardContent>
      </Card>
    </div>
  );
}
