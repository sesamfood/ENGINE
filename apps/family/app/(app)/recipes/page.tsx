import type { Metadata } from "next";
import { FamilyRecipes } from "@/components/family/recipes";

export const metadata: Metadata = { title: "Opskrifter" };

export default function Page() {
  return <FamilyRecipes />;
}
