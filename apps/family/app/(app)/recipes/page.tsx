import type { Metadata } from "next";
import { FamilyRecipes } from "@/components/family/recipes";

export const metadata: Metadata = { title: "Produkter" };

export default function Page() {
  return <FamilyRecipes />;
}
