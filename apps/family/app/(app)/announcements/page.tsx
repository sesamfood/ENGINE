import type { Metadata } from "next";
import { FamilyAnnouncements } from "@/components/family/announcements";

export const metadata: Metadata = { title: "Nyheder" };

export default function Page() {
  return <FamilyAnnouncements />;
}
