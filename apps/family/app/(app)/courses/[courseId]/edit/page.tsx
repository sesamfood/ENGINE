import type { Metadata } from "next";
import { FamilyCourseEditor } from "@/components/family/course-editor";

export const metadata: Metadata = { title: "Redigér kursus" };

export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <FamilyCourseEditor courseId={courseId} />;
}
