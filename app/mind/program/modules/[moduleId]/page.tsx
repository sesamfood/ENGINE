import type { Metadata } from "next";
import { MindModuleEditor } from "@/components/mind/module-editor";

export const metadata: Metadata = { title: "Redigér lektion" };

export default async function Page({ params }: { params: Promise<{ moduleId: string }> }) {
  const { moduleId } = await params;
  return <MindModuleEditor moduleId={moduleId} />;
}
