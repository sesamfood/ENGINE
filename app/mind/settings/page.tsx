import type { Metadata } from "next";
import { MindSettings } from "@/components/mind/settings";

export const metadata: Metadata = { title: "Databeskyttelse" };

export default function Page() {
  return <MindSettings />;
}
