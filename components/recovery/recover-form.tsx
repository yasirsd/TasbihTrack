"use client";

import * as React from "react";
import Link from "next/link";
import { PendingButton } from "@/components/ui/pending-button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { requestRecoveryAction } from "@/lib/server/actions/recovery-actions";
import { GENERIC_REQUEST_MESSAGE } from "@/lib/recovery/constants";

export function RecoverForm() {
  const [username, setUsername] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const doneRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("Connect to the internet to request recovery.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await requestRecoveryAction({ username });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDone(result.message || GENERIC_REQUEST_MESSAGE);
    } catch {
      setError("Recovery is unavailable right now. Try again shortly.");
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4">
        <div
          ref={doneRef}
          tabIndex={-1}
          role="status"
          className="rounded-2xl border border-border/60 bg-muted/40 px-3 py-3 text-sm outline-none"
        >
          {done}
        </div>
        <Link
          href="/recover/reset"
          className="inline-flex h-12 w-full items-center justify-center rounded-full border border-border/70 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          I have a recovery code
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" autoComplete="on">
      <FormField id="recover-username" label="Username">
        <Input
          id="recover-username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value.toLowerCase())}
          placeholder="e.g. yasir"
          required
        />
      </FormField>
      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      <PendingButton
        type="submit"
        variant="crimson"
        size="xl"
        className="w-full"
        pending={submitting}
        pendingLabel="Submitting…"
      >
        Request Recovery
      </PendingButton>
      <Link
        href="/recover/reset"
        className="inline-flex h-12 w-full items-center justify-center rounded-full text-sm font-medium text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        I already have a recovery code
      </Link>
    </form>
  );
}
