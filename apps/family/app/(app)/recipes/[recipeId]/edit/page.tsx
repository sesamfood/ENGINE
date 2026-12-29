import type { Metadata } from "next";
import { FamilyRecipeEditor } from "@/components/family/recipes";

export const metadata: Metadata = { title: "Redigér opskrift" };

export default async function Page({ params }: { params: Promise<{ recipeId: string }> }) {
  const { recipeId } = await params;
  return <FamilyRecipeEditor recipeId={recipeId} />;
}
