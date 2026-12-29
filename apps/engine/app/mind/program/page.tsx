import type { Metadata } from "next";
import { MindPrograms } from "@/components/mind/programs";

export const metadata: Metadata = { title: "Onboardingplaner" };

export default function Page() {
  return <MindPrograms />;
}
