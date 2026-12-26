import type { Metadata } from "next";
import { MindJourney } from "@/components/mind/journey";

export const metadata: Metadata = { title: "Mind Camp" };

export default function Page() {
  return <MindJourney />;
}
