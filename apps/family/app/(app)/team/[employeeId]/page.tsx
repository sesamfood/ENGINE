import type { Metadata } from "next";
import { FamilyEmployee } from "@/components/family/employee";

export const metadata: Metadata = { title: "Medarbejder" };

export default async function Page({ params }: { params: Promise<{ employeeId: string }> }) {
  const { employeeId } = await params;
  return <FamilyEmployee employeeId={employeeId} />;
}
