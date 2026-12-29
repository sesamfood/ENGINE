import type { Metadata } from "next";
import { FamilyRecipe } from "@/components/family/recipes";

export const metadata: Metadata = { title: "Opskrift" };

export default async function Page({ params }: { params: Promise<{ recipeId: string }> }) {
  const { recipeId } = await params;
  return <FamilyRecipe recipeId={recipeId} />;
}
