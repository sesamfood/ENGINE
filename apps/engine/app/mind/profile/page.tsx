import type { Metadata } from "next";
import { MindProfile } from "@/components/mind/profile";

export const metadata: Metadata = { title: "Profil" };

export default function Page() {
  return <MindProfile />;
}
