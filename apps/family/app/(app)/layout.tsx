import { Press_Start_2P } from "next/font/google";
import type { ReactNode } from "react";
import { AuthGate } from "@/components/auth/auth-gate";
import { FamilyShell } from "@/components/family/family-shell";

const pressStart = Press_Start_2P({
  weight: "400",
  subsets: ["latin"],
  variable: "--font-press-start",
});

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div className={pressStart.variable}>
      <AuthGate>
        <FamilyShell>{children}</FamilyShell>
      </AuthGate>
    </div>
  );
}
