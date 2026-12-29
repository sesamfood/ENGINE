import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth/auth-gate";
import { HqShell } from "@/components/hq/hq-shell";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <HqShell>{children}</HqShell>
    </AuthGate>
  );
}
