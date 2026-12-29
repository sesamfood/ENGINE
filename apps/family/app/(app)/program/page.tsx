import type { Metadata } from "next";
import { FamilyPrograms } from "@/components/family/programs";

export const metadata: Metadata = { title: "Onboardingplaner" };

export default function Page() {
  return <FamilyPrograms />;
}
