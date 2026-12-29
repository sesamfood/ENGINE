import type { Metadata } from "next";
import { MindEmployee } from "@/components/mind/employee";

export const metadata: Metadata = { title: "Medarbejder" };

export default async function Page({ params }: { params: Promise<{ employeeId: string }> }) {
  const { employeeId } = await params;
  return <MindEmployee employeeId={employeeId} />;
}
