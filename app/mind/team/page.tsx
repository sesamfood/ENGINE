import type { Metadata } from "next";
import { MindTeam } from "@/components/mind/team";

export const metadata: Metadata = { title: "Medarbejdere" };

export default function Page() {
  return <MindTeam />;
}
