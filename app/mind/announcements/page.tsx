import type { Metadata } from "next";
import { MindAnnouncements } from "@/components/mind/announcements";

export const metadata: Metadata = { title: "Nyheder" };

export default function Page() {
  return <MindAnnouncements />;
}
