import type { Metadata } from "next";
import { MindProgram } from "@/components/mind/program";

export const metadata: Metadata = { title: "Onboardingplan" };

export default async function Page({ params }: { params: Promise<{ programId: string }> }) {
  const { programId } = await params;
  return <MindProgram programId={programId} />;
}
