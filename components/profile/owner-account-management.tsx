"use client";

import * as React from "react";
import { Copy, RefreshCw, Share2 } from "lucide-react";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { PendingButton } from "@/components/ui/pending-button";
import {
  ownerBeginMfaAction,
  ownerConfirmMfaAction,
  ownerDashboardAction,
  ownerDismissRequestAction,
  ownerIssueCodeAction,
  ownerRevokeCodeAction,
} from "@/lib/server/actions/recovery-actions";
import type { AvatarConfig } from "@/lib/data/types";

type Dashboard = Extract<
  Awaited<ReturnType<typeof ownerDashboardAction>>,
  { ok: true }
>["dashboard"];

export function OwnerAccountManagement() {
  const [dashboard, setDashboard] = React.useState<Dashboard | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [issued, setIssued] = React.useState<{
    code: string;
    expiresAt: string;
    username: string;
    requestId: string;
  } | null>(null);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    const result = await ownerDashboardAction();
    setLoading(false);
    if (!result.ok) {
      setError(result.message);
      setDashboard(null);
      return;
    }
    setError(null);
    setDashboard(result.dashboard);
  }, []);

  React.useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      setIssued(null);
    };
  }, [refresh]);

  React.useEffect(() => {
    return () => setIssued(null);
  }, []);

  if (issued) {
    return (
      <IssuedCodePanel
        issued={issued}
        onClose={() => {
          setIssued(null);
          void refresh();
        }}
        onRevoked={() => {
          setIssued(null);
          void refresh();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {dashboard ? `${dashboard.pendingCount} open` : "Owner recovery"}
        </p>
        <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {dashboard && !dashboard.mfaEnrolled && (
        <MfaEnrollment onEnrolled={() => void refresh()} />
      )}
      {dashboard?.requests.length ? (
        <ul className="space-y-3">
          {dashboard.requests.map((request) => (
            <li key={request.id} className="rounded-2xl border border-border/60 p-3">
              <div className="flex items-center gap-3">
                <UserAvatar
                  config={(request.avatarConfig as AvatarConfig | null) ?? null}
                  size={40}
                  alt=""
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {request.firstName || request.username}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    @{request.username} · {labelStatus(request.status)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(request.requestedAt).toLocaleString()}
                  </p>
                </div>
              </div>
              {(request.status === "pending" || request.status === "code_issued") && (
                <RequestActions
                  requestId={request.id}
                  status={request.status}
                  mfaEnrolled={dashboard.mfaEnrolled}
                  onIssued={(payload) => setIssued({ ...payload, requestId: request.id })}
                  onChanged={() => void refresh()}
                />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No recovery requests yet.</p>
      )}
      {dashboard?.activity.length ? (
        <div className="space-y-2">
          <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
            Recent activity
          </h3>
          <ul className="space-y-1 text-xs text-muted-foreground">
            {dashboard.activity.map((item) => (
              <li key={item.id}>
                {labelEvent(item.eventType)}
                {item.username ? ` · @${item.username}` : ""}
                {" · "}
                {new Date(item.occurredAt).toLocaleString()}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function RequestActions({
  requestId,
  status,
  mfaEnrolled,
  onIssued,
  onChanged,
}: {
  requestId: string;
  status: string;
  mfaEnrolled: boolean;
  onIssued: (payload: { code: string; expiresAt: string; username: string }) => void;
  onChanged: () => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [password, setPassword] = React.useState("");
  const [secondFactor, setSecondFactor] = React.useState("");
  const [confirmed, setConfirmed] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function issue() {
    setPending(true);
    setError(null);
    const result = await ownerIssueCodeAction({
      requestId,
      password,
      secondFactor,
      identityConfirmed: confirmed,
    });
    setPending(false);
    setPassword("");
    setSecondFactor("");
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setOpen(false);
    onIssued({ code: result.code, expiresAt: result.expiresAt, username: result.username });
  }

  async function dismiss() {
    setPending(true);
    const result = await ownerDismissRequestAction({ requestId });
    setPending(false);
    if (!result.ok) setError(result.message);
    else onChanged();
  }

  async function revoke() {
    setPending(true);
    const result = await ownerRevokeCodeAction({ requestId });
    setPending(false);
    if (!result.ok) setError(result.message);
    else onChanged();
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="crimson"
          size="sm"
          className="h-11"
          disabled={!mfaEnrolled || pending}
          onClick={() => setOpen((v) => !v)}
        >
          Generate code
        </Button>
        {status === "code_issued" ? (
          <Button variant="outline" size="sm" className="h-11" disabled={pending} onClick={() => void revoke()}>
            Revoke code
          </Button>
        ) : (
          <Button variant="outline" size="sm" className="h-11" disabled={pending} onClick={() => void dismiss()}>
            Dismiss
          </Button>
        )}
      </div>
      {open && (
        <div className="space-y-3 rounded-2xl bg-muted/30 p-3">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-1 h-4 w-4 accent-[hsl(var(--brand-1))]"
            />
            <span>I independently verified this person through a previously known contact.</span>
          </label>
          <FormField id={`owner-pw-${requestId}`} label="Your password">
            <Input
              id={`owner-pw-${requestId}`}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </FormField>
          <FormField
            id={`owner-mfa-${requestId}`}
            label="Authenticator or emergency code"
          >
            <Input
              id={`owner-mfa-${requestId}`}
              inputMode="text"
              autoComplete="one-time-code"
              value={secondFactor}
              onChange={(e) => setSecondFactor(e.target.value)}
            />
          </FormField>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <PendingButton
            variant="crimson"
            className="w-full"
            pending={pending}
            pendingLabel="Issuing…"
            disabled={!confirmed}
            onClick={() => void issue()}
          >
            Issue recovery code
          </PendingButton>
        </div>
      )}
    </div>
  );
}

function IssuedCodePanel({
  issued,
  onClose,
  onRevoked,
}: {
  issued: { code: string; expiresAt: string; username: string; requestId: string };
  onClose: () => void;
  onRevoked: () => void;
}) {
  const [remaining, setRemaining] = React.useState(() =>
    Math.max(0, new Date(issued.expiresAt).getTime() - Date.now()),
  );
  const [shareFallback, setShareFallback] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      setRemaining(Math.max(0, new Date(issued.expiresAt).getTime() - Date.now()));
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [issued.expiresAt]);

  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000)
    .toString()
    .padStart(2, "0");

  async function copy() {
    try {
      await navigator.clipboard.writeText(issued.code);
      setCopied(true);
    } catch {
      setShareFallback(true);
    }
  }

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "1011 recovery code",
          text: `Recovery code for @${issued.username}: ${issued.code}`,
        });
        return;
      } catch {
        /* user cancelled or share failed */
      }
    }
    setShareFallback(true);
  }

  async function revoke() {
    await ownerRevokeCodeAction({ requestId: issued.requestId });
    onRevoked();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Share this code privately with @{issued.username}. It is shown only once.
      </p>
      <p
        className="rounded-2xl border border-border/60 bg-muted/40 px-4 py-5 text-center font-mono text-3xl tracking-[0.3em]"
        aria-live="polite"
      >
        {issued.code}
      </p>
      <p className="text-center text-sm text-muted-foreground">
        Expires in {minutes}:{seconds}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-12" onClick={() => void copy()}>
          <Copy className="h-4 w-4" /> {copied ? "Copied" : "Copy Code"}
        </Button>
        <Button variant="outline" className="h-12" onClick={() => void share()}>
          <Share2 className="h-4 w-4" /> Share Privately
        </Button>
      </div>
      {shareFallback && (
        <p className="text-sm text-muted-foreground">
          Sharing is unavailable here. Copy the code and send it through a private channel you already use.
        </p>
      )}
      <Button variant="outline" className="h-12 w-full" onClick={() => void revoke()}>
        Revoke Code
      </Button>
      <Button variant="ghost" className="w-full" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}

function MfaEnrollment({ onEnrolled }: { onEnrolled: () => void }) {
  const [password, setPassword] = React.useState("");
  const [totp, setTotp] = React.useState("");
  const [secret, setSecret] = React.useState<string | null>(null);
  const [uri, setUri] = React.useState<string | null>(null);
  const [emergency, setEmergency] = React.useState<string[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  async function begin() {
    setPending(true);
    setError(null);
    const result = await ownerBeginMfaAction({ password });
    setPending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSecret(result.secret);
    setUri(result.uri);
  }

  async function confirm() {
    setPending(true);
    setError(null);
    const result = await ownerConfirmMfaAction({ password, totp });
    setPending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSecret(null);
    setUri(null);
    setEmergency(result.emergencyCodes);
  }

  if (emergency) {
    return (
      <div className="space-y-3 rounded-2xl border border-border/60 p-3">
        <p className="text-sm font-medium">Save these emergency codes now. They are shown only once.</p>
        <ul className="grid grid-cols-2 gap-2 font-mono text-sm">
          {emergency.map((code) => (
            <li key={code} className="rounded-xl bg-muted/40 px-2 py-2 text-center">
              {code}
            </li>
          ))}
        </ul>
        <Button
          variant="crimson"
          className="w-full"
          onClick={() => {
            setEmergency(null);
            onEnrolled();
          }}
        >
          I saved these codes
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border/60 p-3">
      <p className="text-sm font-medium">Protect recovery with an authenticator</p>
      <FormField id="mfa-enroll-password" label="Your password">
        <Input
          id="mfa-enroll-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </FormField>
      {!secret ? (
        <PendingButton variant="outline" className="w-full" pending={pending} onClick={() => void begin()}>
          Start enrollment
        </PendingButton>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            Add this secret to your authenticator, then enter the 6-digit code to activate it.
          </p>
          <p className="break-all rounded-xl bg-muted/40 px-3 py-2 font-mono text-sm">{secret}</p>
          {uri && (
            <p className="break-all text-xs text-muted-foreground">{uri}</p>
          )}
          <FormField id="mfa-enroll-totp" label="Authenticator code">
            <Input
              id="mfa-enroll-totp"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={totp}
              onChange={(e) => setTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
            />
          </FormField>
          <PendingButton variant="crimson" className="w-full" pending={pending} onClick={() => void confirm()}>
            Confirm authenticator
          </PendingButton>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function labelStatus(status: string) {
  if (status === "pending") return "Pending";
  if (status === "code_issued") return "Code issued";
  if (status === "dismissed") return "Dismissed";
  if (status === "completed") return "Completed";
  if (status === "expired") return "Expired";
  return status;
}

function labelEvent(type: string) {
  return type.replace(/_/g, " ");
}
