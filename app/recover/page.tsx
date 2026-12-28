import { RecoveryShell } from "@/components/recovery/recovery-shell";
import { RecoverForm } from "@/components/recovery/recover-form";

export const metadata = { title: "Forgot password" };

export default function RecoverPage() {
  return (
    <RecoveryShell
      title="Forgot password"
      subtitle="Request a recovery code from the app owner."
    >
      <RecoverForm />
    </RecoveryShell>
  );
}
