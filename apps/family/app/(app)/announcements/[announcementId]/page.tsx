import type { Metadata } from "next";
import { FamilyAnnouncement } from "@/components/family/announcements";

export const metadata: Metadata = { title: "Nyhed" };

export default async function Page({ params }: { params: Promise<{ announcementId: string }> }) {
  const { announcementId } = await params;
  return <FamilyAnnouncement announcementId={announcementId} />;
}
