import type { Metadata } from "next";
import { MindRecipes } from "@/components/mind/recipes";

export const metadata: Metadata = { title: "Opskrifter" };

export default function Page() {
  return <MindRecipes />;
}
