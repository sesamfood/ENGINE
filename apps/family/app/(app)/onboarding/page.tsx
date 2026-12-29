import type { Metadata } from "next";
import { FamilyJourney } from "@/components/family/journey";

export const metadata: Metadata = { title: "Onboarding" };

export default function Page() {
  return <FamilyJourney />;
}
