import { Recipe } from "@/components/recipes/recipes";

export default async function RecipePage({ params }: { params: Promise<{ recipeId: string }> }) {
  const { recipeId } = await params;
  return <Recipe recipeId={recipeId} />;
}
