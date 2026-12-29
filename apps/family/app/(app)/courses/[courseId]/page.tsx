import type { Metadata } from "next";
import { FamilyCourse } from "@/components/family/courses";

export const metadata: Metadata = { title: "Kursus" };

export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const { courseId } = await params;
  return <FamilyCourse courseId={courseId} />;
}
