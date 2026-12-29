import type { Metadata } from "next";
import { FamilyTeam } from "@/components/family/team";

export const metadata: Metadata = { title: "Medarbejdere" };

export default function Page() {
  return <FamilyTeam />;
}
