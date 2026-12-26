import type { Metadata } from "next";
import { MindMedia } from "@/components/mind/media";

export const metadata: Metadata = { title: "Medier" };

export default function Page() {
  return <MindMedia />;
}
