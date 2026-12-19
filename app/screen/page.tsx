import type { Metadata } from "next";
import { ScreenStart } from "@/components/screens/screen-start";

export const metadata: Metadata = { title: "Skærm" };

export default async function ScreenStartPage({
  searchParams,
}: {
  searchParams: Promise<{ device?: string; display?: string; modes?: string }>;
}) {
  const { device, display, modes } = await searchParams;
  return (
    <ScreenStart
      deviceKey={device}
      display={display !== undefined ? { name: display, modes: modes?.split(",") ?? [] } : undefined}
    />
  );
}
