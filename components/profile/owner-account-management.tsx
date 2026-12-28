"use client";

import * as React from "react";
import {
  CheckCircle2,
  Clock3,
  Copy,
  KeyRound,
  RefreshCw,
  Share2,
  Shield,
  ShieldAlert,
  UserRound,
} from "lucide-react";
import { UserAvatar } from "@/components/avatar/user-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { PendingButton } from "@/components/ui/pending-button";
import {
  ownerBeginMfaAction,
  ownerBeginMfaReplacementAction,
  ownerCancelMfaReplacementAction,
  ownerConfirmMfaAction,
  ownerConfirmMfaReplacementAction,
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

type RequestRow = Dashboard["requests"][number];

export function OwnerAccountManagement() {
  const [dashboard, setDashboard] = React.useState<Dashboard | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [showAllActivity, setShowAllActivity] = React.useState(false);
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

  const pending = dashboard?.requests.filter(
    (row) => row.status === "pending" || row.status === "code_issued",
  ) ?? [];
  const completed = dashboard?.requests.filter(
    (row) => row.status !== "pending" && row.status !== "code_issued",
  ) ?? [];
  const activity = dashboard?.activity ?? [];
  const visibleActivity = showAllActivity ? activity : activity.slice(0, 5);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {dashboard ? `${dashboard.pendingCount} open` : "Owner recovery"}
        </p>
        <Button variant="outline" className="h-11" onClick={() => void refresh()} disabled={loading}>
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
      {dashboard?.mfaEnrolled && (
        <MfaReplacement
          replacementPending={dashboard.replacementPending}
          replacementElsewhere={dashboard.replacementElsewhere}
          onChanged={() => void refresh()}
        />
      )}

      <section className="space-y-3">
        <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
          Pending requests
        </h3>
        {pending.length ? (
          <ul className="space-y-3">
            {pending.map((request) => (
              <RequestCard
                key={request.id}
                request={request}
                mfaEnrolled={Boolean(dashboard?.mfaEnrolled)}
                onIssued={(payload) => setIssued({ ...payload, requestId: request.id })}
                onChanged={() => void refresh()}
              />
            ))}
          </ul>
        ) : (
          <EmptyState
            title="No pending requests"
            detail="New recovery requests will appear here."
          />
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
          Completed requests
        </h3>
        {completed.length ? (
          <ul className="space-y-3">
            {completed.map((request) => (
              <RequestCard key={request.id} request={request} />
            ))}
          </ul>
        ) : (
          <EmptyState
            title="No completed requests"
            detail="Resolved, dismissed, and expired requests stay here for a short time."
          />
        )}
      </section>

      <section className="space-y-3">
        <h3 className="text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
          Recent activity
        </h3>
        {visibleActivity.length ? (
          <ul className="space-y-2">
            {visibleActivity.map((item) => (
              <li
                key={item.id}
                className="flex items-start gap-3 rounded-2xl border border-border/60 px-3 py-2"
              >
                <ActivityIcon type={item.eventType} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{describeEvent(item.eventType, item.username)}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatWhen(item.occurredAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No recent activity" detail="Recovery events will appear here." />
        )}
        {activity.length > 5 && (
          <Button
            variant="ghost"
            className="w-full"
            onClick={() => setShowAllActivity((value) => !value)}
          >
            {showAllActivity ? "Show latest five" : "View all"}
          </Button>
        )}
      </section>
    </div>
  );
}

function RequestCard({
  request,
  mfaEnrolled = false,
  onIssued,
  onChanged,
}: {
  request: RequestRow;
  mfaEnrolled?: boolean;
  onIssued?: (payload: { code: string; expiresAt: string; username: string }) => void;
  onChanged?: () => void;
}) {
  const open = request.status === "pending" || request.status === "code_issued";
  return (
    <li className="rounded-2xl border border-border/60 p-3">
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
          <p className="truncate text-xs text-muted-foreground">@{request.username}</p>
          <p className="text-xs text-muted-foreground">{formatWhen(request.requestedAt)}</p>
        </div>
        <StatusBadge status={request.status} />
      </div>
      {open && onIssued && onChanged && (
        <RequestActions
          requestId={request.id}
          status={request.status}
          mfaEnrolled={mfaEnrolled}
          onIssued={onIssued}
          onChanged={onChanged}
        />
      )}
    </li>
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
        data-recovery-code="masked-in-review"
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
    return <EmergencyCodes codes={emergency} onSaved={() => {
      setEmergency(null);
      onEnrolled();
    }} />;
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
        <AuthenticatorSetup
          secret={secret}
          uri={uri}
          totp={totp}
          pending={pending}
          onTotp={setTotp}
          onConfirm={() => void confirm()}
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function MfaReplacement({
  replacementPending,
  replacementElsewhere,
  onChanged,
}: {
  replacementPending: boolean;
  replacementElsewhere: boolean;
  onChanged: () => void;
}) {
  const [open, setOpen] = React.useState(replacementPending);
  const [password, setPassword] = React.useState("");
  const [emergencyCode, setEmergencyCode] = React.useState("");
  const [secret, setSecret] = React.useState<string | null>(null);
  const [uri, setUri] = React.useState<string | null>(null);
  const [totp, setTotp] = React.useState("");
  const [emergency, setEmergency] = React.useState<string[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const resume = replacementPending && !secret;

  async function begin() {
    setPending(true);
    setError(null);
    const result = await ownerBeginMfaReplacementAction({
      password,
      emergencyCode: resume ? undefined : emergencyCode,
    });
    setPending(false);
    setEmergencyCode("");
    if (!result.ok) {
      setError(result.message);
      onChanged();
      return;
    }
    setSecret(result.secret);
    setUri(result.uri);
  }

  async function confirm() {
    setPending(true);
    setError(null);
    const result = await ownerConfirmMfaReplacementAction({ password, totp });
    setPending(false);
    if (!result.ok) {
      setError(result.message);
      if (result.message === "Start authenticator replacement again on this device.") {
        setSecret(null);
        setUri(null);
        setTotp("");
        onChanged();
      }
      return;
    }
    setPassword("");
    setTotp("");
    setSecret(null);
    setUri(null);
    setEmergency(result.emergencyCodes);
  }

  async function cancel() {
    setPending(true);
    const result = await ownerCancelMfaReplacementAction();
    setPending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSecret(null);
    setUri(null);
    setPassword("");
    setEmergencyCode("");
    setTotp("");
    setError(null);
    setOpen(false);
    onChanged();
  }

  if (emergency) {
    return (
      <EmergencyCodes
        codes={emergency}
        onSaved={() => {
          setEmergency(null);
          setOpen(false);
          onChanged();
        }}
      />
    );
  }

  if (replacementElsewhere && !secret) {
    return (
      <div className="space-y-3 rounded-2xl border border-border/60 p-3">
        <p className="text-sm font-medium">Authenticator replacement in progress</p>
        <p className="text-xs text-muted-foreground">
          This replacement was started in another session. Finish it there, or cancel it to start again here.
        </p>
        <Button variant="outline" className="h-11 w-full" disabled={pending} onClick={() => void cancel()}>
          Cancel replacement
        </Button>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (!open) {
    return (
      <Button variant="outline" className="h-11 w-full" onClick={() => setOpen(true)}>
        <Shield className="h-4 w-4" /> Replace authenticator
      </Button>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-border/60 p-3">
      <p className="text-sm font-medium">Replace a lost authenticator</p>
      <p className="text-xs text-muted-foreground">
        The current authenticator stays active until the new one is confirmed.
      </p>
      <p data-mfa-replace-warning className="rounded-xl bg-muted/60 p-2.5 text-xs text-foreground">
        {secret || resume
          ? "One emergency code has already been used. Cancelling or letting this replacement expire will not restore it. Finish within 15 minutes in this session."
          : "Starting replacement uses one emergency code immediately. That code stays used even if you cancel. Finish within 15 minutes in this session."}
      </p>
      <FormField id="mfa-replace-password" label="Your password">
        <Input
          id="mfa-replace-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </FormField>
      {!secret ? (
        <>
          {resume ? (
            <p className="text-xs text-muted-foreground">
              Replacement is already in progress. Confirm your password to continue setup on this phone.
            </p>
          ) : (
            <FormField id="mfa-replace-emergency" label="Unused emergency code">
              <Input
                id="mfa-replace-emergency"
                autoComplete="one-time-code"
                value={emergencyCode}
                onChange={(e) => setEmergencyCode(e.target.value)}
              />
            </FormField>
          )}
          <PendingButton
            variant="crimson"
            className="h-11 w-full"
            pending={pending}
            disabled={!password || (!resume && !emergencyCode.trim())}
            onClick={() => void begin()}
          >
            {resume ? "Continue replacement" : "Start replacement"}
          </PendingButton>
        </>
      ) : (
        <AuthenticatorSetup
          secret={secret}
          uri={uri}
          totp={totp}
          pending={pending}
          onTotp={setTotp}
          onConfirm={() => void confirm()}
        />
      )}
      <Button variant="ghost" className="w-full" disabled={pending} onClick={() => void cancel()}>
        Cancel replacement
      </Button>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function AuthenticatorSetup({
  secret,
  uri,
  totp,
  pending,
  onTotp,
  onConfirm,
}: {
  secret: string;
  uri: string | null;
  totp: string;
  pending: boolean;
  onTotp: (value: string) => void;
  onConfirm: () => void;
}) {
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Add this account to an authenticator on this phone, then enter the 6-digit code.
      </p>
      {uri && (
        <a
          href={uri}
          className="inline-flex h-11 w-full items-center justify-center rounded-full border border-border/70 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Open in authenticator
        </a>
      )}
      <p className="break-all rounded-xl bg-muted/40 px-3 py-2 font-mono text-sm" data-mfa-secret="masked-in-review">
        {secret}
      </p>
      <FormField id="mfa-setup-totp" label="Authenticator code">
        <Input
          id="mfa-setup-totp"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={totp}
          onChange={(e) => onTotp(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
      </FormField>
      <PendingButton variant="crimson" className="w-full" pending={pending} onClick={onConfirm}>
        Confirm authenticator
      </PendingButton>
    </>
  );
}

function EmergencyCodes({
  codes,
  onSaved,
}: {
  codes: string[];
  onSaved: () => void;
}) {
  return (
    <div className="space-y-3 rounded-2xl border border-border/60 p-3">
      <p className="text-sm font-medium">Save these emergency codes now. They are shown only once.</p>
      <ul className="grid grid-cols-2 gap-2 font-mono text-sm" data-emergency-codes="masked-in-review">
        {codes.map((code) => (
          <li key={code} className="rounded-xl bg-muted/40 px-2 py-2 text-center">
            {code}
          </li>
        ))}
      </ul>
      <Button variant="crimson" className="w-full" onClick={onSaved}>
        I saved these codes
      </Button>
    </div>
  );
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/70 px-4 py-5 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-[11px] font-medium text-muted-foreground">
      {labelStatus(status)}
    </span>
  );
}

function ActivityIcon({ type }: { type: string }) {
  const className = "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground";
  if (type === "redeem_succeeded" || type === "owner_mfa_confirmed" || type === "owner_mfa_replaced") {
    return <CheckCircle2 className={className} aria-hidden />;
  }
  if (type === "code_issued" || type === "emergency_codes_issued") {
    return <KeyRound className={className} aria-hidden />;
  }
  if (type === "redeem_failed" || type === "code_expired") {
    return <ShieldAlert className={className} aria-hidden />;
  }
  if (type === "request_created") {
    return <UserRound className={className} aria-hidden />;
  }
  return <Clock3 className={className} aria-hidden />;
}

function labelStatus(status: string) {
  if (status === "pending") return "Pending";
  if (status === "code_issued") return "Code issued";
  if (status === "dismissed") return "Dismissed";
  if (status === "completed") return "Completed";
  if (status === "expired") return "Expired";
  return status;
}

function describeEvent(type: string, username: string | null) {
  const who = username ? `@${username}` : "a member";
  switch (type) {
    case "request_created":
      return `${who} asked for password recovery`;
    case "request_dismissed":
      return `Recovery request for ${who} was dismissed`;
    case "code_issued":
      return `A recovery code was issued for ${who}`;
    case "code_revoked":
      return `A recovery code for ${who} was revoked`;
    case "code_expired":
      return `A recovery code for ${who} expired`;
    case "redeem_failed":
      return `A recovery attempt for ${who} did not succeed`;
    case "redeem_succeeded":
      return `${who} reset their password`;
    case "owner_mfa_enrolled":
      return "Authenticator enrollment started";
    case "owner_mfa_confirmed":
      return "Authenticator enrollment confirmed";
    case "emergency_codes_issued":
      return "New emergency codes were issued";
    case "emergency_code_used":
      return "An emergency code was used";
    case "owner_mfa_replacement_started":
      return "Authenticator replacement started";
    case "owner_mfa_replaced":
      return "Authenticator was replaced";
    default:
      return "Recovery activity";
  }
}

function formatWhen(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}
