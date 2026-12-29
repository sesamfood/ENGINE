import type { Metadata } from "next";
import { FamilyInvite } from "@/components/family/team";

export const metadata: Metadata = { title: "Ny medarbejder" };

export default function Page() {
  return <FamilyInvite />;
}
