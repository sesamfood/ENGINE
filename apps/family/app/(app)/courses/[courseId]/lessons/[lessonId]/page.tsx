import type { Metadata } from "next";
import { FamilyModuleEditor } from "@/components/family/module-editor";

export const metadata: Metadata = { title: "Redigér lektion" };

export default async function Page({
  params,
}: {
  params: Promise<{ courseId: string; lessonId: string }>;
}) {
  const { courseId, lessonId } = await params;
  return <FamilyModuleEditor moduleId={lessonId} courseId={courseId} />;
}
