import type { Metadata } from "next";
import { MindProgram } from "@/components/mind/program";

export const metadata: Metadata = { title: "Onboardingplan" };

export default function Page() {
  return <MindProgram />;
}
