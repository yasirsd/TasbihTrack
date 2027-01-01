"use client";
import * as React from "react";
import { useAuth } from "@/components/auth/auth-context";
import { useData } from "@/components/data/data-context";
import { useHistoryPages } from "@/components/history/use-history-pages";
import { groupByDay } from "@/lib/calculations/progress";
import { formatNumber } from "@/lib/format";
import { formatRelativeDate } from "@/lib/date-utils";
import { EntryItem } from "@/components/entries/entry-item";
import { Segmented } from "@/components/ui/segmented";
import dynamic from "next/dynamic";
import { cn } from "@/lib/utils";

const TasbihCalendar = dynamic(
  () => import("@/components/calendar/tasbih-calendar").then((m) => m.TasbihCalendar),
  { ssr: false, loading: () => <div className="clay-skeleton h-64 animate-pulse rounded-2xl bg-muted/30 motion-reduce:animate-none" /> },
);

type View = "timeline" | "calendar";

const FILTER_KEY = "tasbih-history-filter";
const SCROLL_KEY = "tasbih-history-scroll";

export default function HistoryPage() {
  const { session } = useAuth();
  const { trackers, entries, sync, pendingCount } = useData();
  const userId = session?.user.id;
  const [filter, setFilter] = React.useState<string>("all");
  const [view, setView] = React.useState<View>("timeline");
  const trackerId = filter === "all" ? undefined : filter;
  const history = useHistoryPages({ userId, trackerId, enabled: Boolean(userId) });
  const refreshStamp = React.useRef<string | null>(null);
  const totalsStamp = `${entries.length}:${entries.reduce((sum, row) => sum + row.amount, 0)}`;

  React.useEffect(() => {
    if (!userId) return;
    const saved = sessionStorage.getItem(`${FILTER_KEY}:${userId}`);
    if (saved && (saved === "all" || trackers.some((tracker) => tracker.id === saved))) {
      setFilter(saved);
    } else {
      setFilter("all");
    }
  }, [userId, trackers]);

  React.useEffect(() => {
    if (!userId) return;
    sessionStorage.setItem(`${FILTER_KEY}:${userId}`, filter);
  }, [filter, userId]);

  React.useEffect(() => {
    if (!userId) return;
    const y = Number(sessionStorage.getItem(`${SCROLL_KEY}:${userId}`) || "0");
    if (y > 0) window.scrollTo(0, y);
    const onScroll = () => sessionStorage.setItem(`${SCROLL_KEY}:${userId}`, String(window.scrollY));
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [history.loading, userId]);

  React.useEffect(() => {
    if (history.loading) return;
    const stamp = `${pendingCount}:${totalsStamp}`;
    if (refreshStamp.current === null) {
      refreshStamp.current = stamp;
      return;
    }
    if (refreshStamp.current === stamp) return;
    refreshStamp.current = stamp;
    void history.reload();
    // Refresh after queued writes, corrections, deletes or restore reloads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCount, totalsStamp, history.loading]);

  const groups = React.useMemo(() => groupByDay(history.entries), [history.entries]);
  const dayTotalMap = React.useMemo(
    () => new Map(history.dayTotals.map((row) => [row.date, row.total])),
    [history.dayTotals],
  );
  const trackerMap = React.useMemo(
    () => new Map(trackers.map((t) => [t.id, t])),
    [trackers],
  );
  const sentinelRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !history.hasMore) return;
    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) history.loadMore();
      },
      { rootMargin: "240px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
    // history.loadMore is recreated with the pager; depending on the stable flags is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history.hasMore, history.loadMore, history.loading]);

  return (
    <div className="space-y-6">
      <header className="px-1">
        <h1 className="text-2xl font-semibold tracking-tight">History</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Everything you&apos;ve recorded, day by day.
        </p>
        {history.summary && (
          <p className="mt-2 text-xs tabular-nums text-muted-foreground">
            Today {formatNumber(history.summary.today)} · All time {formatNumber(history.summary.allTime)}
            {history.summary.pendingCount > 0
              ? ` · includes ${history.summary.pendingCount} pending`
              : ""}
            {history.fromCache ? " · cached on this device" : ""}
          </p>
        )}
        {history.fromCache && (
          <p className="mt-1 text-xs text-muted-foreground">
            Showing History saved on this device. Connect to refresh the complete account.
          </p>
        )}
      </header>

      <Segmented<View>
        ariaLabel="Timeline or calendar"
        value={view}
        onChange={setView}
        size="lg"
        options={[
          { value: "timeline", label: "Timeline" },
          { value: "calendar", label: "Calendar" },
        ]}
      />

      {trackers.length > 0 && (
        <div
          className="-mx-1 flex snap-x snap-mandatory gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          aria-label="Filter by goal"
        >
          <FilterChip active={filter === "all"} onClick={() => setFilter("all")}>
            All goals
          </FilterChip>
          {trackers.map((t) => (
            <FilterChip key={t.id} active={filter === t.id} onClick={() => setFilter(t.id)}>
              {t.name}
            </FilterChip>
          ))}
        </div>
      )}

      {history.loading ? (
        <div className="clay-skeleton h-40 animate-pulse rounded-3xl bg-muted/40 motion-reduce:animate-none" />
      ) : history.error === "offline" || (sync === "offline" && history.entries.length === 0) ? (
        <div className="clay-card clay-raised rounded-3xl border border-border/60 bg-card p-8 text-center">
          <p className="text-base font-medium">History needs a connection.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Recent pages load when you are online. Cached dashboard totals stay available offline.
          </p>
        </div>
      ) : history.error === "retry" ? (
        <div className="clay-card clay-raised rounded-3xl border border-border/60 bg-card p-8 text-center">
          <p className="text-base font-medium">History could not load.</p>
          <button className="clay-chip mt-4 min-h-12 rounded-full px-5" onClick={() => void history.reload()}>
            Try again
          </button>
        </div>
      ) : view === "calendar" ? (
        <TasbihCalendar trackerId={trackerId} />
      ) : groups.length === 0 ? (
        <div className="clay-card clay-raised rounded-3xl border border-border/60 bg-card p-8 text-center">
          <p className="text-base font-medium">No progress recorded yet.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            When you add progress, it will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g.key}>
              <div className="mb-2 flex items-baseline justify-between px-1">
                <h2 className="text-sm font-medium">{formatRelativeDate(g.key)}</h2>
                <p className="text-xs tabular-nums text-muted-foreground">
                  +{formatNumber(dayTotalMap.get(g.key) ?? g.total)}
                </p>
              </div>
              <ul className="space-y-2">
                {g.entries.map((e) => (
                  <li key={e.id} className="clay-list-row rounded-2xl border border-border/40 bg-card/70 px-1">
                    <EntryItem entry={e} tracker={trackerMap.get(e.trackerId)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {history.hasMore && (
            <>
              <div ref={sentinelRef} className="h-4" aria-hidden />
              <button
                className="clay-chip min-h-12 w-full rounded-full"
                onClick={() => history.loadMore()}
                disabled={history.loadingMore}
              >
                {history.loadingMore ? "Loading older entries…" : "Load more"}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function FilterChip({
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
      onClick={onClick}
      data-active={active ? "true" : undefined}
      className={cn(
        "clay-chip shrink-0 snap-start rounded-full border px-4 py-2 text-xs font-medium transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "border-foreground/20 bg-foreground text-background shadow-sm"
          : "border-border/60 bg-transparent text-muted-foreground hover:bg-muted/40",
      )}
    >
      {children}
    </button>
  );
}
