import type { Metadata } from "next";
import { MindAnnouncement } from "@/components/mind/announcements";

export const metadata: Metadata = { title: "Nyhed" };

export default async function Page({ params }: { params: Promise<{ announcementId: string }> }) {
  const { announcementId } = await params;
  return <MindAnnouncement announcementId={announcementId} />;
}
