import type { Metadata } from "next";
import { ModuleView } from "@/components/family/module-view";

export const metadata: Metadata = { title: "Lektion" };

export default async function Page({ params }: { params: Promise<{ moduleId: string }> }) {
  const { moduleId } = await params;
  return <ModuleView moduleId={moduleId} />;
}
