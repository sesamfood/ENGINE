import type { Metadata } from "next";
import { ModuleStudy } from "@/components/mind/module-study";

export const metadata: Metadata = { title: "Gennemgå lektion" };

export default async function Page({ params }: { params: Promise<{ moduleId: string }> }) {
  const { moduleId } = await params;
  return <ModuleStudy moduleId={moduleId} />;
}
