"use client";
import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Focus, MoreHorizontal, Pause, Play, Plus, Sparkles } from "lucide-react";
import { motion } from "motion/react";
import { useAuth } from "@/components/auth/auth-context";
import { useData } from "@/components/data/data-context";
import { useHistoryPages } from "@/components/history/use-history-pages";
import { useAddSheet } from "@/components/navigation/add-sheet-context";
import { computeTrackerStats, groupByDay } from "@/lib/calculations/progress";
import { computePace } from "@/lib/calculations/pace";
import { computeTodayTarget } from "@/lib/calculations/today-target";
import { AnimatedNumber } from "@/components/ui/animated-number";
import { ProgressRing } from "@/components/ui/progress-ring";
import { Button } from "@/components/ui/button";
import { formatNumber, formatPercent, formatSigned } from "@/lib/format";
import { formatRelativeDate } from "@/lib/date-utils";
import { EntryItem } from "@/components/entries/entry-item";
import { EditTrackerSheet } from "@/components/trackers/edit-tracker-sheet";
import dynamic from "next/dynamic";

// Journey and Calendar are secondary tabs. Defer their JS until the user
// actually switches to them — the initial paint of the tracker page is
// hero + tiles + activity only.
const JourneyView = dynamic(
  () => import("@/components/tracker/journey-view").then((m) => m.JourneyView),
  { ssr: false, loading: () => <div className="h-24 animate-pulse rounded-2xl bg-muted/30" /> },
);
const TasbihCalendar = dynamic(
  () => import("@/components/calendar/tasbih-calendar").then((m) => m.TasbihCalendar),
  { ssr: false, loading: () => <div className="h-64 animate-pulse rounded-2xl bg-muted/30" /> },
);
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import { ARCHIVED_PROGRESS_MESSAGE } from "@/lib/progress/status";

type Tab = "activity" | "journey" | "calendar";

export default function TrackerDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { session } = useAuth();
  const { trackers, entries, loading, sync, pendingCount, updateTracker, deleteTracker } = useData();
  const activity = useHistoryPages({
    userId: session?.user.id,
    trackerId: params.id,
    enabled: Boolean(session?.user.id && params.id),
  });
  const { openAdd } = useAddSheet();
  const { toast } = useToast();
  const [editOpen, setEditOpen] = React.useState(false);
  const [tab, setTab] = React.useState<Tab>("activity");
  const [focused, setFocused] = React.useState(false);

  const tracker = trackers.find((t) => t.id === params.id);
  const trackerEntries = React.useMemo(
    () => entries.filter((e) => e.trackerId === params.id),
    [entries, params.id],
  );
  const stats = tracker ? computeTrackerStats(tracker, trackerEntries) : null;
  const pace = tracker ? computePace(tracker, trackerEntries) : null;
  const todayTarget = tracker ? computeTodayTarget(tracker, trackerEntries) : null;
  const grouped = React.useMemo(() => groupByDay(activity.entries), [activity.entries]);
  const activityStamp = React.useRef<string | null>(null);
  const totalsStamp = `${entries.length}:${entries.reduce((sum, row) => sum + row.amount, 0)}`;

  React.useEffect(() => {
    if (activity.loading) return;
    const stamp = `${pendingCount}:${totalsStamp}`;
    if (activityStamp.current === null) {
      activityStamp.current = stamp;
      return;
    }
    if (activityStamp.current === stamp) return;
    activityStamp.current = stamp;
    void activity.reload();
    // Refresh activity after queued writes, corrections or deletes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCount, totalsStamp, activity.loading]);

  if (!tracker) {
    if (loading) {
      return (
        <div className="space-y-4">
          <div className="clay-skeleton h-40 animate-pulse rounded-3xl bg-muted/40 motion-reduce:animate-none" />
          <div className="clay-skeleton h-64 animate-pulse rounded-3xl bg-muted/40 motion-reduce:animate-none" />
        </div>
      );
    }
    return (
      <div className="grid min-h-[40vh] place-items-center text-center">
        <div className="space-y-3">
          <p className="text-lg font-medium">This goal isn't here.</p>
          <p className="text-sm text-muted-foreground">It may have been deleted.</p>
          <Button asChild variant="outline">
            <Link href="/app/dashboard"><ArrowLeft className="h-4 w-4" /> Back to Home</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (loading && !tracker) {
    return (
      <div className="space-y-4">
        <div className="clay-skeleton h-40 animate-pulse rounded-3xl bg-muted/40 motion-reduce:animate-none" />
        <div className="clay-skeleton h-64 animate-pulse rounded-3xl bg-muted/40 motion-reduce:animate-none" />
      </div>
    );
  }

  const paceStatus = pace?.status;
  const paceLabel =
    paceStatus === "ahead"
      ? `${formatNumber(pace!.diffFromTarget ?? 0)} ahead`
      : paceStatus === "behind"
        ? `${formatNumber(Math.abs(pace!.diffFromTarget ?? 0))} behind`
        : paceStatus === "on_track"
          ? "On track"
          : null;
  const paceClass =
    paceStatus === "ahead"
      ? "text-emerald-500"
      : paceStatus === "behind"
        ? "text-crimson"
        : "text-muted-foreground";

  return (
    <div className="space-y-8">
      <header className="flex items-center justify-between">
        <Button asChild variant="ghost" size="icon">
          <Link href="/app/dashboard" aria-label="Back">
            <ArrowLeft className="h-5 w-5" />
          </Link>
        </Button>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="Focus mode"
            onClick={() => setFocused((v) => !v)}
          >
            <Focus className="h-4 w-4" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="rounded-full p-2 text-muted-foreground hover:bg-muted" aria-label="Goal options">
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEditOpen(true)}>Edit</DropdownMenuItem>
              {tracker.status === "paused" ? (
                <DropdownMenuItem
                  onSelect={async () => {
                    await updateTracker(tracker.id, { status: "active" });
                    toast({ title: "Resumed" });
                  }}
                >
                  <Play className="h-3.5 w-3.5" /> Resume
                </DropdownMenuItem>
              ) : tracker.status !== "completed" && tracker.status !== "archived" ? (
                <DropdownMenuItem
                  onSelect={async () => {
                    await updateTracker(tracker.id, { status: "paused" });
                    toast({ title: "Paused" });
                  }}
                >
                  <Pause className="h-3.5 w-3.5" /> Pause
                </DropdownMenuItem>
              ) : null}
              {tracker.status === "completed" && (
                <DropdownMenuItem
                  onSelect={async () => {
                    await updateTracker(tracker.id, { status: "active" });
                    toast({ title: "Reopened" });
                  }}
                >
                  Reopen goal
                </DropdownMenuItem>
              )}
              {tracker.status === "archived" ? (
                <DropdownMenuItem
                  onSelect={async () => {
                    await updateTracker(tracker.id, { status: "active" });
                    toast({ title: "Restored" });
                  }}
                >
                  Restore
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  onSelect={async () => {
                    await updateTracker(tracker.id, { status: "archived" });
                    toast({ title: "Archived" });
                  }}
                >
                  Archive
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                destructive
                onSelect={async () => {
                  const { unsyncedDeleteWarning } = await import("@/lib/cache/delete-warning");
                  const warning = await unsyncedDeleteWarning(
                    session?.user.id,
                    tracker.id,
                    tracker.name,
                    `Delete "${tracker.name}" and all entries?`,
                  );
                  if (!confirm(warning)) return;
                  await deleteTracker(tracker.id);
                  toast({ title: "Goal deleted" });
                  router.replace("/app/dashboard");
                }}
              >
                Delete goal
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <section className="flex flex-col items-center gap-2 text-center">
        <h1 className="max-w-full break-words px-4 text-2xl font-semibold tracking-tight">
          {tracker.name}
        </h1>
        {tracker.arabicText && (
          <p
            lang="ar"
            dir="rtl"
            className="max-w-md break-words px-4 text-2xl text-muted-foreground/90"
          >
            {tracker.arabicText}
          </p>
        )}
        {tracker.description && !focused && (
          <p className="max-w-md text-sm text-muted-foreground">{tracker.description}</p>
        )}
      </section>

      <section className="flex flex-col items-center gap-4">
        <ProgressRing percent={stats!.percent} size={260}>
          <div className="text-center">
            <div className="hero-number text-5xl font-semibold">
              <AnimatedNumber value={stats!.total} />
            </div>
            <div className="mt-1 text-sm text-muted-foreground">
              of {formatNumber(tracker.targetCount)}
            </div>
            <div className="mt-2 text-xs font-medium text-crimson">
              {formatPercent(stats!.percent, stats!.percent < 10 ? 1 : 0)}
            </div>
          </div>
        </ProgressRing>
        {stats!.total > tracker.targetCount && (
          <div className="text-xs text-muted-foreground">
            Goal exceeded by {formatNumber(stats!.total - tracker.targetCount)}
          </div>
        )}
        {stats!.isCompleted && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex items-center gap-2 rounded-full bg-gold/15 px-4 py-1.5 text-sm font-medium text-gold-deep"
          >
            <Sparkles className="h-4 w-4" /> Alhamdulillah — goal completed
          </motion.div>
        )}
      </section>

      {tracker.status === "archived" ? (
        <div className="rounded-3xl border border-border/60 bg-muted/30 p-4 text-center text-sm text-muted-foreground">
          {ARCHIVED_PROGRESS_MESSAGE}
        </div>
      ) : (
        <Button variant="crimson" size="lg" className="w-full" onClick={() => openAdd(tracker.id)}>
          <Plus className="h-5 w-5" /> Add Progress
        </Button>
      )}
      {tracker.status === "paused" && (
        <p className="text-center text-xs text-muted-foreground">
          This goal is paused. Recording progress will keep it paused.
        </p>
      )}

      {!focused && todayTarget && (
        <section
          className={cn(
            "clay-card rounded-3xl border p-5",
            todayTarget.reached
              ? "border-gold/40 bg-gradient-to-br from-gold/[0.08] via-transparent to-transparent"
              : "border-border/60 bg-card",
          )}
        >
          <div className="flex items-baseline justify-between">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
              Today&apos;s target
            </p>
            {todayTarget.source === "pace" && todayTarget.target > 0 && (
              <p className="text-[11px] text-muted-foreground">from target date</p>
            )}
          </div>
          {todayTarget.source === "none" ? (
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-muted-foreground">
                Set a target date and we&apos;ll calculate today&apos;s recommended target.
              </p>
              <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
                Set date
              </Button>
            </div>
          ) : (
            <>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="hero-number text-3xl font-semibold tabular-nums">
                  {formatNumber(todayTarget.todayCompleted)}
                </span>
                <span className="text-sm text-muted-foreground">
                  / {formatNumber(todayTarget.target)}
                </span>
              </div>
              <div className="clay-progress-track mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="clay-progress-fill h-full rounded-full bg-gradient-to-r from-gold via-crimson to-crimson-deep transition-[width] duration-500"
                  style={{
                    width: `${
                      todayTarget.target > 0
                        ? Math.min(100, (todayTarget.todayCompleted / todayTarget.target) * 100)
                        : 0
                    }%`,
                  }}
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {todayTarget.reached ? (
                  <span className="font-medium text-gold-deep">Today&apos;s target reached.</span>
                ) : (
                  `${formatNumber(todayTarget.remainingToday)} remaining today`
                )}
              </p>
            </>
          )}
        </section>
      )}

      {!focused && (
        <section className="clay-card rounded-3xl border border-border/60 bg-card p-5">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <MetricRow label="Completed" value={formatNumber(stats!.total)} />
            <MetricRow label="Remaining" value={formatNumber(stats!.remaining)} />
            <MetricRow label="Today" value={formatSigned(stats!.today)} />
            <MetricRow label="This week" value={formatNumber(stats!.thisWeek)} />
          </div>
        </section>
      )}

      {!focused && tracker.targetDate && pace && pace.requiredPerDay !== null && (
        <section className="clay-card rounded-3xl border border-border/60 bg-card p-5">
          <div className="flex items-baseline justify-between">
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
              Target date
            </p>
            {paceLabel && <span className={`text-[11px] ${paceClass}`}>{paceLabel}</span>}
          </div>
          <p className="mt-1 text-lg font-medium">{formatRelativeDate(tracker.targetDate)}</p>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
            <span>
              <span className="font-semibold tabular-nums">{stats!.daysRemaining ?? 0}</span>{" "}
              <span className="text-muted-foreground">days left</span>
            </span>
            {pace.requiredPerDay > 0 && (
              <span>
                <span className="font-semibold tabular-nums">
                  ≈ {formatNumber(pace.requiredPerDay)}
                </span>{" "}
                <span className="text-muted-foreground">per day needed</span>
              </span>
            )}
          </div>
          {pace.estimatedCompletionKey && (
            <p className="mt-2 text-xs text-muted-foreground">
              At your current pace, ≈ {formatRelativeDate(pace.estimatedCompletionKey)}
            </p>
          )}
        </section>
      )}

      {!focused && (
        <section>
          <div
            role="tablist"
            className="clay-segmented mb-4 flex gap-0.5 rounded-full border border-border/50 bg-muted/30 p-1"
          >
            {(
              [
                ["activity", "Activity"],
                ["journey", "Journey"],
                ["calendar", "Calendar"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                data-active={tab === id}
                onClick={() => setTab(id)}
                className={cn(
                  "flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  tab === id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground/80",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "activity" && (
            activity.loading ? (
              <div className="clay-skeleton h-40 animate-pulse rounded-3xl bg-muted/40 motion-reduce:animate-none" />
            ) : activity.error === "retry" ? (
              <div className="clay-card rounded-3xl border border-border/60 bg-card p-6 text-center">
                <p className="text-sm text-muted-foreground">Activity could not load.</p>
                <button className="clay-chip mt-3 min-h-12 rounded-full px-5" onClick={() => void activity.reload()}>
                  Try again
                </button>
              </div>
            ) : grouped.length === 0 ? (
              <p className="clay-card rounded-3xl border border-border/60 bg-card p-6 text-center text-sm text-muted-foreground">
                {sync === "offline" || activity.fromCache
                  ? "Activity details need a connection. Totals above still use the cached daily snapshot."
                  : "No entries yet. Add your first progress above."}
              </p>
            ) : (
              <div className="space-y-4">
                {grouped.map((group) => (
                  <div key={group.key} className="clay-row rounded-3xl border border-border/60 bg-card p-4">
                    <div className="mb-2 flex items-baseline justify-between">
                      <p className="text-sm font-medium">{formatRelativeDate(group.key)}</p>
                      <p className="text-xs tabular-nums text-muted-foreground">
                        +{formatNumber(activity.dayTotals.find((row) => row.date === group.key)?.total ?? group.total)}
                      </p>
                    </div>
                    <div className="space-y-1">
                      {group.entries.map((e) => (
                        <EntryItem key={e.id} entry={e} tracker={tracker} />
                      ))}
                    </div>
                  </div>
                ))}
                {activity.hasMore && (
                  <button
                    className="clay-chip min-h-12 w-full rounded-full"
                    onClick={() => activity.loadMore()}
                    disabled={activity.loadingMore}
                  >
                    {activity.loadingMore ? "Loading older entries…" : "Load more"}
                  </button>
                )}
              </div>
            )
          )}

          {tab === "journey" && <JourneyView tracker={tracker} />}
          {tab === "calendar" && <TasbihCalendar trackerId={tracker.id} />}
        </section>
      )}

      <EditTrackerSheet tracker={tracker} open={editOpen} onOpenChange={setEditOpen} />
    </div>
  );
}

function MetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-0.5">
      <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}
