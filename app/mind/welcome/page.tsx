import type { Metadata } from "next";
import { MindWelcome } from "@/components/mind/welcome";

export const metadata: Metadata = { title: "Velkommen" };

export default function Page() {
  return <MindWelcome />;
}
