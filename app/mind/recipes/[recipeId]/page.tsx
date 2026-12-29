import type { Metadata } from "next";
import { MindRecipe } from "@/components/mind/recipes";

export const metadata: Metadata = { title: "Opskrift" };

export default async function Page({ params }: { params: Promise<{ recipeId: string }> }) {
  const { recipeId } = await params;
  return <MindRecipe recipeId={recipeId} />;
}
