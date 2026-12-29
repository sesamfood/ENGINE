import type { Metadata } from "next";
import { MindCourseEditor } from "@/components/mind/course-editor";

export const metadata: Metadata = { title: "Redigér kursus" };

export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <MindCourseEditor courseId={courseId} />;
}
