import { ScreenPlaylist } from "@/components/organization/screen-playlist";

// Rendered once per id, then served as a static page.
export function generateStaticParams() {
  return [];
}

export default async function AdministrationScreenPlaylistPage({
  params,
}: {
  params: Promise<{ screenId: string }>;
}) {
  const { screenId } = await params;
  return <ScreenPlaylist screenId={screenId} />;
}
