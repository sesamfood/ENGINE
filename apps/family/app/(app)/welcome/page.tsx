import type { Metadata } from "next";
import { FamilyWelcome } from "@/components/family/welcome";

export const metadata: Metadata = { title: "Velkommen" };

export default function Page() {
  return <FamilyWelcome />;
}
