import type { Metadata } from "next";
import { MindRecipeEditor } from "@/components/mind/recipes";

export const metadata: Metadata = { title: "Redigér opskrift" };

export default async function Page({ params }: { params: Promise<{ recipeId: string }> }) {
  const { recipeId } = await params;
  return <MindRecipeEditor recipeId={recipeId} />;
}
