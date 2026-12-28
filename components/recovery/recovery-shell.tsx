import Link from "next/link";
import { BrandMark } from "@/components/brand/logo";

export function RecoveryShell({
  title,
  subtitle,
  children,
  hideBack = false,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  hideBack?: boolean;
}) {
  return (
    <main
      className="relative min-h-[100dvh] px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))]"
    >
      <div className="grain-overlay" />
      <div className="relative mx-auto flex w-full max-w-md flex-col gap-5">
        <header className="flex flex-col items-center gap-2 pt-2 text-center">
          <BrandMark size={40} tone="gradient" title="1011" />
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-muted-foreground">{subtitle}</p>
        </header>
        <section className="clay-raised rounded-3xl border border-border/60 bg-card/95 p-5 shadow-[0_10px_30px_-12px_rgba(0,0,0,0.15)] sm:p-6">
          {children}
        </section>
        {hideBack ? null : (
          <p className="text-center text-sm">
            <Link
              href="/"
              className="font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Back to Sign In
            </Link>
          </p>
        )}
      </div>
    </main>
  );
}
