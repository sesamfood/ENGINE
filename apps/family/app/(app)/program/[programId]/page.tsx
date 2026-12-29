import type { Metadata } from "next";
import { FamilyProgram } from "@/components/family/program";

export const metadata: Metadata = { title: "Onboardingplan" };

export default async function Page({ params }: { params: Promise<{ programId: string }> }) {
  const { programId } = await params;
  return <FamilyProgram programId={programId} />;
}
