import { RecoveryShell } from "@/components/recovery/recovery-shell";
import { ResetForm } from "@/components/recovery/reset-form";

export const metadata = { title: "Reset password" };

export default function ResetPasswordPage() {
  return (
    <RecoveryShell
      title="Reset password"
      subtitle="Enter the recovery code the owner shared with you."
    >
      <ResetForm />
    </RecoveryShell>
  );
}
