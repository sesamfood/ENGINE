import type { Metadata } from "next";
import { ModuleView } from "@/components/mind/module-view";

export const metadata: Metadata = { title: "Lektion" };

export default async function Page({
  params,
}: {
  params: Promise<{ employeeId: string; moduleId: string }>;
}) {
  const { employeeId, moduleId } = await params;
  return <ModuleView employeeId={employeeId} moduleId={moduleId} />;
}
