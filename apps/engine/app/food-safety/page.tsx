import { Suspense } from "react";
import { TodayFoodSafety } from "@/components/food-safety/today-food-safety";

export default function FoodSafetyPage() {
  return (
    <Suspense fallback={null}>
      <TodayFoodSafety />
    </Suspense>
  );
}
