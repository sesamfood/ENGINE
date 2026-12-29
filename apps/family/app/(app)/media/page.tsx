import type { Metadata } from "next";
import { FamilyMedia } from "@/components/family/media";

export const metadata: Metadata = { title: "Medier" };

export default function Page() {
  return <FamilyMedia />;
}
