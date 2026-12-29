import type { Metadata } from "next";
import { ScreenPlayer } from "@/components/screens/screen-player";

export const metadata: Metadata = { title: "Skærm" };

export default async function ScreenPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ preview?: string }>;
}) {
  const [{ token }, { preview }] = await Promise.all([params, searchParams]);
  return <ScreenPlayer token={token} preview={preview === "1"} />;
}
