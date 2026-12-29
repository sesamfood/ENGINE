import type { Metadata } from "next";
import { FamilyProfile } from "@/components/family/profile";

export const metadata: Metadata = { title: "Profil" };

export default function Page() {
  return <FamilyProfile />;
}
