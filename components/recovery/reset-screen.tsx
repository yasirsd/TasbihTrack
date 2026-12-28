"use client";

import * as React from "react";
import { RecoveryShell } from "@/components/recovery/recovery-shell";
import { ResetForm } from "@/components/recovery/reset-form";

export function ResetScreen() {
  const [done, setDone] = React.useState(false);
  return (
    <RecoveryShell
      title={done ? "Password updated" : "Reset password"}
      subtitle={
        done
          ? "Your previous sessions have been signed out."
          : "Enter the recovery code the owner shared with you."
      }
      hideBack={done}
    >
      <ResetForm onSuccess={() => setDone(true)} />
    </RecoveryShell>
  );
}
