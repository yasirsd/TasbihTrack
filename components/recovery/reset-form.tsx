"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { PendingButton } from "@/components/ui/pending-button";
import { Input } from "@/components/ui/input";
import { FormField } from "@/components/ui/form-field";
import { redeemRecoveryAction } from "@/lib/server/actions/recovery-actions";

export function ResetForm({
  onSuccess,
}: {
  onSuccess?: () => void;
}) {
  const router = useRouter();
  const [username, setUsername] = React.useState("");
  const [code, setCode] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [showConfirm, setShowConfirm] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(false);
  const successRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (done) successRef.current?.focus();
  }, [done]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      setError("Connect to the internet to reset your password.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await redeemRecoveryAction({
        username,
        code,
        password,
        confirmPassword: confirm,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDone(true);
      onSuccess?.();
    } catch {
      setError("Recovery failed. Check the details or contact the owner.");
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4">
        <div
          ref={successRef}
          tabIndex={-1}
          role="status"
          className="rounded-2xl border border-border/60 bg-muted/40 px-4 py-5 text-center outline-none"
        >
          <CheckCircle2 className="mx-auto h-8 w-8 text-[hsl(var(--brand-1))]" aria-hidden />
          <p className="mt-3 text-base font-semibold">Password updated</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Sign in with your new password.
          </p>
        </div>
        <PendingButton
          type="button"
          variant="crimson"
          size="xl"
          className="w-full"
          onClick={() => router.replace("/")}
        >
          Sign In
        </PendingButton>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4" autoComplete="on">
      <FormField id="reset-username" label="Username">
        <Input
          id="reset-username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value.toLowerCase())}
          required
        />
      </FormField>
      <FormField id="reset-code" label="Recovery code" hint="Eight digits, including leading zeros.">
        <Input
          id="reset-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={8}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 8))}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 8);
            if (text) {
              e.preventDefault();
              setCode(text);
            }
          }}
          required
        />
      </FormField>
      <FormField id="reset-password" label="New password" hint="At least 6 characters. Password managers are supported.">
        <PasswordToggle
          id="reset-password"
          value={password}
          onChange={setPassword}
          autoComplete="new-password"
          show={showPassword}
          onToggle={() => setShowPassword((v) => !v)}
        />
      </FormField>
      <FormField id="reset-confirm" label="Confirm new password">
        <PasswordToggle
          id="reset-confirm"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          show={showConfirm}
          onToggle={() => setShowConfirm((v) => !v)}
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
        pendingLabel="Updating…"
      >
        Reset Password
      </PendingButton>
    </form>
  );
}

function PasswordToggle({
  id,
  value,
  onChange,
  autoComplete,
  show,
  onToggle,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  show: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="relative">
      <Input
        id={id}
        type={show ? "text" : "password"}
        autoComplete={autoComplete}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required
        className="pr-11"
      />
      <button
        type="button"
        onClick={onToggle}
        aria-label={show ? "Hide password" : "Show password"}
        className="absolute right-1 top-1/2 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}
