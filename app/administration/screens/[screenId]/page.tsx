import { ScreenPlaylist } from "@/components/organization/screen-playlist";

export default async function AdministrationScreenPlaylistPage({
  params,
}: {
  params: Promise<{ screenId: string }>;
}) {
  const { screenId } = await params;
  return <ScreenPlaylist screenId={screenId} />;
}
