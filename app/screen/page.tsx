import type { Metadata } from "next";
import { ScreenStart } from "@/components/screens/screen-start";

export const metadata: Metadata = { title: "Skærm" };

export default function ScreenStartPage() {
  return <ScreenStart />;
}
