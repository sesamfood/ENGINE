import type { Metadata } from "next";
import { MindInvite } from "@/components/mind/team";

export const metadata: Metadata = { title: "Ny medarbejder" };

export default function Page() {
  return <MindInvite />;
}
