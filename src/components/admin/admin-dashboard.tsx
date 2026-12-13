"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Calendar } from "@/components/ui/calendar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  getAdminActivity,
  getAdminFailedReviews,
  grantProRange,
  revokeCompPro,
  setSpecialLimitless,
  type AdminFailedReviewsPage,
  type AdminEmailRow,
  type AdminOverview,
  type AdminReviewRow,
  type AdminTrendPoint,
  type AdminUserRow,
} from "@/module/admin/actions";
import {
  ArrowDown,
  ArrowDownRight,
  ArrowUp,
  ArrowUpRight,
  Ban,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronsUpDown,
  ClipboardCheck,
  Copy,
  Crown,
  ExternalLink,
  Flame,
  Gauge,
  GitBranch,
  Loader2,
  MailCheck,
  MailQuestionMark,
  MailX,
  Minus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

const numberFmt = new Intl.NumberFormat();

/* ─────────────────────────── formatting helpers ─────────────────────────── */

function formatRelative(iso: string | null, now: number = Date.now()): string {
  if (!iso) return "never";
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  if (ms < 60_000) return "just now";
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.floor(months / 12)}y ago`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "Never";
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function startOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay(date: Date): Date {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function initials(name: string, email: string) {
  const source = name.trim() || email.split("@")[0] || "?";
  const parts = source.split(/\s+/).filter(Boolean);
  const letters = parts.length >= 2 ? parts[0][0] + parts[parts.length - 1][0] : source.slice(0, 2);
  return letters.toUpperCase();
}

function percent(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

function humanize(value: string): string {
  return value.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function shortModel(model: string | null): string {
  if (!model) return "unknown model";
  const parts = model.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? model;
}

/* ───────────────────────────── shared visuals ───────────────────────────── */

const PLAN_STYLES: Record<string, string> = {
  free: "border-border bg-muted/60 text-muted-foreground",
  pro: "border-primary/30 bg-primary/10 text-primary",
  enterprise: "border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400",
};

const PLAN_BARS: Record<string, string> = {
  free: "bg-muted-foreground/30",
  pro: "bg-primary",
  enterprise: "bg-amber-500",
  "no subscription": "bg-border",
};

function PlanBadge({ plan, className }: { plan: string; className?: string }) {
  return (
    <Badge variant="outline" className={cn("capitalize", PLAN_STYLES[plan] ?? PLAN_STYLES.free, className)}>
      {plan}
    </Badge>
  );
}

function scoreTone(score: number | null): string {
  if (score === null) return "text-muted-foreground";
  if (score >= 8) return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
  if (score >= 6) return "bg-amber-500/10 text-amber-600 dark:text-amber-400";
  return "bg-rose-500/10 text-rose-600 dark:text-rose-400";
}

function ScoreChip({ score }: { score: number | null }) {
  if (score === null) return <span className="text-[10px] text-muted-foreground">no score</span>;
  return (
    <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums", scoreTone(score))}>
      {score}/10
    </span>
  );
}

function StatChip({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-[11px] text-muted-foreground">
      <Icon className="h-3.5 w-3.5 text-primary" />
      {label}
    </span>
  );
}

function Delta({ value, suffix = "vs prior 7d" }: { value: number; suffix?: string }) {
  const Icon = value > 0 ? ArrowUpRight : value < 0 ? ArrowDownRight : Minus;
  const tone =
    value > 0
      ? "text-emerald-600 dark:text-emerald-400"
      : value < 0
        ? "text-rose-600 dark:text-rose-400"
        : "text-muted-foreground";
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums", tone)}>
      <Icon className="h-3 w-3" />
      {value > 0 ? "+" : ""}
      {numberFmt.format(value)}
      <span className="sr-only"> {suffix}</span>
    </span>
  );
}

/* ──────────────────────────────── header ────────────────────────────────── */

function AdminHeader({ totals, generatedAt }: { totals: AdminOverview["totals"]; generatedAt: string }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    // Ticks the "updated X ago" label; the interval callback is the only setState.
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const updated = now === null ? "just now" : formatRelative(generatedAt, now);

  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <div className="flex items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
          <Badge variant="outline" className="gap-1 border-primary/40 text-[10px] text-primary">
            <ShieldCheck className="h-3 w-3" /> admin-only
          </Badge>
        </div>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Every account, plan, review and email across the product. Access is controlled by{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">ADMIN_USERS</code>.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <StatChip icon={GitBranch} label={`${numberFmt.format(totals.repositories)} repositories`} />
          <StatChip icon={ShieldCheck} label={`${totals.adminUsers} admin${totals.adminUsers === 1 ? "" : "s"}`} />
          <StatChip icon={Crown} label={`${totals.specialLimitlessUsers} special-limitless`} />
          <StatChip icon={Gauge} label={`${numberFmt.format(totals.monthlyUsageTotal)} reviews this month`} />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <span className="text-[11px] text-muted-foreground">Updated {updated}</span>
        <Button
          variant="outline"
          size="sm"
          className="h-8 gap-1.5"
          disabled={refreshing}
          onClick={() => startRefresh(() => router.refresh())}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
          Refresh
        </Button>
      </div>
    </header>
  );
}

/* ─────────────────────────────── KPI cards ──────────────────────────────── */

type KpiTone = "primary" | "emerald" | "amber" | "rose";

const KPI_TONES: Record<KpiTone, string> = {
  primary: "bg-primary/10 text-primary",
  emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  amber: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  rose: "bg-rose-500/10 text-rose-600 dark:text-rose-400",
};

function KpiCard({
  icon: Icon,
  label,
  value,
  hint,
  delta,
  tone = "primary",
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint: string;
  delta?: number;
  tone?: KpiTone;
}) {
  return (
    <Card className="rounded-xl border-border/60 py-0 shadow-none">
      <CardContent className="space-y-2 p-5">
        <div className="flex items-center gap-2">
          <span className={cn("shrink-0 rounded-md p-1.5", KPI_TONES[tone])}>
            <Icon className="h-3.5 w-3.5" />
          </span>
          <p className="truncate text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
        </div>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-semibold leading-none tabular-nums">{value}</span>
          {delta !== undefined && <Delta value={delta} />}
        </div>
        <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p>
      </CardContent>
    </Card>
  );
}

/* ───────────────────────────── activity trend ───────────────────────────── */

function ActivityDayTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload: AdminTrendPoint }>;
}) {
  if (!active || !payload?.length) return null;
  const point = payload[0].payload;
  const rows = [
    { label: "Reviews", value: point.reviews, dot: "bg-primary" },
    { label: "Signups", value: point.signups, dot: "bg-emerald-500" },
    { label: "Failed", value: point.failed, dot: point.failed > 0 ? "bg-rose-500" : "bg-muted-foreground/40" },
  ];
  return (
    <div className="min-w-36 rounded-lg border bg-card px-3 py-2 text-xs shadow-md">
      <p className="font-semibold">{formatDate(`${point.date}T00:00:00Z`)}</p>
      <div className="mt-1.5 space-y-1">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <span className={cn("h-2 w-2 rounded-full", row.dot)} />
              {row.label}
            </span>
            <span className="font-medium tabular-nums">{numberFmt.format(row.value)}</span>
          </div>
        ))}
      </div>
      {point.signups > 0 && (
        <p className="mt-1.5 border-t pt-1.5 text-[10px] text-muted-foreground">
          Click day to view {point.signups} signup{point.signups === 1 ? "" : "s"}
        </p>
      )}
    </div>
  );
}

const RANGE_PRESETS = [
  { label: "7d", days: 7 },
  { label: "14d", days: 14 },
  { label: "30d", days: 30 },
  { label: "90d", days: 90 },
] as const;

function dateInputValue(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function presetRange(days: number): { from: string; to: string } {
  const to = new Date();
  to.setUTCHours(0, 0, 0, 0);
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - (days - 1));
  return { from: dateInputValue(from), to: dateInputValue(to) };
}

function DailyBarChart({
  title,
  subtitle,
  trends,
  mode,
  loading = false,
  onSelectDay,
}: {
  title: string;
  subtitle: string;
  trends: AdminTrendPoint[];
  mode: "signups" | "reviews";
  loading?: boolean;
  onSelectDay: (day: AdminTrendPoint) => void;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const total = trends.reduce((sum, p) => sum + (mode === "signups" ? p.signups : p.reviews), 0);
  const chartData = useMemo(
    () => (mode === "reviews" ? trends.map((p) => ({ ...p, completed: Math.max(0, p.reviews - p.failed) })) : trends),
    [trends, mode],
  );
  const handleMove = (state: unknown) => {
    const idx = (state as { activeTooltipIndex?: number } | null)?.activeTooltipIndex;
    setActiveIndex(typeof idx === "number" ? idx : null);
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-baseline justify-between gap-2">
          <CardTitle className="text-sm">{title}</CardTitle>
          <span className="text-xs tabular-nums text-muted-foreground">{numberFmt.format(total)} total</span>
        </div>
        <CardDescription className="text-xs">{subtitle} — click a day for detail</CardDescription>
      </CardHeader>
      <CardContent>
        <div
          className={cn("h-44 w-full cursor-pointer transition-opacity", loading && "pointer-events-none opacity-50")}
          title="Click a day for detail"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={chartData}
              margin={{ top: 4, right: 8, left: 8, bottom: 0 }}
              onMouseMove={handleMove}
              onMouseLeave={() => setActiveIndex(null)}
              onClick={() => {
                const point = activeIndex !== null ? trends[activeIndex] : undefined;
                if (point) onSelectDay(point);
              }}
            >
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                minTickGap={28}
                fontSize={10}
                tick={{ fill: "var(--muted-foreground)" }}
              />
              <YAxis
                allowDecimals={false}
                width={30}
                tickLine={false}
                axisLine={false}
                fontSize={10}
                tick={{ fill: "var(--muted-foreground)" }}
              />
              <RechartsTooltip cursor={{ fill: "var(--muted)", fillOpacity: 0.4 }} content={<ActivityDayTooltip />} />
              {mode === "signups" ? (
                <Bar dataKey="signups" name="Signups" fill="#10b981" radius={[3, 3, 0, 0]} maxBarSize={28} />
              ) : (
                <>
                  <Bar dataKey="completed" name="Completed" stackId="reviews" fill="var(--primary)" maxBarSize={28} />
                  <Bar
                    dataKey="failed"
                    name="Failed"
                    stackId="reviews"
                    fill="#f43f5e"
                    fillOpacity={0.85}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={28}
                  />
                </>
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>
  );
}

function DayDetailDialog({ day, onClose }: { day: AdminTrendPoint | null; onClose: () => void }) {
  const reviewActors = day ? day.actorsList.filter((a) => a.reviews > 0) : [];
  return (
    <Dialog open={day !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{day ? `Activity · ${formatDate(`${day.date}T00:00:00Z`)}` : "Activity"}</DialogTitle>
          <DialogDescription>
            {day
              ? `${numberFmt.format(day.signups)} new user${day.signups === 1 ? "" : "s"} · ${numberFmt.format(day.reviews)} reviews · ${numberFmt.format(day.failed)} failed`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {day && (
          <div className="space-y-5">
            <section className="space-y-1">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Signed up ({day.signupsList.length})
              </h3>
              {day.signupsList.length > 0 ? (
                day.signupsList.map((signup) => (
                  <div key={signup.id} className="flex items-center gap-3 rounded-md border px-3 py-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
                      {initials(signup.name, signup.email)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{signup.name || "(no name)"}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{signup.email}</p>
                    </div>
                    <PlanBadge plan={signup.plan} className="text-[10px]" />
                    <span className="shrink-0 text-[11px] text-muted-foreground" title={formatDateTime(signup.createdAt)}>
                      {formatRelative(signup.createdAt)}
                    </span>
                  </div>
                ))
              ) : (
                <p className="py-3 text-center text-sm text-muted-foreground">No signups this day.</p>
              )}
            </section>
            <section className="space-y-1">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Received reviews ({reviewActors.length})
              </h3>
              {reviewActors.length > 0 ? (
                reviewActors.map((actor) => (
                  <div key={actor.id} className="flex items-center gap-3 rounded-md border px-3 py-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
                      {initials(actor.name, actor.email)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate text-xs font-medium">
                        {actor.name || "(no name)"}
                        {actor.signedUp && (
                          <span className="rounded bg-emerald-500/10 px-1.5 py-px text-[9px] font-medium text-emerald-600 dark:text-emerald-400">
                            new
                          </span>
                        )}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">{actor.email}</p>
                    </div>
                    <PlanBadge plan={actor.plan} className="text-[10px]" />
                    <span className="flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground">
                      {actor.reviews} review{actor.reviews === 1 ? "" : "s"}
                      {actor.failed > 0 && <span className="text-rose-500">· {actor.failed} failed</span>}
                    </span>
                  </div>
                ))
              ) : (
                <p className="py-3 text-center text-sm text-muted-foreground">No reviews received this day.</p>
              )}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ActivitySection({
  initialTrends,
  children,
}: {
  initialTrends: AdminTrendPoint[];
  children?: React.ReactNode;
}) {
  const [trends, setTrends] = useState(initialTrends);
  const [preset, setPreset] = useState<number | "custom">(14);
  const [customFrom, setCustomFrom] = useState(() => presetRange(14).from);
  const [customTo, setCustomTo] = useState(() => presetRange(14).to);
  const [loading, setLoading] = useState(false);
  const [, startTransition] = useTransition();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [selectedDay, setSelectedDay] = useState<AdminTrendPoint | null>(null);
  const windowTotals = useMemo(
    () =>
      trends.reduce(
        (acc, point) => ({ reviews: acc.reviews + point.reviews, signups: acc.signups + point.signups, failed: acc.failed + point.failed }),
        { reviews: 0, signups: 0, failed: 0 },
      ),
    [trends],
  );

  const loadRange = (from: string, to: string) => {
    setLoading(true);
    startTransition(async () => {
      try {
        setTrends(await getAdminActivity({ from, to }));
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to load activity range");
      } finally {
        setLoading(false);
      }
    });
  };
  const applyPreset = (days: number) => {
    setPreset(days);
    const range = presetRange(days);
    setCustomFrom(range.from);
    setCustomTo(range.to);
    loadRange(range.from, range.to);
  };
  const applyCustom = () => {
    if (!customFrom || !customTo || loading) return;
    setPreset("custom");
    loadRange(customFrom, customTo);
  };

  const rangeLabel =
    trends.length > 0
      ? `${formatDate(`${trends[0].date}T00:00:00Z`)} – ${formatDate(`${trends[trends.length - 1].date}T00:00:00Z`)}`
      : "";

  const handleMove = (state: unknown) => {
    const idx = (state as { activeTooltipIndex?: number } | null)?.activeTooltipIndex;
    setActiveIndex(typeof idx === "number" ? idx : null);
  };
  const openActiveDay = () => {
    const point = activeIndex !== null ? trends[activeIndex] : undefined;
    if (point) setSelectedDay(point);
  };

  return (
    <>
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 pb-2">
        <div>
          <CardTitle className="text-sm">Activity</CardTitle>
          <CardDescription className="text-xs">
            {rangeLabel} (UTC) — click a day to view detail
            {loading && <Loader2 className="ml-1 inline h-3 w-3 animate-spin" />}
          </CardDescription>
        </div>
        <div className="flex flex-col items-end gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {RANGE_PRESETS.map((p) => (
              <FilterPill key={p.label} active={preset === p.days} onClick={() => applyPreset(p.days)}>
                {p.label}
              </FilterPill>
            ))}
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className={cn("h-7 gap-1.5 rounded-full px-2.5 text-[11px]", preset === "custom" && "bg-muted")}
                  disabled={loading}
                >
                  <CalendarIcon className="h-3.5 w-3.5" /> Custom
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-3" align="end">
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <Label className="text-[11px]">From</Label>
                      <Input
                        type="date"
                        value={customFrom}
                        max={customTo || undefined}
                        onChange={(e) => setCustomFrom(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px]">To</Label>
                      <Input
                        type="date"
                        value={customTo}
                        min={customFrom || undefined}
                        onChange={(e) => setCustomTo(e.target.value)}
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                  <Button size="sm" className="h-8 w-full" disabled={loading || !customFrom || !customTo} onClick={applyCustom}>
                    Apply range
                  </Button>
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-primary" />
              {numberFmt.format(windowTotals.reviews)} reviews
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-500" />
              {numberFmt.format(windowTotals.signups)} signups
            </span>
            <span className={cn("inline-flex items-center gap-1.5", windowTotals.failed > 0 && "text-rose-600 dark:text-rose-400")}>
              <span className={cn("h-2 w-2 rounded-full", windowTotals.failed > 0 ? "bg-rose-500" : "bg-muted-foreground/40")} />
              {numberFmt.format(windowTotals.failed)} failed
            </span>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div
          className={cn("h-56 w-full cursor-pointer transition-opacity", loading && "pointer-events-none opacity-50")}
          title="Click a day to see its signups"
        >
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={trends}
              margin={{ top: 8, right: 8, left: 8, bottom: 0 }}
              onMouseMove={handleMove}
              onMouseLeave={() => setActiveIndex(null)}
              onClick={openActiveDay}
            >
              <defs>
                <linearGradient id="adminReviewsFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="var(--primary)" stopOpacity={0.3} />
                  <stop offset="95%" stopColor="var(--primary)" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="adminSignupsFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10b981" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} vertical={false} />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                minTickGap={28}
                fontSize={10}
                tick={{ fill: "var(--muted-foreground)" }}
              />
              <YAxis
                allowDecimals={false}
                width={30}
                tickLine={false}
                axisLine={false}
                fontSize={10}
                tick={{ fill: "var(--muted-foreground)" }}
              />
              <RechartsTooltip
                cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
                content={<ActivityDayTooltip />}
              />
              <Area
                type="monotone"
                dataKey="reviews"
                name="Reviews"
                stroke="var(--primary)"
                strokeWidth={2}
                fill="url(#adminReviewsFill)"
                dot={false}
              />
              <Area
                type="monotone"
                dataKey="signups"
                name="Signups"
                stroke="#10b981"
                strokeWidth={2}
                fill="url(#adminSignupsFill)"
                dot={false}
              />
              <Area
                type="monotone"
                dataKey="failed"
                name="Failed"
                stroke="#f43f5e"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                fill="none"
                dot={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </CardContent>
    </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <DailyBarChart
          title="New users"
          subtitle="Signups per day"
          trends={trends}
          mode="signups"
          loading={loading}
          onSelectDay={setSelectedDay}
        />
        <DailyBarChart
          title="Reviews"
          subtitle="Completed + failed per day"
          trends={trends}
          mode="reviews"
          loading={loading}
          onSelectDay={setSelectedDay}
        />
        {children}
      </div>

      <DayDetailDialog day={selectedDay} onClose={() => setSelectedDay(null)} />
    </>
  );
}

/* ─────────────────────────── plan distribution ──────────────────────────── */

function PlanDistribution({ plans, totalUsers }: { plans: AdminOverview["plans"]; totalUsers: number }) {
  const grouped = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of plans) map.set(row.plan, (map.get(row.plan) ?? 0) + row.count);
    const tracked = [...map.values()].reduce((sum, count) => sum + count, 0);
    if (totalUsers > tracked) map.set("no subscription", totalUsers - tracked);
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [plans, totalUsers]);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">Plan distribution</CardTitle>
        <CardDescription className="text-xs">{numberFmt.format(totalUsers)} accounts in total</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
          {grouped.map(([plan, count]) => (
            <div
              key={plan}
              className={cn("h-full", PLAN_BARS[plan] ?? PLAN_BARS.free)}
              style={{ width: `${percent(count, totalUsers)}%` }}
              title={`${humanize(plan)}: ${count}`}
            />
          ))}
        </div>
        <div className="space-y-2">
          {grouped.map(([plan, count]) => (
            <div key={plan} className="flex items-center justify-between gap-2 text-xs">
              <span className="flex min-w-0 items-center gap-2">
                <span className={cn("h-2 w-2 shrink-0 rounded-full", PLAN_BARS[plan] ?? PLAN_BARS.free)} />
                <span className="truncate capitalize">{plan}</span>
              </span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                {numberFmt.format(count)}
                <span className="ml-1 text-muted-foreground/70">({percent(count, totalUsers)}%)</span>
              </span>
            </div>
          ))}
        </div>
        {plans.length > 0 && (
          <div className="space-y-1.5 border-t pt-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Subscription status</p>
            {plans.map((row) => (
              <div key={`${row.plan}-${row.status}`} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="capitalize text-muted-foreground">
                  {row.plan} · {row.status}
                </span>
                <span className="tabular-nums text-muted-foreground">{numberFmt.format(row.count)}</span>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ──────────────────────────────── users ─────────────────────────────────── */

type SortKey = "name" | "lastActivity" | "reviews" | "avgScore" | "usage" | "joined" | "repos";
type SortDirection = "asc" | "desc";
type Audience = "all" | "active7d" | "pro" | "comp" | "limitless" | "admins" | "never-reviewed";

const AUDIENCE_OPTIONS: Array<{ value: Audience; label: string }> = [
  { value: "all", label: "All users" },
  { value: "active7d", label: "Active in last 7d" },
  { value: "pro", label: "On Pro" },
  { value: "comp", label: "Comp Pro" },
  { value: "limitless", label: "Special-limitless" },
  { value: "admins", label: "Admins" },
  { value: "never-reviewed", label: "Never reviewed" },
];

function userTimestamp(user: AdminUserRow): number | null {
  const raw = user.lastActiveAt ?? user.lastReviewAt;
  return raw ? Date.parse(raw) : null;
}

function compareUsers(a: AdminUserRow, b: AdminUserRow, key: SortKey): number {
  switch (key) {
    case "name":
      return (a.name || a.email).localeCompare(b.name || b.email);
    case "repos":
      return a.repos - b.repos;
    case "reviews":
      return a.reviewCount - b.reviewCount;
    case "avgScore":
      return (a.avgScore ?? -1) - (b.avgScore ?? -1);
    case "usage":
      return a.monthlyUsage - b.monthlyUsage;
    case "joined":
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    case "lastActivity":
    default: {
      const at = userTimestamp(a) ?? 0;
      const bt = userTimestamp(b) ?? 0;
      return at - bt;
    }
  }
}

function SortableHead({
  label,
  sortKey,
  sort,
  onSort,
  align = "left",
  className,
}: {
  label: string;
  sortKey: SortKey;
  sort: { key: SortKey; dir: SortDirection };
  onSort: (key: SortKey) => void;
  align?: "left" | "right";
  className?: string;
}) {
  const active = sort.key === sortKey;
  const Icon = active ? (sort.dir === "asc" ? ArrowUp : ArrowDown) : ChevronsUpDown;
  return (
    <TableHead className={cn("h-9 px-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground", align === "right" && "text-right", className)}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "inline-flex items-center gap-1 transition hover:text-foreground",
          align === "right" && "flex-row-reverse",
          active && "text-foreground",
        )}
      >
        {label}
        <Icon className={cn("h-3 w-3", active ? "opacity-100" : "opacity-40")} />
      </button>
    </TableHead>
  );
}

function UsageMeter({ used, limit }: { used: number; limit: number }) {
  const unlimited = limit === -1;
  const ratio = unlimited ? 0 : limit > 0 ? used / limit : 0;
  const pct = Math.min(100, Math.round(ratio * 100));
  const tone = unlimited
    ? "bg-primary/40"
    : ratio >= 0.9
      ? "bg-rose-500"
      : ratio >= 0.7
        ? "bg-amber-500"
        : "bg-primary";

  if (unlimited) {
    return (
      <div className="ml-auto w-24 text-right">
        <span className="text-xs font-medium tabular-nums">{numberFmt.format(used)}</span>
        <span className="ml-1 text-[10px] text-muted-foreground">/ ∞</span>
      </div>
    );
  }

  return (
    <div className="ml-auto w-24">
      <div className="flex items-center justify-between text-[10px] tabular-nums">
        <span className="font-medium text-foreground">{numberFmt.format(used)}</span>
        <span className="text-muted-foreground">/ {numberFmt.format(limit)}</span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className={cn("h-full rounded-full transition-all", tone)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function DatePicker({
  value,
  onChange,
}: {
  value: Date;
  onChange: (date: Date) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="w-full justify-start gap-2 font-normal">
          <CalendarIcon className="h-4 w-4 text-muted-foreground" />
          {formatDate(value.toISOString())}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={value}
          onSelect={(date) => {
            if (date) {
              onChange(date);
              setOpen(false);
            }
          }}
          disabled={{ before: startOfDay(new Date()) }}
        />
      </PopoverContent>
    </Popover>
  );
}

type PanelFilters = {
  plans: string[];
  statuses: string[];
  email: "" | "in" | "out" | "never";
  onlyAdmin: boolean;
  onlyLimitless: boolean;
  onlyComp: boolean;
  onlyPolar: boolean;
  joinedFrom: string;
  joinedTo: string;
  activeFrom: string;
  activeTo: string;
  reviewsMin: string;
  reviewsMax: string;
  scoreMin: string;
  scoreMax: string;
  usageMin: string;
  usageMax: string;
  reposMin: string;
  reposMax: string;
};

const EMPTY_PANEL: PanelFilters = {
  plans: [],
  statuses: [],
  email: "",
  onlyAdmin: false,
  onlyLimitless: false,
  onlyComp: false,
  onlyPolar: false,
  joinedFrom: "",
  joinedTo: "",
  activeFrom: "",
  activeTo: "",
  reviewsMin: "",
  reviewsMax: "",
  scoreMin: "",
  scoreMax: "",
  usageMin: "",
  usageMax: "",
  reposMin: "",
  reposMax: "",
};

function FilterPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border bg-background text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function FilterGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function RangePair({
  from,
  to,
  onFrom,
  onTo,
  type = "number",
}: {
  from: string;
  to: string;
  onFrom: (value: string) => void;
  onTo: (value: string) => void;
  type?: "number" | "date";
}) {
  const cls = "h-8 w-full min-w-0 text-xs";
  return (
    <div className="grid w-full grid-cols-2 gap-1.5">
      <Input
        type={type}
        value={from}
        min={type === "number" ? 0 : undefined}
        placeholder={type === "number" ? "Min" : undefined}
        onChange={(event) => onFrom(event.target.value)}
        className={cls}
        aria-label="Minimum"
      />
      <Input
        type={type}
        value={to}
        min={type === "number" ? 0 : undefined}
        placeholder={type === "number" ? "Max" : undefined}
        onChange={(event) => onTo(event.target.value)}
        className={cls}
        aria-label="Maximum"
      />
    </div>
  );
}

function panelMatches(user: AdminUserRow, panel: PanelFilters): boolean {
  if (panel.plans.length > 0 && !panel.plans.includes(user.plan)) return false;
  if (panel.statuses.length > 0 && !panel.statuses.includes(user.subscriptionStatus)) return false;
  if (panel.email === "in" && user.emailOptIn !== true) return false;
  if (panel.email === "out" && user.emailOptIn !== false) return false;
  if (panel.email === "never" && user.emailOptIn !== null) return false;
  if (panel.onlyAdmin && !user.isAdmin) return false;
  if (panel.onlyLimitless && !user.isSpecialLimitless) return false;
  if (panel.onlyComp && !(user.plan === "pro" && Boolean(user.compProUntil) && !user.hasPolarSubscription)) return false;
  if (panel.onlyPolar && !user.hasPolarSubscription) return false;

  const inNumRange = (value: number, min: string, max: string) => {
    const lo = min.trim() === "" ? null : Number(min);
    const hi = max.trim() === "" ? null : Number(max);
    if (lo !== null && Number.isFinite(lo) && value < lo) return false;
    if (hi !== null && Number.isFinite(hi) && value > hi) return false;
    return true;
  };
  const inDateRange = (iso: string | null, from: string, to: string) => {
    if (!from && !to) return true;
    if (!iso) return false;
    const t = Date.parse(iso);
    if (from && t < Date.parse(from)) return false;
    if (to && t >= Date.parse(to) + 24 * 60 * 60 * 1000) return false;
    return true;
  };

  if (!inDateRange(user.createdAt, panel.joinedFrom, panel.joinedTo)) return false;
  if (!inDateRange(user.lastActiveAt ?? user.lastReviewAt, panel.activeFrom, panel.activeTo)) return false;
  if (!inNumRange(user.reviewCount, panel.reviewsMin, panel.reviewsMax)) return false;
  if ((panel.scoreMin || panel.scoreMax) && user.avgScore === null) return false;
  if (user.avgScore !== null && !inNumRange(user.avgScore, panel.scoreMin, panel.scoreMax)) return false;
  if (!inNumRange(user.monthlyUsage, panel.usageMin, panel.usageMax)) return false;
  if (!inNumRange(user.repos, panel.reposMin, panel.reposMax)) return false;
  return true;
}

function countActivePanel(panel: PanelFilters): number {
  return (
    (panel.plans.length > 0 ? 1 : 0) +
    (panel.statuses.length > 0 ? 1 : 0) +
    (panel.email ? 1 : 0) +
    [panel.onlyAdmin, panel.onlyLimitless, panel.onlyComp, panel.onlyPolar].filter(Boolean).length +
    (panel.joinedFrom || panel.joinedTo ? 1 : 0) +
    (panel.activeFrom || panel.activeTo ? 1 : 0) +
    (panel.reviewsMin || panel.reviewsMax ? 1 : 0) +
    (panel.scoreMin || panel.scoreMax ? 1 : 0) +
    (panel.usageMin || panel.usageMax ? 1 : 0) +
    (panel.reposMin || panel.reposMax ? 1 : 0)
  );
}

function UsersSection({ users, totalUsers }: { users: AdminUserRow[]; totalUsers: number }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [audience, setAudience] = useState<Audience>("all");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDirection }>({ key: "lastActivity", dir: "desc" });
  const [visible, setVisible] = useState(25);
  const [confirm, setConfirm] = useState<{ user: AdminUserRow; action: "revoke" | "limitless-on" | "limitless-off" } | null>(null);
  const [grantUser, setGrantUser] = useState<AdminUserRow | null>(null);
  const [grantStart, setGrantStart] = useState<Date>(() => startOfDay(new Date()));
  const [grantEnd, setGrantEnd] = useState<Date>(() => addDays(startOfDay(new Date()), 30));
  const [grantPending, setGrantPending] = useState(false);
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [panelOpen, setPanelOpen] = useState(false);
  const [panel, setPanel] = useState<PanelFilters>(EMPTY_PANEL);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;

    const base = users.filter((user) => {
      if (q && ![user.name, user.email].join(" ").toLowerCase().includes(q)) return false;
      let audienceOk = true;
      switch (audience) {
        case "active7d": {
          const stamp = userTimestamp(user);
          audienceOk = stamp !== null && stamp >= sevenDaysAgo;
          break;
        }
        case "pro":
          audienceOk = user.plan === "pro";
          break;
        case "comp":
          audienceOk = user.plan === "pro" && Boolean(user.compProUntil) && !user.hasPolarSubscription;
          break;
        case "limitless":
          audienceOk = user.isSpecialLimitless;
          break;
        case "admins":
          audienceOk = user.isAdmin;
          break;
        case "never-reviewed":
          audienceOk = user.reviewCount === 0;
          break;
        default:
          audienceOk = true;
      }
      if (!audienceOk) return false;
      return panelMatches(user, panel);
    });

    const direction = sort.dir === "asc" ? 1 : -1;
    return base.sort((a, b) => direction * compareUsers(a, b, sort.key));
  }, [users, query, audience, sort, panel]);

  const shown = filtered.slice(0, visible);
  const panelCount = countActivePanel(panel);
  const filtersActive = query.trim().length > 0 || audience !== "all" || panelCount > 0;

  const resetFilters = () => {
    setQuery("");
    setAudience("all");
    setPanel(EMPTY_PANEL);
    setVisible(25);
  };

  const planOptions = useMemo(() => [...new Set(users.map((u) => u.plan))].sort(), [users]);
  const statusOptions = useMemo(() => [...new Set(users.map((u) => u.subscriptionStatus))].sort(), [users]);

  const updatePanel = (patch: Partial<PanelFilters>) => {
    setPanel((prev) => ({ ...prev, ...patch }));
    setVisible(25);
  };
  const togglePanelValue = (key: "plans" | "statuses", value: string) => {
    setPanel((prev) => ({
      ...prev,
      [key]: prev[key].includes(value) ? prev[key].filter((v) => v !== value) : [...prev[key], value],
    }));
    setVisible(25);
  };

  const handleSort = (key: SortKey) => {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "name" ? "asc" : "desc" },
    );
  };

  const runAction = () => {
    if (!confirm) return;
    const { user, action } = confirm;
    setPendingUserId(user.id);
    startTransition(async () => {
      try {
        const result =
          action === "revoke"
            ? await revokeCompPro({ userId: user.id })
            : await setSpecialLimitless({ userId: user.id, enabled: action === "limitless-on" });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        const label = user.name || user.email;
        toast.success(
          action === "revoke"
            ? `Comp Pro revoked from ${label}`
            : action === "limitless-on"
              ? `${label} is now special-limitless`
              : `Special-limitless removed from ${label}`,
        );
        setConfirm(null);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Action failed");
      } finally {
        setPendingUserId(null);
      }
    });
  };

  const openGrant = (user: AdminUserRow) => {
    const today = startOfDay(new Date());
    setGrantStart(today);
    setGrantEnd(addDays(today, 30));
    setGrantUser(user);
  };

  const applyPreset = (days: number) => {
    const today = startOfDay(new Date());
    setGrantStart(today);
    setGrantEnd(addDays(today, days));
  };

  const runGrant = () => {
    if (!grantUser || grantPending) return;
    if (endOfDay(grantEnd).getTime() <= startOfDay(grantStart).getTime()) {
      toast.error("End date must be after the start date");
      return;
    }
    setGrantPending(true);
    startTransition(async () => {
      try {
        const result = await grantProRange({
          userId: grantUser.id,
          startsAt: startOfDay(grantStart).toISOString(),
          endsAt: endOfDay(grantEnd).toISOString(),
        });
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        const label = grantUser.name || grantUser.email;
        toast.success(
          grantStart.getTime() <= Date.now()
            ? `Pro granted to ${label} until ${formatDate(endOfDay(grantEnd).toISOString())}`
            : `Pro scheduled for ${label} from ${formatDate(grantStart.toISOString())}`,
        );
        setGrantUser(null);
        router.refresh();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Action failed");
      } finally {
        setGrantPending(false);
      }
    });
  };

  const confirmTitle =
    confirm?.action === "revoke"
      ? "Revoke comp Pro?"
      : confirm?.action === "limitless-on"
        ? "Make special-limitless?"
        : "Remove special-limitless?";
  const confirmBody = !confirm ? null : confirm.action === "revoke" ? (
    <>
      <strong>{confirm.user.name || confirm.user.email}</strong>{" "}
      {confirm.user.plan === "free" && confirm.user.proStartsAt
        ? "has a scheduled Pro grant — it will be cancelled and never activates. Real Polar subscriptions are never touched."
        : "drops back to the free plan immediately. Real Polar subscriptions are never touched."}
    </>
  ) : confirm.action === "limitless-on" ? (
    <>
      <strong>{confirm.user.name || confirm.user.email}</strong> gets unlimited reviews, repositories, and per-PR reviews,
      bypassing all plan limits. This does not grant /admin access.
    </>
  ) : (
    <>
      <strong>{confirm.user.name || confirm.user.email}</strong> goes back to normal plan limits (unless they are on the{" "}
      <code>SPECIAL_LIMITLESS_USERS</code> env list).
    </>
  );
  const confirmActionLabel =
    confirm?.action === "revoke" ? "Revoke Pro" : confirm?.action === "limitless-on" ? "Make limitless" : "Remove limitless";

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="text-sm">
              Users{" "}
              <span className="font-normal text-muted-foreground">
                ({numberFmt.format(filtered.length)}
                {filtersActive ? ` of ${numberFmt.format(users.length)}` : ""})
              </span>
            </CardTitle>
            <CardDescription className="text-xs">
              Click a column to sort. Filters combine with AND — use date and numeric ranges, then Grant Pro or the crown per row.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setVisible(25);
                }}
                placeholder="Search name or email…"
                className="h-8 w-52 pl-7 text-xs"
              />
            </div>
            <div className="relative">
              <select
                value={audience}
                onChange={(event) => {
                  setAudience(event.target.value as Audience);
                  setVisible(25);
                }}
                className="h-8 appearance-none rounded-md border border-border bg-background pl-2 pr-8 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Filter users by audience"
              >
                {AUDIENCE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronsUpDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            </div>
            <Button
              variant="outline"
              size="sm"
              className={cn("h-8 gap-1.5 px-2.5 text-xs", panelOpen && "bg-muted")}
              onClick={() => setPanelOpen((v) => !v)}
              aria-expanded={panelOpen}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filters
              {panelCount > 0 && (
                <span className="rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold leading-none text-primary-foreground">
                  {panelCount}
                </span>
              )}
              <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", panelOpen && "rotate-180")} />
            </Button>
            {filtersActive && (
              <Button variant="ghost" size="sm" className="h-8 px-2 text-[11px] text-muted-foreground" onClick={resetFilters}>
                Clear
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {panelOpen && (
          <div className="space-y-4 border-b bg-muted/20 px-4 py-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <FilterGroup label="Plan">
                {planOptions.map((plan) => (
                  <FilterPill key={plan} active={panel.plans.includes(plan)} onClick={() => togglePanelValue("plans", plan)}>
                    {plan.charAt(0).toUpperCase() + plan.slice(1)}
                  </FilterPill>
                ))}
              </FilterGroup>
              <FilterGroup label="Subscription status">
                {statusOptions.map((status) => (
                  <FilterPill
                    key={status}
                    active={panel.statuses.includes(status)}
                    onClick={() => togglePanelValue("statuses", status)}
                  >
                    {status.charAt(0).toUpperCase() + status.slice(1)}
                  </FilterPill>
                ))}
              </FilterGroup>
              <FilterGroup label="Email consent">
                {(
                  [
                    { value: "", label: "Any" },
                    { value: "in", label: "Opted in" },
                    { value: "out", label: "Declined" },
                    { value: "never", label: "Never asked" },
                  ] as const
                ).map((option) => (
                  <FilterPill
                    key={option.value || "any"}
                    active={panel.email === option.value}
                    onClick={() => updatePanel({ email: option.value })}
                  >
                    {option.label}
                  </FilterPill>
                ))}
              </FilterGroup>
              <FilterGroup label="Special">
                <FilterPill active={panel.onlyAdmin} onClick={() => updatePanel({ onlyAdmin: !panel.onlyAdmin })}>
                  Admin
                </FilterPill>
                <FilterPill active={panel.onlyLimitless} onClick={() => updatePanel({ onlyLimitless: !panel.onlyLimitless })}>
                  Special-limitless
                </FilterPill>
                <FilterPill active={panel.onlyComp} onClick={() => updatePanel({ onlyComp: !panel.onlyComp })}>
                  Comp Pro
                </FilterPill>
                <FilterPill active={panel.onlyPolar} onClick={() => updatePanel({ onlyPolar: !panel.onlyPolar })}>
                  Polar-managed
                </FilterPill>
              </FilterGroup>
              <FilterGroup label="Joined between">
                <RangePair
                  type="date"
                  from={panel.joinedFrom}
                  to={panel.joinedTo}
                  onFrom={(v) => updatePanel({ joinedFrom: v })}
                  onTo={(v) => updatePanel({ joinedTo: v })}
                />
              </FilterGroup>
              <FilterGroup label="Last active between">
                <RangePair
                  type="date"
                  from={panel.activeFrom}
                  to={panel.activeTo}
                  onFrom={(v) => updatePanel({ activeFrom: v })}
                  onTo={(v) => updatePanel({ activeTo: v })}
                />
              </FilterGroup>
              <FilterGroup label="Reviews">
                <RangePair
                  from={panel.reviewsMin}
                  to={panel.reviewsMax}
                  onFrom={(v) => updatePanel({ reviewsMin: v })}
                  onTo={(v) => updatePanel({ reviewsMax: v })}
                />
              </FilterGroup>
              <FilterGroup label="Avg score">
                <RangePair
                  from={panel.scoreMin}
                  to={panel.scoreMax}
                  onFrom={(v) => updatePanel({ scoreMin: v })}
                  onTo={(v) => updatePanel({ scoreMax: v })}
                />
              </FilterGroup>
              <FilterGroup label="Monthly usage">
                <RangePair
                  from={panel.usageMin}
                  to={panel.usageMax}
                  onFrom={(v) => updatePanel({ usageMin: v })}
                  onTo={(v) => updatePanel({ usageMax: v })}
                />
              </FilterGroup>
              <FilterGroup label="Repositories">
                <RangePair
                  from={panel.reposMin}
                  to={panel.reposMax}
                  onFrom={(v) => updatePanel({ reposMin: v })}
                  onTo={(v) => updatePanel({ reposMax: v })}
                />
              </FilterGroup>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-muted-foreground">
                {panelCount > 0
                  ? `${panelCount} panel filter${panelCount === 1 ? "" : "s"} active — combined with search and audience (AND).`
                  : "All filters combine with AND. Ranges are inclusive; end dates cover the full day."}
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                disabled={panelCount === 0}
                onClick={() => {
                  setPanel(EMPTY_PANEL);
                  setVisible(25);
                }}
              >
                Clear panel filters
              </Button>
            </div>
          </div>
        )}
        <Table>
          <TableHeader className="bg-muted/40">
            <TableRow className="hover:bg-transparent">
              <SortableHead label="User" sortKey="name" sort={sort} onSort={handleSort} className="pl-4" />
              <TableHead className="h-9 px-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Plan</TableHead>
              <SortableHead label="Repos" sortKey="repos" sort={sort} onSort={handleSort} align="right" />
              <SortableHead label="Reviews" sortKey="reviews" sort={sort} onSort={handleSort} align="right" />
              <SortableHead label="Avg" sortKey="avgScore" sort={sort} onSort={handleSort} align="right" />
              <SortableHead label="Usage" sortKey="usage" sort={sort} onSort={handleSort} align="right" />
              <SortableHead label="Last active" sortKey="lastActivity" sort={sort} onSort={handleSort} align="right" />
              <SortableHead label="Joined" sortKey="joined" sort={sort} onSort={handleSort} align="right" />
              <TableHead className="h-9 px-4 text-right text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Actions
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={9} className="px-4 py-14 text-center">
                  <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                    <Search className="h-6 w-6 text-muted-foreground" />
                    <p className="text-sm font-medium">No users match these filters</p>
                    <p className="text-xs text-muted-foreground">
                      Try a different search term or audience. Only the first 1,000 accounts are loaded.
                    </p>
                    {filtersActive && (
                      <Button variant="outline" size="sm" className="mt-1 h-7 text-xs" onClick={resetFilters}>
                        Reset filters
                      </Button>
                    )}
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              shown.map((user) => {
                const isCompPro = user.plan === "pro" && Boolean(user.compProUntil) && !user.hasPolarSubscription;
                const hasPendingPro = user.plan === "free" && Boolean(user.proStartsAt) && !user.hasPolarSubscription;
                const limitlessViaEnv = user.isSpecialLimitless && !user.specialLimitlessDb;
                const lastActive = user.lastActiveAt ?? user.lastReviewAt;
                const emailIcon = user.emailOptIn === true ? MailCheck : user.emailOptIn === false ? MailX : MailQuestionMark;
                const emailTone =
                  user.emailOptIn === true
                    ? "text-emerald-500"
                    : user.emailOptIn === false
                      ? "text-rose-500"
                      : "text-muted-foreground/60";
                const emailLabel =
                  user.emailOptIn === true ? "Email opted in" : user.emailOptIn === false ? "Email declined" : "Email consent not asked";
                const EmailIcon = emailIcon;
                const pending = pendingUserId === user.id && isPending;

                return (
                  <TableRow key={user.id} className="text-xs">
                    <TableCell className="py-2.5 pl-4 pr-3">
                      <div className="flex items-center gap-2.5">
                        {user.image ? (
                          <Image
                            src={user.image}
                            alt={user.name || user.email}
                            width={32}
                            height={32}
                            unoptimized
                            className="h-8 w-8 shrink-0 rounded-full border border-border object-cover"
                          />
                        ) : (
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[10px] font-semibold text-primary">
                            {initials(user.name, user.email)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1">
                            <span className="truncate font-medium text-foreground">{user.name || "(no name)"}</span>
                            {user.isAdmin && <ShieldCheck className="h-3 w-3 shrink-0 text-primary" aria-label="Admin" />}
                            {user.isSpecialLimitless && (
                              <Crown className="h-3 w-3 shrink-0 text-amber-500" aria-label="Special-limitless" />
                            )}
                          </div>
                          <div className="flex items-center gap-1 text-[10px] text-muted-foreground">
                            <EmailIcon className={cn("h-3 w-3 shrink-0", emailTone)} aria-label={emailLabel} />
                            <span className="max-w-[200px] truncate">{user.email}</span>
                          </div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      <div className="flex flex-col items-start gap-1">
                        <PlanBadge plan={user.plan} className="text-[10px]" />
                        {isCompPro && user.compProUntil && (
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-medium text-primary">
                            comp until {formatDate(user.compProUntil)}
                          </span>
                        )}
                        {hasPendingPro && user.proStartsAt && user.compProUntil && (
                          <span
                            className="rounded bg-primary/10 px-1.5 py-0.5 text-[9px] font-medium text-primary"
                            title="Scheduled comp Pro — activates on the start date"
                          >
                            pro {formatDate(user.proStartsAt)} → {formatDate(user.compProUntil)}
                          </span>
                        )}
                        {user.subscriptionStatus !== "active" && (
                          <span className="text-[9px] capitalize text-muted-foreground">{user.subscriptionStatus}</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">{user.repos}</TableCell>
                    <TableCell className="px-3 py-2.5 text-right tabular-nums font-semibold text-foreground">
                      {numberFmt.format(user.reviewCount)}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right">
                      <span className={cn("rounded px-1.5 py-0.5 tabular-nums", scoreTone(user.avgScore))}>
                        {user.avgScore !== null ? user.avgScore : "–"}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      <UsageMeter used={user.monthlyUsage} limit={user.monthlyLimit} />
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right text-muted-foreground" title={formatDateTime(lastActive)}>
                      {formatRelative(lastActive)}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right text-muted-foreground" title={formatDateTime(user.createdAt)}>
                      {formatDate(user.createdAt)}
                    </TableCell>
                    <TableCell className="py-2.5 pl-3 pr-4">
                      <div className="flex items-center justify-end gap-1.5">
                        {user.hasPolarSubscription ? (
                          <span
                            className="text-[10px] italic text-muted-foreground"
                            title="Managed by Polar checkout — changes must happen in Polar"
                          >
                            Polar-managed
                          </span>
                        ) : isCompPro || hasPendingPro ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 border-rose-500/40 text-[10px] text-rose-600 hover:bg-rose-500/10 dark:text-rose-400"
                            disabled={pending}
                            onClick={() => setConfirm({ user, action: "revoke" })}
                          >
                            {pending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3" />}
                            {hasPendingPro && !isCompPro ? "Cancel" : "Revoke"}
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 border-primary/40 text-[10px] text-primary hover:bg-primary/10"
                            disabled={pending}
                            onClick={() => openGrant(user)}
                          >
                            <Sparkles className="h-3 w-3" />
                            Grant Pro
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="icon"
                          className={cn(
                            "h-7 w-7 shrink-0",
                            limitlessViaEnv
                              ? "cursor-not-allowed border-amber-500/40 text-amber-500 opacity-70"
                              : user.isSpecialLimitless
                                ? "border-amber-500/40 text-amber-500 hover:bg-amber-500/10"
                                : "text-muted-foreground hover:text-amber-500",
                          )}
                          disabled={pending || limitlessViaEnv}
                          title={
                            limitlessViaEnv
                              ? "Special-limitless via SPECIAL_LIMITLESS_USERS env"
                              : user.isSpecialLimitless
                                ? "Special-limitless — click to remove"
                                : "Make special-limitless (unlimited reviews, repos, per-PR)"
                          }
                          aria-label={
                            limitlessViaEnv
                              ? "Special-limitless via env"
                              : user.isSpecialLimitless
                                ? "Remove special-limitless"
                                : "Make special-limitless"
                          }
                          onClick={() =>
                            setConfirm({ user, action: user.isSpecialLimitless ? "limitless-off" : "limitless-on" })
                          }
                        >
                          <Crown className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5">
          <p className="text-[11px] text-muted-foreground">
            Showing {numberFmt.format(shown.length)} of {numberFmt.format(filtered.length)}
            {filtered.length !== totalUsers ? ` · ${numberFmt.format(totalUsers)} accounts total` : ""}
          </p>
          {filtered.length > visible && (
            <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setVisible((value) => value + 25)}>
              Load 25 more
            </Button>
          )}
        </div>
      </CardContent>

      <AlertDialog open={Boolean(confirm)} onOpenChange={(open) => !open && !isPending && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{confirmBody}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={isPending}
              className={
                confirm?.action === "revoke" || confirm?.action === "limitless-off"
                  ? "bg-rose-600 text-white hover:bg-rose-600/90"
                  : undefined
              }
              onClick={(event) => {
                event.preventDefault();
                runAction();
              }}
            >
              {isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              {confirmActionLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={Boolean(grantUser)} onOpenChange={(open) => !open && !grantPending && setGrantUser(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Grant Pro — custom date range</DialogTitle>
            <DialogDescription>
              <strong>{grantUser?.name || grantUser?.email}</strong> gets Pro between the dates below. Starting today applies
              immediately; a future start schedules it. Real Polar subscriptions are never touched.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: "7 days", days: 7 },
                { label: "30 days", days: 30 },
                { label: "90 days", days: 90 },
                { label: "6 months", days: 182 },
                { label: "1 year", days: 365 },
              ].map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  disabled={grantPending}
                  onClick={() => applyPreset(preset.days)}
                >
                  {preset.label}
                </Button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label className="text-xs">Starts</Label>
                <DatePicker value={grantStart} onChange={setGrantStart} />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">Ends</Label>
                <DatePicker value={grantEnd} onChange={setGrantEnd} />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              The end date is inclusive (expires at end of day). A future start shows as “scheduled” until billing activates
              it on that date.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={grantPending} onClick={() => setGrantUser(null)}>
              Cancel
            </Button>
            <Button disabled={grantPending} onClick={runGrant}>
              {grantPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Grant Pro
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/* ─────────────────────────────── reviews ────────────────────────────────── */

type ReviewFilter = "all" | "completed" | "failed";

function ReviewsSection({ reviews }: { reviews: AdminReviewRow[] }) {
  const [filter, setFilter] = useState<ReviewFilter>("all");

  const counts = useMemo(
    () => ({
      all: reviews.length,
      completed: reviews.filter((review) => review.status === "completed").length,
      failed: reviews.filter((review) => review.status === "failed").length,
    }),
    [reviews],
  );

  const visible = filter === "all" ? reviews : reviews.filter((review) => review.status === filter);
  const options: Array<{ value: ReviewFilter; label: string }> = [
    { value: "all", label: "All" },
    { value: "completed", label: "Completed" },
    { value: "failed", label: "Failed" },
  ];

  return (
    <Card className="lg:col-span-2">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <ClipboardCheck className="h-4 w-4 text-primary" /> Recent reviews
          </CardTitle>
          <CardDescription className="text-xs">Latest 25 across every account</CardDescription>
        </div>
        <div className="inline-flex items-center rounded-lg border bg-muted/40 p-0.5">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setFilter(option.value)}
              className={cn(
                "rounded-md px-2.5 py-1 text-[11px] font-medium transition",
                filter === option.value ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option.label}
              <span className="ml-1 tabular-nums opacity-60">{counts[option.value]}</span>
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="max-h-[480px] space-y-2 overflow-y-auto">
        {visible.length === 0 ? (
          <div className="py-10 text-center">
            <p className="text-sm font-medium">No {filter === "all" ? "" : filter} reviews in the latest batch</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {filter === "all" ? "Reviews appear here as soon as the bot posts one." : "Switch the filter to see other statuses."}
            </p>
          </div>
        ) : (
          visible.map((review) => {
            const failed = review.status === "failed";
            const pending = review.status !== "completed" && !failed;
            return (
              <div key={review.id} className="flex items-start gap-2.5 rounded-lg border border-border/60 p-2.5">
                <span
                  className={cn(
                    "mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full",
                    failed
                      ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                      : pending
                        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                        : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
                  )}
                >
                  {failed ? <XCircle className="h-3 w-3" /> : pending ? <Loader2 className="h-3 w-3" /> : <CheckCircle2 className="h-3 w-3" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={review.prUrl ?? "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-w-0 items-center gap-1 font-medium text-foreground hover:underline"
                    >
                      <span className="truncate">
                        {review.owner}/{review.repo} #{review.prNumber}
                      </span>
                      <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                    </a>
                    <ScoreChip score={review.score} />
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{review.prTitle ?? "Untitled PR"}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted-foreground">
                    <span className="max-w-[180px] truncate">{review.userName}</span>
                    <span aria-hidden>·</span>
                    <span className="capitalize">{review.status}</span>
                    <span aria-hidden>·</span>
                    <span>{shortModel(review.reviewerModel)}</span>
                    <span aria-hidden>·</span>
                    <span title={formatDateTime(review.createdAt)}>{formatRelative(review.createdAt)}</span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}

/* ───────────────────────────── top usage ────────────────────────────────── */

function FailedReviewsSection() {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminFailedReviewsPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [, startFetch] = useTransition();
  const searchedOnce = useRef(false);

  const load = useCallback((nextPage: number, nextQuery: string) => {
    setLoading(true);
    startFetch(async () => {
      try {
        const result = await getAdminFailedReviews({ page: nextPage, query: nextQuery });
        setData(result);
        setPage(result.page);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Failed to load failed reviews");
      } finally {
        setLoading(false);
      }
    });
  }, []);

  useEffect(() => {
    load(1, "");
  }, [load]);

  useEffect(() => {
    if (!searchedOnce.current) {
      searchedOnce.current = true;
      return;
    }
    const timer = setTimeout(() => load(1, query.trim()), 350);
    return () => clearTimeout(timer);
  }, [query, load]);

  const searching = query.trim().length > 0;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <XCircle className="h-4 w-4 text-rose-500" /> Failed reviews
            {data && (
              <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                {numberFmt.format(data.total)}
              </span>
            )}
          </CardTitle>
          <CardDescription className="text-xs">Every failed review run across all accounts, newest first</CardDescription>
        </div>
        <div className="relative">
          <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search user, repo, PR title…"
            className="h-8 w-60 pl-7 text-xs"
            aria-label="Search failed reviews"
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {loading && !data ? (
          <div className="space-y-2" aria-busy="true">
            {Array.from({ length: 4 }).map((_, index) => (
              <div key={index} className="h-[76px] animate-pulse rounded-lg bg-muted/40" />
            ))}
          </div>
        ) : !data || data.rows.length === 0 ? (
          <div className="py-10 text-center">
            <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-500" />
            <p className="mt-2 text-sm font-medium">{searching ? "No failed reviews match your search" : "No failed reviews"}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {searching ? "Try a different user, repo, or PR title." : "Failed runs will appear here as soon as one happens."}
            </p>
          </div>
        ) : (
          <div className={cn("space-y-2 transition-opacity", loading && "pointer-events-none opacity-60")}>
            {data.rows.map((review) => (
              <div key={review.id} className="flex items-start gap-2.5 rounded-lg border border-border/60 p-2.5">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400">
                  <XCircle className="h-3 w-3" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <a
                      href={review.prUrl ?? "#"}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-w-0 items-center gap-1 font-medium text-foreground hover:underline"
                    >
                      <span className="truncate">
                        {review.owner}/{review.repo} #{review.prNumber}
                      </span>
                      <ExternalLink className="h-3 w-3 shrink-0 opacity-60" />
                    </a>
                    <span className="shrink-0 rounded bg-rose-500/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-rose-600 dark:text-rose-400">
                      Failed
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{review.prTitle ?? "Untitled PR"}</p>
                  {review.summary && (
                    <p
                      className="mt-1 line-clamp-2 text-[11px] text-rose-600/80 dark:text-rose-400/80"
                      title={review.summary}
                    >
                      {review.summary}
                    </p>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-muted-foreground">
                    <span className="max-w-[180px] truncate">{review.userName}</span>
                    <span aria-hidden>·</span>
                    <span className="max-w-[200px] truncate">{review.userEmail}</span>
                    <span aria-hidden>·</span>
                    <span>{shortModel(review.reviewerModel)}</span>
                    <span aria-hidden>·</span>
                    <span title={formatDateTime(review.createdAt)}>{formatRelative(review.createdAt)}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p className="text-[11px] text-muted-foreground">
            {data
              ? `${numberFmt.format(data.total)} failed review${data.total === 1 ? "" : "s"}${data.totalPages > 1 ? ` · page ${data.page} of ${data.totalPages}` : ""}`
              : "Loading…"}
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              disabled={loading || !data || data.page <= 1}
              onClick={() => load(page - 1, query.trim())}
            >
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              disabled={loading || !data || data.page >= data.totalPages}
              onClick={() => load(page + 1, query.trim())}
            >
              Next
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function UsageSection({ users, totalUsage }: { users: AdminOverview["usageTopUsers"]; totalUsage: number }) {
  const maxUsage = Math.max(...users.map((user) => user.monthlyUsage), 1);

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Flame className="h-4 w-4 text-orange-500" /> Top usage this month
        </CardTitle>
        <CardDescription className="text-xs">
          {numberFmt.format(totalUsage)} reviews counted across all accounts
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {users.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted-foreground">No usage recorded this month yet.</p>
        ) : (
          users.map((user, index) => {
            const unlimited = user.monthlyLimit === -1;
            const ratio = unlimited ? user.monthlyUsage / maxUsage : user.monthlyUsage / Math.max(user.monthlyLimit, 1);
            const pct = Math.min(100, Math.round(ratio * 100));
            const tone = unlimited ? "bg-primary/40" : ratio >= 0.9 ? "bg-rose-500" : ratio >= 0.7 ? "bg-amber-500" : "bg-primary";
            return (
              <div key={user.id} className="rounded-lg border border-border/60 p-2.5">
                <div className="flex items-center gap-2.5">
                  <span
                    className={cn(
                      "w-6 shrink-0 text-center text-xs font-bold tabular-nums",
                      index === 0 ? "text-amber-500" : index === 1 ? "text-slate-400" : index === 2 ? "text-orange-600 dark:text-orange-400" : "text-muted-foreground",
                    )}
                  >
                    #{index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-medium text-foreground">{user.name || user.email}</p>
                      <PlanBadge plan={user.plan} className="text-[9px]" />
                    </div>
                    <p className="truncate text-[10px] text-muted-foreground">{user.email}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-xs font-semibold tabular-nums text-foreground">{numberFmt.format(user.monthlyUsage)}</p>
                    <p className="text-[10px] text-muted-foreground">of {unlimited ? "∞" : numberFmt.format(user.monthlyLimit)}</p>
                  </div>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div className={cn("h-full rounded-full", tone)} style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })
        )}
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-[11px] text-amber-700 dark:text-amber-300">
          <p className="flex items-center gap-1.5 font-semibold">
            <TrendingUp className="h-3.5 w-3.5" /> Quota watch
          </p>
          <p className="mt-1 text-amber-700/80 dark:text-amber-300/80">
            Free accounts at 100% stop receiving reviews and get a friendly limit message. Check here first when someone reports
            silence.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

/* ─────────────────────────── access + email ─────────────────────────────── */

function CopyableChip({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      className="group inline-flex max-w-full items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-1 font-mono text-[11px] transition hover:bg-muted"
      title={`Copy ${value}`}
    >
      <span className="max-w-[18rem] truncate">{value}</span>
      {copied ? (
        <Check className="h-3 w-3 shrink-0 text-emerald-500" />
      ) : (
        <Copy className="h-3 w-3 shrink-0 text-muted-foreground opacity-60 group-hover:opacity-100" />
      )}
    </button>
  );
}

function IdentifierList({ values, emptyLabel }: { values: string[]; emptyLabel: string }) {
  if (values.length === 0) {
    return <p className="rounded-md border border-dashed px-2.5 py-2 text-[11px] text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <div className="flex flex-wrap gap-1.5">
      {values.map((value) => (
        <CopyableChip key={value} value={value} />
      ))}
    </div>
  );
}

function AccessSection({
  adminIdentifiers,
  specialLimitlessIdentifiers,
  dbSpecialLimitlessCount,
}: {
  adminIdentifiers: string[];
  specialLimitlessIdentifiers: string[];
  dbSpecialLimitlessCount: number;
}) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <ShieldCheck className="h-4 w-4 text-primary" /> Access &amp; environment
        </CardTitle>
        <CardDescription className="text-xs">Who can open this page, and who bypasses plan limits.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Admins · ADMIN_USERS</p>
            <span className="text-[10px] text-muted-foreground">{adminIdentifiers.length} configured</span>
          </div>
          <IdentifierList
            values={adminIdentifiers}
            emptyLabel="Unset — nobody can open /admin. Add a name, email, email local-part or GitHub id."
          />
        </section>
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Special-limitless · SPECIAL_LIMITLESS_USERS
            </p>
            <span className="text-[10px] text-muted-foreground">
              {specialLimitlessIdentifiers.length} via env · {dbSpecialLimitlessCount} via dashboard
            </span>
          </div>
          <IdentifierList
            values={specialLimitlessIdentifiers}
            emptyLabel="Unset — every account is subject to normal plan limits."
          />
        </section>
        <p className="rounded-lg border bg-muted/30 p-3 text-[11px] text-muted-foreground">
          Admin and special-limitless lists are independent. Adding someone to{" "}
          <code className="rounded bg-background px-1">SPECIAL_LIMITLESS_USERS</code> never grants{" "}
          <code className="rounded bg-background px-1">/admin</code> access. Users granted special-limitless from the
          dashboard (crown toggle in the Users table) bypass limits the same way. Click any chip to copy it.
        </p>
      </CardContent>
    </Card>
  );
}

function EmailSection({ totals, emails }: { totals: AdminOverview["totals"]; emails: AdminEmailRow[] }) {
  const total = totals.emailOptedIn + totals.emailNeverAsked + totals.emailDeclined;
  const segments = [
    { label: "Opted in", value: totals.emailOptedIn, bar: "bg-emerald-500", icon: MailCheck, tone: "text-emerald-600 dark:text-emerald-400" },
    { label: "Never asked", value: totals.emailNeverAsked, bar: "bg-muted-foreground/30", icon: MailQuestionMark, tone: "text-muted-foreground" },
    { label: "Declined", value: totals.emailDeclined, bar: "bg-rose-500/70", icon: MailX, tone: "text-rose-600 dark:text-rose-400" },
  ];

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <MailCheck className="h-4 w-4 text-emerald-500" /> Email
        </CardTitle>
        <CardDescription className="text-xs">Consent state and the most recent sends.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
          {segments.map((segment) => (
            <div
              key={segment.label}
              className={cn("h-full", segment.bar)}
              style={{ width: `${percent(segment.value, total)}%` }}
              title={`${segment.label}: ${segment.value}`}
            />
          ))}
        </div>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {segments.map((segment) => {
            const Icon = segment.icon;
            return (
              <div key={segment.label} className="rounded-lg border p-2">
                <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                  <Icon className={cn("h-3 w-3", segment.tone)} />
                  {segment.label}
                </div>
                <p className="mt-1 text-lg font-semibold leading-none tabular-nums">
                  {numberFmt.format(segment.value)}
                  <span className="ml-1 text-[10px] font-normal text-muted-foreground">{percent(segment.value, total)}%</span>
                </p>
              </div>
            );
          })}
        </div>
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Recent sends</p>
          <div className="mt-1.5 space-y-1">
            {emails.length === 0 ? (
              <p className="py-2 text-[11px] text-muted-foreground">No emails logged yet.</p>
            ) : (
              emails.map((email) => {
                const failed = email.status === "failed";
                return (
                  <div
                    key={email.id}
                    className="flex items-center gap-2 rounded-md border border-border/60 px-2 py-1.5 text-[11px]"
                    title={`${humanize(email.type)} to ${email.userName} (${email.userEmail})\n${email.subject}`}
                  >
                    {failed ? (
                      <XCircle className="h-3 w-3 shrink-0 text-rose-500" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-500" />
                    )}
                    <span className="shrink-0 font-medium">{humanize(email.type)}</span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{email.subject}</span>
                    <span className="shrink-0 text-[10px] text-muted-foreground">{formatRelative(email.createdAt)}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/* ──────────────────────────────── page ──────────────────────────────────── */

export function AdminDashboard({ data }: { data: AdminOverview }) {
  const totals = data.totals;

  const kpis: Array<{
    icon: LucideIcon;
    label: string;
    value: string;
    hint: string;
    delta?: number;
    tone?: KpiTone;
  }> = [
    {
      icon: Users,
      label: "Total users",
      value: numberFmt.format(totals.users),
      hint: `${numberFmt.format(totals.activeUsers7d)} active in the last 7d`,
      delta: totals.newUsers7d,
    },
    {
      icon: UserPlus,
      label: "Signups · 7d",
      value: numberFmt.format(totals.newUsers7d),
      hint: `${numberFmt.format(totals.newUsers30d)} in the last 30d`,
      delta: totals.newUsers7d - totals.newUsersPrev7d,
      tone: "emerald",
    },
    {
      icon: ClipboardCheck,
      label: "Reviews posted",
      value: numberFmt.format(totals.reviews),
      hint: `${numberFmt.format(totals.reviewsToday)} today · ${numberFmt.format(totals.reviews7d)} this week`,
      delta: totals.reviews7d - totals.reviewsPrev7d,
    },
    {
      icon: CheckCircle2,
      label: "Completion rate",
      value: `${totals.completionRate}%`,
      hint: `${numberFmt.format(totals.completedReviews)} completed · ${numberFmt.format(totals.failedReviews)} failed`,
      tone: totals.completionRate >= 90 ? "emerald" : totals.completionRate >= 75 ? "amber" : "rose",
    },
    {
      icon: XCircle,
      label: "Failures · 24h",
      value: numberFmt.format(totals.failedToday),
      hint: `${numberFmt.format(totals.failedReviews)} failed all-time`,
      tone: totals.failedToday > 0 ? "rose" : "emerald",
    },
    {
      icon: Gauge,
      label: "Monthly usage",
      value: numberFmt.format(totals.monthlyUsageTotal),
      hint: `${numberFmt.format(totals.compProUsers)} comp Pro account${totals.compProUsers === 1 ? "" : "s"}`,
      tone: "amber",
    },
  ];

  return (
    <div className="space-y-6">
      <AdminHeader totals={totals} generatedAt={data.generatedAt} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {kpis.map(({ icon, label, value, hint, delta, tone }) => (
          <KpiCard key={label} icon={icon} label={label} value={value} hint={hint} delta={delta} tone={tone} />
        ))}
      </div>

      <ActivitySection initialTrends={data.trends}>
        <PlanDistribution plans={data.plans} totalUsers={totals.users} />
      </ActivitySection>

      <UsersSection users={data.users} totalUsers={totals.users} />

      <div className="grid gap-4 lg:grid-cols-3">
        <ReviewsSection reviews={data.recentReviews} />
        <UsageSection users={data.usageTopUsers} totalUsage={totals.monthlyUsageTotal} />
      </div>

      <FailedReviewsSection />

      <div className="grid gap-4 lg:grid-cols-2">
        <AccessSection
          adminIdentifiers={data.adminIdentifiers}
          specialLimitlessIdentifiers={data.specialLimitlessIdentifiers}
          dbSpecialLimitlessCount={data.specialLimitlessDbCount}
        />
        <EmailSection totals={totals} emails={data.recentEmails} />
      </div>
    </div>
  );
}
