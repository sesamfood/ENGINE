import type { Metadata } from "next";
import { FamilySettings } from "@/components/family/settings";

export const metadata: Metadata = { title: "Databeskyttelse" };

export default function Page() {
  return <FamilySettings />;
}
