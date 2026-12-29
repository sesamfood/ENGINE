import type { Metadata } from "next";
import { MindCourses } from "@/components/mind/courses";

export const metadata: Metadata = { title: "Kurser" };

export default function Page() {
  return <MindCourses />;
}
