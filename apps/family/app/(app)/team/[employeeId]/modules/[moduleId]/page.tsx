import type { Metadata } from "next";
import { ModuleView } from "@/components/family/module-view";

export const metadata: Metadata = { title: "Lektion" };

export default async function Page({
  params,
}: {
  params: Promise<{ employeeId: string; moduleId: string }>;
}) {
  const { employeeId, moduleId } = await params;
  return <ModuleView employeeId={employeeId} moduleId={moduleId} />;
}
