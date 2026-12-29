import type { Metadata } from "next";
import { FamilyCourses } from "@/components/family/courses";

export const metadata: Metadata = { title: "Kurser" };

export default function Page() {
  return <FamilyCourses />;
}
