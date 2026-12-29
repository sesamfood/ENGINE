import type { Metadata } from "next";
import { MindCourse } from "@/components/mind/courses";

export const metadata: Metadata = { title: "Kursus" };

export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <MindCourse courseId={courseId} />;
}
