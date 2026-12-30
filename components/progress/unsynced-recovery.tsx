"use client";
import * as React from "react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { PendingButton } from "@/components/ui/pending-button";
import { useAuth } from "@/components/auth/auth-context";
import { useData } from "@/components/data/data-context";
import { useToast } from "@/components/ui/toast";
import { formatNumber } from "@/lib/format";
import { dequeueWrite, listQueue, type PendingWrite } from "@/lib/cache/local-cache";
import { recoverQueuedWrite } from "@/lib/data/cloud/recover-queued-write";
import type { Tracker } from "@/lib/data/types";

export function UnsyncedRecovery() {
  const { session } = useAuth();
  const { pendingCount, queueRevision, reload } = useData();
  const [items, setItems] = React.useState<PendingWrite[]>([]);
  const [open, setOpen] = React.useState(false);
  const [activeId, setActiveId] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    if (!session) {
      setItems([]);
      return;
    }
    const queued = await listQueue(session.user.id).catch(() => []);
    setItems(queued.filter((item) => item.blocked === "deleted"));
  }, [session]);

  React.useEffect(() => {
    void refresh();
  }, [refresh, pendingCount, queueRevision]);

  if (items.length === 0) return null;
  const active = items.find((item) => item.id === activeId) ?? items[0];
  const total = items.reduce((sum, item) => sum + item.amount, 0);

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom,0px))] z-40 flex justify-center px-4 lg:bottom-6">
        <button
          type="button"
          className="pointer-events-auto min-h-11 w-full max-w-md rounded-2xl border border-border/60 bg-card/95 px-4 py-3 text-left shadow-lg backdrop-blur"
          onClick={() => {
            setActiveId(items[0]?.id ?? null);
            setOpen(true);
          }}
        >
          <p className="text-sm font-medium">Unsynced progress found</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {items.length === 1
              ? `You still have ${formatNumber(total)} recorded recitations.`
              : `${items.length} contributions · ${formatNumber(total)} recitations`}
          </p>
        </button>
      </div>
      <RecoverySheet
        open={open}
        onOpenChange={setOpen}
        item={active}
        items={items}
        onSelect={setActiveId}
        onChanged={async () => {
          await refresh();
          await reload({ force: true });
        }}
      />
    </>
  );
}

function RecoverySheet({
  open,
  onOpenChange,
  item,
  items,
  onSelect,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: PendingWrite;
  items: PendingWrite[];
  onSelect: (id: string) => void;
  onChanged: () => Promise<void>;
}) {
  const { session } = useAuth();
  const { trackers } = useData();
  const { toast } = useToast();
  const [mode, setMode] = React.useState<"choose" | "move" | "discard">("choose");
  const [destinationId, setDestinationId] = React.useState<string>("");
  const [pending, setPending] = React.useState(false);

  React.useEffect(() => {
    if (!open) {
      setMode("choose");
      setDestinationId("");
      setPending(false);
    }
  }, [open, item.id]);

  const eligible = trackers.filter(
    (tracker) => tracker.status !== "archived" && tracker.id !== item.trackerId,
  );

  async function confirmMove() {
    if (!session || !destinationId || pending) return;
    setPending(true);
    try {
      const queued = (await listQueue(session.user.id)).find((row) => row.id === item.id);
      if (!queued) throw new Error("That unsynced contribution is no longer on this device.");
      await recoverQueuedWrite({
        clientId: queued.id,
        originalTrackerId: queued.trackerId,
        trackerId: destinationId,
        amount: queued.amount,
        entryDate: queued.entryDate,
        note: queued.note,
      });
      await dequeueWrite(queued.id);
      toast({ title: "Progress moved", tone: "success" });
      await onChanged();
      if (items.length <= 1) onOpenChange(false);
      else setMode("choose");
    } catch (error) {
      toast({ title: "Couldn't move progress", description: (error as Error).message, tone: "destructive" });
    } finally {
      setPending(false);
    }
  }

  async function confirmDiscard() {
    if (!session || pending) return;
    setPending(true);
    try {
      const queued = (await listQueue(session.user.id)).find((row) => row.id === item.id);
      if (queued) await dequeueWrite(queued.id);
      toast({ title: "Unsynced progress discarded" });
      await onChanged();
      if (items.length <= 1) onOpenChange(false);
      else setMode("choose");
    } catch (error) {
      toast({ title: "Couldn't discard", description: (error as Error).message, tone: "destructive" });
    } finally {
      setPending(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader className="mb-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
            Recovery
          </p>
          <SheetTitle>Unsynced progress found</SheetTitle>
          <SheetDescription>
            This goal was deleted while you were offline. You still have {formatNumber(item.amount)} recorded recitations.
          </SheetDescription>
        </SheetHeader>

        {items.length > 1 && (
          <div className="mb-4 flex flex-wrap gap-2">
            {items.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  onSelect(entry.id);
                  setMode("choose");
                }}
                className={`min-h-11 rounded-full border px-3 py-1.5 text-sm ${
                  entry.id === item.id
                    ? "border-foreground/30 bg-foreground text-background"
                    : "border-border/60 text-muted-foreground"
                }`}
              >
                {formatNumber(entry.amount)}
              </button>
            ))}
          </div>
        )}

        {mode === "choose" && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {item.trackerName ? `${item.trackerName} · ` : ""}
              {item.entryDate}
            </p>
            <Button variant="crimson" size="lg" className="w-full" onClick={() => setMode("move")}>
              Move to another goal
            </Button>
            <Button variant="outline" size="lg" className="w-full text-crimson" onClick={() => setMode("discard")}>
              Discard
            </Button>
          </div>
        )}

        {mode === "move" && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Move {formatNumber(item.amount)} recitations from {item.entryDate} to another goal. The original date and amount stay the same.
            </p>
            {eligible.length === 0 ? (
              <p className="rounded-2xl border border-border/60 bg-muted/30 p-4 text-sm text-muted-foreground">
                Create or restore a goal before moving this progress.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {eligible.map((tracker: Tracker) => (
                  <button
                    key={tracker.id}
                    type="button"
                    onClick={() => setDestinationId(tracker.id)}
                    className={`min-h-11 rounded-full border px-3 py-1.5 text-sm ${
                      tracker.id === destinationId
                        ? "border-foreground/30 bg-foreground text-background"
                        : "border-border/60 text-muted-foreground"
                    }`}
                  >
                    {tracker.name}
                  </button>
                ))}
              </div>
            )}
            <PendingButton
              variant="crimson"
              size="lg"
              className="w-full"
              pending={pending}
              pendingLabel="Moving…"
              disabled={!destinationId}
              onClick={() => void confirmMove()}
            >
              Confirm move
            </PendingButton>
            <Button variant="ghost" className="w-full" onClick={() => setMode("choose")}>
              Back
            </Button>
          </div>
        )}

        {mode === "discard" && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Discard only this unsynced contribution of {formatNumber(item.amount)} recitations? Other pending progress stays on this device.
            </p>
            <PendingButton
              variant="destructive"
              size="lg"
              className="w-full"
              pending={pending}
              pendingLabel="Discarding…"
              onClick={() => void confirmDiscard()}
            >
              Confirm discard
            </PendingButton>
            <Button variant="ghost" className="w-full" onClick={() => setMode("choose")}>
              Cancel
            </Button>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
